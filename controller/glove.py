"""
Glove firmware: IMU -> attitude -> sticks and actions -> radio.

All the logic is in Glove.step(), called RATE_HZ times per second. The simulator and
the tests call that same method, so what they exercise is what runs on the board.
"""

from math import sqrt, pi
import time

from flight_log import FlightLog
import glove_config as cfg
from gestures import ActionLogic, Debounce, FlickDetector, alert_on, shape
from imu_madgwick import MadgwickAHRS
from protocol import ACTION_NONE, Command

_DEG = 180 / pi


class StillnessCalibration:
    """
    Averages the IMU until it sees one full second without motion.

    A hand in the air always trembles, by several degrees per second. That averages out,
    so what counts is that both halves of the second agree, not that nothing moves.
    """

    SAMPLES = 100
    MAX_GYRO_SPREAD, MAX_GYRO_DRIFT = 0.35, 0.03  # rad/s
    MAX_ACCEL_SPREAD, MAX_ACCEL_DRIFT = 0.2, 0.02  # g

    def __init__(self):
        self._restart()

    def _restart(self):
        self.n = 0
        self._sum = [0.0] * 6
        self._min = [1e9] * 6
        self._max = [-1e9] * 6

    def add(self, imu):
        """Return the six averages once done, otherwise None."""
        self.n += 1
        for i in range(6):
            v = imu[i]
            self._sum[i] += v
            self._min[i] = min(self._min[i], v)
            self._max[i] = max(self._max[i], v)
            if self._max[i] - self._min[i] > (self.MAX_ACCEL_SPREAD if i < 3 else self.MAX_GYRO_SPREAD):
                self._restart()
                return None
        if self.n == self.SAMPLES // 2:
            self._half = [s / self.n for s in self._sum]
        if self.n < self.SAMPLES:
            return None
        mean = [s / self.n for s in self._sum]
        # The first half is as far from the overall mean as the second one, on the other side.
        steady = all(2 * abs(mean[i] - self._half[i]) < (self.MAX_ACCEL_DRIFT if i < 3 else self.MAX_GYRO_DRIFT)
                     for i in range(6))
        self._restart()
        return mean if steady else None


