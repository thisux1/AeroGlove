"""
Bench check for the drone's battery, height and obstacle brake. The motors stay off. Run it
from the computer:

    mpremote run drone/drone_monitor.py

Lift the drone: the height must follow. With OBSTACLE_BRAKE on, bring a hand towards the
nose: the distance must go down, and the forward stick it allows with it.
"""

import time

from receiver import make_brake


def main():
    import drone
    import drone_config as cfg

    brake = make_brake()
    craft = drone.DRONE(flightmode=cfg.FLIGHT_MODE)
    while True:
        for _ in range(20):
            states = craft.read_states()
            if brake:
                brake.update(states[1] / 100, states[8])
            time.sleep_ms(10)
        line = "battery %.2f V | height %4d cm | roll %+4d pitch %+4d heading %+4d" % (
            states[7] / 100, states[8], states[0] / 100, states[1] / 100, states[2] / 100)
        if brake:
            ahead = "silent" if brake.fault else "nothing" if brake.range_cm is None else "%d cm" % brake.range_cm
            line += " | ahead %s, forward stick up to %d%%" % (ahead, brake.limit(100))
        print(line)


if __name__ == "__main__":
    main()
