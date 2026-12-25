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

Telemetry, drone to glove, 20 bytes: the 18 bytes of the stock example, which its remote
still reads, plus two of ours. A drone with the factory program sends only the first 18.
    0  9 x u16  read_states() + 32768: roll, pitch, yaw (0.01 deg), four sticks,
                battery (10 mV), height (cm)
    18 u8       0xA0 | FLAG_...
    19 u8       distance ahead in units of 2 cm, 0 = nothing in sight
Over ESP-NOW two more follow: protocol version << 4 | 15, and the XOR checksum.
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

TELEMETRY_LEN = 20
FLAG_AIRBORNE = 1
FLAG_BATTERY_LOW = 2
FLAG_BATTERY_EMPTY = 4  # landing because of it, or refusing to take off
FLAG_BRAKING = 8
FLAG_RANGER_FAULT = 16

_TELEMETRY_MARK = 0xA0
_TELEMETRY_KIND = VERSION << 4 | 15
_STATES = ">HHHHHHHHH"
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


class Telemetry:
    """What the drone says about itself. `flags` is None when it runs the factory program."""

    def __init__(self, states, flags=None, range_cm=None):
        self.roll, self.pitch, self.yaw = [angle / 100 for angle in states[:3]]
        self.battery_v = states[7] / 100
        self.height_cm = states[8]
        self.flags = flags
        self.range_cm = range_cm

    @property
    def airborne(self):
        return None if self.flags is None else bool(self.flags & FLAG_AIRBORNE)


def to_us(percent):
    return NEUTRAL_US + 5 * max(-100, min(100, int(percent)))


def from_us(us):
    return max(-100, min(100, int((us - NEUTRAL_US) / 5)))


def _checksum(buf, length):
    c = 0xA5
    for i in range(length):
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
    buf[13] = _checksum(buf, 13)
    return buf


def unpack_frame(buf):
    """Return a Command, or None when the bytes are not a valid AeroGlove frame."""
    if buf is None or len(buf) != FRAME_LEN or buf[13] != _checksum(buf, 13):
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


def pack_telemetry(states, flags, range_cm=None):
    distance = 0 if range_cm is None else max(1, min(254, int(range_cm / 2)))
    words = [max(0, min(0xFFFF, int(value) + 32768)) for value in states]
    return struct.pack(_STATES, *words) + bytes((_TELEMETRY_MARK | flags, distance))


def unpack_telemetry(buf):
    if buf is None or len(buf) not in (TELEMETRY_LEN, TELEMETRY_LEN - 2):
        return None
    states = [word - 32768 for word in struct.unpack_from(_STATES, buf, 0)]
    if len(buf) < TELEMETRY_LEN:
        return Telemetry(states)
    if buf[18] & 0xE0 != _TELEMETRY_MARK:
        return None
    return Telemetry(states, buf[18] & 0x1F, 2 * buf[19] or None)


def pack_telemetry_frame(telemetry):
    """ESP-NOW has no connection to tell friend from foe, so there it is wrapped once more."""
    frame = telemetry + bytes((_TELEMETRY_KIND,))
    return frame + bytes((_checksum(frame, len(frame)),))


def unpack_telemetry_frame(buf):
    end = TELEMETRY_LEN + 1
    if buf is None or len(buf) != end + 1 or buf[20] != _TELEMETRY_KIND or buf[end] != _checksum(buf, end):
        return None
    return unpack_telemetry(buf[:TELEMETRY_LEN])
