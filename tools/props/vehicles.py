"""The vehicles of the city, as JSON for tools/props.mjs: vehicle -> material -> triangles.

1 unit = 1 m, z up, nose towards +x, wheels on z=0. The meshes are built point by point, because
lamps, panes and strips have to follow the curve of the body. Every shell is closed.
"""

import json
import math
import sys

MATS = {
    "paint": ((0.925, 0.902, 0.847), 0.35),
    "body": ((0.925, 0.902, 0.847), 0.4),
    "glass": ((0.106, 0.125, 0.133), 0.1),
    "trim": ((0.173, 0.161, 0.145), 0.7),
    "wheel": ((0.090, 0.086, 0.078), 0.85),
    "rim": ((0.561, 0.561, 0.541), 0.4),
    "front": ((0.965, 0.925, 0.820), 0.3),
    "rear": ((0.612, 0.267, 0.204), 0.4),
}


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def mul(a, s):
    return tuple(x * s for x in a)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def unit(a):
    n = math.sqrt(dot(a, a)) or 1
    return mul(a, 1 / n)


def lerp(a, b, t):
    return add(a, mul(sub(b, a), t))


class Model:
    def __init__(self):
        self.parts = {}

    def shell(self, mat, verts, faces):
        tris = [(f[0], f[i], f[i + 1]) for f in faces for i in range(1, len(f) - 1)]
        vol = sum(dot(verts[a], cross(verts[b], verts[c])) for a, b, c in tris)
        if vol < 0:
            tris = [(a, c, b) for a, b, c in tris]
        self.parts.setdefault(mat, []).append((verts, tris))

    def loft(self, mat, rings, caps=(None, None)):
        n = len(rings[0])
        V = [p for r in rings for p in r]
        F = []
        for k in range(len(rings) - 1):
            for i in range(n):
                j = (i + 1) % n
                F.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
        for end, (ring, centre) in enumerate(zip((0, len(rings) - 1), caps)):
            ids = [ring * n + i for i in range(n)]
            if end == 0:
                ids = ids[::-1]
            if centre is None:
                F.append(tuple(ids))
            else:
                c = len(V)
                V.append(centre)
                F += [(c, ids[i], ids[(i + 1) % n]) for i in range(n)]
        self.shell(mat, V, F)

    def box(self, mat, x0, x1, y0, y1, z0, z1):
        self.loft(mat, [[(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)] for x in (x0, x1)])

    # a decal: visible polygon lifted off the surface, closed by one buried apex
    def tent(self, mat, poly, out, lift=0.012, depth=0.03):
        out = unit(out)
        P = [add(p, mul(out, lift)) for p in poly]
        c = mul((sum(p[0] for p in P), sum(p[1] for p in P), sum(p[2] for p in P)), 1 / len(P))
        n = len(P)
        V = P + [sub(c, mul(out, depth))]
        self.shell(mat, V, [tuple(range(n))] + [(n, (i + 1) % n, i) for i in range(n)])

    # two visible faces around a vertical corner, closed by a hidden third
    def wrap(self, mat, a, b, c, na, nc, lift=0.012):
        bottom = [a[0], b[0], c[0]]
        top = [a[1], b[1], c[1]]
        off = [mul(unit(na), lift), mul(unit(add(unit(na), unit(nc))), lift * 1.4), mul(unit(nc), lift)]
        V = [add(p, o) for p, o in zip(bottom, off)] + [add(p, o) for p, o in zip(top, off)]
        self.shell(mat, V, [(0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5), (0, 2, 1), (3, 4, 5)])

    def wheel(self, x, side, yout, r, width=0.22, segs=9, rim=0.64):
        def circle(y, rad, n, turn=0.0):
            return [
                (
                    x + rad * math.cos(2 * math.pi * (i + turn) / n),
                    side * y,
                    r + rad * math.sin(2 * math.pi * (i + turn) / n),
                )
                for i in range(n)
            ]

        # a flat edge at the bottom would float; turning by a quarter step puts a vertex on the ground
        turn = 3 * segs / 4.0 % 1
        outer = circle(yout, r, segs, turn)
        inner = circle(yout - width, r, segs, turn)
        V = outer + inner + [(x, side * (yout - width), r)]
        c = 2 * segs
        F = [tuple(range(segs))]
        for i in range(segs):
            j = (i + 1) % segs
            F += [(i, i + segs, j + segs, j), (c, j + segs, i + segs)]
        self.shell("wheel", V, F)
        hexa = circle(yout + 0.014, r * rim, 6)
        V = hexa + [(x, side * (yout - 0.04), r)]
        self.shell("rim", V, [tuple(range(6))] + [(6, (i + 1) % 6, i) for i in range(6)])

    def tris(self):
        return sum(len(t) for s in self.parts.values() for _, t in s)

    def bounds(self):
        P = [v for s in self.parts.values() for V, T in s for t in T for v in (V[i] for i in t)]
        return [(min(p[k] for p in P), max(p[k] for p in P)) for k in range(3)]

    def packed(self):
        """By material: colour, roughness and the corners of the triangles in a row."""
        return {
            mat: {
                "color": MATS[mat][0],
                "roughness": MATS[mat][1],
                "corners": [round(c, 4) for V, T in shells for t in T for i in t for c in V[i]],
            }
            for mat, shells in self.parts.items()
        }


