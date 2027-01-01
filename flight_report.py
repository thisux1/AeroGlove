#!/usr/bin/env python3
"""
Explains the flights the glove recorded.

    python flight_report.py --fetch              copy them from the glove (needs mpremote) and report
    python flight_report.py logs/flight-003.log  report one file, for example from the phone page
    python flight_report.py FILE --csv out.csv   also write every sample to a spreadsheet
"""

import argparse
import csv
import re
import struct
import subprocess
import sys
from pathlib import Path
from statistics import mean, pstdev

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [str(ROOT / "controller"), str(ROOT / "shared"), str(ROOT / "drone")]

import drone_config  # noqa: E402
import flight_log as log  # noqa: E402
import protocol  # noqa: E402

HOVER_S = 5  # shorter than this says nothing about holding height
SETTLE_S = 2  # after a climb or a tilt
STEADY_CM = 15  # what 01Studio's barometer hold is worth on a calm day
LATE_MS = 30  # the glove's round should take 10


def read(path):
    data = Path(path).read_bytes()
    if not data.startswith(log.MAGIC):
        raise SystemExit(f"{path}: not an AeroGlove flight log")
    body = data[len(log.MAGIC):]
    body = body[:len(body) - len(body) % log.SIZE]
    rows = [dict(zip(log.FIELDS, values)) for values in struct.iter_unpack(log.RECORD, body)]
    for row in rows:
        row["heard"] = bool(row["bits"] & log.BIT_HEARD)
        factory = row["flags"] == log.FACTORY
        row["up"] = row["heard"] and bool(
            row["bits"] & log.BIT_FLYING if factory else row["flags"] & protocol.FLAG_AIRBORNE)
        row["flags"] = 0 if factory else row["flags"]
    return rows


def clock(row):
    seconds = row["ms"] // 1000
    return f"{seconds // 60}:{seconds % 60:02d}"


def runs(rows, wanted):
    """Stretches of consecutive rows for which `wanted` holds."""
    found, current = [], []
    for row in rows:
        if wanted(row):
            current.append(row)
        elif current:
            found.append(current)
            current = []
    return found + [current] if current else found


def lasted(stretch):
    return (stretch[-1]["ms"] - stretch[0]["ms"] + log.PERIOD_MS) / 1000


def battery(rows):
    seen = [r for r in rows if r["heard"] and 250 < r["battery"] < 460]
    flying = [r["battery"] / 100 for r in seen if r["up"]]
    if not flying:
        return "?", "no plausible voltage in flight"
    # A single dip is a hard climb; the level it keeps is what matters.
    level = min(mean(flying[i:i + 10]) for i in range(max(1, len(flying) - 9)))
    last = seen[-1]["battery"] / 100
    text = f"{flying[0]:.2f} V at take-off, {level:.2f} V at the lowest in flight, {last:.2f} V at the end"
    if any(r["flags"] & protocol.FLAG_BATTERY_EMPTY for r in rows):
        return "!!", text + ". It landed because of the battery"
    return ("!!" if level <= drone_config.BATTERY_WARN_V else "ok"), text


def hover(rows):
    calm = runs(rows, lambda r: r["up"] and r["thr"] == 0 and abs(r["rol"]) <= 15 and abs(r["pit"]) <= 15)
    skip = int(SETTLE_S * 1000 / log.PERIOD_MS)
    calm = [stretch[skip:] for stretch in calm if lasted(stretch) >= HOVER_S + SETTLE_S]
    if not calm:
        return "?", f"no hover of {HOVER_S} s with the hand still, so nothing to judge"
    longest = max(calm, key=lasted)
    heights = [r["height"] for r in longest]
    drift = mean(heights[-10:]) - mean(heights[:10])
    text = (f"{lasted(longest):.0f} s of hover from {clock(longest[0])}: {min(heights)} to {max(heights)} cm, "
            f"spread {pstdev(heights):.0f} cm, drift {drift:+.0f} cm")
    return ("ok" if pstdev(heights) <= STEADY_CM and abs(drift) <= 2 * STEADY_CM else "!!"), text


def link(rows):
    first = next((i for i, r in enumerate(rows) if r["up"]), 0)
    last = max((i for i, r in enumerate(rows) if r["up"]), default=0)
    end = last + 1
    while end < len(rows) and not rows[end]["heard"]:  # the silence that made it land
        end += 1
    gaps = runs(rows[first:end], lambda r: not r["heard"])
    if not gaps:
        return "ok", "the drone answered all the way"
    worst = max(gaps, key=lasted)
    # The glove keeps an answer for a second and a half before it calls it old.
    text = f"{len(gaps)} silences, the longest of {lasted(worst) + 1.5:.1f} s at {clock(worst[0])}"
    return "!!", text + (", and the flight ended in silence" if end > last + 1 else "")


