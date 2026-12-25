import json
import os
import random
import tempfile
import unittest
from math import cos, degrees, pi, radians, sin

import context  # noqa: F401
import fakehw
from world import World

hw = fakehw.Hardware(random.random)
fw = hw.load()
import accel_calibrate  # needs the fakes installed by load()
from protocol import ACTION_LAND, ACTION_NONE, ACTION_STOP, ACTION_TAKEOFF


class Drivers(unittest.TestCase):
    def test_bmp280_matches_datasheet_example(self):
        temp, pressure = fw.bmp280_min.BMP280(hw.i2c).read()
        self.assertEqual(temp, 25.08)
        self.assertAlmostEqual(pressure, 100653.27, delta=0.02)  # integer rounding

    def test_mpu_units_and_ranges(self):
        regs = fakehw.MpuRegisters()
        mpu = fw.mpu925x.MPU925x(fakehw.I2CBus({0x68: regs}))
        regs.accel, regs.gyro = (0.5, -1.0, 2.0), (1.0, -2.0, 3.0)
        for g in (4, 8, 16):
            mpu.set_accel_range(g)
            for dps in (250, 500, 1000, 2000):
                mpu.set_gyro_range(dps)
                got = mpu.read()
                for a, b in zip(got, regs.accel + regs.gyro):
                    self.assertAlmostEqual(a, b, delta=0.002)

    def test_wrong_chip_is_reported(self):
        with self.assertRaisesRegex(RuntimeError, "0x12"):
            fw.mpu925x.MPU925x(fakehw.I2CBus({0x68: fakehw.MpuRegisters(chip_id=0x12)}))

    def test_flies_without_barometer(self):
        sensor = fw.gy91.GY91(fakehw.I2CBus({0x68: fakehw.MpuRegisters()}))
        self.assertIsNone(sensor.read_baro())
        self.assertAlmostEqual(sensor.read_imu()[2], 1.0, places=3)

    def test_mount_of_the_first_prototype(self):
        # Its main.py read forward tilt from +Y and right tilt from +X of the sensor.
        regs = fakehw.MpuRegisters()
        sensor = fw.gy91.GY91(fakehw.I2CBus({0x68: regs}), ("-y", "+x", "+z"))
        for raw, roll, pitch in (((0, sin(0.3), cos(0.3)), 0, 0.3), ((sin(0.3), 0, cos(0.3)), 0.3, 0)):
            regs.accel = raw
            fuser = fw.imu_madgwick.MadgwickAHRS()
            fuser.align(*sensor.read_imu()[:3])
            self.assertAlmostEqual(fuser.euler()[0], roll, places=3)
            self.assertAlmostEqual(fuser.euler()[1], pitch, places=3)

    def test_mirrored_mount_is_refused(self):
        with self.assertRaises(ValueError):
            fw.gy91.GY91(hw.i2c, ("+y", "+x", "+z"))


class AccelCalibration(unittest.TestCase):
    OFFSET = (0.083, 0.050, -0.216)  # what the first prototype's sensor really had, in g
    SCALE = (1.01, 0.99, 1.02)

    def test_recovers_offset_and_scale(self):
        faces = {}
        for i, axis in enumerate("xyz"):
            for sign, name in ((1, "+"), (-1, "-")):
                truth = [sign if j == i else 0 for j in range(3)]
                raw = [truth[j] / self.SCALE[j] + self.OFFSET[j] for j in range(3)]
                self.assertEqual(accel_calibrate.face_of(raw), name + axis)
                faces[name + axis] = raw
        offset, scale = accel_calibrate.solve(faces)
        for got, want in zip(offset + scale, self.OFFSET + self.SCALE):
            self.assertAlmostEqual(got, want, places=6)

    def test_file_is_applied_at_boot(self):
        here = os.getcwd()
        with tempfile.TemporaryDirectory() as folder:
            os.chdir(folder)
            try:
                with open("accel_cal.json", "w") as f:
                    json.dump({"offset": self.OFFSET, "scale": (1, 1, 1)}, f)
                regs = fakehw.MpuRegisters()
                regs.accel = tuple(o + t for o, t in zip(self.OFFSET, (0, 0, 1)))
                reading = fw.gy91.GY91(fakehw.I2CBus({0x68: regs})).read_imu()
            finally:
                os.chdir(here)
        for got, want in zip(reading, (0, 0, 1)):
            self.assertAlmostEqual(got, want, delta=0.001)