def interp(pts, x):
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, v0), (x1, v1) in zip(pts, pts[1:]):
        if x <= x1:
            return v0 + (v1 - v0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


class Body:
    """Lower body: rings of sill, shoulder and belt along x, with the wheel arches lifting the sill."""

    def __init__(
        self,
        m,
        mat,
        L,
        W,
        top,
        axles,
        r,
        sill,
        shoulder,
        plan,
        extra=(),
        arch_gap=0.07,
        bulge=0.035,
        tuck=0.075,
        keep=(),
    ):
        self.m, self.L, self.W, self.top, self.sill = m, L, W, top, sill
        self.shoulder, self.plan, self.tuck = shoulder, plan, tuck
        R = r + arch_gap
        zs = {}
        for ax in axles:
            for dx, z in ((-R * 1.04, sill), (-R * 0.62, r + R * 0.98), (R * 0.62, r + R * 0.98), (R * 1.04, sill)):
                zs[round(ax + dx, 3)] = z
        lo, hi = -L / 2 + bulge, L / 2 - bulge
        for x in [lo, hi] + [p[0] for p in plan] + list(extra):
            x = round(min(max(x, lo), hi), 3)
            near = x not in (round(lo, 3), round(hi, 3)) and any(abs(x - q) < 0.2 for q in list(zs) + [lo, hi])
            if x not in zs and not near and not any(abs(x - ax) < R * 1.04 for ax in axles):
                zs[x] = None
        for x in keep:
            zs.setdefault(x, None)
        self.xs = sorted(zs)
        rings = []
        for x in self.xs:
            end = x in (round(lo, 3), round(hi, 3))
            zb = zs[x] if zs[x] is not None else sill + (0.14 if end else 0)
            y, zsh, zt = self.half(x), self.zsh(x), interp(top, x)
            zsh = max(zsh, zb + 0.05)
            half = [(y - 0.035, zb), (y, zsh), (y - tuck, max(zt, zsh + 0.03))]
            rings.append([(x, -a, z) for a, z in half] + [(x, a, z) for a, z in half[::-1]])
        self.rings = rings
        caps = []
        for ring, x in ((rings[0], -L / 2), (rings[-1], L / 2)):
            caps.append((x, 0, (ring[0][2] + ring[2][2]) / 2))
        m.loft(mat, rings, tuple(caps))

    def half(self, x):
        return self.W / 2 * interp(self.plan, x)

    def zsh(self, x):
        return min(interp(self.shoulder, x), interp(self.top, x) - 0.07)

    def lamps(self, mat, front, z0, z1, width, back):
        ring = self.rings[-1 if front else 0]
        s = 1 if front else -1
        x = ring[0][0]
        xb = x - s * back
        for side in (-1, 1):
            y = self.half(x)
            yb = self.half(xb)

            def surf(yy, z):
                # half width of the ring section at height z
                zsh = max(self.zsh(x), ring[0][2] + 0.05)
                if z > zsh:
                    return yy - self.tuck * min(1, (z - zsh) / max(0.03, interp(self.top, x) - zsh))
                return yy - 0.035 * min(1, (zsh - z) / max(0.05, zsh - ring[0][2]))

            a = [(x + s * 0.02, side * (y - width), z) for z in (z0, z1)]
            b = [(x, side * surf(y, z), z) for z in (z0, z1)]
            c = [(xb, side * surf(yb, z), z) for z in (z0, z1)]
            self.m.wrap(mat, a, b, c, (s, 0, 0), (0, side, 0), 0.018)

    def endplate(self, mat, front, y0, y1, z0, z1, lift=0.012):
        s = 1 if front else -1
        x = s * self.L / 2
        if y0 >= 0 or y1 <= 0:
            x -= s * 0.015
        self.m.tent(mat, [(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], (s, 0, 0), lift, 0.06)

    def sidestrip(self, mat, x0, x1, z0, z1, lift=0.012):
        for side in (-1, 1):
            pts = []
            for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1)):
                y, zsh = self.half(x), self.zsh(x)
                yy = y - 0.035 * min(1, max(0, (zsh - z) / max(0.05, zsh - self.sill)))
                pts.append((x, side * yy, z))
            self.m.tent(mat, pts, (0, side, 0), lift, 0.05)