class Glove:
    # Take-off, and the neutral pose itself, need a hand roughly level.
    LEVEL_DEG = 20.0
    MAX_GAP_S = 0.1
    NEWS_MS = 1500  # older telemetry says nothing about now

    def __init__(self, sensor, link, up=None, down=None, action=None, led=None, alert=None):
        self.sensor = sensor
        self.link = link
        self._up, self._down, self._action = up, down, action
        self._led, self._alert = led, alert

        self.fuser = MadgwickAHRS(cfg.BETA)
        self.logic = ActionLogic()
        self.flick = FlickDetector(cfg.FLICK_G)
        self._button = Debounce()
        self._calibration = StillnessCalibration()

        self.ready = False
        self.gyro_bias = (0.0, 0.0, 0.0)
        self.neutral = (0.0, 0.0)
        self.roll_deg = 0.0
        self.pitch_deg = 0.0
        self.command = Command()
        self.temp_c = 0.0
        self._report = None
        self._report_ms = 0
        self.imu_errors = 0
        self._error_streak = 0
        self._period_us = 1000000 // cfg.RATE_HZ
        self._last_us = None
        self._since_send_ms = 0
        self._ticks = 0
        self._stepped_us = time.ticks_us()
        self._round_ms = 0
        self.log = make_log()

    @property
    def drone(self):
        """The drone's latest Telemetry, or None when it has not been heard lately."""
        if self._report and time.ticks_diff(time.ticks_ms(), self._report_ms) > self.NEWS_MS:
            self._report = None
        return self._report

    def step(self):
        now = time.ticks_us()
        self._ticks += 1
        self._housekeeping()
        gap_us = time.ticks_diff(now, self._stepped_us)
        if self.log:
            self.log.update(self, gap_us // 1000)
        self._stepped_us = now
        # A sensor that hangs makes each round several times longer, and the emergency stop
        # has to come after a second of the pilot's, not after a hundred rounds.
        # The clock wraps, so a gap of many minutes may look negative.
        self._round_ms = gap_us / 1000 if 0 <= gap_us < self.MAX_GAP_S * 1000000 else self.MAX_GAP_S * 1000

        try:
            imu = self.sensor.read_imu()
        except OSError as e:
            self._on_imu_error(e)
            self._send_button_only()
            return
        self._error_streak = 0

        if not self.ready:
            self._last_us = now
            self._calibrate(imu)
            self._send_button_only()
            return

        ax, ay, az, gx, gy, gz = imu
        bx, by, bz = self.gyro_bias
        gx -= bx
        gy -= by
        gz -= bz
        dt = time.ticks_diff(now, self._last_us) / 1000000  # since the last good reading
        if 0 < dt < self.MAX_GAP_S:
            self.fuser.update_imu(gx, gy, gz, ax, ay, az, dt)
        else:
            # The rotation during the gap was not measured, so start again from gravity,
            # and stay silent until the accelerometer is showing it.
            if not self.fuser.looks_like_gravity(sqrt(ax * ax + ay * ay + az * az)):
                self._send_button_only()
                return
            self.fuser.align(ax, ay, az)
            dt = self._period_us / 1000000
        self._last_us = now

        # What is due counts from the last good reading, or from the last round if that hung.
        self._send(self._read_command(ax, ay, az, gx, gy, gz, dt * 1000), max(dt * 1000, self._round_ms))

    def _send(self, command, dt_ms):
        self.command = command
        self._since_send_ms += dt_ms
        if self._since_send_ms >= self.link.period_ms - 1:
            self._since_send_ms = 0
            self.link.send(command, self.temp_c)

    def _send_button_only(self):
        """
        Without a known attitude the glove stays silent, so the drone's failsafe takes
        over. Landing and the emergency stop are the exception: they must always work.
        """
        dt_ms = self._round_ms
        action = self.logic.update(self._button.update(_pressed(self._action)), False, False, dt_ms)
        if action != ACTION_NONE:
            self._send(Command(action=action), dt_ms)

    def _read_command(self, ax, ay, az, gx, gy, gz, dt_ms):
        roll, pitch, _ = self.fuser.euler()
        self.roll_deg = roll * _DEG - self.neutral[0]
        self.pitch_deg = pitch * _DEG - self.neutral[1]
        level = abs(self.roll_deg) < self.LEVEL_DEG and abs(self.pitch_deg) < self.LEVEL_DEG
        ux, uy, uz = self.fuser.up()

        flick = False
        if cfg.FLICK_ENABLED:
            vertical = ax * ux + ay * uy + az * uz - self.fuser.rest_g
            flick = self.flick.update(vertical, level, dt_ms)
        pressed = self._button.update(_pressed(self._action))
        action = self.logic.update(pressed, flick, level, self._round_ms)  # it also counts the failed rounds

        # Rate about the true vertical, so tilting the hand does not leak into yaw. A rate
        # also returns to zero by itself; the integrated yaw angle would drift forever.
        yaw_dps = (gx * ux + gy * uy + gz * uz) * _DEG
        climb = cfg.CLIMB_PERCENT * (_pressed(self._up) - _pressed(self._down))
        tilt = cfg.TILT_FULL_SCALE_DEG
        return Command(
            rol=round(100 * shape(self.roll_deg / tilt, cfg.DEADBAND, cfg.EXPO)),
            pit=round(100 * shape(self.pitch_deg / tilt, cfg.DEADBAND, cfg.EXPO)),
            yaw=round(100 * shape(-yaw_dps / cfg.YAW_FULL_SCALE_DPS, cfg.YAW_DEADBAND, cfg.EXPO)),
            thr=climb,
            action=action,
        )

    def _calibrate(self, imu):
        mean = self._calibration.add(imu)
        if mean is None:
            return
        ax, ay, az = mean[:3]
        rest_g = sqrt(ax * ax + ay * ay + az * az)
        if not 0.7 < rest_g < 1.3:
            print("gravity reads %.2f g: run accel_calibrate.py" % rest_g)
            return
        self.fuser.rest_g = rest_g
        self.fuser.align(ax, ay, az)
        roll, pitch, _ = self.fuser.euler()
        roll, pitch = roll * _DEG, pitch * _DEG
        if abs(roll) > self.LEVEL_DEG or abs(pitch) > self.LEVEL_DEG:
            print("hold the hand level to calibrate (roll %d, pitch %d)" % (roll, pitch))
            return
        self.gyro_bias = tuple(mean[3:])
        self.neutral = (roll, pitch)
        self.ready = True
        print("calibrated, ready to fly")

    def _on_imu_error(self, error):
        self.imu_errors += 1
        self._error_streak += 1
        if self._error_streak % 20 == 1:
            print("IMU read failed:", error)
            try:
                self.sensor.mpu.configure()
            except OSError:
                pass

    def _housekeeping(self):
        if self._ticks % 5 == 0:
            report = self.link.receive()
            if report:
                self._report = report
                self._report_ms = time.ticks_ms()
                if report.airborne:
                    self.logic.seen_flying()
        if self._ticks % cfg.RATE_HZ == 1:
            try:
                baro = self.sensor.read_baro()
                if baro:
                    self.temp_c = baro[0]
            except OSError:
                pass
        if self._led and self._ticks % 10 == 0:
            blink = self._ticks // 10 % (2 if not self.ready else 8) == 0
            self._led.value(1 if self.ready and self.link.linked() else blink)

        if self._alert:
            self._alert.value(alert_on(self.drone, time.ticks_ms()))

    def status(self):
        if not self.ready:
            return "calibrating: hold still and level"
        c = self.command
        drone = self.drone
        if drone:
            link = "%s %.2f V, %d cm" % ("flying" if drone.airborne else "drone", drone.battery_v, drone.height_cm)
        else:
            link = "linked" if self.link.linked() else "no link"
        return "roll %+4d pitch %+4d | rol %+4d pit %+4d yaw %+4d thr %+4d act %d | %s | imu errors %d" % (
            self.roll_deg, self.pitch_deg, c.rol, c.pit, c.yaw, c.thr, c.action,
            link, self.imu_errors)


def _pressed(pin):
    return pin is not None and not pin.value()


def make_log():
    if not cfg.LOG_SECONDS:
        return None
    try:
        return FlightLog(cfg.LOG_SECONDS)
    except MemoryError:
        print("no memory for the flight log: lower LOG_SECONDS")
        return None


def make_link():
    # Imported here because each radio module only exists in some firmware builds.
    if cfg.LINK == "espnow":
        from espnow_tx import EspNowTx
        return EspNowTx(cfg.DRONE_MAC, cfg.WIFI_CHANNEL)
    if cfg.LINK == "ble":
        from ble_nus_client import BleTx
        return BleTx(cfg.BLE_NAME)
    raise ValueError("LINK must be 'espnow' or 'ble'")


def build():
    from machine import I2C, Pin
    from gy91 import GY91

    i2c = I2C(0, sda=Pin(cfg.SDA_PIN), scl=Pin(cfg.SCL_PIN), freq=400000)

    def button(number):
        return None if number is None else Pin(number, Pin.IN, Pin.PULL_UP)

    def output(number):
        return None if number is None else Pin(number, Pin.OUT)

    return Glove(
        GY91(i2c, cfg.MOUNT), make_link(),
        button(cfg.UP_PIN), button(cfg.DOWN_PIN), button(cfg.ACTION_PIN),
        output(cfg.LED_PIN), output(cfg.ALERT_PIN),
    )


def main():
    glove = build()
    period_us = 1000000 // cfg.RATE_HZ
    next_us = time.ticks_us()
    ticks = 0
    while True:
        glove.step()
        ticks += 1
        if ticks % cfg.RATE_HZ == 0:
            print(glove.status())
        # Absolute deadlines: sleeping a fixed 10 ms would add the work time to every cycle.
        next_us = time.ticks_add(next_us, period_us)
        wait = time.ticks_diff(next_us, time.ticks_us())
        if wait > 0:
            time.sleep_us(wait)
        else:
            next_us = time.ticks_us()
