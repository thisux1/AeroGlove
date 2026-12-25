"""GY-91 module: an MPU-925x and a BMP280 on the same I2C bus."""

import json

from mpu925x import MPU925x
from bmp280_min import BMP280

ACCEL_CAL_FILE = "accel_cal.json"  # written by accel_calibrate.py


def load_accel_cal():
    """(offset in g, scale) per sensor axis, or the identity without a calibration file."""
    try:
        with open(ACCEL_CAL_FILE) as f:
            cal = json.load(f)
        return tuple(cal["offset"]), tuple(cal["scale"])
    except (OSError, ValueError, KeyError):
        return (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)


def _parse_mount(mount):
    """("-y", "+x", "+z") -> ((1, -1), (0, 1), (2, 1)): source index and sign per body axis."""
    axes = tuple(("xyz".index(name[1]), -1 if name[0] == "-" else 1) for name in mount)
    m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
    for row, (index, sign) in enumerate(axes):
        m[row][index] = sign
    det = (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
           - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
           + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
    # A mirrored mount would make the gyro and the accelerometer disagree forever.
    if det != 1:
        raise ValueError("MOUNT %r is not a rotation" % (mount,))
    return axes


class GY91:
    def __init__(self, i2c, mount=("+x", "+y", "+z"), ad0_high=False, bmp_addr=0x76):
        self._axes = _parse_mount(mount)
        self._offset, self._scale = load_accel_cal()
        self.mpu = MPU925x(i2c, ad0_high)
        try:
            self.bmp = BMP280(i2c, bmp_addr)
        except (OSError, RuntimeError) as e:
            print("barometer not available:", e)  # only used for telemetry
            self.bmp = None

    def read_imu(self):
        """(ax, ay, az) in g and (gx, gy, gz) in rad/s; x = fingers, y = left, z = up."""
        raw = self.mpu.read()
        off = self._offset
        scale = self._scale
        (i, si), (j, sj), (k, sk) = self._axes
        return ((raw[i] - off[i]) * scale[i] * si,
                (raw[j] - off[j]) * scale[j] * sj,
                (raw[k] - off[k]) * scale[k] * sk,
                raw[3 + i] * si, raw[3 + j] * sj, raw[3 + k] * sk)

    def read_baro(self):
        """(temperature in degC, pressure in Pa), or None without a barometer."""
        return self.bmp.read() if self.bmp else None