class Cabin:
    """Greenhouse: base and roof outlines with a bowed windscreen and rear window; glass is laid on as panes."""

    def __init__(self, m, mat, base, roof, zb, zr, yb, yr, H, bow=0.07):
        (xc, xa), (x0, x1) = base, roof
        self.m, self.zb, self.zr, self.yb, self.yr = m, zb, zr, yb, yr
        self.a, self.a1, self.c, self.c0, self.bow = xa, x1, xc, x0, bow

        def ring(front, rear, y, z, b):
            return [
                (front + b, 0, z),
                (front, y, z),
                (rear, y, z),
                (rear - b * 0.7, 0, z),
                (rear, -y, z),
                (front, -y, z),
            ]

        top = ring(x1, x0, yr, zr, bow)
        crown = ring(x1 - 0.14, x0 + 0.12, yr - 0.12, H, bow * 0.6)
        k = -0.08 / (zr - zb)
        low = ring(xa + (x1 - xa) * k, xc + (x0 - xc) * k, yb + (yr - yb) * k, zb - 0.08, bow)
        # prolong the faces below the belt so no gap opens over the body
        m.loft(mat, [low, top, crown])

    def at(self, x_base, x_top, t, side):
        return (
            x_base + (x_top - x_base) * t,
            side * (self.yb + (self.yr - self.yb) * t),
            self.zb + (self.zr - self.zb) * t,
        )

    def side_pane(self, lo, hi, t0=0.07, t1=0.9):
        (b0, b1), (u0, u1) = lo, hi
        for side in (-1, 1):
            poly = [
                self.at(b0, u0, t0, side),
                self.at(b1, u1, t0, side),
                self.at(b1, u1, t1, side),
                self.at(b0, u0, t1, side),
            ]
            n = (0, side * (self.zr - self.zb), self.yb - self.yr)
            self.m.tent("glass", poly, n)

    def end_pane(self, front, t0=0.07, t1=0.92, inset=0.07):
        xb, xt = (self.a, self.a1) if front else (self.c, self.c0)
        s = 1 if front else -1
        k = 1 if front else 0.7

        def pt(t, f):
            y = self.yb + (self.yr - self.yb) * t - inset
            x = xb + (xt - xb) * t + s * self.bow * k * (1 - abs(f))
            return (x, f * y, self.zb + (self.zr - self.zb) * t)

        n = unit((s * (self.zr - self.zb), 0, s * (xb - xt)))
        V = [add(pt(t, f), mul(n, 0.014)) for t in (t0, t1) for f in (-1, 0, 1)]
        mid = lerp(pt((t0 + t1) / 2, 0), pt((t0 + t1) / 2, 1), 0.0)
        V.append(sub(mid, mul(n, 0.12)))
        # the bowed pane stays just proud of the bowed face because both use the same three columns
        ring = [0, 1, 2, 5, 4, 3]
        F = [(0, 1, 4, 3), (1, 2, 5, 4)] + [(6, ring[(i + 1) % 6], ring[i]) for i in range(6)]
        self.m.shell("glass", V, F)

    def mirrors(self, x, z, y, mat="paint", s=1.0):
        for side in (-1, 1):
            a = [
                (x - 0.02, side * (y - 0.04), z),
                (x + 0.06, side * (y + 0.17 * s), z + 0.01),
                (x - 0.06, side * (y + 0.17 * s), z + 0.01),
            ]
            V = a + [(p[0], p[1], p[2] + 0.12 * s) for p in a]
            self.m.shell(mat, V, [(0, 1, 2), (3, 5, 4), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)])


