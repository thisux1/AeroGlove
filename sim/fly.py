"""
Scripted flight in the terminal, on both radio links. No dependencies:

    python sim/fly.py

Also runs on MicroPython; tests/micropython.mjs uses it to check the firmware there.
"""

import sys

if "/" in __file__:
    _root = __file__.rsplit("/", 1)[0] + "/.."
else:
    _root = ".."
for _folder in ("controller", "drone", "shared"):
    sys.path.insert(0, _root + "/" + _folder)

from world import World


def fly(link):
    world = World(link)
    hand, craft = world.hand, world.craft
    failures = []

    def leg(name, seconds, check):
        world.run(seconds)
        ok = check()
        if not ok:
            failures.append(name)
        x, y, z = craft.pos
        print("%5.1f s  %-22s x %+5.2f  y %+5.2f  z %4.2f m  heading %+4d  link %-4s  %s" % (
            world.seconds, name, x, y, z, world.heading, world.receiver.link, "ok" if ok else "FAIL"))

    leg("calibrate", 2, lambda: world.glove.ready)
    world.tap(World.ACTION_PIN)
    leg("take off", 3, lambda: abs(craft.pos[2] - 0.8) < 0.05)
    hand.pitch = 20
    leg("hand forward", 1.5, lambda: craft.pos[0] > 0.4)
    hand.pitch = 0
    hand.roll = -20
    leg("hand left", 1.5, lambda: craft.pos[1] > 0.4)
    hand.roll = 0
    hand.yaw = -60
    leg("wrist clockwise", 1.5, lambda: world.heading > 15)
    world.press(World.UP_PIN)
    leg("climb button", 1, lambda: craft.pos[2] > 1.1)
    world.press(World.UP_PIN, False)
    world.air.loss = 0.3
    leg("30% packet loss", 3, lambda: craft.state == "flying")
    world.cut_link()
    leg("link cut: hover", 0.5, lambda: craft.state == "flying" and world.receiver.link == "hold")
    leg("link cut: landing", 5, lambda: craft.state == "idle" and not craft.crashed)
    world.air.loss = 0
    world.cut_link(False)
    leg("link back: stays down", 3, lambda: craft.state == "idle" and world.receiver.link == "ok")
    return failures


def main():
    failures = []
    for link in ("espnow", "ble"):
        print("\n--- %s ---" % link)
        failures += fly(link)
    print("\nFAILED: " + ", ".join(failures) if failures else "\nall legs ok")
    return not failures


if __name__ == "__main__" and not main():
    sys.exit(1)
