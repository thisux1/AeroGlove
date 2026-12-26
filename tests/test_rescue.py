"""The game in the city puts a crashed drone back in the air. The boards must agree with it."""

import unittest

import context  # noqa: F401
from test_flight import FlightCase
from world import World


class Rescue(FlightCase):
    def crash(self, **settings):
        world = self.hovering(**settings)
        world.craft.crashed, world.craft.state = True, "idle"
        return world

    def assertHovering(self, world, at, heading):
        self.assertEqual((world.craft.state, world.craft.crashed), ("flying", False))
        for value, wanted in zip(world.craft.pos, at):
            self.assertAlmostEqual(value, wanted, delta=0.1)
        self.assertAlmostEqual(world.heading, heading, delta=3)

    def test_hovers_where_it_is_put(self):
        for settings in ({"flight_mode": 1}, {"flight_mode": 1, "brake": True}):
            with self.subTest(**settings):
                world = self.crash(**settings)
                world.run(1)
                world.revive((1, 0.5, 1.5), 0.5)
                world.run(3)
                self.assertHovering(world, (1, 0.5, 1.5), -28.6)

    def test_the_hand_flies_it_again(self):
        world = self.crash(flight_mode=1)
        world.revive((0, 0, 1), 0)
        world.hand.pitch = 20
        world.run(1.5)
        self.assertGreater(world.craft.pos[0], 0.4)

    def test_whatever_was_pressed_or_shaken_meanwhile(self):
        for at in (0.1, 0.9, 1.4):
            for what in ("flick", "tap", "hold"):
                with self.subTest(what=what, at=at):
                    world = self.crash(flight_mode=1)
                    world.run(at)
                    if what == "flick":
                        world.hand.flick()
                    else:
                        world.press(World.ACTION_PIN)
                    world.run(0.1)
                    if what == "tap":
                        world.press(World.ACTION_PIN, False)
                    world.run(1.5 - at)
                    world.revive((0, 0, 1), 0)
                    world.run(0.3)
                    world.press(World.ACTION_PIN, False)
                    world.run(3)
                    self.assertHovering(world, (0, 0, 1), 0)
                    world.tap(World.ACTION_PIN)
                    world.run(4)
                    self.assertEqual((world.craft.state, world.craft.crashed), ("idle", False))

    def test_a_new_battery_in_flight_clears_the_warning(self):
        world = self.hovering()
        world.craft.charge = 0.1
        world.run(10)
        self.assertTrue(world.receiver.battery.low)
        world.change_battery()
        world.run(5)
        self.assertFalse(world.receiver.battery.low or world.receiver.battery.empty)
        self.assertEqual(world.craft.state, "flying")


if __name__ == "__main__":
    unittest.main()