def wheels(m, axles, W, r, inset=0.065, **kw):
    for x in axles:
        for side in (-1, 1):
            m.wheel(x, side, W / 2 - inset, r, **kw)


def plan_of(L, axles, r, nose=0.82, tail=0.90, gap=0.07):
    h, reach = L / 2, 1.04 * (r + gap)
    return [
        (-h, tail - 0.03),
        (-h + 0.035, tail),
        (axles[0] - reach, 0.99),
        (axles[0], 1),
        (axles[1], 1),
        (axles[1] + reach, 0.99),
        (h - 0.035, nose),
    ]


def common(m, b, axles, r, W, L, sill_z, sills=True):
    lo, hi = axles
    m.box("trim", -L / 2 + 0.32, L / 2 - 0.32, -W / 2 + 0.29, W / 2 - 0.29, sill_z + 0.02, 2 * r + 0.1)
    if sills:
        b.sidestrip("trim", lo + r + 0.11, hi - r - 0.11, sill_z + 0.01, sill_z + 0.13)
    b.endplate("trim", False, -W * 0.34, W * 0.34, sill_z + 0.16, sill_z + 0.30)


def plates(b, zf, zr):
    b.endplate("front", True, -0.19, 0.19, zf, zf + 0.11, 0.028)
    b.endplate("front", False, -0.19, 0.19, zr, zr + 0.12, 0.028)


def hatch(m):
    L, W, H, r = 3.9, 1.72, 1.48, 0.31
    axles = (-1.25, 1.19)
    top = [(-1.95, 0.95), (-1.6, 1.00), (0.85, 0.94), (1.55, 0.90), (1.95, 0.81)]
    b = Body(
        m,
        "paint",
        L,
        W,
        top,
        axles,
        r,
        0.22,
        [(-1.95, 0.82), (1.95, 0.78)],
        plan_of(L, axles, r, tail=0.965),
        extra=(0.78,),
    )
    c = Cabin(m, "paint", (-1.81, 0.86), (-1.48, 0.12), 0.95, 1.41, 0.76, 0.645, H)
    c.end_pane(True)
    c.end_pane(False, 0.2, 0.9, 0.09)
    c.side_pane((-0.19, 0.69), (-0.19, 0.12))
    c.side_pane((-1.20, -0.29), (-1.14, -0.29))
    c.mirrors(0.70, 0.95, 0.77)
    common(m, b, axles, r, W, L, 0.22)
    b.lamps("front", True, 0.62, 0.76, 0.32, 0.20)
    b.endplate("trim", True, -0.40, 0.40, 0.39, 0.73)
    b.lamps("rear", False, 0.80, 0.97, 0.26, 0.16)
    plates(b, 0.465, 0.62)
    wheels(m, axles, W, r)


