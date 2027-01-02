"""
Stand-in for the pyDrone: the same `drone.DRONE` calls, flying a simulated quad-X.

The real flight controller is closed C code inside the pyDrone firmware. The physics and
the gains here are our own and are not tuned against the real aircraft: good for checking
logic, signs and failsafes, not for predicting how a real pyDrone handles.

World axes: x forward at take-off, y left, z up. Motors: FL, FR, RR, RL.
"""

from math import atan2, asin, cos, sin, sqrt, pi

import room

G = 9.81
SUBSTEP_US = 2500

MAX_TILT = 20 * pi / 180
MAX_TILT_RATE = 5.0
MAX_YAW_RATE = 120 * pi / 180
CLIMB_RATE = 0.8
LANDING_RATE = 0.4

THRUST = 2.2 * G  # acceleration with all motors at full power
HOVER = G / THRUST
MOTOR_TAU = 0.035
TILT_AUTHORITY = 700.0  # rad/s^2 per unit of mix
YAW_AUTHORITY = 90.0
DRAG = 1.8

CAPACITY_AS = 0.4 * 3600  # the stock 400 mAh cell, in ampere-seconds
FULL_THROTTLE_A = 13.0  # makes a charge last about six minutes
CELL_OHM = 0.06
# Voltage at rest by remaining charge: a typical LiPo cell.
REST_V = ((0.0, 3.0), (0.03, 3.3), (0.1, 3.55), (0.3, 3.7), (0.6, 3.85), (1.0, 4.2))

IDLE, FLYING, LANDING = "idle", "flying", "landing"


def _clamp(x, limit):
    return -limit if x < -limit else limit if x > limit else x


