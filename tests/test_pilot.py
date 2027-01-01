import json
import os
import tempfile
import unittest

import context  # noqa: F401
import pilot
from drone_side import BleDrone


class Phone(unittest.TestCase):
    """sim/pilot.py against the drone's own program, joined the way the page joins them."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(folder.name)
        self.drone = BleDrone()
        self.up = self.down = self.action = False
        self.live = True
        self.linked = True
        self.shorten = False
        self.count = 0
        pilot.boot()
        pilot.motion(0, 0, 1, 0, 0, 0)

    def run_for(self, seconds):
        for _ in range(round(seconds / 0.02)):
            self.state = json.loads(pilot.frame(2, self.live, self.up, self.down, self.action))
            if self.state["count"] != self.count and self.linked:
                self.drone.write(bytes.fromhex(self.state["packet"]))
            self.count = self.state["count"]
            self.drone.run(0.02)
            for report in self.drone.heard:
                if self.linked:
                    pilot.hear((report[:18] if self.shorten else report).hex())
            self.drone.heard.clear()

    def tap(self, seconds=0.1):
        self.action = True
        self.run_for(seconds)
        self.action = False
        self.run_for(0.1)

    def fly(self):
        self.run_for(2)
        self.tap()
        self.run_for(3)
        self.assertEqual(self.drone.craft.state, "flying")

    def test_flies_and_lands(self):
        self.fly()
        self.assertEqual(self.state["drone"]["height"], 80)
        pilot.motion(-0.34, 0, 0.94, 0, 0, 0)  # 20 degrees nose down
        self.run_for(3)
        self.assertGreater(self.drone.craft.pos[0], 0.4)
        self.assertLess(self.state["sticks"][1], 45)  # gentle
        pilot.motion(0, 0, 1, 0, 0, 0)
        self.tap()
        self.run_for(5)
        self.assertEqual((self.drone.craft.state, self.drone.craft.crashed), ("idle", False))
        self.run_for(2)
        self.assertEqual(self.state["log"], "flight-001.log")

    def test_levelling_after_the_landing_keeps_the_log(self):
        self.fly()
        self.tap()
        self.run_for(2.5)
        self.assertLess(self.state["drone"]["height"], 15)
        pilot.start()
        self.run_for(5)
        self.assertEqual(self.state["log"], "flight-001.log")

    def test_never_takes_off_without_an_answer_from_our_program(self):
        for why in ("factory", "silent"):
            with self.subTest(why=why):
                self.shorten = why == "factory"
                if why == "silent":
                    self.drone.link.send = lambda report: None
                self.run_for(3)
                self.tap()
                self.run_for(1)
                self.tap()
                self.run_for(1)
                self.assertEqual(self.drone.craft.calls, [])
                self.assertFalse(self.state["gloveFlying"])

    def test_a_jerk_is_not_a_take_off(self):
        self.run_for(2)
        pilot.motion(0, 0, 2.5, 0, 0, 0)
        self.run_for(0.1)
        pilot.motion(0, 0, 1, 0, 0, 0)
        self.run_for(1)
        self.assertEqual(self.drone.craft.calls, [])

    def test_nothing_is_repeated_when_the_sensor_goes_silent(self):
        self.fly()
        self.live = False
        self.run_for(0.1)
        count = self.count
        self.run_for(0.8)
        self.assertEqual(self.count, count)
        self.run_for(5)
        self.assertEqual((self.drone.craft.state, self.drone.craft.crashed), ("idle", False))

    def test_leaving_lands_even_without_the_sensor(self):
        self.fly()
        self.live = False
        pilot.land()
        self.run_for(0.2)
        self.assertEqual(self.drone.craft.state, "landing")

    def test_emergency_stop_needs_no_answer(self):
        self.fly()
        self.drone.link.send = lambda report: None
        self.run_for(2)
        self.assertIsNone(self.state["drone"])
        self.tap(1.2)
        self.assertEqual(self.drone.craft.calls[-1], "stop")

    def test_landing_is_not_mistaken_for_a_take_off_after_a_break(self):
        self.fly()
        self.linked = False
        self.drone.disconnect()
        self.run_for(0.5)
        self.drone.connect()
        self.linked = True
        self.run_for(1.5)
        pilot.start()  # the page levelled again
        self.run_for(2)
        if self.drone.craft.state == "flying":
            self.tap()
        self.run_for(5)
        self.assertEqual(self.drone.craft.calls.count("take_off"), 1)
        self.assertEqual(self.drone.craft.state, "idle")

    def test_old_news_look_old_after_a_pause(self):
        self.run_for(1)
        self.assertTrue(self.state["drone"])
        pilot.skip(5000)
        self.state = json.loads(pilot.frame(1, True, False, False, False))
        self.assertIsNone(self.state["drone"])

    def test_the_buttons_work_after_a_pause_of_any_length(self):
        for minutes in (1, 10, 15, 20):  # the board's clock wraps in between
            with self.subTest(minutes=minutes):
                self.setUp()
                self.fly()
                self.tap()
                self.run_for(5)
                pilot.skip(minutes * 60000)
                self.live = False  # the sensor wakes up after the page
                self.run_for(0.1)
                self.tap(1.3)
                self.assertEqual(self.drone.craft.calls[-1], "stop")


if __name__ == "__main__":
    unittest.main()
