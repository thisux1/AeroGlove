"""The programs that `mpremote run` starts on a board."""

import contextlib
import io
import sys
import unittest

import context  # noqa: F401
import fakehw
import quad


class Stop(Exception):
    pass


class BenchTools(unittest.TestCase):
    def output(self, name, seconds=3, **settings):
        hw = fakehw.Hardware(lambda: 0.5, quad.DRONE)
        hw.tof.see = lambda: 1.0 if hw.clock.us < 1500000 else 0.5
        fw = hw.load()
        for key, value in settings.items():
            setattr(fw.drone_config, key, value)

        def on_advance(us):
            if hw.clock.us > seconds * 1000000:
                raise Stop

        hw.clock.on_advance = on_advance
        saved = {module: sys.modules.get(module) for module in hw.modules}
        sys.modules.update(hw.modules)
        sys.modules.pop(name, None)
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out), self.assertRaises(Stop):
                __import__(name).main()
        finally:
            for module, was in saved.items():
                if was is None:
                    del sys.modules[module]
                else:
                    sys.modules[module] = was
        return out.getvalue()

    def test_imu_monitor(self):
        self.assertIn("roll   +0 pitch   +0", self.output("imu_monitor"))

    def test_drone_monitor(self):
        self.assertRegex(self.output("drone_monitor"), r"battery 4\.\d\d V \| height +0 cm")

    def test_drone_monitor_shows_the_brake(self):
        text = self.output("drone_monitor", OBSTACLE_BRAKE=True, FLIGHT_MODE=1)
        self.assertRegex(text, r"ahead (99|100|101) cm, forward stick up to (1|2)\d%")
        self.assertRegex(text.splitlines()[-1], r"ahead (49|50|51) cm, forward stick up to 0%")


if __name__ == "__main__":
    unittest.main()
