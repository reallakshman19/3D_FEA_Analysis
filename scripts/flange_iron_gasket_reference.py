#!/usr/bin/env python3
"""Independent model of the heat exchanger joint of ORNL/Sub-2913-3 (OSTI 7246900), Appendix A, Fig. A1.

Flanges C-1 and C-2 are bolted to each other with a solid plate and two soft iron gaskets between them.
CalculiX gives how each axisymmetric part answers unit forces on strips of the gasket and unit pressure.
This script joins the parts with an iron gasket that yields, Coulomb friction on the plate and bolts that
resist bending, and follows the test: pressure up and down at each step of the bolt load.

It prints computed over measured slopes of the rotation, for bolt load and for pressure. The yield stress,
the friction and the shape of the head are not in the report: ordinary ranges are shown, nothing is fitted.
Bolt holes are smeared over their ring. Units are inches and pounds. Needs `ccx` and numpy; about 2 minutes.

  python3 scripts/flange_iron_gasket_reference.py [work directory]
"""
import math
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np

E = 3.0e7
STRIPS = 16
TONGUE_IN, TONGUE_OUT, TONGUE_HEIGHT = 13.1875, 13.6875, 0.25
STRIP = (TONGUE_OUT - TONGUE_IN) / STRIPS
BOLT_CIRCLE, BOLTS, HOLE, BOLT_AREA = 28.75, 28, 1.0, 28 * 0.419
OUTSIDE = 30.75
FLANGES = {
    "C1": dict(bore=25.0, t=2.5, g1=0.625, h=0.8125),
    "C2": dict(bore=24.25, t=1.5, g1=1.0, h=2.75),
}
G0 = 0.422
# Straight shell from the hub to the head: 3/8 in. of weld and 4 in.
SHELL = 4.375
# Slopes through the origin of Figs. A3 to A6: minutes per 1000 lb below 550,000 lb, and per psi.
BY_BOLT_LOAD = (0.02092, 0.02759)
BY_PRESSURE = (0.009278, 0.011345)
MINUTES = 60 * 180 / math.pi


def divide(marks, size):
    out = [marks[0]]
    for a, b in zip(marks, marks[1:]):
        n = max(1, math.ceil((b - a) / size - 1e-9))
        out += [a + (b - a) * i / n for i in range(1, n + 1)]
    return out


class Mesh:
    """Eight-node axisymmetric elements on (r, z)."""

    def __init__(self):
        self.ids, self.points, self.elements = {}, [], {"SOLID": [], "HOLES": []}
        self.count = 0

    def node(self, r, z):
        key = (round(r, 6), round(z, 6))
        if key not in self.ids:
            self.points.append(key)
            self.ids[key] = len(self.points)
        return self.ids[key]

    def quad(self, corners, kind="SOLID"):
        middles = [tuple((a + b) / 2 for a, b in zip(corners[i], corners[(i + 1) % 4])) for i in range(4)]
        self.count += 1
        self.elements[kind].append((self.count, [self.node(*p) for p in [*corners, *middles]]))
        return self.count

    def strip(self, i, z):
        at = lambda x: self.node(TONGUE_IN + (i + x) * STRIP, z)
        return [(at(0), 1 / 6), (at(0.5), 4 / 6), (at(1), 1 / 6)]

    def solve(self, folder, supports, steps):
        lines = ["*NODE"] + [f"{i + 1},{r},{z},0" for i, (r, z) in enumerate(self.points)]
        for kind, elements in self.elements.items():
            if elements:
                lines += [f"*ELEMENT,TYPE=CAX8,ELSET={kind}"] + [f"{i}," + ",".join(map(str, e)) for i, e in elements]
        lines += ["*NSET,NSET=ALL,GENERATE", f"1,{len(self.points)}", "*MATERIAL,NAME=STEEL", "*ELASTIC", f"{E},0.3",
                  "*SOLID SECTION,ELSET=SOLID,MATERIAL=STEEL"]
        if self.elements["HOLES"]:
            pitch = math.pi * BOLT_CIRCLE / BOLTS
            area = 1 - math.pi / 4 * HOLE / pitch
            hoop = 0.5 * (area + 1 - HOLE / pitch) * 0.85
            shear = E / 2.6 * area
            lines += ["*MATERIAL,NAME=DRILLED", "*ELASTIC,TYPE=ENGINEERING CONSTANTS",
                      f"{E * area},{E * area},{E * hoop},0.3,0.15,0.15,{shear},{shear * 0.7}", f"{shear * 0.7}",
                      "*SOLID SECTION,ELSET=HOLES,MATERIAL=DRILLED"]
        lines += ["*BOUNDARY", *supports]
        for step in steps:
            lines += ["*STEP", "*STATIC", "*DLOAD,OP=NEW", "*CLOAD,OP=NEW", *step, "*NODE PRINT,NSET=ALL", "U", "*END STEP"]
        os.makedirs(folder, exist_ok=True)
        with open(f"{folder}/a.inp", "w") as f:
            f.write("\n".join(lines) + "\n")
        log = subprocess.run(["ccx", "-i", "a"], cwd=folder, capture_output=True, text=True, env=dict(os.environ, OMP_NUM_THREADS="1"))
        results = []
        with open(f"{folder}/a.dat") as f:
            for line in f:
                words = line.split()
                if "displacements" in line:
                    results.append({})
                elif len(words) == 4 and results:
                    results[-1][int(words[0])] = (float(words[1]), float(words[2]))
        if len(results) != len(steps):
            raise RuntimeError(log.stdout[-1500:])
        return results


