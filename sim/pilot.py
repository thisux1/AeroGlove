"""
The phone as the glove of a real drone: the glove firmware on top of the phone's sensors.
The page owns the radio, so here the link only hands over packets.
"""

import binascii
import json

import fakehw
from browser import ALERT_PIN, describe
from protocol import ACTION_NONE, ACTION_TAKEOFF, pack_stock, unpack_telemetry

TICK_US = 10000
UP_PIN, DOWN_PIN, ACTION_PIN = 1, 2, 3

_hw = None
_fw = None
_link = None
_glove = None


class PageLink:
    period_ms = 50

    def __init__(self):
        self.packet = b""
        self.action = ACTION_NONE
        self.count = 0
        self.report = None

    def send(self, command, temp_c):
        # The factory program does not land when the phone goes silent, and a phone goes
        # silent with every incoming call. So it has to be ours, and it has to be answering.
        if command.action == ACTION_TAKEOFF and not _trusted():
            _glove.logic.flying = False
            command.action = ACTION_NONE
        self.packet = pack_stock(command)
        self.action = command.action
        self.count += 1

    def receive(self):
        report, self.report = self.report, None
        return report

    def linked(self):
        return _glove is not None and _glove.drone is not None


def _trusted():
    drone = _glove.drone
    return drone is not None and drone.flags is not None


def boot():
    global _hw, _fw, _link, _glove
    _glove = None
    _hw = fakehw.Hardware(lambda: 0.5)
    _fw = _hw.load()
    _link = PageLink()
    _fw.glove.make_link = lambda: _link
    cfg = _fw.glove_config
    cfg.UP_PIN, cfg.DOWN_PIN, cfg.ACTION_PIN, cfg.ALERT_PIN = UP_PIN, DOWN_PIN, ACTION_PIN, ALERT_PIN
    cfg.FLICK_ENABLED = False  # a phone gets jerked for many reasons, and here the propellers are real
    gentle(True)
    start()


def start():
    """A new glove, which calibrates as soon as the sensor is live."""
    global _glove
    _hw.i2c.broken = False
    log = _glove.log if _glove else None  # it may still be waiting to be saved
    _glove = _fw.glove.build()
    _glove.log = log or _glove.log


def gentle(on):
    _fw.glove_config.TILT_FULL_SCALE_DEG = 60.0 if on else 30.0
    _fw.glove_config.CLIMB_PERCENT = 40 if on else 60


def motion(ax, ay, az, gx, gy, gz):
    """Accel in g, gyro in rad/s, in glove axes."""
    _hw.mpu.accel, _hw.mpu.gyro = (ax, ay, az), (gx, gy, gz)


def hear(report):
    """A notification from the drone, in hexadecimal."""
    _link.report = unpack_telemetry(binascii.unhexlify(report)) or _link.report


def land():
    _glove.logic.land()


def skip(ms):
    """Time that passed without the page running: old news has to look old."""
    _hw.clock.advance(int(ms * 1000))


def frame(ticks, live, up, down, action):
    """Advance `ticks` periods of 10 ms. Without a live sensor the glove goes silent."""
    _hw.i2c.broken = not live
    for pin, down_now in ((UP_PIN, up), (DOWN_PIN, down), (ACTION_PIN, action)):
        _hw.pins.levels[pin] = 0 if down_now else 1
    for _ in range(ticks):
        _hw.clock.advance(TICK_US)
        _glove.step()
    c = _glove.command
    return json.dumps({
        "ready": _glove.ready,
        "gloveFlying": _glove.logic.flying,
        "sticks": [c.rol, c.pit, c.yaw, c.thr],
        "count": _link.count,
        "packet": binascii.hexlify(_link.packet).decode(),
        "action": _link.action,
        "drone": describe(_glove.drone),
        "alert": bool(_hw.pins.levels.get(ALERT_PIN)),
        "log": _glove.log.saved if _glove.log else None,
    })
