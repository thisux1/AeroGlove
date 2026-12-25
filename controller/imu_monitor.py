"""
Bench check for the sensor and MOUNT. Run it from the computer:

    mpremote run controller/imu_monitor.py

Tilt the hand forward: pitch must go positive. Tilt it right: roll must go positive.
Turn the wrist clockwise: yaw rate must go positive. If not, fix MOUNT.
"""

import time

import glove_config as cfg
from glove import Glove


class NoLink:
    period_ms = 10

    def send(self, cmd, temp_c):
        pass

    def receive(self):
        return None

    def linked(self):
        return False


def main():
    from machine import I2C, Pin
    from gy91 import GY91

    i2c = I2C(0, sda=Pin(cfg.SDA_PIN), scl=Pin(cfg.SCL_PIN), freq=400000)
    print("I2C devices:", [hex(a) for a in i2c.scan()])
    sensor = GY91(i2c, cfg.MOUNT)
    print("IMU:", sensor.mpu.name, "| barometer:", "yes" if sensor.bmp else "no")
    glove = Glove(sensor, NoLink())
    while True:
        for _ in range(20):
            glove.step()
            time.sleep_ms(8)
        print(glove.status())


if __name__ == "__main__":
    main()
