#!/usr/bin/env python3
"""Axisymmetric CalculiX model of a hub flange, independent of the 3D kernel.

Gives the reference values of `bolt_load_under_pressure_agrees_with_an_axisymmetric_model` in
crates/fea-kernel-rs/src/flange_benchmarks.rs. Needs CalculiX (`ccx`) on the path.
Units: inch, lb, psi. The bolt load acts on the bolt circle, the gasket reacts on its mean diameter.
"""
import math
import os
import subprocess
import tempfile

E = 3.0e7


def split(a, b, n):
    return [a + (b - a) * i / n for i in range(n + 1)]


def solve(A, B, t, g0, g1, h, C, G, bolt_load, pressure, pipe_length=40.0):
    """Ring rotation (rad) and lift at the bolt circle (inch)."""
    ri, hub_od = B / 2, B / 2 + g1
    # Mesh lines at the hub, the gasket (here behind the hub) and the bolts.
    r = sorted({*split(ri, hub_od, 6), G / 2})
    marks = sorted(x for x in {hub_od, G / 2, C / 2, A / 2} if x >= hub_od)
    for a, b in zip(marks, marks[1:]):
        r += split(a, b, max(2, round((b - a) / 0.4)))[1:]
    points, elements, ids = [], [], {}

    def node(p):
        key = (round(p[0], 7), round(p[1], 7))
        if key not in ids:
            points.append(key)
            ids[key] = len(points)
        return ids[key]

    def quad(corners):
        mids = [tuple((u + v) / 2 for u, v in zip(corners[i], corners[(i + 1) % 4])) for i in range(4)]
        elements.append([node(p) for p in corners + mids])
        return len(elements)

    bore, face, end = [], [], []
    z = split(0, t, 12)
    for a, b in zip(z, z[1:]):
        for i, (r1, r2) in enumerate(zip(r, r[1:])):
            e = quad([(r1, a), (r2, a), (r2, b), (r1, b)])
            if i == 0:
                bore.append(e)
            if a == 0 and r2 <= G / 2 + 1e-6:
                face.append(e)
    z, step = split(t, t + h, 14), 0.3
    while z[-1] < t + h + pipe_length:
        z.append(z[-1] + step)
        step *= 1.12
    wall = lambda q: g1 + (g0 - g1) * min(1, (q - t) / h)
    across = [(x - ri) / g1 for x in r if x <= hub_od]
    for a, b in zip(z, z[1:]):
        row = [
            quad([(ri + u * wall(a), a), (ri + v * wall(a), a), (ri + v * wall(b), b), (ri + u * wall(b), b)])
            for u, v in zip(across, across[1:])
        ]
        bore.append(row[0])
        end = row

    deck = ["*NODE"] + [f"{i},{x},{y},0" for i, (x, y) in enumerate(points, 1)]
    deck += ["*ELEMENT,TYPE=CAX8,ELSET=E"] + [f"{i}," + ",".join(map(str, e)) for i, e in enumerate(elements, 1)]
    deck += ["*NSET,NSET=ALL,GENERATE", f"1,{len(points)}", "*MATERIAL,NAME=M", "*ELASTIC", f"{E},0.3"]
    deck += ["*SOLID SECTION,ELSET=E,MATERIAL=M", "*BOUNDARY", f"{node((G / 2, 0.0))},2,2", "*STEP", "*STATIC"]
    if bolt_load:
        deck += ["*CLOAD", f"{node((C / 2, t))},2,{-bolt_load}"]
    if pressure:
        thrust = -pressure * ri**2 / ((ri + g0) ** 2 - ri**2)
        deck += ["*DLOAD"] + [f"{e},P4,{pressure}" for e in bore] + [f"{e},P1,{pressure}" for e in face]
        deck += [f"{e},P3,{thrust}" for e in end]
    deck += ["*NODE PRINT,NSET=ALL", "U", "*END STEP"]
    with tempfile.TemporaryDirectory() as folder:
        with open(os.path.join(folder, "flange.inp"), "w") as f:
            f.write("\n".join(deck) + "\n")
        subprocess.run(["ccx", "-i", "flange"], cwd=folder, check=True, stdout=subprocess.DEVNULL)
        with open(os.path.join(folder, "flange.dat")) as f:
            rows = [line.split() for line in f]
    lift = {int(q[0]): float(q[2]) for q in rows if len(q) == 4 and q[0].isdigit()}
    at = lambda x, y: lift[node((x, y))]
    return (at(hub_od, 0.0) - at(A / 2, 0.0)) / (A / 2 - hub_od), at(C / 2, t)


if __name__ == "__main__":
    flange = dict(A=73.9375, B=57.5314, t=5.9375, g0=1.2343, g1=2.7030, h=5.4362, C=69.4375, G=62.625)
    bolt_load, pressure = 6.312e6, 1080.0
    turn_w, down = solve(**flange, bolt_load=bolt_load, pressure=0)
    turn_p, up = solve(**flange, bolt_load=0, pressure=pressure)
    bolts = E * 136.92 / (flange["t"] + 0.03125)
    gasket = 3.0e6 * math.pi * flange["G"] * 2.375 / 0.03125
    end_force = math.pi / 4 * flange["G"] ** 2 * pressure
    change = (up + end_force / gasket) / (1 / bolts + abs(down) / bolt_load + 1 / gasket)
    load = bolt_load + change
    print(f"bolt-up: rotation {turn_w:.6f} rad")
    print(f"pressure on: bolt load {load:.4e} lb, rotation {turn_w * load / bolt_load + turn_p:.6f} rad")
