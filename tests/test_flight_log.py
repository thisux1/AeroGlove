import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

import context  # noqa: F401
from test_flight import LINKS, FlightCase
from world import World

sys.path.append(str(Path(__file__).resolve().parent.parent))
import flight_report  # noqa: E402


class LogCase(FlightCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(folder.name)

    def files(self):
        return sorted(name for name in os.listdir() if name.endswith(".log"))

    def report(self, name="flight-001.log"):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rows = flight_report.report(name)
        lines = {}
        for line in out.getvalue().splitlines()[2:]:
            if line.startswith("  "):
                verdict, topic, text = line.split(None, 2)
                lines[topic] = (verdict, text)
        return rows, lines


class Recording(LogCase):
    def test_nothing_is_written_until_well_after_landing(self):
        for link in LINKS:
            with self.subTest(link=link):
                for name in self.files():
                    os.remove(name)
                world = self.hovering(link, LOG_SECONDS=60)
                world.tap(World.ACTION_PIN)
                while world.craft.pos[2] > 0:
                    self.assertEqual(self.files(), [])
                    world.run(0.1)
                world.run(2)
                self.assertEqual(self.files(), [])
                world.run(4)
                self.assertEqual(self.files(), ["flight-001.log"])
                world.run(30)
                self.assertEqual(self.files(), ["flight-001.log"])

    def test_no_flight_no_file(self):
        world = World(LOG_SECONDS=60)
        world.run(40)
        self.assertEqual(self.files(), [])

    def test_keeps_the_end_of_a_long_flight(self):
        world = self.hovering(LOG_SECONDS=10)
        world.run(20)
        world.tap(World.ACTION_PIN)
        world.run(8)
        rows, _ = self.report()
        self.assertEqual(len(rows), 50)
        times = [r["ms"] for r in rows]
        self.assertEqual(times, sorted(times))
        self.assertGreater(times[0], 15000)
        self.assertEqual(rows[-1]["height"], 0)

    def test_keeps_the_last_five_flights(self):
        for number in range(3, 9):
            Path(f"flight-{number:03d}.log").write_bytes(b"old")
        world = self.hovering(LOG_SECONDS=10)
        world.tap(World.ACTION_PIN)
        world.run(8)
        self.assertEqual(self.files(), [f"flight-{n:03d}.log" for n in range(5, 10)])

    def test_a_lost_drone_is_recorded_too(self):
        world = self.hovering(LOG_SECONDS=60)
        world.cut_link()
        world.run(15)
        self.assertEqual(self.files(), [])
        world.run(15)
        self.assertEqual(self.files(), ["flight-001.log"])

    def test_not_written_while_only_the_way_back_is_dead(self):
        for link in LINKS:
            with self.subTest(link=link):
                world = self.hovering(link, LOG_SECONDS=60)
                world.glove.link.receive = lambda: None
                world.run(30)
                self.assertEqual(world.craft.state, "flying")
                self.assertEqual(self.files(), [])

    def test_a_height_that_drifted_does_not_lose_the_flight(self):
        world = self.hovering(LOG_SECONDS=60)
        read_states = world.craft.read_states
        world.craft.read_states = lambda: read_states()[:8] + (read_states()[8] + 40,)
        world.tap(World.ACTION_PIN)
        world.run(28)
        self.assertEqual(self.files(), ["flight-001.log"])

    def test_a_full_disk_does_not_end_the_program(self):
        world = self.hovering(LOG_SECONDS=60)
        os.mkdir("flight-001.log")
        os.mkdir("flight-002.log")
        world.tap(World.ACTION_PIN)
        world.fw.flight_log.open = lambda *args: (_ for _ in ()).throw(OSError(28))
        world.run(8)
        world.tap(World.ACTION_PIN)
        world.run(2)
        self.assertEqual(world.craft.state, "flying")


class Report(LogCase):
    def test_a_good_flight(self):
        world = self.hovering(LOG_SECONDS=120)
        world.run(10)
        for axis in ("roll", "pitch"):
            for angle in (18, -18, 0):
                setattr(world.hand, axis, angle)
                world.run(1.2)
        world.tap(World.ACTION_PIN)
        world.run(8)
        rows, lines = self.report()
        self.assertEqual({topic: verdict for topic, (verdict, _) in lines.items()},
                         {"battery": "ok", "height": "ok", "link": "ok", "timing": "ok", "roll": "ok", "pitch": "ok"})
        self.assertIn("with the stick", lines["roll"][1])
        self.assertRegex(lines["height"][1], "7[0-9] to 8[0-9] cm")
        self.assertTrue(all(r["slowest_ms"] == 10 for r in rows))

    def test_a_bad_flight(self):
        world = self.hovering(LOG_SECONDS=120)
        world.run(3)
        world.cut_link()
        world.run(0.6)
        world.cut_link(False)
        world.run(2)
        world.craft.volts = lambda: 3.05
        world.run(12)
        _, lines = self.report()
        self.assertEqual(lines["battery"][0], "!!")
        self.assertIn("landed because of the battery", lines["battery"][1])

    def test_silences_are_counted(self):
        world = self.hovering("ble", LOG_SECONDS=120)
        world.run(2)
        world.glove.link.receive = lambda: None
        world.run(3.5)
        del world.glove.link.receive
        world.run(3)
        world.tap(World.ACTION_PIN)
        world.run(8)
        _, lines = self.report()
        self.assertEqual(lines["link"][0], "!!")
        self.assertRegex(lines["link"][1], "1 silences, the longest of 3.")

    def test_a_silence_that_ends_the_flight_is_told(self):
        for back in (False, True):
            with self.subTest(back=back):
                for name in self.files():
                    os.remove(name)
                world = self.hovering(LOG_SECONDS=120)
                world.run(3)
                world.cut_link()
                world.run(12)
                world.cut_link(not back)
                world.run(20)
                _, lines = self.report()
                self.assertEqual(lines["link"][0], "!!")
                self.assertIn("the flight ended in silence", lines["link"][1])

    def test_an_unsteady_height_is_told(self):
        world = self.hovering(LOG_SECONDS=120)
        read_states = world.craft.read_states
        world.craft.read_states = lambda: read_states()[:8] + (80 + (60 if world.seconds % 3 < 1.5 else -30),)
        world.run(12)
        world.craft.read_states = read_states
        world.tap(World.ACTION_PIN)
        world.run(8)
        self.assertEqual(self.report()[1]["height"][0], "!!")

    def test_refuses_other_files(self):
        Path("x.log").write_bytes(b"hello")
        with self.assertRaises(SystemExit):
            flight_report.read("x.log")


if __name__ == "__main__":
    unittest.main()