def head(kind, ri, z):
    """Points and outward normals of the inside of the head, from the shell to the axis."""
    if kind == "2:1 elliptical":
        out = []
        for i in range(61):
            a = math.pi / 2 * i / 60
            nr, nz = math.cos(a) / ri, 2 * math.sin(a) / ri
            size = math.hypot(nr, nz)
            out.append((ri * math.cos(a), z + ri / 2 * math.sin(a), nr / size, nz / size))
        return out
    crown, knuckle = 2 * ri, 0.12 * ri
    center = ri - knuckle
    depth = math.sqrt((crown - knuckle) ** 2 - center**2)
    turn = math.atan2(depth, center)
    out = []
    for r0, z0, radius, a0, a1 in [(center, 0, knuckle, 0, turn), (0, -depth, crown, turn, math.pi / 2)]:
        n = max(6, int(radius * (a1 - a0) / 0.3))
        for i in range(1 if out else 0, n + 1):
            a = a0 + (a1 - a0) * i / n
            out.append((r0 + radius * math.cos(a), z + z0 + radius * math.sin(a), math.cos(a), math.sin(a)))
    return out


def flange(name, head_kind, folder):
    """Movement of the gasket strips against the bolt seat, and rotation of the ring, per lb and per psi."""
    f, size, mesh = FLANGES[name], 0.125, Mesh()
    ri, g1, t = f["bore"] / 2, f["g1"], f["t"]
    hub, z0, z1 = ri + g1, TONGUE_HEIGHT, TONGUE_HEIGHT + t
    strips = [TONGUE_IN + i * STRIP for i in range(STRIPS + 1)]
    rounded = lambda values: sorted({round(x, 6) for x in values})
    seat, half = BOLT_CIRCLE / 2, HOLE / 2
    outer = divide(rounded([hub, *(x for x in strips if x >= hub), seat - half, seat, seat + half, OUTSIDE / 2]), size)
    radii = rounded([ri + g1 * i / 6 for i in range(6)] + outer + strips)
    across = [(x - ri) / g1 for x in radii if x <= hub + 1e-6]
    wetted = []
    levels = divide([z0, z1], size)
    for a, b in zip(levels, levels[1:]):
        for i, (c, d) in enumerate(zip(radii, radii[1:])):
            drilled = c >= seat - half - 1e-6 and d <= seat + half + 1e-6
            e = mesh.quad([(c, a), (d, a), (d, b), (c, b)], "HOLES" if drilled else "SOLID")
            if i == 0:
                wetted.append((e, "P4"))
            if a == z0 and d <= TONGUE_IN + 1e-6:
                wetted.append((e, "P1"))
    for a, b in ((0, 0.125), (0.125, 0.25)):
        for i, (c, d) in enumerate(zip(strips, strips[1:])):
            e = mesh.quad([(c, a), (d, a), (d, b), (c, b)])
            if i == 0:
                wetted.append((e, "P4"))
    wall = lambda z: g1 + (G0 - g1) * min(1, (z - z1) / f["h"])
    levels = divide([z1, z1 + f["h"]], size) + divide([z1 + f["h"], z1 + f["h"] + SHELL], size)[1:]
    rows = [[(ri + x * wall(z), z) for x in across] for z in levels]
    outward = [[(max(0.0, r + nr * G0 * x) if r > 1e-6 else 0.0, z + nz * G0 * x) for x in across]
               for r, z, nr, nz in head(head_kind, ri, levels[-1])]
    for lower, upper in [*zip(rows, rows[1:]), *zip(outward, outward[1:])]:
        for i in range(len(across) - 1):
            e = mesh.quad([lower[i], lower[i + 1], upper[i + 1], upper[i]])
            if i == 0:
                wetted.append((e, "P4"))
    supports = [f"{mesh.node(seat, z1)},2,2"] + [f"{i + 1},1,1" for i, p in enumerate(mesh.points) if p[0] < 1e-6]
    steps = [["*CLOAD"] + [f"{n},{d},{1e5 * share}" for n, share in mesh.strip(i, 0)] for d in (2, 1) for i in range(STRIPS)]
    steps.append(["*DLOAD"] + [f"{e},{face},100." for e, face in wetted])
    results = mesh.solve(folder, supports, steps)
    scale = [1e5] * (2 * STRIPS) + [100.0]
    middle = [mesh.strip(i, 0)[1][0] for i in range(STRIPS)]
    top, bottom = mesh.node(OUTSIDE / 2, z1), mesh.node(OUTSIDE / 2, z0)
    move = lambda d: np.array([[u[n][d] / q for n in middle] for u, q in zip(results, scale)])
    return dict(z=move(1), r=move(0), turn=np.array([(u[top][0] - u[bottom][0]) / t / q for u, q in zip(results, scale)]))


