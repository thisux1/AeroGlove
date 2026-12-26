"""
The places to fly in, as the distance sensor sees them and as the drone hits them. World
axes and metres, as in quad.py. The page draws the same ones: the attic is in attic.js, and
the city comes from plan.js. Furniture, trees, cars and hoops are not here.
"""

from math import cos, floor, pi, sin

HARD_HIT = 0.8  # m/s into a wall that ends the flight
REACH = 0.1  # from the middle of the drone to its guards

# Each plane as (nx, ny, nz, d): inside the room, nx*x + ny*y + nz*z < d.
_SLOPE = (6.6 - 1.6) / 6
FRONT = 7.2
PLANES = (
    (1, 0, 0, FRONT), (-1, 0, 0, 6),
    (0, 1, 0, 6), (0, -1, 0, 6),
    (0, 0, -1, 0),
    (0, _SLOPE, 1, 6.6), (0, -_SLOPE, 1, 6.6),
)


class Attic:
    ceiling = 3.0
    AREA = 4.0  # taped on the floor: the drone does not cross it, except towards the window

    def distance(self, origin, direction):
        nearest = 1e9
        for nx, ny, nz, d in PLANES:
            towards = nx * direction[0] + ny * direction[1] + nz * direction[2]
            if towards > 1e-9:
                gap = d - (nx * origin[0] + ny * origin[1] + nz * origin[2])
                nearest = min(nearest, max(0.0, gap) / towards)
        return nearest

    def ground(self, pos):
        return 0.0

    def wet(self, pos):
        return False

    def climb(self, pos, rate):
        return rate

    def hold(self, pos, vel):
        """Keep the drone inside. True when it hit something too hard to fly on."""
        crashed = False
        for i in range(2):
            low, high = -self.AREA, FRONT - 0.12 if i == 0 else self.AREA
            if not low <= pos[i] <= high:
                crashed = crashed or (pos[i] > self.AREA and vel[i] > HARD_HIT and i == 0)
                pos[i] = max(low, min(high, pos[i]))
                vel[i] = 0.0
        return crashed


class City:
    """Boxes standing on a plain, with a river. Each cell of a grid knows the ones that touch it."""

    CELL = 2.0
    SIGHT = 6.0  # farther than any sensor here sees

    def __init__(self, boxes, bounds, ceiling, river, water):
        self.ceiling = ceiling
        self.bounds, self.river, self.water = bounds, river, water
        self.cells = {}
        for box in boxes:
            box = tuple(box)
            for i in range(self._cell(box[0] - REACH), self._cell(box[1] + REACH) + 1):
                for j in range(self._cell(box[2] - REACH), self._cell(box[3] + REACH) + 1):
                    self.cells.setdefault(i * 4096 + j, []).append(box)

    def _cell(self, v):
        return floor(v / self.CELL)

    def _near(self, x, y):
        return self.cells.get(floor(x / self.CELL) * 4096 + floor(y / self.CELL), ())

    def wet(self, pos):
        return self.river[0] < pos[1] < self.river[1] and pos[2] <= 0

    def climb(self, pos, rate):
        """Going down ends just above the roof or the river: here it is a game, not a rehearsal."""
        return max(rate, -3 * (pos[2] - self.ground(pos) - 0.12))

    def ground(self, pos):
        """Height of the street, the water or the roof below."""
        x, y, z = pos
        top = self.water if self.river[0] < y < self.river[1] else 0.0
        for x0, x1, y0, y1, _, z1 in self._near(x, y):
            if top < z1 <= z + 0.05 and x0 < x < x1 and y0 < y < y1:
                top = z1
        return top

    def hold(self, pos, vel):
        crashed = False
        for i in range(2):
            low, high = self.bounds[i]
            if not low <= pos[i] <= high:
                pos[i] = max(low, min(high, pos[i]))
                vel[i] = 0.0
        for box in self._near(pos[0], pos[1]):
            # Which side is the closest way out? Standing on a roof is not a hit: see ground().
            side, out = 0, 1e9
            for i in range(6):
                axis = i >> 1
                reach = REACH if axis < 2 else 0.05
                depth = pos[axis] - box[i] + reach if i % 2 == 0 else box[i] - pos[axis] + (reach if axis < 2 else 0)
                if depth <= 0:
                    break
                if depth < out:
                    side, out = i, depth
            else:
                axis, sign = side >> 1, 1 if side % 2 else -1
                if side == 5:
                    continue
                if -sign * vel[axis] > HARD_HIT:
                    crashed = True
                pos[axis] += sign * out
                if sign * vel[axis] < 0:
                    vel[axis] = 0.0
        return crashed

    def distance(self, origin, direction):
        x, y, z = origin
        dx, dy, dz = direction
        nearest = self.SIGHT * 1e3
        if dz < -1e-9:
            street = self.water if self.river[0] < y < self.river[1] else 0.0
            nearest = max(0.0, z - street) / -dz
        seen = None
        for step in range(int(self.SIGHT / self.CELL * 2) + 1):
            s = step * self.CELL / 2
            if s > nearest:
                break
            boxes = self._near(x + dx * s, y + dy * s)
            if boxes is seen:
                continue
            seen = boxes
            for box in boxes:
                near, far = 0.0, nearest
                for i in range(3):
                    way = direction[i]
                    low, high = box[2 * i] - origin[i], box[2 * i + 1] - origin[i]
                    if -1e-9 < way < 1e-9:
                        if low > 0 or high < 0:
                            far = -1.0
                            break
                        continue
                    low, high = low / way, high / way
                    if low > high:
                        low, high = high, low
                    near, far = max(near, low), min(far, high)
                    if near > far:
                        break
                if near <= far:
                    nearest = near
        return nearest


attic = here = Attic()


def go(place):
    """Fly somewhere else from now on."""
    global here
    here = place


def distance(origin, direction):
    """Metres from a point inside the place to whatever a ray hits first."""
    return here.distance(origin, direction)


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
