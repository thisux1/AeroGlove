"""
The whole chain in one object: hand -> IMU registers -> glove firmware -> radio ->
drone firmware -> simulated pyDrone. Runs on CPython and on MicroPython.
"""

from math import cos, sin, sqrt, pi

import fakehw
import quad
import room

TICK_US = 10000
_RAD = pi / 180


class Rng:
    """Wichmann-Hill: small integers only, so every interpreter gives the same sequence."""

    def __init__(self, seed=1):
        self.a, self.b, self.c = 1 + seed % 30000, 2 + seed % 29000, 3 + seed % 28000

    def __call__(self):
        self.a = 171 * self.a % 30269
        self.b = 172 * self.b % 30307
        self.c = 170 * self.c % 30323
        return (self.a / 30269 + self.b / 30307 + self.c / 30323) % 1.0

    def noise(self, sigma):
        return (self() + self() + self() - 1.5) * 2 * sigma


class Hand:
    """Pilot's hand. Set roll, pitch, yaw in degrees; it moves there like an arm would."""

    STIFFNESS = 14.0
    # Up, down, and settle: (duration in us, vertical acceleration in g).
    FLICK = ((90000, 1.4), (90000, -1.4))

    def __init__(self, rng):
        self.roll = self.pitch = self.yaw = 0.0
        self.angles = [0.0, 0.0, 0.0]
        self.gyro = (0.0, 0.0, 0.0)
        self.accel = (0.0, 0.0, 1.0)
        self.gyro_bias = [0.0, 0.0, 0.0]  # rad/s
        self.accel_offset = [0.0, 0.0, 0.0]  # g
        self.gyro_noise = 0.003
        self.accel_noise = 0.005
        self._speed = [0.0, 0.0, 0.0]
        self._q = _quat(0.0, 0.0, 0.0)
        self._flick_us = None
        self._rng = rng
        self.raw = None  # (ax, ay, az, gx, gy, gz) of a real sensor, used as it is

    def flick(self):
        self._flick_us = 0

    def advance(self, us):
        if self.raw:
            self.angles = [self.roll, self.pitch, self.yaw]
            return
        dt = us / 1000000
        k = self.STIFFNESS
        for i, target in enumerate((self.roll, self.pitch, self.yaw)):
            self._speed[i] += (k * k * (target - self.angles[i]) - 2 * k * self._speed[i]) * dt
            self.angles[i] += self._speed[i] * dt
        q = _quat(self.angles[0] * _RAD, self.angles[1] * _RAD, self.angles[2] * _RAD)
        w0, x0, y0, z0 = self._q
        w, x, y, z = q
        k = 2 / dt
        self.gyro = (k * (w0 * x - x0 * w - y0 * z + z0 * y),
                     k * (w0 * y + x0 * z - y0 * w - z0 * x),
                     k * (w0 * z - x0 * y + y0 * x - z0 * w))
        self._q = q
        g = 1.0 + self._flick_g(us)
        self.accel = (2 * (x * z - w * y) * g, 2 * (w * x + y * z) * g, (1 - 2 * (x * x + y * y)) * g)

    def _flick_g(self, us):
        if self._flick_us is None:
            return 0.0
        self._flick_us += us
        end = 0
        for duration, accel in self.FLICK:
            end += duration
            if self._flick_us <= end:
                return accel
        self._flick_us = None
        return 0.0

    def sense(self, mpu):
        if self.raw:
            mpu.accel, mpu.gyro = self.raw[:3], self.raw[3:]
            return
        noise = self._rng.noise
        mpu.accel = tuple(self.accel[i] + self.accel_offset[i] + noise(self.accel_noise) for i in range(3))
        mpu.gyro = tuple(self.gyro[i] + self.gyro_bias[i] + noise(self.gyro_noise) for i in range(3))


def _quat(roll, pitch, yaw):
    cr, sr = cos(roll / 2), sin(roll / 2)
    cp, sp = cos(pitch / 2), sin(pitch / 2)
    cy, sy = cos(yaw / 2), sin(yaw / 2)
    return (cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy,
            cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy)