class DRONE:
    def __init__(self, flightmode=0):
        self.flightmode = flightmode
        self.state = IDLE
        self.crashed = False
        self.pos = [0.0, 0.0, 0.0]
        self.vel = [0.0, 0.0, 0.0]
        self.q = [1.0, 0.0, 0.0, 0.0]
        self.rate = [0.0, 0.0, 0.0]
        self.motors = [0.0, 0.0, 0.0, 0.0]
        self.charge = 1.0
        self.calls = []
        self._sticks = (0, 0, 0, 0)
        self._target_z = 0.0
        self._home_yaw = 0.0
        self._target_yaw = 0.0
        self._left_us = 0

    # The pyDrone API

    def read_cal_data(self):
        return (0, 0, 0)

    def read_calibrated(self):
        return 1

    def control(self, rol=0, pit=0, yaw=0, thr=0):
        for value in (rol, pit, yaw, thr):
            if not isinstance(value, int) or not -100 <= value <= 100:
                raise ValueError("control() takes integers in -100..100, got %r" % (value,))
        self._sticks = (rol, pit, yaw, thr)

    def take_off(self, distance=80):
        if not 30 <= distance <= 2000:
            raise ValueError("distance is 30..2000 cm")
        self.calls.append("take_off")
        if not self.crashed:
            self.state = FLYING
            self._target_z = self.pos[2] + distance / 100
            self._home_yaw = self._target_yaw = self.attitude()[2]

    def landing(self):
        self.calls.append("landing")
        if self.state == FLYING:
            self.state = LANDING

    def stop(self):
        if self.calls[-1:] != ["stop"]:
            self.calls.append("stop")
        self.state = IDLE

    def read_states(self):
        roll, pitch, yaw = [round(a * 18000 / pi) for a in self.attitude()]
        rol, pit, yaw_stick, thr = self._sticks
        return (roll, pitch, yaw, rol * 10, pit * 10, yaw_stick * 2, 50 + thr // 2, round(self.volts() * 100),
                round(self.pos[2] * 100))

    # Simulation

    def amps(self):
        return 0.1 + FULL_THROTTLE_A * (sum(self.motors) / 4) ** 1.5

    def volts(self):
        i = 1
        while REST_V[i][0] < self.charge:
            i += 1
        (c0, v0), (c1, v1) = REST_V[i - 1], REST_V[i]
        return v0 + (v1 - v0) * (self.charge - c0) / (c1 - c0) - CELL_OHM * self.amps()

    def attitude(self):
        w, x, y, z = self.q
        return (atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
                asin(max(-1.0, min(1.0, 2 * (w * y - z * x)))),
                atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)))

    def advance(self, us):
        self._left_us += us
        while self._left_us >= SUBSTEP_US:
            self._left_us -= SUBSTEP_US
            self._step(SUBSTEP_US / 1000000)

    def _step(self, dt):
        self.charge = max(0.0, self.charge - self.amps() * dt / CAPACITY_AS)
        mix = self._flight_controller() if self.state != IDLE and self.charge else (0.0, 0.0, 0.0, 0.0)
        for i in range(4):
            self.motors[i] += (_clamp(mix[i] - 0.5, 0.5) + 0.5 - self.motors[i]) * dt / MOTOR_TAU
        self._move(dt)

    def _flight_controller(self):
        roll, pitch, yaw = self.attitude()
        rol, pit, yaw_stick, thr = self._sticks

        if self.flightmode == 0:  # headless: sticks refer to the heading at take-off
            turn = yaw - self._home_yaw
            c, s = cos(turn), sin(turn)
            pit, rol = pit * c - rol * s, rol * c + pit * s
        want = (rol / 100 * MAX_TILT, pit / 100 * MAX_TILT)
        p, q, r = self.rate
        roll_u = 0.03 * (_clamp(9 * (want[0] - roll), MAX_TILT_RATE) - p)
        pitch_u = 0.03 * (_clamp(9 * (want[1] - pitch), MAX_TILT_RATE) - q)
        if yaw_stick:
            turn_rate = -yaw_stick / 100 * MAX_YAW_RATE
            self._target_yaw = None
        elif self._target_yaw is None:  # let go: it stops first, or it would swing back
            turn_rate = 0.0
            if abs(r) < 0.1:
                self._target_yaw = yaw
        else:
            off = self._target_yaw - yaw
            turn_rate = 4 * atan2(sin(off), cos(off))
        yaw_u = 0.08 * (turn_rate - r)

        z, vz = self.pos[2], self.vel[2]
        if self.state == LANDING:
            climb = -LANDING_RATE
            if z - room.here.ground(self.pos) < 0.01:
                self.state = IDLE
                return (0.0, 0.0, 0.0, 0.0)
        elif thr:
            climb = room.here.climb(self.pos, thr / 100 * CLIMB_RATE)
            self._target_z = None
        elif self._target_z is None:
            climb = 0.0
            if abs(vz) < 0.05:
                self._target_z = max(room.here.ground(self.pos) + 0.15, min(room.here.ceiling, z))
        else:
            climb = _clamp(2.0 * (self._target_z - z), 0.6)
        lift = HOVER * (1 + 0.6 * (climb - vz)) / max(0.6, cos(roll) * cos(pitch))
        lift = max(0.1, min(0.85, lift))
        a, b, c = _clamp(roll_u, 0.12), _clamp(pitch_u, 0.12), _clamp(yaw_u, 0.1)
        return (lift + a - b + c, lift - a - b - c, lift - a + b + c, lift + a + b - c)

    def _move(self, dt):
        fl, fr, rr, rl = self.motors
        rate = self.rate
        rate[0] += ((fl + rl - fr - rr) / 4 * TILT_AUTHORITY - 0.5 * rate[0]) * dt
        rate[1] += ((rr + rl - fl - fr) / 4 * TILT_AUTHORITY - 0.5 * rate[1]) * dt
        rate[2] += ((fl + rr - fr - rl) / 4 * YAW_AUTHORITY - 0.5 * rate[2]) * dt

        w, x, y, z = self.q
        lift = (fl + fr + rr + rl) / 4 * THRUST
        acc = (2 * (x * z + w * y) * lift, 2 * (y * z - w * x) * lift,
               (1 - 2 * (x * x + y * y)) * lift - G)
        p, q, r = rate
        h = dt / 2
        w, x, y, z = (w - h * (x * p + y * q + z * r), x + h * (w * p + y * r - z * q),
                      y + h * (w * q - x * r + z * p), z + h * (w * r + x * q - y * p))
        n = sqrt(w * w + x * x + y * y + z * z)
        self.q = [w / n, x / n, y / n, z / n]

        for i in range(3):
            self.vel[i] += (acc[i] - DRAG * self.vel[i] * (1 if i < 2 else 0.2)) * dt
            self.pos[i] += self.vel[i] * dt
        if room.here.hold(self.pos, self.vel):
            self.crashed = True
            self.state = IDLE
        ground = room.here.ground(self.pos)
        if self.pos[2] <= ground:
            self._touch(ground)

    def _touch(self, ground):
        roll, pitch, yaw = self.attitude()
        if self.vel[2] < -2.0 or abs(roll) > 0.9 or abs(pitch) > 0.9 or room.here.wet(self.pos):
            self.crashed = True
            self.state = IDLE
        self.pos[2] = ground
        self.vel = [0.0, 0.0, max(0.0, self.vel[2])]
        self.rate = [0.0, 0.0, 0.0]
        self.q = [cos(yaw / 2), 0.0, 0.0, sin(yaw / 2)]