def plate(folder):
    """Half of the 1 1/4 in. plate, with its 1/8 in. groove, per lb on each strip."""
    mesh, z = Mesh(), 0.5
    groove, edge = TONGUE_IN - 1 / 16, TONGUE_OUT + 1 / 16
    r = divide([0, 11], 1.0) + divide([11, 12.5], 0.25)[1:] + divide([12.5, groove], 1 / 16)[1:] + divide([groove, TONGUE_IN], 1 / 32)[1:]
    r += [TONGUE_IN + i * STRIP for i in range(1, STRIPS + 1)] + divide([TONGUE_OUT, edge], 1 / 32)[1:] + divide([edge, 13.875], 1 / 16)[1:]
    levels = divide([0, z, 0.625], 1 / 16)
    for a, b in zip(levels, levels[1:]):
        for c, d in zip(r, r[1:]):
            if a < z - 1e-9 or c < groove - 1e-6 or d > edge + 1e-6:
                mesh.quad([(c, a), (d, a), (d, b), (c, b)])
    supports = [f"{i + 1},2,2" for i, p in enumerate(mesh.points) if p[1] == 0] + [f"{i + 1},1,1" for i, p in enumerate(mesh.points) if p[0] == 0]
    steps = [["*CLOAD"] + [f"{n},{d},{sign * 1e5 * share}" for n, share in mesh.strip(i, z)] for d, sign in ((2, -1), (1, 1)) for i in range(STRIPS)]
    results = mesh.solve(folder, supports, steps)
    middle = [mesh.strip(i, z)[1][0] for i in range(STRIPS)]
    return dict(z=np.array([[-u[n][1] / 1e5 for n in middle] for u in results]), r=np.array([[u[n][0] / 1e5 for n in middle] for u in results]))


