"""
Keeps the drone from flying nose first into things. No hardware access.

The stick asks for a tilt, not for a speed, so letting go of it only makes the drone coast.
The limit below falls with the distance and with the closing speed, like a spring with a
damper, and may go negative: then the drone leans back until it has stopped.

A leaning drone sees the floor before the wall, and the more so the lower it flies. The floor
is told apart by its distance, so nothing beyond that distance can be seen at all. Hence the
second limit: never fly faster than it can stop within what it sees. Nothing on board measures
the speed over empty floor, so it is worked out from the lean.
"""

from math import pi, sin, sqrt, tan
import time

import drone_config as cfg

STALE_MS = 300
BLIND_LIMIT = 30  # forward stick when there is no telling what is ahead
LOWEST_CM = 30  # a barometer that drifted below this must not turn every wall into floor
RANGE_CM = 350  # the sensor's own limit, on a wall that is not too dark
CLOSEST_CM = 40  # where a full stop from the highest speed may end
REACT_S = 0.25
SIGHT_S = 0.5  # slower than the lean it causes, or the two would chase each other
STOPPING_CM_S2 = 300
PER_CM_S_TOO_FAST = 2  # stick percent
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
        self.fault = False  # the sensor does not answer
        self.blind = False  # holding the pilot back for lack of sight
        self.active = False  # holding the pilot back for an obstacle
        self._updated_ms = self._heard_ms
        self._given = 0
        self._coasting = 0.0  # cm/s forward, by the lean
        self._sight = RANGE_CM
        self._allowed = 1e9  # cm/s

    def update(self, pitch_deg, height_cm):
        """Take a new reading if there is one. Never waits."""
        now = time.ticks_ms()
        self._pace(pitch_deg, height_cm, time.ticks_diff(now, self._updated_ms) / 1000)
        self._updated_ms = now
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
        if mm < 0 or cm > self._floor(pitch_deg, max(LOWEST_CM, height_cm)):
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

    def _pace(self, pitch_deg, height_cm, dt):
        """Keep track of the speed, and of the one that what it sees allows."""
        # The sign of the reported pitch is not documented; the one of the stick is ours.
        push = 981 * tan(min(45, abs(pitch_deg)) * pi / 180)
        if self._given <= 0:
            push = -push if self._given else 0
        dt = min(0.1, dt)
        self._coasting = max(0.0, self._coasting + (push - self._coasting / cfg.BRAKE_COAST_S) * dt)
        self._sight += (min(RANGE_CM, self._floor(pitch_deg, height_cm)) - self._sight) * dt / SIGHT_S
        room = max(0, self._sight - CLOSEST_CM)
        self._allowed = STOPPING_CM_S2 * (sqrt(REACT_S * REACT_S + 2 * room / STOPPING_CM_S2) - REACT_S)

    @staticmethod
    def _floor(pitch_deg, height_cm):
        """How far it sees with this lean: a little less than to where the cone meets the floor."""
        down = abs(pitch_deg) - cfg.BRAKE_SENSOR_UP_DEG + HALF_CONE_DEG
        return 0.8 * height_cm / sin(down * pi / 180) if down > 1 else 1e9

    def limit(self, pit):
        """The forward stick that is safe right now, given the one the pilot asks for."""
        safe = BLIND_LIMIT
        if not self.fault:
            safe = int(max(BLIND_LIMIT, min(100, PER_CM_S_TOO_FAST * (self._allowed - self._coasting))))
        self.blind = self.fault or pit - safe >= 10
        self.active = False
        if self.range_cm is not None and not self.fault:
            near = PER_CM * (self.range_cm - cfg.BRAKE_STOP_CM) - PER_CM_S * self._speed
            # Leaning back is for stopping, so it fades with the speed. Being too close is no
            # reason to retreat: nobody looks at the wall behind.
            lean = 2 * PER_CM_S * max(0, self._speed - MOVING_CM_S)
            near = int(max(-lean, -cfg.BRAKE_LEAN_BACK, min(100, near)))
            self.active = near < safe and pit - near >= 10
            safe = min(safe, near)
        self._given = min(pit, safe)
        return self._given