class World:
    UP_PIN, DOWN_PIN, ACTION_PIN = 1, 2, 3

    def __init__(self, link="espnow", seed=1, flight_mode=1, brake=False, **glove_settings):
        self.rng = Rng(seed)
        self.hand = Hand(self.rng)
        self.hw = fakehw.Hardware(self.rng, quad.DRONE)
        self.air = self.hw.air
        self.hw.clock.on_advance = self._advance
        self.craft = None

        self.fw = self.hw.load()
        self.fw.glove_config.LINK = link
        self.fw.drone_config.LINK = link
        self.fw.drone_config.FLIGHT_MODE = flight_mode
        self.fw.drone_config.OBSTACLE_BRAKE = brake
        self.fw.drone_config.BRAKE_COAST_S = 1 / quad.DRAG
        self.hw.tof.see = self._ahead
        self.fw.glove_config.LOG_SECONDS = 0  # a simulated flight should leave no files behind
        for name in glove_settings:
            setattr(self.fw.glove_config, name, glove_settings[name])
        self.fw.glove_config.UP_PIN = self.UP_PIN
        self.fw.glove_config.DOWN_PIN = self.DOWN_PIN
        self.fw.glove_config.ACTION_PIN = self.ACTION_PIN
        self.glove_on = True
        self.receiver, self._rx = self.fw.receiver.build()
        self.craft = self.receiver.craft
        self.air.drone_radio = self.air.radios[0] if self.air.radios else None
        if link == "espnow":
            self.fw.glove_config.DRONE_MAC = self.air.radios[0].mac
        self.glove = self.fw.glove.build()

    def _advance(self, us):
        self.hand.advance(us)
        self.hand.sense(self.hw.mpu)
        if self.craft:
            self.craft.advance(us)
        self.air.ble_poll()

    def _ahead(self):
        craft = self.craft
        return room.look(craft.pos, craft.q, self.fw.drone_config.BRAKE_SENSOR_UP_DEG) if craft else 1e9

    def tick(self):
        """One 10 ms period of both boards."""
        self.hw.clock.advance(TICK_US)
        if self.glove_on:
            self.glove.step()
        self.fw.receiver.turn(self.receiver, self._rx, 0)

    def run(self, seconds):
        for _ in range(round(seconds * 1000000 / TICK_US)):
            self.tick()

    def press(self, pin, down=True):
        self.hw.pins.levels[pin] = 0 if down else 1

    def tap(self, pin, seconds=0.1):
        self.press(pin)
        self.run(seconds)
        self.press(pin, False)
        self.run(0.1)

    def cut_link(self, cut=True):
        self.air.cut = cut
        if cut:
            self.air.ble_drop()

    def revive(self, pos, yaw):
        """
        The drone hovers at `pos` as if it had never hit anything, and both boards go on from
        there, whatever was pressed or shaken since. A game may do this; no real drone does.
        """
        craft, glove, receiver = self.craft, self.glove, self.receiver
        if craft.flightmode == 0:
            yaw = craft._home_yaw  # there the sticks refer to it
        craft.crashed, craft.state = False, quad.FLYING
        craft.pos, craft.vel, craft.rate = list(pos), [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
        craft.q = [cos(yaw / 2), 0.0, 0.0, sin(yaw / 2)]
        craft.motors = [quad.HOVER] * 4
        craft._target_z, craft._target_yaw = pos[2], yaw
        receiver.airborne = True
        if receiver.brake:  # or the jump would look like a wall rushing in
            receiver.brake = type(receiver.brake)(receiver.brake._sensor)
        glove.logic = type(glove.logic)()
        glove.logic.flying = True
        glove.logic._was_pressed = glove.logic._landed_on_press = glove._button.pressed
        # The jerk that was meant to take off again must not land it.
        glove.flick._cooldown_ms = glove.flick.COOLDOWN_MS

    def change_battery(self):
        self.craft.charge = 1.0
        self.receiver.battery = type(self.receiver.battery)()

    @property
    def seconds(self):
        return self.hw.clock.us / 1000000

    @property
    def heading(self):
        """Degrees clockwise from take-off."""
        return -self.craft.attitude()[2] / _RAD

    @property
    def tilt(self):
        roll, pitch, _ = self.craft.attitude()
        return sqrt(roll * roll + pitch * pitch) / _RAD