def sedan(m, sign=False):
    L, W, H, r = 4.45, 1.75, 1.46, 0.315
    axles = (-1.30, 1.40)
    top = [(-2.22, 0.98), (-1.45, 1.03), (-0.5, 0.95), (1.0, 0.92), (1.9, 0.87), (2.22, 0.79)]
    b = Body(
        m,
        "paint",
        L,
        W,
        top,
        axles,
        r,
        0.22,
        [(-2.22, 0.84), (2.22, 0.76)],
        plan_of(L, axles, r, 0.82, 0.90),
        extra=(0.92,),
    )
    c = Cabin(m, "paint", (-1.55, 0.98), (-0.85, 0.22), 0.94, 1.39, 0.773, 0.64, H)
    c.end_pane(True)
    c.end_pane(False, 0.1, 0.9, 0.09)
    c.side_pane((-0.07, 0.82), (-0.07, 0.22))
    c.side_pane((-1.12, -0.17), (-0.74, -0.17))
    c.mirrors(0.82, 0.93, 0.78)
    common(m, b, axles, r, W, L, 0.22)
    b.lamps("front", True, 0.61, 0.75, 0.34, 0.22)
    b.endplate("trim", True, -0.39, 0.39, 0.39, 0.72)
    b.lamps("rear", False, 0.83, 0.96, 0.36, 0.18)
    plates(b, 0.455, 0.60)
    wheels(m, axles, W, r)
    if sign:
        m.loft(
            "front",
            [
                [(x0, -0.25, 1.45), (x0, 0.25, 1.45), (x1, 0.21, 1.59), (x1, -0.21, 1.59)]
                for x0, x1 in ((-0.42, -0.39), (-0.18, -0.21))
            ],
        )


def taxi(m):
    sedan(m, True)


def suv(m):
    L, W, _H, r = 4.4, 1.8, 1.64, 0.34
    axles = (-1.32, 1.36)
    top = [(-2.2, 1.08), (-1.5, 1.14), (0.95, 1.06), (1.85, 1.02), (2.2, 0.94)]
    b = Body(
        m,
        "paint",
        L,
        W,
        top,
        axles,
        r,
        0.29,
        [(-2.2, 0.93), (2.2, 0.91)],
        plan_of(L, axles, r, 0.85, 0.97, 0.075),
        extra=(0.95,),
        arch_gap=0.075,
    )
    c = Cabin(m, "paint", (-2.06, 0.98), (-1.86, 0.32), 1.07, 1.58, 0.80, 0.685, 1.64)
    c.end_pane(True)
    c.end_pane(False, 0.3, 0.9, 0.09)
    c.side_pane((-0.08, 0.81), (-0.08, 0.32))
    c.side_pane((-1.12, -0.19), (-1.07, -0.19))
    c.side_pane((-1.84, -1.24), (-1.65, -1.19), 0.12, 0.86)
    c.mirrors(0.82, 1.06, 0.82)
    common(m, b, axles, r, W, L, 0.29, False)
    for side in (-1, 1):
        m.tent(
            "trim",
            [
                (-1.5, side * 0.55, 1.655),
                (0.05, side * 0.55, 1.655),
                (0.05, side * 0.50, 1.655),
                (-1.5, side * 0.50, 1.655),
            ],
            (0, 0, 1),
            0.02,
            0.07,
        )
    b.lamps("front", True, 0.77, 0.91, 0.34, 0.20)
    b.endplate("trim", True, -0.43, 0.43, 0.47, 0.88)
    b.lamps("rear", False, 0.92, 1.10, 0.25, 0.14)
    plates(b, 0.575, 0.72)
    wheels(m, axles, W, r, width=0.24)


