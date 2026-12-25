"""
Keeps the last minutes of a flight in memory and writes them to a file after landing.

Writing to flash stops the whole program for a moment, so it never happens in the air.
flight_report.py, on the computer, fetches and explains the files.
"""

import os
import struct
import time

PERIOD_MS = 200
GROUND_CM = 10
SETTLED_MS = 3000  # on the ground for this long: safe to write
SILENT_MS = 20000  # without a link, or with a height that drifted, the drone has landed by now
KEEP = 5

MAGIC = b"AeroGlove log 1\n"
RECORD = ">IhhbbbbBBBHhhhhBB"
SIZE = struct.calcsize(RECORD)
# Milliseconds, tenths of a degree, stick percent, 10 mV, cm. `ahead` as in protocol.py.
FIELDS = ("ms", "hand_roll", "hand_pitch", "rol", "pit", "yaw", "thr", "action", "bits", "slowest_ms",
          "battery", "height", "roll", "pitch", "heading", "flags", "ahead")
BIT_READY, BIT_FLYING, BIT_LINKED, BIT_HEARD = 1, 2, 4, 8
FACTORY = 0xFF  # flags of a drone that sends none


class FlightLog:
    def __init__(self, seconds):
        self._room = seconds * 1000 // PERIOD_MS
        self._buf = bytearray(self._room * SIZE)
        self._written = 0
        self.recording = False
        self.saved = None  # name of the last file
        self._start_ms = self._last_ms = self._high_ms = self._air_ms = self._heard_ms = time.ticks_ms()
        self._slowest_ms = 0
        self._action = 0

    def update(self, glove, gap_ms):
        """Call on every round of the glove, with the time since the previous one."""
        self._slowest_ms = max(self._slowest_ms, gap_ms)
        self._action = max(self._action, glove.command.action)
        now = time.ticks_ms()
        if time.ticks_diff(now, self._last_ms) < PERIOD_MS:
            return
        self._last_ms = now
        drone = glove.drone
        if drone:
            self._heard_ms = now
        in_air = self._in_air(drone, glove.logic.flying, now)
        if in_air and not self.recording:
            self.recording = True
            self._written = 0
            self._start_ms = now
        if in_air and drone:
            self._air_ms = now
        if in_air or (drone and drone.height_cm > GROUND_CM):
            self._high_ms = now
        if self.recording:
            self._add(glove, drone, now)
            settled = time.ticks_diff(now, self._high_ms) > SETTLED_MS
            forgotten = time.ticks_diff(now, self._air_ms) > SILENT_MS
            # A drone that is mute but still hears the glove may well be flying.
            gone = drone or not glove.logic.flying or not glove.link.linked()
            if (drone and settled) or (forgotten and gone):
                self._save()
        self._slowest_ms = 0
        self._action = 0

    def _in_air(self, drone, flying, now):
        if drone and drone.airborne is not None:
            return drone.airborne
        return flying and time.ticks_diff(now, self._heard_ms) < SILENT_MS and (drone is not None or self.recording)

    def _add(self, glove, drone, now):
        bits = ((BIT_READY if glove.ready else 0) | (BIT_FLYING if glove.logic.flying else 0)
                | (BIT_LINKED if glove.link.linked() else 0) | (BIT_HEARD if drone else 0))
        news = (0, 0, 0, 0, 0, 0, 0)
        if drone:
            news = (max(0, round(drone.battery_v * 100)), drone.height_cm,
                    round(drone.roll * 10), round(drone.pitch * 10), round(drone.yaw * 10),
                    FACTORY if drone.flags is None else drone.flags, (drone.range_cm or 0) // 2)
        c = glove.command
        struct.pack_into(
            RECORD, self._buf, self._written % self._room * SIZE,
            time.ticks_diff(now, self._start_ms), round(glove.roll_deg * 10), round(glove.pitch_deg * 10),
            c.rol, c.pit, c.yaw, c.thr, self._action, bits, min(255, int(self._slowest_ms)), *news)
        self._written += 1

    def _save(self):
        self.recording = False
        try:
            old = sorted(name for name in os.listdir() if name.startswith("flight-") and name.endswith(".log"))
            name = "flight-%03d.log" % (int(old[-1][7:-4]) + 1 if old else 1)
            for extra in old[:-(KEEP - 1)]:
                os.remove(extra)
            with open(name, "wb") as file:
                file.write(MAGIC)
                view = memoryview(self._buf)
                if self._written > self._room:  # the oldest part was overwritten
                    split = self._written % self._room * SIZE
                    file.write(view[split:])
                    file.write(view[:split])
                else:
                    file.write(view[:self._written * SIZE])
        except (OSError, ValueError) as error:
            print("flight log not saved:", error)
            return
        self.saved = name
        print("saved", name)
