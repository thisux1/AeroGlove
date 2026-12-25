"""
Keeps the drone from flying nose first into things. No hardware access.

The stick asks for a tilt, not for a speed, so letting go of it only makes the drone coast.
The limit below falls with the distance and with the closing speed, like a spring with a
damper, and may go negative: then the drone leans back until it has stopped.
"""

from math import pi, sin
import time

import drone_config as cfg

STALE_MS = 300
FAULT_LIMIT = 30  # forward stick with a sensor that no longer answers
HALF_CONE_DEG = 13.5
PER_CM = 1.0  # stick percent per centimetre of free distance
PER_CM_S = 0.9  # stick percent per centimetre per second of closing speed
MOVING_CM_S = 15  # below this the closing speed is mostly noise of the sensor


class Brake:
    def __init__(self, sensor):
        self._sensor = sensor
        self._heard_ms = self._seen_ms = time.ticks_ms()
        self._speed = 0.0  # cm/s, positive when closing in
        self.range_cm = None  # None: nothing in sight
        self.fault = False
        self.active = False

    def update(self, pitch_deg, height_cm):
        """Take a new reading if there is one. Never waits."""
        now = time.ticks_ms()
        try:
            mm = self._sensor.read()
        except OSError:
            mm = None
        if mm is None:
            self.fault = time.ticks_diff(now, self._heard_ms) > STALE_MS
            return
        self.fault = False
        self._heard_ms = now
        cm = mm / 10
        if mm < 0 or cm > 0.8 * self._floor(pitch_deg, height_cm):
            self.range_cm = None
            self._speed = 0.0
            return
        dt = time.ticks_diff(now, self._seen_ms) / 1000
        if self.range_cm is not None and 0 < dt < 0.3:
            self._speed += 0.4 * ((self.range_cm - cm) / dt - self._speed)
        else:
            self._speed = 0.0
        self.range_cm = cm
        self._seen_ms = now

    @staticmethod
    def _floor(pitch_deg, height_cm):
        """How far the lower edge of the cone travels before it meets the floor."""
        down = abs(pitch_deg) - cfg.BRAKE_SENSOR_UP_DEG + HALF_CONE_DEG
        return height_cm / sin(down * pi / 180) if down > 1 else 1e9

    def limit(self, pit):
        """The forward stick that is safe right now, given the one the pilot asks for."""
        safe = 100
        if self.fault:
            safe = FAULT_LIMIT
        elif self.range_cm is not None:
            safe = PER_CM * (self.range_cm - cfg.BRAKE_STOP_CM) - PER_CM_S * self._speed
            # Leaning back is for stopping, so it fades with the speed. Being too close is no
            # reason to retreat: nobody looks at the wall behind.
            lean = 2 * PER_CM_S * max(0, self._speed - MOVING_CM_S)
            safe = int(max(-lean, -cfg.BRAKE_LEAN_BACK, min(100, safe)))
        self.active = not self.fault and pit - safe >= 10
        return min(pit, safe)