def sides(parts, head_kind, bolt_inertia):
    """Closing (then sliding) of the strips per lb on them, for each flange with its half of the plate."""
    n, p, out = STRIPS, parts["plate"], []
    area = 2 * math.pi * STRIP * (TONGUE_IN + (np.arange(n) + 0.5) * STRIP)
    for name in FLANGES:
        f = parts[name, head_kind]
        c = np.block([[f["z"][:n].T + p["z"][:n].T, f["z"][n:2 * n].T - p["z"][n:].T],
                      [f["r"][:n].T - p["r"][:n].T, f["r"][n:2 * n].T + p["r"][n:].T]])
        by_pressure, turn = np.concatenate([f["z"][-1], f["r"][-1]]), f["turn"]
        # Bolts between two tilted rings bend and turn the ring back. A couple is a force moved across the tongue.
        couple, per_couple = (c[:, 12] - c[:, 3]) / (9 * STRIP), (turn[12] - turn[3]) / (9 * STRIP)
        bolts = 2 * BOLTS * E * bolt_inertia / 5.6
        sign = -1 if per_couple > 0 else 1
        held = bolts / (1 + abs(per_couple) * bolts)
        out.append(dict(area=area, c=c + sign * held * np.outer(couple, turn[:-1]), p=by_pressure + sign * held * couple * turn[-1],
                        turn=turn / (1 + abs(per_couple) * bolts)))
    return out


def test_joint(side, yield_stress, friction, cycled=True):
    """Follows the test and returns computed over measured slopes: bolt load C-1, C-2, pressure C-1, C-2."""
    n, size = STRIPS, 4 * STRIPS + 3
    stiff = 3.3e7 / 0.0625
    harden, shear, stretch = 0.02 * stiff, stiff / 2.6, 6.5 / (E * BOLT_AREA)
    end_area = math.pi * TONGUE_IN**2
    crushed, slipped = [np.zeros(n), np.zeros(n)], [np.zeros(n), np.zeros(n)]
    x = np.zeros(size)
    x[4 * n:4 * n + 2] = 1e-5

    def gasket(j, x, pressure):
        u = side[j]["c"] @ x[2 * n * j:2 * n * (j + 1)] + side[j]["p"] * pressure
        closing = x[4 * n + j] - u[:n]
        trial = stiff * (closing - crushed[j])
        yields = trial > yield_stress + harden * crushed[j]
        stress = np.where(yields, stiff * (yield_stress + harden * closing) / (stiff + harden), np.maximum(trial, 0))
        slope = np.where(yields, stiff * harden / (stiff + harden), np.where(trial > 0, stiff, 0.0))
        rub = -shear * (u[n:] - slipped[j])
        slides = np.abs(rub) >= friction * stress
        return stress, np.where(slides, np.sign(rub) * friction * stress, rub), slope, slides, np.sign(rub), closing, u

    def errors(x, pressure, load, closed):
        r = np.zeros(size)
        for j in (0, 1):
            stress, rub, *_ = gasket(j, x, pressure)
            r[2 * n * j:2 * n * (j + 1)] = x[2 * n * j:2 * n * (j + 1)] - np.concatenate([side[j]["area"] * stress, side[j]["area"] * rub])
            r[4 * n + j] = x[2 * n * j:2 * n * j + n].sum() + end_area * pressure - x[-1]
        r[-1] = x[-1] - load if closed is None else (x[4 * n] + x[4 * n + 1] + stretch * x[-1] - closed) * 1e8
        return r

    def balance(x, pressure, load, closed):
        for _ in range(150):
            r = errors(x, pressure, load, closed)
            if np.abs(r).max() < 1:
                break
            jac = np.zeros((size, size))
            for j in (0, 1):
                part = slice(2 * n * j, 2 * n * (j + 1))
                _, _, slope, slides, way, _, _ = gasket(j, x, pressure)
                a, c = side[j]["area"], side[j]["c"]
                press = -slope[:, None] * c[:n]
                rub = np.where(slides[:, None], friction * way[:, None] * press, -shear * c[n:])
                jac[part, part] = np.eye(2 * n) - np.vstack([a[:, None] * press, a[:, None] * rub])
                jac[part, 4 * n + j] = -np.concatenate([a * slope, a * np.where(slides, friction * way * slope, 0.0)])
                jac[4 * n + j, 2 * n * j:2 * n * j + n] = 1
                jac[4 * n + j, -1] = -1
            if closed is None:
                jac[-1, -1] = 1
            else:
                jac[-1, 4 * n] = jac[-1, 4 * n + 1] = 1e8
                jac[-1, -1] = stretch * 1e8
            move, step, before = np.linalg.lstsq(jac, -r, rcond=None)[0], 1.0, np.linalg.norm(r)
            while step > 0.02 and np.linalg.norm(errors(x + step * move, pressure, load, closed)) > (1 - 0.1 * step) * before:
                step /= 2
            x = x + step * move
        else:
            raise RuntimeError("no balance found")
        for j in (0, 1):
            stress, rub, _, _, _, closing, u = gasket(j, x, pressure)
            crushed[j] = np.maximum(crushed[j], np.where(stress > 0, closing - stress / stiff, crushed[j]))
            slipped[j] = u[n:] + rub / shear
        return x

    turn = lambda x, p: [(side[j]["turn"][:-1] @ x[2 * n * j:2 * n * (j + 1)] + side[j]["turn"][-1] * p) * MINUTES for j in (0, 1)]
    tightened, pressed, load = [], [], 0.0
    loads = [100e3, 225e3, 325e3, 450e3, 545e3, 650e3, 750e3, 850e3]
    for goal in loads:
        for i in range(1, 7):
            x = balance(x, 0.0, load + (goal - load) * i / 6, None)
        load, start = goal, turn(x, 0.0)
        tightened.append((load, *start))
        closed = x[4 * n] + x[4 * n + 1] + stretch * load
        top = min(650, 0.8 * load / end_area) if cycled or goal == loads[-1] else 0
        steps = list(range(50, int(top) + 1, 50))
        for p in steps:
            for q in (p - 25.0, float(p)):
                x = balance(x, q, None, closed)
            now = turn(x, p)
            pressed.append((p, now[0] - start[0], now[1] - start[1]))
        if steps and goal != loads[-1]:
            for p in reversed([0, *steps[:-1]]):
                for q in (p + 25.0, float(p)):
                    x = balance(x, q, None, closed)
            load = x[-1]
    fit = lambda points: sum(a * b for a, b in points) / sum(a * a for a, _ in points)
    return ([1000 * fit([(u[0], u[1 + j]) for u in tightened if u[0] < 550e3]) / BY_BOLT_LOAD[j] for j in (0, 1)]
            + [fit([(o[0], o[1 + j]) for o in pressed]) / BY_PRESSURE[j] for j in (0, 1)])