def pickup(m):
    L, W, H, r = 5.0, 1.82, 1.7, 0.34
    axles = (-1.50, 1.60)
    top = [(-2.5, 0.90), (-0.86, 0.90), (-0.80, 1.11), (1.15, 1.08), (2.2, 1.05), (2.5, 0.98)]
    b = Body(
        m,
        "paint",
        L,
        W,
        top,
        axles,
        r,
        0.33,
        [(-2.5, 0.80), (2.5, 0.92)],
        plan_of(L, axles, r, 0.86, 0.95, 0.08),
        extra=(1.18,),
        keep=(-0.86, -0.80),
        arch_gap=0.08,
    )
    c = Cabin(m, "paint", (-0.86, 1.20), (-0.76, 0.54), 1.10, 1.64, 0.81, 0.695, H)
    c.end_pane(True)
    c.end_pane(False, 0.25, 0.86, 0.1)
    c.side_pane((0.24, 1.03), (0.24, 0.54))
    c.side_pane((-0.74, 0.14), (-0.66, 0.14))
    c.mirrors(1.04, 1.09, 0.83, s=1.1)
    # bed walls and tailgate, open on top
    for side in (-1, 1):
        m.loft(
            "paint",
            [
                [
                    (x, side * (W / 2 - 0.17), 0.86),
                    (x, side * (W / 2 - 0.015), 0.86),
                    (x, side * (W / 2 - 0.075), 1.17),
                    (x, side * (W / 2 - 0.17), 1.17),
                ]
                for x in (-2.47, -0.90)
            ],
        )
    m.box("paint", -2.48, -2.38, -W / 2 + 0.17, W / 2 - 0.17, 0.86, 1.155)
    m.tent(
        "trim",
        [(-2.38, -0.74, 0.91), (-0.88, -0.74, 0.91), (-0.88, 0.74, 0.91), (-2.38, 0.74, 0.91)],
        (0, 0, 1),
        0.012,
        0.05,
    )
    common(m, b, axles, r, W, L, 0.33)
    b.lamps("front", True, 0.79, 0.94, 0.34, 0.20)
    b.endplate("trim", True, -0.44, 0.44, 0.51, 0.92)
    b.lamps("rear", False, 0.55, 0.80, 0.18, 0.09)
    plates(b, 0.585, 0.66)
    wheels(m, axles, W, r, width=0.25)


def van(m):
    L, W, H, r = 5.4, 2.0, 2.4, 0.34
    axles = (-1.55, 1.82)
    top = [(-2.7, 1.20), (1.9, 1.18), (2.45, 1.05), (2.7, 0.90)]
    b = Body(
        m,
        "paint",
        L,
        W,
        top,
        axles,
        r,
        0.32,
        [(-2.7, 0.85), (2.7, 0.78)],
        plan_of(L, axles, r, 0.83, 0.97, 0.08),
        extra=(1.9,),
        tuck=0.045,
        arch_gap=0.08,
    )
    c = Cabin(m, "paint", (-2.66, 2.08), (-2.63, 1.22), 1.17, 2.31, 0.933, 0.86, H, bow=0.09)
    c.end_pane(True, 0.07, 0.86, 0.09)
    c.side_pane((0.78, 1.90), (0.78, 1.22), 0.05, 0.74)
    c.mirrors(1.80, 1.28, 0.95, "trim", 1.45)
    for side in (-1, 1):
        m.tent(
            "glass",
            [
                (-2.684, side * 0.06, 1.62),
                (-2.684, side * 0.70, 1.62),
                (-2.672, side * 0.68, 2.02),
                (-2.672, side * 0.06, 2.02),
            ],
            (-1, 0, 0),
            0.015,
            0.06,
        )
    common(m, b, axles, r, W, L, 0.32)
    b.sidestrip("trim", -0.55, 0.9, 0.72, 0.82)
    b.lamps("front", True, 0.66, 0.83, 0.33, 0.20)
    b.endplate("trim", True, -0.49, 0.49, 0.50, 0.80)
    b.lamps("rear", False, 0.86, 1.16, 0.18, 0.09)
    plates(b, 0.52, 0.86)
    wheels(m, axles, W, r, width=0.25)


