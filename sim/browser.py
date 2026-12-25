"""Bridge between the page and the World: plain numbers in, one JSON string out."""

import json

from world import World

_world = None


def start(link, flight_mode=0):
    global _world
    _world = World(link, flight_mode=flight_mode)


def frame(ticks, roll, pitch, yaw, up, down, action):
    """Advance `ticks` periods of 10 ms with this input and describe the result."""
    w = _world
    w.hand.roll, w.hand.pitch, w.hand.yaw = roll, pitch, yaw
    w.press(w.UP_PIN, up)
    w.press(w.DOWN_PIN, down)
    w.press(w.ACTION_PIN, action)
    for _ in range(ticks):
        w.tick()
    glove, craft = w.glove, w.craft
    c = glove.command
    return json.dumps({
        "t": w.seconds,
        "hand": w.hand.angles,
        "estimate": [glove.roll_deg, glove.pitch_deg],
        "ready": glove.ready,
        "gloveFlying": glove.logic.flying,
        "action": c.action,
        "sent": [c.rol, c.pit, c.yaw, c.thr],
        "packet": "".join("%02x" % b for b in w.air.last_packet),
        "link": w.receiver.link,
        "applied": list(w.receiver.sticks),
        "state": craft.state,
        "crashed": craft.crashed,
        "pos": craft.pos,
        "vel": craft.vel,
        "q": craft.q,
        "motors": craft.motors,
        "heading": w.heading,
        "tilt": w.tilt,
    })


def motion(*imu):
    """Feed the glove from a real sensor: accel in g, gyro in rad/s, in glove axes."""
    _world.hand.raw = imu


def flick():
    _world.hand.flick()


def faults(loss, cut, imu_unplugged):
    w = _world
    w.air.loss = loss
    if cut != w.air.cut:
        w.cut_link(cut)
    w.hw.i2c.broken = imu_unplugged
