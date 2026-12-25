#!/usr/bin/env python3
"""
Copies the firmware to a board with mpremote (pip install mpremote):

    python flash.py glove
    python flash.py drone --port /dev/ttyUSB0

Files are laid out flat in the root of the board. An accel_cal.json already there is kept.
"""

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FOLDERS = {"glove": ("shared", "controller"), "drone": ("shared", "drone")}
RUN_FROM_COMPUTER = {"imu_monitor.py", "accel_calibrate.py", "drone_monitor.py"}


def files(board):
    found = [path for folder in FOLDERS[board] for path in sorted((ROOT / folder).glob("*.py"))
             if path.name not in RUN_FROM_COMPUTER]
    # main.py goes last: an interrupted copy must not leave a board that starts half-updated.
    return sorted(found, key=lambda path: path.name == "main.py")


def main():
    parser = argparse.ArgumentParser(description="Copy the AeroGlove firmware to a board.")
    parser.add_argument("board", choices=FOLDERS)
    parser.add_argument("--port", help="serial port, such as COM3 or /dev/ttyUSB0 (default: first board found)")
    parser.add_argument("--list", action="store_true", help="only print the files that would be copied")
    args = parser.parse_args()

    paths = [path.relative_to(ROOT).as_posix() for path in files(args.board)]
    if args.list:
        print("\n".join(paths))
        return 0
    command = [sys.executable, "-m", "mpremote"]
    if args.port:
        command += ["connect", args.port]
    return subprocess.call([*command, "fs", "cp", *paths, ":", "+", "reset"], cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
