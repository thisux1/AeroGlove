"""
Drone firmware: radio -> validated commands -> pyDrone flight controller.

Stabilisation is not done here. The attitude and altitude PID loops run inside the
pyDrone firmware; this module tells it what to do and what to do when the glove
goes quiet.
"""

import time

from battery import Battery
import drone_config as cfg
from protocol import (
    ACTION_NONE, ACTION_TAKEOFF, ACTION_LAND, ACTION_STOP, FLAG_AIRBORNE, FLAG_BATTERY_EMPTY, FLAG_BATTERY_LOW,
    FLAG_BRAKING, FLAG_BRAKE_BLIND, pack_telemetry, seq_is_newer)

LINK_OK = "ok"
LINK_HOLD = "hold"
LINK_LOST = "lost"

WATCH_MS = 50
LANDING_MS = 10000  # nobody tells when the motors stop; this is enough from 3 m up
REPORT_MS = 200


class Receiver:
    def __init__(self, craft, brake=None):
        self.craft = craft
        self.brake = brake
        self.battery = Battery()
        self.states = craft.read_states()
        self.link = LINK_LOST
        self.airborne = False
        self.wanted = (0, 0, 0, 0)  # by the pilot
        self.sticks = (0, 0, 0, 0)  # given to the flight controller
        self.accepted = 0
        self.rejected = 0
        self._last_ms = None
        self._last_seq = None
        self._last_action = ACTION_NONE
        self._flew_ms = None
        self._watched_ms = self._reported_ms = time.ticks_ms()

    def step(self, cmd):
        """Call often, with a decoded Command or with None when nothing arrived."""
        self._watch(time.ticks_ms())
        self._obey(cmd)
        if self.brake:
            # Also without a packet: a drone that lost its glove still coasts towards the wall.
            self.brake.update(self.states[1] / 100, self.states[8])
            self._steer()

    def _obey(self, cmd):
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

    def _watch(self, now):
        dt = time.ticks_diff(now, self._watched_ms)
        if dt < WATCH_MS:
            return
        self._watched_ms = now
        self.states = self.craft.read_states()
        if self.airborne:
            self._flew_ms = now
        loaded = self._flew_ms is not None and time.ticks_diff(now, self._flew_ms) < LANDING_MS
        if not loaded:
            self._flew_ms = None
        self.battery.update(self.states[7] / 100, loaded, dt)
        if self.battery.empty and self.airborne:
            print("battery at", self.states[7] / 100, "V, landing")
            self._land()

    def report(self):
        """Telemetry for the glove when it is due, otherwise None."""
        now = time.ticks_ms()
        if time.ticks_diff(now, self._reported_ms) < REPORT_MS:
            return None
        self._reported_ms = now
        flags = FLAG_AIRBORNE if self.airborne else 0
        if self.battery.low:
            flags |= FLAG_BATTERY_LOW
        if self.battery.empty:
            flags |= FLAG_BATTERY_EMPTY
        if self.brake is None:
            return pack_telemetry(self.states, flags)
        if self.brake.active and self.airborne:
            flags |= FLAG_BRAKING
        if self.brake.blind and self.airborne:
            flags |= FLAG_BRAKE_BLIND
        return pack_telemetry(self.states, flags, self.brake.range_cm)

    def _control(self, rol, pit, yaw, thr):
        self.wanted = (rol, pit, yaw, thr)
        self._steer()

    def _steer(self):
        rol, pit, yaw, thr = self.wanted
        if self.brake:
            pit = self.brake.limit(pit)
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
        # Nobody documents what climbing does to a landing in progress, so it is not allowed.
        self._control(cmd.rol, cmd.pit, self._curve(cmd), cmd.thr if self.airborne else 0)
        if new_action and cmd.action == ACTION_TAKEOFF and not self.airborne:
            if self.battery.empty:
                print("not taking off: battery at", self.states[7] / 100, "V")
                return
            self.airborne = True
            self.craft.take_off(distance=cfg.TAKEOFF_CM)
        elif new_action and cmd.action == ACTION_LAND:
            self._land()

    def _curve(self, cmd):
        """The yaw stick, with the turn that leaning into a curve asks for."""
        if cfg.FLIGHT_MODE != 1 or not self.airborne or cmd.pit <= cfg.LEAN_TURN_FROM:
            return cmd.yaw
        share = min(1, (cmd.pit - cfg.LEAN_TURN_FROM) / (cfg.LEAN_TURN_FULL - cfg.LEAN_TURN_FROM))
        return max(-100, min(100, cmd.yaw + round(cfg.LEAN_TURN * share * cmd.rol)))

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


def make_brake():
    if not cfg.OBSTACLE_BRAKE:
        return None
    if cfg.FLIGHT_MODE != 1:
        raise ValueError("OBSTACLE_BRAKE looks where the nose points, so it needs FLIGHT_MODE = 1")
    from machine import Pin, SoftI2C
    from brake import Brake
    from vl53l1x import VL53L1X
    # In software, because the flight controller keeps one of the two hardware ports for
    # its own sensors and does not say which.
    i2c = SoftI2C(scl=Pin(cfg.BRAKE_SCL_PIN), sda=Pin(cfg.BRAKE_SDA_PIN), freq=400000)
    return Brake(VL53L1X(i2c))


def build():
    import drone

    brake = make_brake()  # first: without the sensor it was told to trust, it must not fly
    craft = drone.DRONE(flightmode=cfg.FLIGHT_MODE)
    print("calibrating: keep the drone still and level")
    while not craft.read_calibrated():
        time.sleep_ms(100)
    return Receiver(craft, brake), make_link()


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
