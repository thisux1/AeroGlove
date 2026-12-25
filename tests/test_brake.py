import unittest
from math import cos, pi, sin

import context  # noqa: F401
import protocol as p
import quad
import room
from test_flight import LINKS, FlightCase
from world import World

WALL = room.FRONT


class BrakeCase(FlightCase):
    def braked(self, link="espnow", **settings):
        return self.hovering(link, flight_mode=1, brake=True, **settings)

    def gap(self, world):
        return WALL - world.craft.pos[0]


class Braking(BrakeCase):
    def test_without_it_full_speed_ends_in_the_wall(self):
        world = self.hovering(flight_mode=1)
        world.hand.pitch = 30
        world.run(9)
        self.assertTrue(world.craft.crashed)

    def test_stops_short_of_the_wall(self):
        for link in LINKS:
            for height in (0, 1.2):
                with self.subTest(link=link, climb_s=height):
                    world = self.braked(link)
                    world.press(World.UP_PIN)
                    world.run(height)
                    world.press(World.UP_PIN, False)
                    world.hand.pitch = 30
                    nearest = 9
                    for _ in range(120):
                        world.run(0.1)
                        nearest = min(nearest, self.gap(world))
                    self.assertFalse(world.craft.crashed)
                    self.assertGreater(nearest, 0.4)
                    self.assertLess(self.gap(world), 1.3)  # it did get there
                    self.assertTrue(world.glove.drone.flags & p.FLAG_BRAKING)

    def test_stops_even_when_the_glove_dies_on_the_way(self):
        world = self.braked()
        world.hand.pitch = 30
        while self.gap(world) > 2.2:
            world.run(0.05)
        world.cut_link()
        nearest = 9
        for _ in range(60):
            world.run(0.1)
            nearest = min(nearest, self.gap(world))
        self.assertGreater(nearest, 0.4)
        self.assertEqual((world.craft.state, world.craft.crashed), ("idle", False))

    def test_acts_between_two_packets(self):
        world = self.braked()
        world.hand.pitch = 30
        world.run(0.6)
        self.assertGreater(world.receiver.sticks[1], 95)
        world.glove_on = False
        world.hw.tof.see = lambda: 0.5
        world.run(0.12)
        self.assertEqual(world.receiver.link, "ok")
        self.assertLessEqual(world.receiver.sticks[1], 0)

    def test_leaves_the_other_directions_alone(self):
        world = self.braked()
        world.hand.pitch = 30
        world.run(10)
        world.hand.pitch = 0
        world.hand.roll = 25
        world.run(1)
        self.assertGreater(world.receiver.sticks[0], 60)
        world.hand.roll = 0
        world.hand.pitch = -25
        world.run(1.5)
        self.assertGreater(self.gap(world), 1.2)

    def test_an_open_room_flies_exactly_as_before(self):
        tracks = []
        for brake in (False, True):
            world = self.hovering(flight_mode=1, brake=brake)
            world.hand.pitch = 20
            world.run(1)
            tracks.append(world.craft.pos[0])
        self.assertAlmostEqual(tracks[0], tracks[1], delta=0.02)

    def test_the_floor_is_not_an_obstacle_but_slows_it_down(self):
        world = self.braked()
        world.press(World.DOWN_PIN)
        world.run(0.8)
        world.press(World.DOWN_PIN, False)
        world.hand.pitch = 30
        sticks, flags = [], 0
        for _ in range(20):
            world.run(0.1)
            sticks.append(world.receiver.sticks[1])
            flags |= world.glove.drone.flags
        self.assertLess(world.craft.pos[2], 0.65)
        self.assertGreater(world.craft.vel[0], 1)
        self.assertFalse(flags & p.FLAG_BRAKING)
        self.assertTrue(flags & p.FLAG_BRAKE_BLIND)
        self.assertLess(min(sticks), 80)

    def test_stops_drones_that_lean_and_glide_otherwise(self):
        # Nobody has measured a pyDrone, so the settings it ships with have to stand a lot.
        self.addCleanup(setattr, quad, "MAX_TILT", quad.MAX_TILT)
        self.addCleanup(setattr, quad, "DRAG", quad.DRAG)
        for degrees, drag in ((12, 0.5), (20, 0.5), (30, 0.5), (30, 0.9), (12, 1.8), (30, 1.8)):
            for climb in (0, 1.2):
                with self.subTest(degrees=degrees, drag=drag, climb=climb):
                    quad.MAX_TILT, quad.DRAG = degrees * pi / 180, drag
                    world = self.braked()
                    world.fw.drone_config.BRAKE_COAST_S = 2.0
                    world.press(World.UP_PIN)
                    world.run(climb)
                    world.press(World.UP_PIN, False)
                    world.hand.pitch = 30
                    world.run(12)
                    self.assertFalse(world.craft.crashed)
                    self.assertGreater(self.gap(world), 0.4)
                    self.assertLess(self.gap(world), 2)

    def test_a_barometer_that_drifted_does_not_blind_it(self):
        for offset in (-90, -60, -45, -30, 40):
            with self.subTest(offset=offset):
                world = self.braked()
                read_states = world.craft.read_states
                world.craft.read_states = lambda read=read_states, offset=offset: read()[:8] + (read()[8] + offset,)
                world.hand.pitch = 30
                world.run(14)
                self.assertFalse(world.craft.crashed)
                self.assertGreater(self.gap(world), 0.4)

    def test_does_not_retreat_from_something_that_comes_closer(self):
        world = self.braked()
        world.hw.tof.see = lambda: 0.3
        world.run(3)
        self.assertGreater(world.receiver.sticks[1], -1)
        self.assertLess(abs(world.craft.pos[0]), 0.3)


