"""Turns hand motion and buttons into stick values and actions. No hardware access."""

from protocol import (
    ACTION_NONE, ACTION_TAKEOFF, ACTION_LAND, ACTION_STOP, FLAG_BATTERY_EMPTY, FLAG_BATTERY_LOW, FLAG_BRAKING)


def shape(x, deadband, expo):
    """Clamp to [-1, 1], remove the deadband without a step at its edge, soften the centre."""
    mag = min(1.0, abs(x))
    if mag <= deadband:
        return 0.0
    mag = (mag - deadband) / (1.0 - deadband)
    mag = (1.0 - expo) * mag + expo * mag * mag
    return mag if x > 0 else -mag


def alert_on(drone, ms):
    """Whether the alert output is high, `ms` into its pattern: the worse, the faster."""
    if drone is None:
        return False
    if drone.flags is None:
        trouble = 2.5 < drone.battery_v <= 3.1  # the level the factory remote paints red
        urgent = False
    else:
        if drone.flags & FLAG_BRAKING:
            return ms % 100 < 50  # a purr, unlike any battery warning
        trouble = drone.flags & (FLAG_BATTERY_LOW | FLAG_BATTERY_EMPTY)
        urgent = drone.flags & FLAG_BATTERY_EMPTY and drone.height_cm > 15
    if urgent:
        return ms % 200 < 120
    return bool(trouble) and (ms % 2000 < 120 or 240 <= ms % 2000 < 360)


class Debounce:
    """Accepts a new button level only after it has been stable for `samples` reads."""

    def __init__(self, samples=3):
        self.samples = samples
        self.pressed = False
        self._count = 0

    def update(self, raw):
        self._count = self._count + 1 if raw != self.pressed else 0
        if self._count >= self.samples:
            self.pressed = raw
            self._count = 0
        return self.pressed


class FlickDetector:
    """One upward jerk of a hand that was level and calm just before it."""

    CALM_G = 0.25
    CALM_MS = 300
    COOLDOWN_MS = 1500

    def __init__(self, threshold_g):
        self.threshold_g = threshold_g
        self._calm_ms = 0
        self._cooldown_ms = 0

    def update(self, vertical_g, level, dt_ms):
        """`vertical_g` is the upward acceleration with gravity already removed."""
        self._cooldown_ms = max(0, self._cooldown_ms - dt_ms)
        if vertical_g > self.threshold_g:
            fired = level and self._calm_ms >= self.CALM_MS and self._cooldown_ms == 0
            self._calm_ms = 0
            if fired:
                self._cooldown_ms = self.COOLDOWN_MS
            return fired
        if abs(vertical_g) < self.CALM_G:
            self._calm_ms = min(self.CALM_MS, self._calm_ms + dt_ms)
        elif vertical_g < -self.CALM_G:
            self._calm_ms = 0
        return False


class ActionLogic:
    """
    Decides which action goes on the air.

    Tap or flick: take off / land. Landing starts on press, take-off on release, so
    holding the button for STOP_HOLD_MS always means "cut the motors", never "take off".
    Each action is repeated for BURST_MS because a single radio packet can be lost.
    """

    STOP_HOLD_MS = 1000
    BURST_MS = 300
    SETTLE_MS = 1000  # for the drone to obey and its answer to come back

    def __init__(self):
        self.flying = False
        self._held_ms = 0
        self._was_pressed = False
        self._landed_on_press = False
        self._action = ACTION_NONE
        self._burst_ms = 0
        self._quiet_ms = self.SETTLE_MS

    def seen_flying(self):
        """
        The drone says it is in the air, whatever we believed: a restarted glove must land it
        with the first tap. The opposite news is ignored on purpose. If it were ever stale, a
        tap meant to land would turn into a take-off.
        """
        if self._quiet_ms >= self.SETTLE_MS and not self._was_pressed:
            self.flying = True

    def land(self):
        if self.flying:
            self._emit(ACTION_LAND)

    def _emit(self, action):
        self._action = action
        self._burst_ms = self.BURST_MS
        self._quiet_ms = 0
        self.flying = action == ACTION_TAKEOFF

    def update(self, pressed, flick, level, dt_ms):
        self._burst_ms = max(0, self._burst_ms - dt_ms)
        self._quiet_ms = min(self.SETTLE_MS, self._quiet_ms + dt_ms)

        if pressed:
            if not self._was_pressed:
                self._held_ms = 0
                self._landed_on_press = self.flying
                if self.flying:
                    self._emit(ACTION_LAND)
            self._held_ms += dt_ms
            if self._held_ms >= self.STOP_HOLD_MS:
                self._emit(ACTION_STOP)
        elif self._was_pressed:
            tapped = self._held_ms < self.STOP_HOLD_MS
            if tapped and level and not self._landed_on_press:
                self._emit(ACTION_TAKEOFF)
        elif flick:
            self._emit(ACTION_LAND if self.flying else ACTION_TAKEOFF)

        self._was_pressed = pressed
        return self._action if self._burst_ms > 0 else ACTION_NONE
