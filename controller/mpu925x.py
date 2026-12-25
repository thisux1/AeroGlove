"""
Minimal MPU-9250 / MPU-9255 / MPU-6500 I2C driver: accelerometer in g, gyro in rad/s.
The magnetometer is not used. Address is 0x68, or 0x69 with AD0 high.
"""

from math import pi
import struct
import time

_SMPLRT_DIV = 0x19
_CONFIG = 0x1A
_GYRO_CONFIG = 0x1B
_ACCEL_CONFIG = 0x1C
_ACCEL_CONFIG2 = 0x1D
_ACCEL_XOUT_H = 0x3B
_PWR_MGMT_1 = 0x6B
_WHO_AM_I = 0x75

# Many boards sold as GY-91 carry an MPU-6500, which works the same here.
_KNOWN_IDS = {0x70: "MPU-6500", 0x71: "MPU-9250", 0x73: "MPU-9255"}


class MPU925x:
    def __init__(self, i2c, ad0_high=False, accel_g=4, gyro_dps=2000):
        self.i2c = i2c
        self.addr = 0x69 if ad0_high else 0x68
        self._buf = bytearray(14)

        chip_id = i2c.readfrom_mem(self.addr, _WHO_AM_I, 1)[0]
        if chip_id not in _KNOWN_IDS:
            raise RuntimeError("unexpected IMU id 0x%02x at 0x%02x" % (chip_id, self.addr))
        self.name = _KNOWN_IDS[chip_id]
        self._accel_range = accel_g
        self._gyro_range = gyro_dps
        self.configure()

    def configure(self):
        """Also restores the sensor after a power glitch, which leaves it asleep."""
        self._write(_PWR_MGMT_1, 0x01)  # wake up, clock from the gyro PLL
        time.sleep_ms(50)
        self.set_accel_range(self._accel_range)
        self.set_gyro_range(self._gyro_range)
        # ~41-45 Hz low-pass: above hand motion, below the Nyquist limit of a 100 Hz loop.
        self._write(_CONFIG, 0x03)
        self._write(_ACCEL_CONFIG2, 0x03)
        self._write(_SMPLRT_DIV, 0x00)

    def _write(self, reg, val):
        self.i2c.writeto_mem(self.addr, reg, bytes((val,)))

    def set_accel_range(self, g):
        self._accel_range = g
        bits = {2: 0, 4: 1, 8: 2, 16: 3}[g]
        self._write(_ACCEL_CONFIG, bits << 3)
        self._g_per_lsb = g / 32768

    def set_gyro_range(self, dps):
        self._gyro_range = dps
        bits = {250: 0, 500: 1, 1000: 2, 2000: 3}[dps]
        self._write(_GYRO_CONFIG, bits << 3)
        self._rads_per_lsb = dps / 32768 * pi / 180

    def read(self):
        """Return (ax, ay, az, gx, gy, gz) from one burst, so all axes share a timestamp."""
        self.i2c.readfrom_mem_into(self.addr, _ACCEL_XOUT_H, self._buf)
        ax, ay, az, _, gx, gy, gz = struct.unpack(">hhhhhhh", self._buf)
        if not (ax or ay or az):
            # Checked on the raw data: later stages subtract offsets and would hide it.
            raise OSError("IMU asleep")
        a = self._g_per_lsb
        w = self._rads_per_lsb
        return ax * a, ay * a, az * a, gx * w, gy * w, gz * w
