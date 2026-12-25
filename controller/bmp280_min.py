"""
Very small BMP280 / BME280 reader: temperature in degC, pressure in Pa.
Address is 0x76, or 0x77 with SDO high. Compensation follows the Bosch datasheet, 3.11.3.
"""

import struct
import time

_CALIBRATION = 0x88
_CHIP_ID = 0xD0
_CTRL_MEAS = 0xF4
_CONFIG = 0xF5
_PRESS_MSB = 0xF7


class BMP280:
    def __init__(self, i2c, addr=0x76):
        self.i2c = i2c
        self.addr = addr
        chip_id = i2c.readfrom_mem(addr, _CHIP_ID, 1)[0]
        if chip_id not in (0x58, 0x60):
            raise RuntimeError("unexpected barometer id 0x%02x at 0x%02x" % (chip_id, addr))

        (self.dig_T1, self.dig_T2, self.dig_T3,
         self.dig_P1, self.dig_P2, self.dig_P3, self.dig_P4, self.dig_P5,
         self.dig_P6, self.dig_P7, self.dig_P8, self.dig_P9) = struct.unpack(
            "<HhhHhhhhhhhh", i2c.readfrom_mem(addr, _CALIBRATION, 24))

        # Writes to CONFIG may be ignored once the chip is in normal mode, so it goes first.
        i2c.writeto_mem(addr, _CONFIG, b"\x00")
        i2c.writeto_mem(addr, _CTRL_MEAS, b"\x27")  # oversampling x1, normal mode
        time.sleep_ms(10)

    def _read_raw(self):
        d = self.i2c.readfrom_mem(self.addr, _PRESS_MSB, 6)
        adc_p = d[0] << 12 | d[1] << 4 | d[2] >> 4
        adc_t = d[3] << 12 | d[4] << 4 | d[5] >> 4
        return adc_t, adc_p

    def read(self):
        adc_t, adc_p = self._read_raw()

        var1 = (((adc_t >> 3) - (self.dig_T1 << 1)) * self.dig_T2) >> 11
        dt = (adc_t >> 4) - self.dig_T1
        var2 = (((dt * dt) >> 12) * self.dig_T3) >> 14
        t_fine = var1 + var2
        temp_c = ((t_fine * 5 + 128) >> 8) / 100

        var1 = t_fine - 128000
        var2 = var1 * var1 * self.dig_P6
        var2 += (var1 * self.dig_P5) << 17
        var2 += self.dig_P4 << 35
        var1 = ((var1 * var1 * self.dig_P3) >> 8) + ((var1 * self.dig_P2) << 12)
        var1 = (((1 << 47) + var1) * self.dig_P1) >> 33
        if var1 == 0:
            return temp_c, 0.0
        p = 1048576 - adc_p
        p = (((p << 31) - var2) * 3125) // var1
        var1 = (self.dig_P9 * (p >> 13) * (p >> 13)) >> 25
        var2 = (self.dig_P8 * p) >> 19
        return temp_c, (((p + var1 + var2) >> 8) + (self.dig_P7 << 4)) / 256