def truck(m):
    W, r = 2.2, 0.40
    front, rear = 2.55, -1.95
    # cab: a short lower body moved to the nose
    sub_m = Model()
    L = 1.95
    b = Body(
        sub_m,
        "paint",
        L,
        2.12,
        [(-0.975, 1.62), (0.55, 1.60), (0.975, 1.45)],
        (front - 2.425,),
        r,
        0.55,
        [(-0.975, 1.15), (0.975, 1.12)],
        plan_of(L, (front - 2.425, front - 2.425), r, 0.93, 0.98, 0.08),
        tuck=0.04,
        arch_gap=0.08,
        bulge=0.03,
    )
    c = Cabin(sub_m, "paint", (-0.95, 0.90), (-0.92, 0.62), 1.59, 2.45, 0.995, 0.92, 2.52, bow=0.08)
    c.end_pane(True, 0.05, 0.88, 0.09)
    c.side_pane((-0.08, 0.78), (-0.08, 0.54), 0.04, 0.82)
    c.mirrors(0.74, 1.66, 1.02, "trim", 1.5)
    b.endplate("trim", True, -0.66, 0.66, 0.98, 1.34)
    b.endplate("trim", True, -0.96, 0.96, 0.56, 0.84, 0.02)
    b.lamps("front", True, 0.86, 1.02, 0.34, 0.18)
    b.endplate("front", True, -0.2, 0.2, 0.64, 0.76, 0.045)
    for mat, shells in sub_m.parts.items():
        for V, T in shells:
            m.parts.setdefault(mat, []).append(([(v[0] + 2.425, v[1], v[2]) for v in V], T))
    m.box("trim", -3.15, 2.9, -0.55, 0.55, 0.50, 0.86)
    m.box("paint", -3.40, 1.22, -W / 2, W / 2, 1.00, 3.00)
    # tail lift folded under the doors
    m.box("trim", -3.40, -3.30, -1.02, 1.02, 0.62, 0.98)
    m.tent(
        "rim",
        [(-3.40, -0.012, 1.08), (-3.40, 0.012, 1.08), (-3.40, 0.012, 2.92), (-3.40, -0.012, 2.92)],
        (-1, 0, 0),
        0.008,
        0.04,
    )
    for side in (-1, 1):
        m.tent(
            "rear",
            [
                (-3.40, side * 0.72, 0.74),
                (-3.40, side * 1.0, 0.74),
                (-3.40, side * 1.0, 0.86),
                (-3.40, side * 0.72, 0.86),
            ],
            (-1, 0, 0),
            0.016,
            0.05,
        )
        m.box("trim", rear - 0.50, rear + 0.50, side * 0.72, side * 1.08, 0.88, 0.94)
        m.tent(
            "trim",
            [
                (-1.25, side * 1.04, 0.55),
                (1.0, side * 1.04, 0.55),
                (1.0, side * 1.04, 0.85),
                (-1.25, side * 1.04, 0.85),
            ],
            (0, side, 0),
            0.01,
            0.12,
        )
    wheels(m, (front,), 2.12, r, width=0.28)
    wheels(m, (rear,), 2.16, r, width=0.46)


