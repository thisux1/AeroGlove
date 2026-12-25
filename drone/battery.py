"""Decides when a battery is low and when it is over. No hardware access."""

import drone_config as cfg

SUSTAINED_MS = 2500  # a hard climb pulls the voltage down for a moment
MIN_V, MAX_V = 2.5, 4.6  # outside of this there is no battery behind the reading


class Battery:
    """
    `low` and `empty` never go back: the voltage recovers as soon as the motors stop, and
    the drone would take off again on what is left. Changing the battery restarts the board.
    """

    def __init__(self):
        self.low = False
        self.empty = False
        self._low_ms = 0
        self._empty_ms = 0

    def update(self, volts, loaded, dt_ms):
        if not MIN_V < volts < MAX_V:
            self._low_ms = self._empty_ms = 0
            return
        # With the motors off nothing pulls the voltage down, so there the warning level is the end.
        end = cfg.BATTERY_LAND_V if loaded else cfg.BATTERY_WARN_V
        self._low_ms = self._low_ms + dt_ms if volts <= cfg.BATTERY_WARN_V else 0
        self._empty_ms = self._empty_ms + dt_ms if volts <= end else 0
        self.low = self.low or self._low_ms >= SUSTAINED_MS
        self.empty = self.empty or self._empty_ms >= SUSTAINED_MS
