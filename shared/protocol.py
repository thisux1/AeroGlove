"""
Wire formats shared by the glove and the drone. Flash this file to both boards.

Sign convention, everywhere: + is right / forward / clockwise / up, the same as
`drone.DRONE.control()` on the pyDrone.

ESP-NOW frame, 14 bytes, big-endian:
    0  u16  sequence number, wraps at 65536
    2  u16  throttle, roll, pitch, yaw in microseconds (1000..2000, 1500 = neutral)
    10 u16  glove temperature, (degC + 40) * 10
    12 u8   protocol version (high nibble) | action (low nibble)
    13 u8   checksum: XOR of bytes 0..12, seeded with 0xA5

BLE packet, 8 bytes: the stock 01Studio pyController format, so the glove also
flies a pyDrone running the factory example.
    0, roll, pitch, yaw, throttle, button, 0, 0
"""

import struct

VERSION = 1
FRAME_LEN = 14
STOCK_LEN = 8
NEUTRAL_US = 1500

ACTION_NONE = 0
ACTION_TAKEOFF = 1
ACTION_LAND = 2
ACTION_STOP = 3  # cuts the motors immediately, wherever the drone is

_FRAME = ">HHHHHHB"
_STOCK_BUTTON = {ACTION_NONE: 0, ACTION_TAKEOFF: 24, ACTION_LAND: 72, ACTION_STOP: 136}
_STOCK_ACTION = {24: ACTION_TAKEOFF, 72: ACTION_LAND, 136: ACTION_STOP}


class Command:
    """Decoded command: axes in -100..100 plus an action. `seq` is None over BLE."""

    def __init__(self, rol=0, pit=0, yaw=0, thr=0, action=ACTION_NONE, seq=None, temp_c=None):
        self.rol = rol
        self.pit = pit
        self.yaw = yaw
        self.thr = thr
        self.action = action
        self.seq = seq
        self.temp_c = temp_c


def to_us(percent):
    return NEUTRAL_US + 5 * max(-100, min(100, int(percent)))


def from_us(us):
    return max(-100, min(100, int((us - NEUTRAL_US) / 5)))


def _checksum(buf):
    c = 0xA5
    for i in range(FRAME_LEN - 1):
        c ^= buf[i]
    return c


def pack_frame(buf, seq, cmd, temp_c=0.0):
    """Fill the 14-byte bytearray `buf` in place."""
    temp = max(0, min(0xFFFF, int((temp_c + 40) * 10)))
    struct.pack_into(
        _FRAME, buf, 0, seq & 0xFFFF,
        to_us(cmd.thr), to_us(cmd.rol), to_us(cmd.pit), to_us(cmd.yaw),
        temp, VERSION << 4 | cmd.action,
    )
    buf[13] = _checksum(buf)
    return buf


def unpack_frame(buf):
    """Return a Command, or None when the bytes are not a valid AeroGlove frame."""
    if buf is None or len(buf) != FRAME_LEN or buf[13] != _checksum(buf):
        return None
    seq, thr, rol, pit, yaw, temp, flags = struct.unpack_from(_FRAME, buf, 0)
    if flags >> 4 != VERSION or flags & 0x0F > ACTION_STOP:
        return None
    return Command(from_us(rol), from_us(pit), from_us(yaw), from_us(thr),
                   flags & 0x0F, seq, temp / 10 - 40)


def seq_is_newer(seq, last):
    delta = (seq - last) & 0xFFFF
    return 0 < delta < 0x8000


def _stock_axis(value):
    value = max(-100, min(100, int(value)))
    if value == 0:
        return 127
    return 100 + value if value < 0 else 155 + value


def _stock_value(byte):
    if byte <= 100:
        return byte - 100
    return byte - 155 if byte >= 155 else 0


def pack_stock(cmd):
    return bytes((0, _stock_axis(cmd.rol), _stock_axis(cmd.pit), _stock_axis(cmd.yaw),
                  _stock_axis(cmd.thr), _STOCK_BUTTON[cmd.action], 0, 0))


def unpack_stock(buf):
    if buf is None or len(buf) != STOCK_LEN or buf[0] != 0:
        return None
    return Command(_stock_value(buf[1]), _stock_value(buf[2]), _stock_value(buf[3]),
                   _stock_value(buf[4]), _STOCK_ACTION.get(buf[5], ACTION_NONE))
