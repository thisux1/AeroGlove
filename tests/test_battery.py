import json
import unittest

import context  # noqa: F401
import browser
import protocol as p
import quad
from gestures import alert_on
from test_flight import LINKS, FlightCase
from world import World


class BatteryCase(FlightCase):
    def volts(self, world, volts):
        """Pin the voltage the pyDrone reports, whatever the simulated cell is doing."""
        world.craft.volts = lambda: volts


class LowBattery(BatteryCase):
    def test_warns_the_glove_then_lands(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                self.volts(world, 3.25)
                world.run(4)
                self.assertEqual(world.glove.drone.flags, p.FLAG_AIRBORNE | p.FLAG_BATTERY_LOW)
                self.assertEqual(world.craft.state, "flying")
                self.volts(world, 3.05)
                world.run(4)
                self.assertTrue(world.glove.drone.flags & p.FLAG_BATTERY_EMPTY)
                world.run(4)
                self.assertEqual((world.craft.state, world.craft.crashed), ("idle", False))

    def test_a_short_dip_is_not_an_empty_battery(self):
        world = self.hovering()
        for _ in range(5):
            self.volts(world, 2.9)
            world.run(1.5)
            self.volts(world, 3.6)
            world.run(0.5)
        self.assertEqual(world.craft.calls, ["take_off"])
        self.assertEqual(world.glove.drone.flags, p.FLAG_AIRBORNE)

    def test_does_not_take_off_again_when_the_voltage_recovers_at_rest(self):
        world = self.hovering()
        self.volts(world, 3.05)
        world.run(9)
        self.volts(world, 3.6)
        world.run(5)
        world.tap(World.ACTION_PIN)  # the glove still believes it is flying
        world.run(1)
        world.tap(World.ACTION_PIN)
        world.run(2)
        self.assertEqual(world.craft.calls.count("take_off"), 1)
        self.assertEqual(world.craft.state, "idle")

    def test_the_pilot_cannot_climb_out_of_the_landing(self):
        world = self.hovering()
        world.press(World.UP_PIN)
        world.run(2)
        self.volts(world, 3.05)
        world.run(3.2)
        self.assertEqual(world.craft.state, "landing")
        self.assertEqual(world.receiver.sticks[3], 0)
        world.hand.roll = 20  # but steering away from the furniture still works
        world.run(0.5)
        self.assertGreater(world.receiver.sticks[0], 40)

    def test_emergency_stop_still_works_while_landing(self):
        world = self.hovering()
        world.press(World.UP_PIN)
        world.run(2)
        world.press(World.UP_PIN, False)
        self.volts(world, 3.05)
        world.run(3.2)
        world.press(World.ACTION_PIN)
        world.run(1.2)
        self.assertEqual(world.craft.calls[-1], "stop")

    def test_a_landing_by_the_pilot_is_not_blamed_on_the_battery(self):
        world = self.hovering()
        world.press(World.UP_PIN)
        world.run(4)
        world.press(World.UP_PIN, False)
        self.volts(world, 3.25)  # low, but not empty, for as long as the motors pull
        world.run(3)
        world.tap(World.ACTION_PIN)
        while world.craft.state == "landing":
            self.assertFalse(world.receiver.battery.empty)
            world.run(0.1)
        self.assertEqual(world.craft.state, "idle")
        self.assertGreater(world.seconds, 12)

    def test_refuses_to_take_off_with_a_flat_battery(self):
        world = World()
        self.volts(world, 3.25)  # at rest, with nothing pulling it down
        world.run(4)
        world.tap(World.ACTION_PIN)
        world.run(1)
        self.assertEqual(world.craft.calls, [])
        self.assertTrue(world.glove.drone.flags & p.FLAG_BATTERY_EMPTY)

    def test_an_impossible_reading_is_no_reading(self):
        # Without a battery the board runs from USB and this input floats.
        for volts in (0.0, 1.8, 5.2):
            with self.subTest(volts=volts):
                world = self.hovering()
                self.volts(world, volts)
                world.run(5)
                self.assertEqual(world.craft.state, "flying")
                self.assertEqual(world.glove.drone.flags, p.FLAG_AIRBORNE)

    def test_a_whole_charge_ends_on_the_floor_in_one_piece(self):
        world = self.hovering()
        world.craft.charge = 0.12
        world.press(World.UP_PIN)
        world.run(3)
        world.press(World.UP_PIN, False)
        world.run(60)
        self.assertEqual((world.craft.state, world.craft.crashed), ("idle", False))
        self.assertGreater(world.craft.charge, 0)

    def test_without_the_check_the_simulated_drone_falls(self):
        world = self.hovering()
        world.fw.drone_config.BATTERY_LAND_V = 0
        world.press(World.UP_PIN)
        world.run(3)
        world.craft.charge = 0.005
        world.run(20)
        self.assertTrue(world.craft.crashed)


class Page(unittest.TestCase):
    """What the simulator shows, through the same bridge."""

    def frame(self, seconds=0.0, action=False):
        return json.loads(browser.frame(max(1, round(seconds * 100)), 0, 0, 0, False, False, action))

    def test_draining_warns_first_and_lands_later(self):
        browser.start("espnow")
        self.frame(2)
        browser.drain()
        self.frame(0.1, action=True)
        warned = self.frame(15)
        self.assertEqual((warned["state"], warned["drone"]["low"], warned["drone"]["empty"]), ("flying", True, False))
        landed = self.frame(40)
        self.assertEqual((landed["state"], landed["crashed"], landed["drone"]["empty"]), ("idle", False, True))


class Alert(unittest.TestCase):
    def pulses(self, flags, volts=3.8, height=80):
        states = (0, 0, 0, 0, 0, 0, 50, round(volts * 100), height)
        drone = p.unpack_telemetry(p.pack_telemetry(states, flags or 0)[:18 if flags is None else 20])
        on = [alert_on(drone, ms) for ms in range(0, 2000, 10)]
        return sum(b and not a for a, b in zip([False] + on, on))

    def test_the_worse_the_faster(self):
        self.assertEqual(self.pulses(p.FLAG_AIRBORNE), 0)
        low = self.pulses(p.FLAG_AIRBORNE | p.FLAG_BATTERY_LOW)
        empty = self.pulses(p.FLAG_BATTERY_EMPTY)
        self.assertEqual(low, 2)
        self.assertGreater(empty, 3 * low)

    def test_calms_down_on_the_ground(self):
        self.assertEqual(self.pulses(p.FLAG_BATTERY_EMPTY, height=3), 2)

    def test_factory_drone_is_judged_by_its_voltage(self):
        self.assertEqual(self.pulses(None, volts=3.8), 0)
        self.assertEqual(self.pulses(None, volts=3.05), 2)
        self.assertEqual(self.pulses(None, volts=0), 0)

    def test_silence_when_nothing_is_heard(self):
        self.assertFalse(any(alert_on(None, ms) for ms in range(0, 2000, 10)))

    def test_output_pin_follows_it(self):
        world = World(ALERT_PIN=7)
        world.craft.volts = lambda: 3.05
        levels = set()
        for _ in range(60):
            world.run(0.1)
            levels.add(world.hw.pins.levels.get(7))
        self.assertEqual(levels, {0, 1})


class Cell(unittest.TestCase):
    def test_voltage_sags_under_load_and_recovers(self):
        craft = quad.DRONE()
        rest = craft.volts()
        craft.take_off()
        craft.advance(1000000)
        self.assertLess(craft.volts(), rest - 0.15)
        craft.stop()
        craft.advance(1000000)
        self.assertGreater(craft.volts(), rest - 0.05)


if __name__ == "__main__":
    unittest.main()