def row(job):
    parts, label, head_kind, inertia, yield_stress, friction, cycled = job
    return label, test_joint(sides(parts, head_kind, inertia), yield_stress, friction, cycled)


def main():
    work = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="iron_gasket_")
    heads, workers = ("2:1 elliptical", "torispherical"), min(6, os.cpu_count() or 1)
    with ThreadPoolExecutor(workers) as pool:
        jobs = {(name, kind): pool.submit(flange, name, kind, f"{work}/{name}_{kind[0]}") for name in FLANGES for kind in heads}
        jobs["plate"] = pool.submit(plate, f"{work}/plate")
        parts = {key: job.result() for key, job in jobs.items()}
    root, shank = 0.0164, 0.0288
    rows = [("elastic gasket, no friction, no bolt bending, pressed once", heads[0], 0.0, 1e12, 0.0, False),
            ("the same, gasket yields at 30 ksi", heads[0], 0.0, 30e3, 0.0, False)]
    for kind in heads:
        for inertia, bolt in ((root, "thread"), (shank, "shank")):
            for yield_stress in (25e3, 30e3, 35e3):
                for friction in (0.1, 0.15, 0.2, 0.3):
                    rows.append((f"{kind}, bolts bend as {bolt}, {yield_stress / 1e3:.0f} ksi, friction {friction}", kind, inertia, yield_stress, friction, True))
    print(f"{'computed over measured rotation':66} bolt load C-1  C-2 | pressure C-1  C-2")
    with ProcessPoolExecutor(workers) as pool:
        for label, r in pool.map(row, [(parts, *r) for r in rows]):
            print(f"{label:66} {r[0]:13.2f} {r[1]:4.2f} | {r[2]:12.2f} {r[3]:4.2f}", flush=True)


if __name__ == "__main__":
    main()