class Sensor(BrakeCase):
    def test_a_lost_sensor_slows_the_drone_and_tells_the_pilot(self):
        for failure in ("wire", "silent"):
            with self.subTest(failure=failure):
                world = self.braked()
                if failure == "wire":
                    world.hw.nose.broken = True
                else:
                    world.hw.tof.dead = True
                world.hand.pitch = 30
                world.run(1)
                self.assertEqual(world.receiver.sticks[1], 30)
                self.assertTrue(world.glove.drone.flags & p.FLAG_BRAKE_BLIND)
                self.assertEqual(world.craft.state, "flying")

    def test_seeing_nothing_is_not_a_fault(self):
        world = self.braked()
        world.hw.tof.see = lambda: 1e9
        world.hand.pitch = 30
        world.run(1)
        self.assertEqual(world.receiver.sticks[1], 100)
        self.assertEqual(world.glove.drone.flags, p.FLAG_AIRBORNE)
        self.assertIsNone(world.glove.drone.range_cm)

    def test_reports_the_distance(self):
        world = self.braked()
        world.hw.tof.see = lambda: 1.5
        world.run(1)
        self.assertAlmostEqual(world.glove.drone.range_cm, 150, delta=4)

    def test_refuses_to_start_without_what_it_was_told_to_trust(self):
        with self.assertRaisesRegex(ValueError, "FLIGHT_MODE = 1"):
            World(flight_mode=0, brake=True)
        world = World()
        world.fw.drone_config.OBSTACLE_BRAKE = True
        world.fw.drone_config.FLIGHT_MODE = 1
        world.hw.nose.broken = True
        with self.assertRaises(OSError):
            world.fw.receiver.build()
        world.hw.nose.broken = False
        world.hw.tof.regs[0x10F] = 0x55
        with self.assertRaisesRegex(RuntimeError, "not a VL53L1X"):
            world.fw.receiver.build()

    def test_reading_never_waits(self):
        world = self.braked()
        sensor, clock = world.receiver.brake._sensor, world.hw.clock
        before = clock.us
        for _ in range(50):
            sensor.read()
        self.assertEqual(clock.us, before)


class Room(unittest.TestCase):
    def test_rays(self):
        self.assertAlmostEqual(room.distance((0, 0, 1), (1, 0, 0)), WALL)
        self.assertAlmostEqual(room.distance((2, 1, 1), (0, 1, 0)), 5)
        self.assertAlmostEqual(room.distance((0, 0, 1), (0, 0, -1)), 1)
        self.assertAlmostEqual(room.distance((0, 0, 1), (0, 0, 1)), 5.6)

    def test_nose_down_sees_the_floor(self):
        half = 30 * pi / 180 / 2
        nose_down = (cos(half), 0, sin(half), 0)
        self.assertLess(room.look((0, 0, 0.8), nose_down), 1.4)
        self.assertGreater(room.look((0, 0, 0.8), nose_down, up_deg=15), 1.7)


if __name__ == "__main__":
    unittest.main()