class Fusion(unittest.TestCase):
    def test_align_is_immediate(self):
        for roll in (-60, 0, 35):
            for pitch in (-50, 0, 40):
                r, p = radians(roll), radians(pitch)
                gravity = (-sin(p), sin(r) * cos(p), cos(r) * cos(p))
                fuser = fw.imu_madgwick.MadgwickAHRS()
                fuser.align(*gravity)
                self.assertAlmostEqual(degrees(fuser.euler()[0]), roll, places=6)
                self.assertAlmostEqual(degrees(fuser.euler()[1]), pitch, places=6)
                for got, want in zip(fuser.up(), gravity):
                    self.assertAlmostEqual(got, want, places=6)

    def test_converges_from_a_wrong_start(self):
        fuser = fw.imu_madgwick.MadgwickAHRS(0.08)
        for _ in range(1500):
            fuser.update_imu(0, 0, 0, 0, sin(0.35), cos(0.35), 0.01)
        self.assertAlmostEqual(fuser.euler()[0], 0.35, delta=0.002)

    def test_gravity_corrects_a_sensor_that_rests_far_from_1_g(self):
        fuser = fw.imu_madgwick.MadgwickAHRS(0.08)
        fuser.rest_g = 0.72
        fuser.q0, fuser.q1 = cos(0.1), sin(0.1)  # 0.2 rad of accumulated gyro error
        for _ in range(1000):
            fuser.update_imu(0, 0, 0, 0, 0, 0.72, 0.01)
        self.assertAlmostEqual(fuser.euler()[0], 0, delta=0.002)

    def test_gyro_still_counts_in_free_fall(self):
        # The old filter returned early on a zero accelerometer and lost the rotation.
        fuser = fw.imu_madgwick.MadgwickAHRS(0.08)
        for _ in range(100):
            fuser.update_imu(0.5, 0, 0, 0, 0, 0, 0.01)
        self.assertAlmostEqual(fuser.euler()[0], 0.5, delta=0.001)

    def test_shaking_does_not_tilt_the_estimate(self):
        fuser = fw.imu_madgwick.MadgwickAHRS(0.08)
        for _ in range(100):
            fuser.update_imu(0, 0, 0, 1.5, 0, 1, 0.01)
        self.assertAlmostEqual(fuser.euler()[1], 0, places=6)


