import unittest

import context  # noqa: F401
from protocol import ACTION_LAND
from world import World

LINKS = ("espnow", "ble")


class FlightCase(unittest.TestCase):
    def hovering(self, link="espnow", **settings):
        world = World(link, **settings)
        world.run(2)
        world.tap(World.ACTION_PIN)
        world.run(3)
        self.assertEqual(world.craft.calls, ["take_off"])
        self.assertAlmostEqual(world.craft.pos[2], 0.8, delta=0.05)
        return world


class Flight(FlightCase):
    def test_hand_moves_the_drone_the_same_way(self):
        for link in LINKS:
            for axis, index, sign in (("pitch", 0, 1), ("roll", 1, -1)):  # world y points left
                with self.subTest(link=link, axis=axis):
                    world = self.hovering(link)
                    setattr(world.hand, axis, 20)
                    world.run(1.5)
                    self.assertGreater(sign * world.craft.pos[index], 0.4)
                    self.assertLess(abs(world.craft.pos[1 - index]), 0.05)

    def test_wrist_turns_the_drone(self):
        world = self.hovering()
        world.hand.yaw = -60
        world.run(1.5)
        self.assertGreater(world.heading, 15)

    def test_buttons_change_height(self):
        world = self.hovering()
        world.press(World.UP_PIN)
        world.run(1)
        world.press(World.UP_PIN, False)
        world.run(1)
        high = world.craft.pos[2]
        self.assertGreater(high, 1.1)
        world.press(World.DOWN_PIN)
        world.run(0.5)
        self.assertLess(world.craft.pos[2], high - 0.15)

    def test_flick_takes_off_and_lands(self):
        world = World()
        world.run(1.5)  # as soon as calibration ends
        world.hand.flick()
        world.run(3)
        self.assertEqual(world.craft.state, "flying")
        world.hand.flick()
        world.run(4)
        self.assertEqual((world.craft.state, world.craft.calls), ("idle", ["take_off", "landing"]))
        self.assertFalse(world.craft.crashed)

    def test_flick_needs_a_level_hand_and_can_be_disabled(self):
        world = World()
        world.run(3)
        world.hand.roll = 40
        world.run(1)
        world.hand.flick()
        world.run(1)
        self.assertEqual(world.craft.calls, [])
        world = World(FLICK_ENABLED=False)
        world.run(3)
        world.hand.flick()
        world.run(1)
        self.assertEqual(world.craft.calls, [])

    def test_steering_hard_is_not_a_flick(self):
        world = self.hovering()
        for i in range(20):
            world.hand.roll = 30 if i % 2 else -30
            world.hand.pitch = 25 if i % 3 else -25
            world.run(0.3)
        self.assertEqual(world.craft.calls, ["take_off"])

    def test_emergency_stop(self):
        world = self.hovering()
        world.press(World.ACTION_PIN)
        world.run(1.3)
        self.assertEqual(world.craft.calls[-1], "stop")
        self.assertEqual(world.craft.state, "idle")

    def test_a_second_tap_does_not_take_off_out_of_a_landing(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                world.tap(World.ACTION_PIN)
                world.run(0.3)
                self.assertGreater(world.craft.pos[2], 0.3)
                world.tap(World.ACTION_PIN)
                world.run(5)
                self.assertEqual((world.craft.calls, world.craft.state), (["take_off", "landing"], "idle"))
                world.tap(World.ACTION_PIN)  # the glove believed it had taken off: this only confirms
                world.run(1)
                world.tap(World.ACTION_PIN)
                world.run(3)
                self.assertEqual(world.craft.state, "flying")


class Failsafe(FlightCase):
    def test_link_loss_hovers_then_lands(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                world.hand.pitch = 25
                world.run(1)
                world.cut_link()
                world.run(0.4)
                self.assertEqual(world.receiver.link, "hold")
                self.assertEqual(world.receiver.sticks, (0, 0, 0, 0))
                self.assertEqual(world.craft.state, "flying")
                world.run(0.8)
                self.assertEqual(world.craft.state, "landing")
                world.run(4)
                self.assertEqual(world.craft.state, "idle")
                self.assertFalse(world.craft.crashed)

    def test_a_long_stall_goes_straight_to_landing_with_neutral_sticks(self):
        world = self.hovering()
        world.hand.pitch = 25
        world.run(0.5)
        self.assertGreater(world.receiver.sticks[1], 40)
        world.hw.clock.advance(1500000)
        world.receiver.step(None)
        self.assertEqual((world.receiver.link, world.receiver.sticks), ("lost", (0, 0, 0, 0)))
        self.assertEqual(world.craft.state, "landing")

    def test_no_take_off_by_itself_when_the_link_returns(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                world.cut_link()
                world.run(6)
                world.cut_link(False)
                world.run(4)
                self.assertEqual(world.receiver.link, "ok")
                self.assertEqual(world.craft.calls, ["take_off", "landing"])
                self.assertEqual(world.craft.pos[2], 0)

    def test_short_dropout_keeps_flying(self):
        world = self.hovering()
        world.cut_link()
        world.run(0.5)
        world.cut_link(False)
        world.hand.roll = 20
        world.run(1)
        self.assertEqual((world.receiver.link, world.craft.state), ("ok", "flying"))
        self.assertGreater(world.receiver.sticks[0], 40)

    def test_heavy_packet_loss_is_flyable(self):
        world = World()
        world.air.loss = 0.5
        world.run(2)
        world.tap(World.ACTION_PIN)
        world.run(10)
        self.assertEqual((world.craft.state, world.craft.calls), ("flying", ["take_off"]))

    def test_dead_imu_makes_the_drone_land(self):
        world = self.hovering()
        world.hw.i2c.broken = True
        world.run(6)
        self.assertEqual((world.craft.state, world.craft.crashed), ("idle", False))

    def test_imu_power_glitch_recovers(self):
        world = self.hovering()
        world.hw.mpu.regs[0x6B] = 0x40  # brown-out: asleep, default ranges, all zeros
        world.hw.mpu.regs[0x1C] = 0
        world.run(1)
        self.assertEqual((world.receiver.link, world.craft.state), ("ok", "flying"))
        self.assertAlmostEqual(world.glove.sensor.read_imu()[2], 1.0, delta=0.05)

    def test_imu_power_glitch_is_noticed_with_a_calibrated_accelerometer(self):
        # The calibration offset turns the all-zero reading of a sleeping sensor into a
        # plausible one, which used to freeze the last tilt on a healthy link.
        offset = (0.083, 0.050, -0.216)
        world = World()
        world.hand.accel_offset = list(offset)
        world.glove.sensor._offset = offset
        world.run(2)
        world.tap(World.ACTION_PIN)
        world.run(3)
        world.hand.pitch = 25
        world.run(1)
        world.hw.mpu.regs[0x6B] = 0x40
        world.hand.pitch = 0
        world.run(1)
        self.assertGreater(world.glove.imu_errors, 0)
        self.assertEqual(world.receiver.sticks, (0, 0, 0, 0))

    def test_tilt_from_before_a_sensor_outage_is_forgotten(self):
        world = self.hovering()
        world.hand.pitch = 25
        world.run(1)
        world.hw.i2c.broken = True
        world.hand.pitch = 0
        world.run(0.5)
        world.hw.i2c.broken = False
        world.run(0.2)
        self.assertEqual((world.receiver.link, world.receiver.sticks), ("ok", (0, 0, 0, 0)))

    def test_emergency_stop_works_without_the_sensor(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)
                world.hw.i2c.broken = True
                world.press(World.ACTION_PIN)
                world.run(1.3)
                self.assertEqual(world.craft.calls[-1], "stop")
                world.press(World.ACTION_PIN, False)
                world.run(0.5)
                world.tap(World.ACTION_PIN)  # but a blind glove must not take off
                world.run(1)
                self.assertEqual(world.craft.calls.count("take_off"), 1)

    def test_emergency_stop_takes_a_second_even_when_every_read_times_out(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link)

                def stuck(*_, clock=world.hw.clock):
                    clock.advance(50000)  # what an ESP32 waits for a bus that hangs
                    raise OSError(116)

                world.hw.i2c._device = stuck
                world.press(World.ACTION_PIN)
                pressed = world.seconds
                while world.craft.calls[-1] != "stop" and world.seconds < pressed + 10:
                    world.tick()
                self.assertLess(world.seconds - pressed, 1.4)

    def make_flaky(self, world, failures, wait_us, phase=0):
        """Only one in `failures` + 1 readings works; the others take `wait_us` to fail."""
        read, rounds = world.glove.sensor.read_imu, [phase]

        def flaky():
            rounds[0] += 1
            if rounds[0] % (failures + 1) == 0:
                return read()
            if wait_us:
                world.hw.clock.advance(wait_us)
            raise OSError(116)

        world.glove.sensor.read_imu = flaky

    def test_emergency_stop_takes_a_second_with_a_sensor_that_comes_and_goes(self):
        for failures, wait_us in ((1, 0), (2, 0), (8, 0), (1, 50000), (2, 50000)):
            with self.subTest(failures=failures, wait_us=wait_us):
                world = self.hovering()
                self.make_flaky(world, failures, wait_us)
                world.press(World.ACTION_PIN)
                pressed = world.seconds
                while world.craft.calls[-1] != "stop" and world.seconds < pressed + 10:
                    world.tick()
                self.assertGreater(world.seconds - pressed, 0.95)
                self.assertLess(world.seconds - pressed, 1.4)

    def test_a_landing_is_repeated_even_by_a_sensor_that_comes_and_goes(self):
        for failures, wait_us in ((1, 0), (8, 0), (1, 50000), (2, 50000)):
            for phase in range(5):
                with self.subTest(failures=failures, wait_us=wait_us, phase=phase):
                    world = self.hovering("ble")
                    self.make_flaky(world, failures, wait_us, phase)
                    world.run(0.1 * phase)
                    send, landings = world.glove.link.send, []

                    def lose_the_first(cmd, temp_c, send=send, landings=landings):
                        if cmd.action == ACTION_LAND:
                            landings.append(cmd)
                            if len(landings) == 1:
                                return
                        send(cmd, temp_c)

                    world.glove.link.send = lose_the_first
                    world.tap(World.ACTION_PIN)
                    world.run(0.5)
                    self.assertEqual(world.craft.calls[-1], "landing")

    def test_one_good_reading_in_three_is_enough_to_keep_the_link(self):
        for failures, wait_us in ((1, 0), (2, 0), (1, 50000), (2, 50000)):
            with self.subTest(failures=failures, wait_us=wait_us):
                world = self.hovering("ble")
                self.make_flaky(world, failures, wait_us)
                for _ in range(200):
                    world.tick()
                    self.assertEqual(world.receiver.link, "ok")

    def test_after_an_outage_the_glove_waits_for_a_steady_hand(self):
        world = self.hovering()
        world.hw.i2c.broken = True
        world.run(0.3)
        world.hw.i2c.broken = False
        world.hand.accel_offset = [1.5, 0, 0]  # shaking hard: not gravity
        world.run(0.5)
        self.assertEqual((world.receiver.link, world.receiver.sticks), ("hold", (0, 0, 0, 0)))
        world.hand.accel_offset = [0, 0, 0]
        world.run(0.3)
        self.assertEqual((world.receiver.link, world.receiver.sticks), ("ok", (0, 0, 0, 0)))

    def test_glove_reboot_is_accepted_although_seq_restarts(self):
        world = self.hovering()
        world.glove_on = False
        world.run(6)
        world.glove = world.fw.glove.build()
        world.air.radios[-1].mac = world._rx._glove  # same board, same MAC
        world.glove_on = True
        world.run(3)
        self.assertEqual(world.receiver.link, "ok")

    def test_replayed_and_foreign_packets(self):
        world = self.hovering()
        accepted, radio = world.receiver.accepted, world.air.radios[0]
        for packet in (b"abc", bytes(14), world.air.last_packet):  # the old receiver died on b"abc"
            radio._receive(world.air.radios[1].mac, packet)
            world.receiver.step(world._rx.recv(0))
        self.assertEqual((world.receiver.accepted, world.receiver.rejected), (accepted, 1))

    def test_second_glove_is_ignored(self):
        world = self.hovering()
        frame = world.fw.protocol.pack_frame(
            bytearray(14), 9999, world.fw.protocol.Command(action=world.fw.protocol.ACTION_STOP))
        world.air.radios[0]._receive(b"\x02other", bytes(frame))
        world.run(0.5)
        self.assertEqual(world.craft.state, "flying")


class DroneMain(unittest.TestCase):
    """drone/main.py as it runs on the board: the loop itself must not block."""

    def run_main(self, world, seconds, crash=False):
        class Stop(Exception):
            pass

        start, advance = world.seconds, world.hw.clock.on_advance

        def on_advance(us):
            advance(us)
            if world.seconds - start > seconds:
                world.hw.clock.on_advance = advance
                raise Stop

        world.hw.clock.on_advance = on_advance
        world.fw.receiver.build = lambda: (world.receiver, world._rx)
        with self.assertRaises(Stop):
            world.fw.receiver.main()

    def test_failsafe_fires_during_total_silence(self):
        # The old loop sat in recv() for 300 s and never reached its failsafe check.
        for link in LINKS:
            with self.subTest(link=link):
                world = World(link)
                world.run(2)
                world.tap(World.ACTION_PIN)
                world.run(3)
                self.run_main(world, 1.2)
                self.assertEqual(world.receiver.link, "lost")
                self.assertIn("landing", world.craft.calls)

    def test_program_crash_lands_the_drone(self):
        world = World()
        world.run(2)
        world.tap(World.ACTION_PIN)
        world.run(3)
        self.run_main(world, 0.05)  # Stop stands for any exception
        self.assertEqual(world.craft.calls, ["take_off", "landing"])
        self.assertEqual(world.receiver.sticks, (0, 0, 0, 0))

    def test_old_firmware_gets_a_useful_message(self):
        import sys
        world = World()
        saved, sys.modules["espnow"] = sys.modules["espnow"], None
        try:
            with self.assertRaisesRegex(RuntimeError, "LINK = 'ble'"):
                world.fw.receiver.make_link()
        finally:
            sys.modules["espnow"] = saved


if __name__ == "__main__":
    unittest.main()
