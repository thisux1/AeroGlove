"""
The attic as the distance sensor sees it: floor, gables, low walls and roof. The furniture
is not here, and neither are the hoops. World axes and metres, as in quad.py. The page
draws the same room in attic.js.
"""

from math import cos, pi, sin

# Each plane as (nx, ny, nz, d): inside the room, nx*x + ny*y + nz*z < d.
_SLOPE = (6.6 - 1.6) / 6
FRONT = 7.2
PLANES = (
    (1, 0, 0, FRONT), (-1, 0, 0, 6),
    (0, 1, 0, 6), (0, -1, 0, 6),
    (0, 0, -1, 0),
    (0, _SLOPE, 1, 6.6), (0, -_SLOPE, 1, 6.6),
)


def distance(origin, direction):
    """Metres from a point inside the room to whatever a ray hits first."""
    nearest = 1e9
    for nx, ny, nz, d in PLANES:
        towards = nx * direction[0] + ny * direction[1] + nz * direction[2]
        if towards > 1e-9:
            gap = d - (nx * origin[0] + ny * origin[1] + nz * origin[2])
            nearest = min(nearest, max(0.0, gap) / towards)
    return nearest


# The VL53L1X sees a cone 27 degrees wide. Its edge returns little light, hence the 11.
_CONE = [(1.0, 0.0, 0.0)] + [
    (cos(11 * pi / 180), sin(11 * pi / 180) * cos(i * pi / 3), sin(11 * pi / 180) * sin(i * pi / 3)) for i in range(6)]


def look(origin, q, up_deg=0.0):
    """Nearest thing in the cone of a sensor on the nose of a body with attitude `q`, tilted up."""
    w, x, y, z = q
    c, s = cos(up_deg * pi / 180), sin(up_deg * pi / 180)
    nearest = 1e9
    for bx, by, bz in _CONE:
        bx, bz = bx * c - bz * s, bx * s + bz * c
        nearest = min(nearest, distance(origin, (
            (1 - 2 * (y * y + z * z)) * bx + 2 * (x * y - w * z) * by + 2 * (x * z + w * y) * bz,
            2 * (x * y + w * z) * bx + (1 - 2 * (x * x + z * z)) * by + 2 * (y * z - w * x) * bz,
            2 * (x * z - w * y) * bx + 2 * (y * z + w * x) * by + (1 - 2 * (x * x + y * y)) * bz)))
    return nearest