def bus(m):
    L, W, r = 11.5, 2.5, 0.50
    axles = (-2.85, 3.55)
    top = [(-5.75, 2.70), (5.75, 2.70)]
    plan = [(-5.75, 0.95), (-5.715, 0.95), (-5.45, 1), (5.35, 1), (5.715, 0.91)]
    b = Body(m, "body", L, W, top, axles, r, 0.34, [(-5.75, 1.15), (5.75, 1.15)], plan, tuck=0.0, arch_gap=0.09)

    def roof_ring(x, k):
        y = W / 2 * k - 0.035
        return [
            (x, -y, 2.66),
            (x, -y + 0.04, 2.84),
            (x, -y + 0.24, 2.96),
            (x, y - 0.24, 2.96),
            (x, y - 0.04, 2.84),
            (x, y, 2.66),
        ]

    m.loft("body", [roof_ring(x, k) for x, k in ((-5.70, 0.95), (-5.45, 1), (5.35, 1), (5.68, 0.91))])

    def pane(mat, side, x0, x1, z0, z1, lift=0.014):
        def y(x, z):
            return b.half(x)

        m.tent(
            mat,
            [
                (x0, side * y(x0, z0), z0),
                (x1, side * y(x1, z0), z0),
                (x1, side * y(x1, z1), z1),
                (x0, side * y(x0, z1), z1),
            ],
            (0, side, 0),
            lift,
            0.06,
        )

    # left side: an even run of windows
    x = -5.30
    for _i in range(7):
        pane("glass", 1, x, x + 1.40, 1.42, 2.52)
        x += 1.52
    # right side (y < 0): front door, middle door and windows between them
    for x0, x1 in ((4.30, 5.30), (-1.20, 0.10)):
        mid = (x0 + x1) / 2
        pane("glass", -1, x0, mid - 0.035, 0.46, 2.50, 0.022)
        pane("glass", -1, mid + 0.035, x1, 0.46, 2.50, 0.022)
        pane("trim", -1, x0 - 0.07, x1 + 0.07, 0.38, 2.58)
    for x0, x1 in ((-5.30, -3.95), (-3.83, -2.60), (-2.48, -1.39), (0.29, 1.56), (1.68, 2.90), (3.02, 4.11)):
        pane("glass", -1, x0, x1, 1.42, 2.52)
    pane("rear", 1, -5.43, 5.33, 1.06, 1.27, 0.016)
    for x0, x1 in ((-5.43, -1.30), (0.20, 4.20)):
        pane("rear", -1, x0, x1, 1.06, 1.27, 0.016)

    def end(mat, s, y0, y1, z0, z1, lift=0.014):
        m.tent(
            mat, [(s * 5.75, y0, z0), (s * 5.75, y1, z0), (s * 5.75, y1, z1), (s * 5.75, y0, z1)], (s, 0, 0), lift, 0.08
        )

    end("glass", 1, -1.05, 1.05, 1.40, 2.50)
    end("trim", 1, -0.72, 0.72, 2.56, 2.70)
    end("glass", -1, -0.95, 0.95, 1.65, 2.45)
    end("rear", 1, -1.08, 1.08, 1.08, 1.27)
    end("trim", 1, -1.05, 1.05, 0.50, 0.72)
    end("trim", -1, -0.8, 0.8, 0.62, 1.30)
    end("front", 1, -0.2, 0.2, 0.55, 0.67, 0.03)
    b.lamps("front", True, 0.78, 0.96, 0.40, 0.14)
    b.lamps("rear", False, 0.78, 1.08, 0.18, 0.08)
    # roof air conditioning
    m.loft(
        "body",
        [
            [(x, -w, 2.94), (x, w, 2.94), (x, w - 0.12, z), (x, -w + 0.12, z)]
            for x, w, z in ((-2.6, 0.80, 3.0), (-2.3, 0.85, 3.10), (0.2, 0.85, 3.10), (0.6, 0.80, 2.99))
        ],
    )
    for side in (-1, 1):
        m.shell(
            "trim",
            [
                (5.45, side * 1.20, 2.35),
                (5.90, side * 1.36, 2.30),
                (5.86, side * 1.44, 2.30),
                (5.45, side * 1.20, 2.45),
                (5.90, side * 1.36, 2.62),
                (5.86, side * 1.44, 2.62),
            ],
            [(0, 1, 2), (3, 5, 4), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)],
        )
    m.box("trim", -5.3, 5.3, -W / 2 + 0.42, W / 2 - 0.42, 0.30, 1.12)
    wheels(m, axles, W, r, width=0.34, segs=12, rim=0.60)


VEHICLES = {
    "hatch": hatch,
    "sedan": sedan,
    "suv": suv,
    "pickup": pickup,
    "van": van,
    "taxi": taxi,
    "bus": bus,
    "truck": truck,
}

if __name__ == "__main__":
    vehicles = {}
    for name, build in VEHICLES.items():
        model = Model()
        build(model)
        vehicles[name] = model.packed()
    json.dump(vehicles, sys.stdout)
