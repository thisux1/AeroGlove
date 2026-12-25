"""
Six-position accelerometer calibration. Run it from the computer, once per sensor:

    mpremote run controller/accel_calibrate.py

Rest the module on each of its six faces, in any order, about two seconds each. The
faces are detected automatically. The result is saved on the board as accel_cal.json
and loaded at every boot.
"""

import json
import time

MAX_SPREAD_G = 0.06


def face_of(mean):
    """Which axis points up or down, as "+x" or "-z". None when the module is tilted."""
    axis = max(range(3), key=lambda i: abs(mean[i]))
    others = [abs(mean[i]) for i in range(3) if i != axis]
    if abs(mean[axis]) < 0.6 or max(others) > 0.35:
        return None
    return ("+" if mean[axis] > 0 else "-") + "xyz"[axis]


def solve(faces):
    """(offset, scale) per axis from {face: averaged reading in g}."""
    offset, scale = [], []
    for i, axis in enumerate("xyz"):
        high, low = faces["+" + axis][i], faces["-" + axis][i]
        offset.append((high + low) / 2)
        scale.append(2 / (high - low))
    return offset, scale


def still_average(mpu, samples=150):
    """Averaged reading, or None if the module moved meanwhile."""
    total, low, high = [0.0] * 3, [9.0] * 3, [-9.0] * 3
    for _ in range(samples):
        reading = mpu.read()
        for i in range(3):
            total[i] += reading[i] / samples
            low[i] = min(low[i], reading[i])
            high[i] = max(high[i], reading[i])
            if high[i] - low[i] > MAX_SPREAD_G:
                return None
        time.sleep_ms(8)
    return total


def main():
    from machine import I2C, Pin
    import glove_config as cfg
    from gy91 import ACCEL_CAL_FILE
    from mpu925x import MPU925x

    mpu = MPU925x(I2C(0, sda=Pin(cfg.SDA_PIN), scl=Pin(cfg.SCL_PIN), freq=400000))
    faces = {}
    print("rest the module on each of its six faces")
    while len(faces) < 6:
        mean = still_average(mpu)
        face = mean and face_of(mean)
        if face and face not in faces:
            faces[face] = mean
            print("%d/6  %s up  x %+.3f  y %+.3f  z %+.3f g" % ((len(faces), face) + tuple(mean)))
        else:
            time.sleep_ms(50)
    offset, scale = solve(faces)
    with open(ACCEL_CAL_FILE, "w") as f:
        json.dump({"offset": offset, "scale": scale}, f)
    print("saved", ACCEL_CAL_FILE, "offset", offset, "scale", scale)


if __name__ == "__main__":
    main()