class Gestures(unittest.TestCase):
    def test_shape_is_continuous_odd_and_bounded(self):
        shape = fw.gestures.shape
        previous = shape(-1.5, 0.05, 0.3)
        self.assertEqual(previous, -1)
        for i in range(-1500, 1501):
            value = shape(i / 1000, 0.05, 0.3)
            self.assertLess(abs(value - previous), 0.002)  # the old curve jumped at the deadband
            self.assertAlmostEqual(value, -shape(-i / 1000, 0.05, 0.3))
            previous = value
        self.assertEqual(previous, 1)

    def test_button_bounce_is_ignored(self):
        button = fw.gestures.Debounce()
        self.assertEqual([button.update(x) for x in (1, 0, 1, 0, 1, 1, 1, 1)], [0, 0, 0, 0, 0, 0, 1, 1])

    def actions(self, *segments):
        """Feed (pressed, milliseconds) segments; return the distinct actions emitted."""
        logic, out = fw.gestures.ActionLogic(), []
        for pressed, ms in segments:
            for _ in range(ms // 10):
                action = logic.update(pressed, False, True, 10)
                if action != ACTION_NONE and out[-1:] != [action]:
                    out.append(action)
        return out

    def test_tap_takes_off_then_lands(self):
        self.assertEqual(self.actions((True, 100), (False, 900), (True, 100), (False, 900)),
                         [ACTION_TAKEOFF, ACTION_LAND])

    def test_hold_on_the_ground_never_takes_off(self):
        self.assertEqual(self.actions((True, 1500), (False, 1000)), [ACTION_STOP])

    def test_hold_in_the_air_lands_then_cuts(self):
        self.assertEqual(self.actions((True, 100), (False, 900), (True, 1500), (False, 900)),
                         [ACTION_TAKEOFF, ACTION_LAND, ACTION_STOP])


class Pilot(unittest.TestCase):
    """The glove firmware reading a moving hand through the real drivers."""

    def glove(self, **settings):
        world = World(**settings)
        world.run(1.5)
        self.assertTrue(world.glove.ready)
        return world

    def test_signs_follow_the_pydrone_convention(self):
        for axis, value, stick in (("pitch", 20, "pit"), ("roll", 20, "rol")):
            for sign in (1, -1):
                world = self.glove()
                setattr(world.hand, axis, sign * value)
                world.run(0.8)
                self.assertGreater(sign * getattr(world.glove.command, stick), 40)
        world = self.glove()
        world.hand.yaw = -60  # clockwise seen from above
        world.run(0.1)
        self.assertGreater(world.glove.command.yaw, 40)

    def test_yaw_returns_to_zero_when_the_wrist_stops(self):
        # Yaw used to be the integrated angle: 30 degrees of false command per minute.
        world = self.glove()
        world.hand.gyro_bias = [0.0, 0.0, radians(0.5)]  # drifted after calibration
        world.hand.yaw = -60
        world.run(1)
        for _ in range(60):
            world.run(1)
            self.assertEqual(world.glove.command.yaw, 0)

    def test_tilting_does_not_leak_into_yaw(self):
        world = self.glove()
        world.hand.roll = 25
        world.run(0.6)
        world.hand.pitch = 25
        for _ in range(60):
            world.tick()
            self.assertEqual(world.glove.command.yaw, 0)

    def test_attitude_survives_a_biased_sensor(self):
        world = World()
        world.hand.gyro_bias = [0.2, -0.15, 0.2]  # 11 degrees per second, above the deadband
        world.hand.accel_offset = list(AccelCalibration.OFFSET)
        world.run(1.5)
        self.assertTrue(world.glove.ready)
        for _ in range(500):
            world.tick()
            c = world.glove.command
            self.assertEqual((c.rol, c.pit, c.yaw), (0, 0, 0))

    def test_gravity_keeps_correcting_a_sensor_that_rests_at_0_72_g(self):
        world = World()
        world.hand.accel_offset = [0, 0, -0.28]
        world.run(1.5)
        world.hand.gyro_bias = [radians(1), 0, 0]  # 20 degrees of error without correction
        world.run(20)
        self.assertEqual(world.glove.command.rol, 0)

    def test_calibration_waits_for_a_still_and_level_hand(self):
        world = World()
        for i in range(30):
            world.hand.roll = 10 if i % 2 else -10
            world.run(0.1)
        self.assertFalse(world.glove.ready)
        world.hand.roll = 45
        world.run(3)
        self.assertFalse(world.glove.ready)
        world.hand.roll = 5
        world.run(2)
        self.assertTrue(world.glove.ready)
        self.assertAlmostEqual(world.glove.neutral[0], 5, delta=0.5)

    def test_calibration_accepts_the_tremor_of_a_hand_in_the_air(self):
        world = World()
        bias = (0.02, -0.01, 0.015)
        for i in range(250):
            shake = 0.05 * sin(2 * pi * 9 * i / 100)
            world.hand.gyro_bias = [b + shake for b in bias]
            world.tick()
        self.assertTrue(world.glove.ready)
        for got, true in zip(world.glove.gyro_bias, bias):
            self.assertAlmostEqual(got, true, delta=0.005)

    def test_calibration_rejects_a_hand_that_is_slowly_tilting(self):
        world = World()
        for i in range(400):
            world.hand.roll = -8 + i * 0.04  # 4 degrees per second, too smooth to look like motion
            world.tick()
        self.assertFalse(world.glove.ready)

    def test_rate_is_100_hz_even_when_the_work_takes_time(self):
        world = self.glove()
        read = world.glove.sensor.read_imu

        class Stop(Exception):
            pass

        start, calls = world.seconds, []

        def slow_read():
            world.hw.clock.advance(4000)
            calls.append(world.seconds)
            if world.seconds - start > 2:
                raise Stop
            return read()

        world.glove.sensor.read_imu = slow_read
        world.fw.glove.build = lambda: world.glove
        with self.assertRaises(Stop):
            world.fw.glove.main()
        self.assertAlmostEqual(len(calls) / 2, 100, delta=1)  # the old loop managed 71


if __name__ == "__main__":
    unittest.main()
