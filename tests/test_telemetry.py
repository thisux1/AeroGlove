import unittest

import context  # noqa: F401
import protocol as p
from test_flight import LINKS, FlightCase
from world import World

STATES = (150, -2030, 17999, 1000, -570, 0, 50, 387, 82)


def factory_decode(v):
    """Copied from 01Studio's examples/Bluetooth_Control/pyController/ble_simple_central.py."""
    state_buf = [None] * 9
    for i in range(9):
        state_buf[i] = v[i * 2] * 256 + v[i * 2 + 1] - 32768
    return state_buf


class Format(unittest.TestCase):
    def test_factory_remote_still_reads_it(self):
        self.assertEqual(tuple(factory_decode(p.pack_telemetry(STATES, 0))), STATES)

    def test_fits_one_ble_notification(self):
        self.assertEqual(len(p.pack_telemetry(STATES, 0)), 20)

    def test_round_trip(self):
        t = p.unpack_telemetry(p.pack_telemetry(STATES, p.FLAG_AIRBORNE | p.FLAG_BRAKING, 124))
        self.assertEqual((t.roll, t.pitch, t.battery_v, t.height_cm, t.range_cm), (1.5, -20.3, 3.87, 82, 124))
        self.assertTrue(t.airborne)
        self.assertEqual(t.flags, p.FLAG_AIRBORNE | p.FLAG_BRAKING)

    def test_nothing_in_sight_is_not_a_distance(self):
        self.assertIsNone(p.unpack_telemetry(p.pack_telemetry(STATES, 0, None)).range_cm)
        self.assertEqual(p.unpack_telemetry(p.pack_telemetry(STATES, 0, 9000)).range_cm, 508)

    def test_factory_drone_is_recognised_by_what_it_lacks(self):
        t = p.unpack_telemetry(p.pack_telemetry(STATES, p.FLAG_AIRBORNE)[:18])
        self.assertEqual((t.battery_v, t.flags, t.airborne), (3.87, None, None))

    def test_foreign_and_damaged_packets_are_refused(self):
        for bad in (None, b"", b"abc", bytes(20), bytes(22), bytes(19)):
            self.assertIsNone(p.unpack_telemetry(bad))
            self.assertIsNone(p.unpack_telemetry_frame(bad))
        good = p.pack_telemetry_frame(p.pack_telemetry(STATES, 1))
        self.assertEqual(p.unpack_telemetry_frame(good).battery_v, 3.87)
        for i in range(len(good)):
            broken = bytearray(good)
            broken[i] ^= 4
            self.assertIsNone(p.unpack_telemetry_frame(bytes(broken)))
        self.assertIsNone(p.unpack_frame(good))


class BackChannel(FlightCase):
    def test_glove_hears_the_drone(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                self.assertTrue(world.glove.drone.airborne)
                self.assertAlmostEqual(world.glove.drone.height_cm, 80, delta=5)
                self.assertGreater(world.glove.drone.battery_v, 3.5)

    def test_old_news_is_forgotten(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                world.cut_link()
                world.run(2)
                self.assertIsNone(world.glove.drone)

    def test_only_the_paired_drone_is_heard(self):
        world = World()
        world.run(2)
        fake = p.pack_telemetry_frame(p.pack_telemetry(STATES, p.FLAG_AIRBORNE))
        world.air.radios[1]._receive(b"\x02other", fake)
        world.run(0.1)
        self.assertFalse(world.glove.drone.airborne)

    def test_a_radio_error_on_the_way_back_does_not_end_the_program(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)

                def fail(*args):
                    raise OSError(12)

                if link == "espnow":
                    world._rx._now.send = fail
                else:
                    world._rx._ble.gatts_notify = fail
                world.run(1)
                self.assertEqual(world.craft.state, "flying")

    def test_a_restarted_glove_lands_with_the_first_tap(self):
        world = self.hovering()
        world.glove.logic = world.fw.glove.ActionLogic()  # it no longer knows the drone is up
        world.run(0.5)
        world.tap(World.ACTION_PIN)
        self.assertEqual(world.craft.state, "landing")

    def test_a_landing_tap_never_becomes_a_take_off(self):
        # Whatever the drone claims, news from it may only turn a take-off into a landing.
        world = self.hovering()
        world.receiver.airborne = False
        world.run(1)
        world.tap(World.ACTION_PIN)
        world.run(0.5)
        self.assertEqual(world.craft.calls, ["take_off", "landing"])

    def test_news_from_before_the_landing_does_not_undo_it(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                before = world.glove.drone
                self.assertTrue(before.airborne)
                world.glove.link.receive = lambda before=before: before  # a slow radio
                world.tap(World.ACTION_PIN)
                world.run(0.5)
                del world.glove.link.receive
                world.run(5)
                world.tap(World.ACTION_PIN)
                world.run(2)
                self.assertEqual(world.craft.calls, ["take_off", "landing", "take_off"])


if __name__ == "__main__":
    unittest.main()
