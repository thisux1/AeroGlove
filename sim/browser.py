"""Bridge between the page and the World: plain numbers in, one JSON string out."""

import json
from math import pi

import room

from protocol import FLAG_BATTERY_EMPTY, FLAG_BATTERY_LOW, FLAG_BRAKING, FLAG_BRAKE_BLIND
from world import World

ALERT_PIN = 4

_world = None
_climb = None


def place(plan):
    """Fly over the boxes of this plan, JSON from plan.js, from the next start() on."""
    global _climb
    p = json.loads(plan)
    room.go(room.City(p["solids"], p["bounds"], p["ceiling"], p["river"], p["water"]))
    _climb = p["climb"]


def start(link, flight_mode=0, brake=False):
    global _world
    settings = {"CLIMB_PERCENT": _climb} if _climb else {}
    _world = World(link, flight_mode=flight_mode, brake=brake, ALERT_PIN=ALERT_PIN, **settings)


def describe(drone):
    """The telemetry the glove heard, for JSON."""
    if drone is None:
        return None
    flags = drone.flags or 0
    return {
        "volts": drone.battery_v,
        "height": drone.height_cm,
        "ahead": drone.range_cm,
        "factory": drone.flags is None,
        "airborne": drone.airborne,
        "low": bool(flags & FLAG_BATTERY_LOW),
        "empty": bool(flags & FLAG_BATTERY_EMPTY),
        "braking": bool(flags & FLAG_BRAKING),
        "blind": bool(flags & FLAG_BRAKE_BLIND),
    }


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
        "packet": w.air.last_packet.hex(),
        "drone": describe(glove.drone),
        "alert": bool(w.hw.pins.levels.get(ALERT_PIN)),
        "link": w.receiver.link,
        "applied": list(w.receiver.sticks),
        "state": craft.state,
        "crashed": craft.crashed,
        "pos": craft.pos,
        "vel": craft.vel,
        "q": craft.q,
        "rate": craft.rate,
        "motors": craft.motors,
        "heading": w.heading,
        "tilt": w.tilt,
    })


def motion(*imu):
    """Feed the glove from a real sensor: accel in g, gyro in rad/s, in glove axes."""
    _world.hand.raw = imu


def flick():
    _world.hand.flick()


def drain():
    """Leave enough for the warning, and half a minute later for the landing."""
    _world.craft.charge = min(_world.craft.charge, 0.13)


def revive(x, y, z, heading):
    """After a crash, hover here with a fresh battery. `heading` in degrees to the left of x."""
    _world.revive((x, y, z), heading * pi / 180)
    _world.change_battery()


def recharge():
    _world.change_battery()


def faults(loss, cut, imu_unplugged):
    w = _world
    w.air.loss = loss
    if cut != w.air.cut:
        w.cut_link(cut)
    w.hw.i2c.broken = imu_unplugged
