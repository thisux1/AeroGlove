"""
VL53L1X laser distance sensor. Long range mode, 33 ms per reading, never waits for one.

The start-up table and the timing values come from ST's Ultra Lite Driver, as published in
Adafruit_CircuitPython_VL53L1X, Copyright (c) 2021 Carter Nelson for Adafruit Industries,
MIT License (same terms as the LICENSE file of this project).
"""

import struct
import time

_BOOTED = 0x00E5
_MODEL = 0x010F
_CONFIG = 0x002D
_READY = 0x0031
_CLEAR = 0x0086
_MODE = 0x0087
_RESULT = 0x0089  # status here, distance 13 bytes further on
_CLOCK = 0x00DE

# Registers 0x2D to 0x87.
_TABLE = bytes((
    0x00, 0x00, 0x00, 0x01, 0x02, 0x00, 0x02, 0x08, 0x00, 0x08, 0x10, 0x01, 0x01, 0x00, 0x00, 0x00,
    0x00, 0xFF, 0x00, 0x0F, 0x00, 0x00, 0x00, 0x00, 0x00, 0x20, 0x0B, 0x00, 0x00, 0x02, 0x0A, 0x21,
    0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x00, 0xC8, 0x00, 0x00, 0x38, 0xFF, 0x01, 0x00, 0x08, 0x00,
    0x00, 0x01, 0xCC, 0x0F, 0x01, 0xF1, 0x0D, 0x01, 0x68, 0x00, 0x80, 0x08, 0xB8, 0x00, 0x00, 0x00,
    0x00, 0x0F, 0x89, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x0F, 0x0D, 0x0E, 0x0E, 0x00,
    0x00, 0x02, 0xC7, 0xFF, 0x9B, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00))

# Status codes: 9 is a good reading, 8 a target closer than the sensor can measure. The
# first three mean broken hardware; all the rest, that no target answered clearly.
_GOOD = (8, 9)
_BROKEN = (1, 2, 3)

NOTHING = -1  # looked, and saw nothing


class VL53L1X:
    PERIOD_MS = 36

    def __init__(self, i2c, addr=0x29):
        self._i2c = i2c
        self._addr = addr
        self._wait(lambda: self._read(_BOOTED, 1)[0] & 1)
        if self._read(_MODEL, 2) != b"\xea\xcc":
            raise RuntimeError("the device at 0x%02x is not a VL53L1X" % addr)
        self._write(_CONFIG, _TABLE)
        self._write(_MODE, b"\x40")
        self._wait(self._ready)  # the first reading only settles the sensor
        self._write(_CLEAR, b"\x01")
        self._write(_MODE, b"\x00")
        self._write(0x0008, b"\x09")
        self._write(0x000B, b"\x00")
        self._write(0x005E, b"\x00\x60")
        self._write(0x0061, b"\x00\x6e")
        clock = struct.unpack(">H", self._read(_CLOCK, 2))[0] & 0x3FF
        self._write(0x006C, struct.pack(">I", int(clock * self.PERIOD_MS * 1.075)))
        self._write(_MODE, b"\x40")

    def _read(self, register, n):
        return self._i2c.readfrom_mem(self._addr, register, n, addrsize=16)

    def _write(self, register, data):
        self._i2c.writeto_mem(self._addr, register, data, addrsize=16)

    def _ready(self):
        return self._read(_READY, 1)[0] & 1

    def _wait(self, done):
        for _ in range(100):
            if done():
                return
            time.sleep_ms(5)
        raise RuntimeError("the VL53L1X does not answer")

    def read(self):
        """Distance in mm, NOTHING when no target answers, or None when there is no news yet."""
        if not self._ready():
            return None
        result = self._read(_RESULT, 15)
        self._write(_CLEAR, b"\x01")
        status = result[0] & 0x1F
        if status in _BROKEN:
            raise OSError(5)
        return result[13] << 8 | result[14] if status in _GOOD else NOTHING
