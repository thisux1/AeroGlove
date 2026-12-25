"""
Drone firmware: radio -> validated commands -> pyDrone flight controller.

Stabilisation is not done here. The attitude and altitude PID loops run inside the
pyDrone firmware; this module tells it what to do and what to do when the glove
goes quiet.
"""

import time

import drone_config as cfg
from protocol import (
    ACTION_NONE, ACTION_TAKEOFF, ACTION_LAND, ACTION_STOP, FLAG_AIRBORNE, pack_telemetry, seq_is_newer)

LINK_OK = "ok"
LINK_HOLD = "hold"
LINK_LOST = "lost"

REPORT_MS = 200


class Receiver:
    def __init__(self, craft):
        self.craft = craft
        self.link = LINK_LOST
        self.airborne = False
        self.sticks = (0, 0, 0, 0)
        self.accepted = 0
        self.rejected = 0
        self._last_ms = None
        self._last_seq = None
        self._last_action = ACTION_NONE
        self._reported_ms = time.ticks_ms()

    def step(self, cmd):
        """Call often, with a decoded Command or with None when nothing arrived."""
        now = time.ticks_ms()
        silence = None if self._last_ms is None else time.ticks_diff(now, self._last_ms)

        if cmd is not None:
            # After a silence any number is accepted: the glove may have rebooted.
            stale = (self.link == LINK_OK and cmd.seq is not None
                     and self._last_seq is not None and not seq_is_newer(cmd.seq, self._last_seq))
            if not stale:
                self._last_ms = now
                self._last_seq = cmd.seq
                self.link = LINK_OK
                self.accepted += 1
                self._apply(cmd)
                return
            self.rejected += 1

        if silence is None:
            return
        if silence > cfg.LAND_AFTER_MS and self.link != LINK_LOST:
            self.link = LINK_LOST
            self._control(0, 0, 0, 0)
            if self.airborne:
                print("failsafe: no glove for", silence, "ms, landing")
                self._land()
        elif silence > cfg.HOLD_AFTER_MS and self.link == LINK_OK:
            self.link = LINK_HOLD
            self._control(0, 0, 0, 0)

    def report(self):
        """Telemetry for the glove when it is due, otherwise None."""
        now = time.ticks_ms()
        if time.ticks_diff(now, self._reported_ms) < REPORT_MS:
            return None
        self._reported_ms = now
        return pack_telemetry(self.craft.read_states(), FLAG_AIRBORNE if self.airborne else 0)

    def _control(self, rol, pit, yaw, thr):
        self.sticks = (rol, pit, yaw, thr)
        self.craft.control(rol=rol, pit=pit, yaw=yaw, thr=thr)

    def _apply(self, cmd):
        # Actions are repeated on the air, so only the change matters. It also means a
        # drone that landed on its own never takes off again without a new gesture.
        new_action = cmd.action != self._last_action
        self._last_action = cmd.action
        if cmd.action == ACTION_STOP:
            self.airborne = False
            self.craft.stop()
            return
        self._control(cmd.rol, cmd.pit, cmd.yaw, cmd.thr)
        if new_action and cmd.action == ACTION_TAKEOFF and not self.airborne:
            self.airborne = True
            self.craft.take_off(distance=cfg.TAKEOFF_CM)
        elif new_action and cmd.action == ACTION_LAND:
            self._land()

    def _land(self):
        self.airborne = False
        self.craft.landing()

    def abort(self):
        """Last thing to run if the program dies: the flight controller would otherwise
        keep flying on the last sticks it was given."""
        self._control(0, 0, 0, 0)
        self._land()


def make_link():
    # Imported here because each radio module only exists in some firmware builds.
    if cfg.LINK == "espnow":
        try:
            import espnow  # noqa: F401
        except ImportError:
            raise RuntimeError("this pyDrone firmware has no ESP-NOW: use LINK = 'ble' on both sides")
        from espnow_rx import EspNowRx
        return EspNowRx(cfg.WIFI_CHANNEL, cfg.GLOVE_MAC)
    if cfg.LINK == "ble":
        from ble_nus_server import BleRx
        return BleRx(cfg.BLE_NAME)
    raise ValueError("LINK must be 'espnow' or 'ble'")


def build():
    import drone

    craft = drone.DRONE(flightmode=cfg.FLIGHT_MODE)
    print("calibrating: keep the drone still and level")
    while not craft.read_calibrated():
        time.sleep_ms(100)
    return Receiver(craft), make_link()


def turn(receiver, link, timeout_ms):
    """One round of the main loop, waiting up to `timeout_ms` for a packet."""
    receiver.step(link.recv(timeout_ms))
    report = receiver.report()
    if report:
        link.send(report)


def main():
    receiver, link = build()
    print("ready")
    last_report = time.ticks_ms()
    try:
        while True:
            turn(receiver, link, 20)
            if time.ticks_diff(time.ticks_ms(), last_report) >= 1000:
                last_report = time.ticks_ms()
                print("link", receiver.link, "sticks", receiver.sticks,
                      "accepted", receiver.accepted, "rejected", receiver.rejected)
    finally:
        receiver.abort()
