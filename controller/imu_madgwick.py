"""
Madgwick filter, IMU mode (gyroscope + accelerometer, no magnetometer).

Inputs: gyro in rad/s, accelerometer in g. Body axes: x forward, y left, z up.
Output: quaternion q0..q3 (w, x, y, z). Positive roll is right side down, positive
pitch is nose down. Yaw has no absolute reference and drifts; do not steer with it.
"""

from math import sqrt, atan2, asin, cos, sin, pi


class MadgwickAHRS:
    # Further than this from the resting magnitude, the accelerometer is measuring
    # motion instead of gravity and is ignored for that sample.
    ACCEL_GATE = 0.25

    def __init__(self, beta=0.1):
        self.beta = beta
        # Cheap sensors can rest well away from 1 g; the first prototype read 0.79 g.
        self.rest_g = 1.0
        self.q0 = 1.0
        self.q1 = 0.0
        self.q2 = 0.0
        self.q3 = 0.0

    def looks_like_gravity(self, norm):
        return abs(norm - self.rest_g) < self.ACCEL_GATE * self.rest_g

    def align(self, ax, ay, az):
        """Start from the attitude gravity shows, instead of converging for seconds."""
        roll = atan2(ay, az)
        pitch = atan2(-ax, sqrt(ay * ay + az * az))
        cr, sr = cos(roll / 2), sin(roll / 2)
        cp, sp = cos(pitch / 2), sin(pitch / 2)
        self.q0 = cr * cp
        self.q1 = sr * cp
        self.q2 = cr * sp
        self.q3 = -sr * sp

    def update_imu(self, gx, gy, gz, ax, ay, az, dt):
        q0 = self.q0
        q1 = self.q1
        q2 = self.q2
        q3 = self.q3

        qDot0 = 0.5 * (-q1 * gx - q2 * gy - q3 * gz)
        qDot1 = 0.5 * (q0 * gx + q2 * gz - q3 * gy)
        qDot2 = 0.5 * (q0 * gy - q1 * gz + q3 * gx)
        qDot3 = 0.5 * (q0 * gz + q1 * gy - q2 * gx)

        norm = sqrt(ax * ax + ay * ay + az * az)
        if self.looks_like_gravity(norm):
            ax /= norm
            ay /= norm
            az /= norm

            # Gradient of the error between measured and predicted gravity.
            _2q0 = 2.0 * q0
            _2q1 = 2.0 * q1
            _2q2 = 2.0 * q2
            _2q3 = 2.0 * q3
            _4q0 = 4.0 * q0
            _4q1 = 4.0 * q1
            _4q2 = 4.0 * q2
            _8q1 = 8.0 * q1
            _8q2 = 8.0 * q2
            q0q0 = q0 * q0
            q1q1 = q1 * q1
            q2q2 = q2 * q2
            q3q3 = q3 * q3
            s0 = _4q0 * q2q2 + _2q2 * ax + _4q0 * q1q1 - _2q1 * ay
            s1 = _4q1 * q3q3 - _2q3 * ax + 4.0 * q0q0 * q1 - _2q0 * ay - _4q1 + _8q1 * q1q1 + _8q1 * q2q2 + _4q1 * az
            s2 = 4.0 * q0q0 * q2 + _2q0 * ax + _4q2 * q3q3 - _2q3 * ay - _4q2 + _8q2 * q1q1 + _8q2 * q2q2 + _4q2 * az
            s3 = 4.0 * q1q1 * q3 - _2q1 * ax + 4.0 * q2q2 * q3 - _2q2 * ay
            norm_s = sqrt(s0 * s0 + s1 * s1 + s2 * s2 + s3 * s3)
            if norm_s > 0.0:
                k = self.beta / norm_s
                qDot0 -= k * s0
                qDot1 -= k * s1
                qDot2 -= k * s2
                qDot3 -= k * s3

        q0 += qDot0 * dt
        q1 += qDot1 * dt
        q2 += qDot2 * dt
        q3 += qDot3 * dt
        k = 1.0 / sqrt(q0 * q0 + q1 * q1 + q2 * q2 + q3 * q3)
        self.q0 = q0 * k
        self.q1 = q1 * k
        self.q2 = q2 * k
        self.q3 = q3 * k

    def up(self):
        """World vertical in body axes: what a motionless accelerometer would read, in g."""
        q0, q1, q2, q3 = self.q0, self.q1, self.q2, self.q3
        return (2 * (q1 * q3 - q0 * q2),
                2 * (q0 * q1 + q2 * q3),
                1 - 2 * (q1 * q1 + q2 * q2))

    def euler(self):
        """(roll, pitch, yaw) in radians, ZYX order."""
        q0, q1, q2, q3 = self.q0, self.q1, self.q2, self.q3
        roll = atan2(2 * (q0 * q1 + q2 * q3), 1 - 2 * (q1 * q1 + q2 * q2))
        sinp = 2 * (q0 * q2 - q3 * q1)
        if abs(sinp) >= 1:
            pitch = pi / 2 if sinp > 0 else -pi / 2
        else:
            pitch = asin(sinp)
        yaw = atan2(2 * (q0 * q3 + q1 * q2), 1 - 2 * (q2 * q2 + q3 * q3))
        return roll, pitch, yaw