def timing(rows):
    worst = max(rows, key=lambda r: r["slowest_ms"])
    text = f"slowest round of the glove {worst['slowest_ms']} ms, at {clock(worst)}"
    return ("ok" if worst["slowest_ms"] <= LATE_MS else "!!"), text


def follows(rows, stick, angle):
    """Correlation between a stick and the lean the drone reports, at the delay that fits best."""
    flying = [r for r in rows if r["up"]]
    if sum(abs(r[stick]) > 20 for r in flying) < 5:
        return None
    best = 0
    for delay in range(4):
        pairs = [(a[stick], b[angle]) for a, b in zip(flying, flying[delay:])]
        xs, ys = [p[0] for p in pairs], [p[1] for p in pairs]
        spread = pstdev(xs) * pstdev(ys)
        if spread:
            mx, my = mean(xs), mean(ys)
            r = mean((x - mx) * (y - my) for x, y in pairs) / spread
            best = max(best, r, key=abs)
    return best


def direction(rows, stick, angle):
    r = follows(rows, stick, angle)
    if r is None:
        return "?", "hardly used, so nothing to compare"
    if abs(r) < 0.5:
        return "!!", f"the lean of the drone has little to do with the stick ({r:+.2f})"
    way = "with" if r > 0 else "against"
    return "ok", f"the drone reports leaning {way} the stick ({r:+.2f})"


def events(rows):
    names = ((protocol.FLAG_BRAKING, "braking for an obstacle"),
             (protocol.FLAG_BRAKE_BLIND, "brake without sight, forward limited"),
             (protocol.FLAG_BATTERY_LOW, "battery low"))
    for flag, name in names:
        found = runs(rows, lambda r, flag=flag: r["up"] and r["flags"] & flag)
        if found:
            times = "once" if len(found) == 1 else f"{len(found)} times"
            yield "--", f"{name} {times}, from {clock(found[0][0])}, {sum(map(lasted, found)):.1f} s in all"
    if any(r["action"] == protocol.ACTION_STOP for r in rows):
        yield "!!", "emergency stop used"


def report(path):
    rows = read(path)
    if not any(r["up"] for r in rows):
        print(f"{path}: the drone never said it was in the air")
        return rows
    air = sum(map(lasted, runs(rows, lambda r: r["up"])))
    print(f"{path}: {air:.0f} s in the air, up to {max(r['height'] for r in rows if r['up']) / 100:.2f} m\n")
    results = [("battery", battery(rows)), ("height", hover(rows)), ("link", link(rows)), ("timing", timing(rows)),
               ("roll", direction(rows, "rol", "roll")), ("pitch", direction(rows, "pit", "pitch"))]
    results += [("event", event) for event in events(rows)]
    for name, (verdict, text) in results:
        print(f"  {verdict:3} {name:8} {text}")
    print("\nHeight and lean are the drone's own readings: compare them with what you saw.\n")
    return rows


def fetch(port):
    """Copy every log from the glove to logs/ and return the paths, oldest first."""
    mpremote = [sys.executable, "-m", "mpremote"] + (["connect", port] if port else [])
    listing = subprocess.run([*mpremote, "fs", "ls", ":"], capture_output=True, text=True, check=False)
    if listing.returncode:
        raise SystemExit(listing.stderr.strip() or "mpremote found no board (pip install mpremote)")
    names = sorted(re.findall(r"\bflight-\d+\.log\b", listing.stdout))
    if not names:
        raise SystemExit("no flights on the glove yet. It writes one a few seconds after landing.")
    folder = ROOT / "logs"
    folder.mkdir(exist_ok=True)
    command = [*mpremote, "fs", "cp", *(f":{name}" for name in names), f"{folder}/", "+", "reset"]
    if subprocess.call(command):
        raise SystemExit("could not copy the flights")
    return [folder / name for name in names]


def main():
    parser = argparse.ArgumentParser(description="Explain the flights recorded by the glove.")
    parser.add_argument("files", nargs="*", type=Path)
    parser.add_argument("--fetch", action="store_true", help="copy the flights from the glove to logs/ first")
    parser.add_argument("--port", help="serial port of the glove")
    parser.add_argument("--csv", type=Path, help="write every sample of the last file")
    args = parser.parse_args()
    paths = args.files + (fetch(args.port) if args.fetch else [])
    if not paths:
        parser.error("give a file, or --fetch")
    for path in paths:
        rows = report(path)
    if args.csv:
        with args.csv.open("w", newline="") as file:
            writer = csv.DictWriter(file, log.FIELDS, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(rows)


if __name__ == "__main__":
    main()
