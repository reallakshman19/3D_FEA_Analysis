#!/usr/bin/env python3
"""Axisymmetric CalculiX model of a flange bolted to a blind cover, independent of the 3D kernel.

Gives the reference values of `flange_and_cover_agree_with_an_axisymmetric_model` in
crates/fea-kernel-rs/src/flange_cover_tests.rs. Needs CalculiX (`ccx`) on the path. Units: N, m.
Both bodies are eight-node axisymmetric solids. The gasket is linear springs between facing nodes; the
bolts are linear springs between the two nut seats, spread round the bolt circle over the seat width.
Bolt-up is a pair of forces on the seats; pressure then acts with the bolts locked.
"""
import math
import os
import subprocess
import tempfile

E, NU = 200.0e9, 0.3
GASKET_E, GASKET_T = 450.0e6, 0.0045
# 12 inch Class 300 and 24 inch Class 150 with Schedule 40 pipe; cover thickness `tc`, bolt stress 300 MPa.
CASES = {
    "12 in Class 300, cover as thick as the flange": dict(
        A=0.520, B=0.30474, C=0.4508, t=0.0493, h_rf=0.002, rf=0.381, g0=0.00953, g1=0.03513, h=0.0797, n=16, d=0.02858,
        hole=0.03175, area=0.00046968, gasket=(0.3399, 0.3747), tc=0.0493, p=5.0e6),
    "24 in Class 150, cover of 0.6 times the flange": dict(
        A=0.815, B=0.59094, C=0.7493, t=0.0461, h_rf=0.002, rf=0.6922, g0=0.00953, g1=0.03603, h=0.1049, n=20, d=0.03175,
        hole=0.03493, area=0.00059935, gasket=(0.6287, 0.6858), tc=0.02766, p=0.4e6),
}


def divide(marks, size):
    out = [marks[0]]
    for a, b in zip(marks, marks[1:]):
        n = max(1, math.ceil((b - a) / size - 1e-9))
        out += [a + (b - a) * i / n for i in range(1, n + 1)]
    return out


class Model:
    def __init__(self):
        self.points, self.ids, self.elements = [], {}, []

    def node(self, body, r, z):
        key = (body, round(r, 8), round(z, 8))
        if key not in self.ids:
            self.points.append((r, z))
            self.ids[key] = len(self.points)
        return self.ids[key]

    def quad(self, body, corners):
        mids = [tuple((u + v) / 2 for u, v in zip(corners[i], corners[(i + 1) % 4])) for i in range(4)]
        self.elements.append([self.node(body, *p) for p in corners + mids])
        return len(self.elements)


def ring_shares(lines):
    """Share of a uniform pressure on each node of the three-node edges between `lines`: {radius: area}."""
    out = {}
    for a, b in zip(lines, lines[1:]):
        # Quadratic shape functions times 2 pi r, integrated exactly by Simpson's rule on r * N (cubic).
        length, mid = b - a, (a + b) / 2
        for r, share in ((a, a / 6), (mid, 4 * mid / 6), (b, b / 6)):
            out[round(r, 8)] = out.get(round(r, 8), 0.0) + 2 * math.pi * length * share
    return out


def solve(c, size=0.004):
    m = Model()
    ri, hub, ro = c["B"] / 2, c["B"] / 2 + c["g1"], c["A"] / 2
    gi, go = (x / 2 for x in c["gasket"])
    seat = max(0.75 * c["d"], 0.55 * c["hole"])
    si, so = c["C"] / 2 - seat, c["C"] / 2 + seat
    rf, h_rf = c["rf"] / 2, c["h_rf"]
    lines = divide(sorted({ri, gi, go, hub, rf, si, so, ro}), size)
    back = h_rf + c["t"]
    loads = {"bore": [], "face": [], "end": [], "cover": []}
    front = divide([0.0, h_rf], size)
    ring = divide([h_rf, back], size)

    def block(body, rs, zs, sign, offset):
        rows = []
        for a, b in zip(zs, zs[1:]):
            row = []
            for r1, r2 in zip(rs, rs[1:]):
                z1, z2 = offset + sign * a, offset + sign * b
                corners = [(r1, z1), (r2, z1), (r2, z2), (r1, z2)]
                row.append(m.quad(body, corners if sign > 0 else [corners[k] for k in (3, 2, 1, 0)]))
            rows.append(row)
        return rows

    for rs, zs in (([r for r in lines if r <= rf + 1e-9], front), (lines, ring)):
        rows = block("flange", rs, zs, 1, 0.0)
        loads["bore"] += [row[0] for row in rows]
        if zs is front:
            loads["face"] = [e for e, r in zip(rows[0], rs[1:]) if r <= gi + 1e-9]
    # Hub and pipe.
    z, step = divide([back, back + c["h"]], size), size
    while z[-1] < back + c["h"] + 4 * math.sqrt(ri * c["g0"]):
        step *= 1.1
        z.append(z[-1] + step)
    wall = lambda q: c["g1"] + (c["g0"] - c["g1"]) * min(1, (q - back) / c["h"])
    across = [(x - ri) / c["g1"] for x in lines if x <= hub + 1e-9]
    for a, b in zip(z, z[1:]):
        row = [m.quad("flange", [(ri + u * wall(a), a), (ri + v * wall(a), a), (ri + v * wall(b), b), (ri + u * wall(b), b)])
               for u, v in zip(across, across[1:])]
        loads["bore"].append(row[0])
        loads["end"] = row
    # Cover: mirrored, solid to the axis.
    whole = divide([0.0, lines[0]], size)[:-1] + lines
    cover_back = -GASKET_T - h_rf - c["tc"]
    rows = block("cover", [r for r in whole if r <= rf + 1e-9], front, -1, -GASKET_T)
    loads["cover"] = [e for e, r in zip(rows[0], whole[1:]) if r <= gi + 1e-9]
    block("cover", whole, divide([h_rf, h_rf + c["tc"]], size), -1, -GASKET_T)

    gasket = ring_shares([r for r in lines if gi - 1e-9 <= r <= go + 1e-9])
    seats = ring_shares([r for r in lines if si - 1e-9 <= r <= so + 1e-9])
    seat_area = sum(seats.values())
    preload = 300.0e6 * c["n"] * c["area"]
    length = 2 * h_rf + c["t"] + c["tc"] + GASKET_T
    k_bolts = E * c["n"] * c["area"] / length
    at = lambda body, r, z: m.node(body, r, z)
    pairs = lambda radii, zf, zc: [(at("flange", r, zf), at("cover", r, zc), share) for r, share in radii.items()]
    under_gasket = pairs(gasket, 0.0, -GASKET_T)
    under_nuts = pairs(seats, back, cover_back)
    center = at("cover", 0.0, -GASKET_T)

    def run(bolts_locked):
        # CalculiX solves a wedge of 2 degrees. It divides loads by 180 to suit, but not springs.
        springs = [(a, b, GASKET_E / GASKET_T * area / 180) for a, b, area in under_gasket]
        if bolts_locked:
            springs += [(a, b, k_bolts * area / seat_area / 180) for a, b, area in under_nuts]
        deck = ["*NODE,NSET=ALL"] + [f"{i},{r:.10g},{z:.10g},0" for i, (r, z) in enumerate(m.points, 1)]
        deck += ["*ELEMENT,TYPE=CAX8,ELSET=E"] + [f"{i}," + ",".join(map(str, e)) for i, e in enumerate(m.elements, 1)]
        for i, (a, b, k) in enumerate(springs, len(m.elements) + 1):
            deck += [f"*ELEMENT,TYPE=SPRING2,ELSET=S{i}", f"{i},{a},{b}", f"*SPRING,ELSET=S{i}", "2,2", f"{k:.10e}"]
        deck += ["*MATERIAL,NAME=M", "*ELASTIC", f"{E},{NU}", "*SOLID SECTION,ELSET=E,MATERIAL=M"]
        axis = [i for i, (r, _) in enumerate(m.points, 1) if r < 1e-9]
        deck += ["*BOUNDARY"] + [f"{i},1,1" for i in axis] + [f"{center},2,2", "*STEP", "*STATIC"]
        if bolts_locked:
            deck += ["*DLOAD"] + [f"{e},P4,{c['p']}" for e in loads["bore"]] + [f"{e},P1,{c['p']}" for e in loads["face"]]
            deck += [f"{e},P3,{-c['p'] * ri**2 / ((ri + c['g0'])**2 - ri**2)}" for e in loads["end"]]
            deck += [f"{e},P3,{c['p']}" for e in loads["cover"]]
        else:
            deck += ["*CLOAD"]
            for a, b, area in under_nuts:
                deck += [f"{a},2,{-preload * area / seat_area:.10e}", f"{b},2,{preload * area / seat_area:.10e}"]
        deck += ["*NODE PRINT,NSET=ALL", "U", "*EL FILE,OUTPUT=2D", "S", "*END STEP"]
        with tempfile.TemporaryDirectory() as folder:
            with open(os.path.join(folder, "joint.inp"), "w") as f:
                f.write("\n".join(deck) + "\n")
            subprocess.run(["ccx", "-i", "joint"], cwd=folder, check=True, stdout=subprocess.DEVNULL)
            with open(os.path.join(folder, "joint.dat")) as f:
                rows = [line.split() for line in f]
            u = {int(q[0]): float(q[2]) for q in rows if len(q) == 4 and q[0].isdigit()}
            stress, reading = {}, False
            with open(os.path.join(folder, "joint.frd")) as f:
                for line in f:
                    if line.startswith(" -4"):
                        reading = "STRESS" in line
                    elif line.startswith(" -3"):
                        reading = False
                    elif reading and line.startswith(" -1"):
                        stress[int(line[3:13])] = [float(line[13 + 12 * k:25 + 12 * k]) for k in range(6)]
        return u, stress

    (u1, s1), (du, ds) = run(False), run(True)
    out = []
    for share in (0.0, 1.0):
        lift = lambda n: u1[n] + share * du[n]
        radial = lambda n: s1[n][0] + share * ds[n][0]
        turn = math.degrees(math.atan((lift(at("flange", ro, back)) - lift(at("flange", hub, back))) / (ro - hub)))
        faces = [area * (lift(b) - lift(a)) for a, b, area in under_gasket]
        gasket_n = GASKET_E / GASKET_T * sum(faces)
        stretch = sum(area / seat_area * (du[a] - du[b]) for a, b, area in under_nuts)
        # The node-by-node mean is what the 3D result reports too.
        dish = sum(lift(b) for _, b, _ in under_gasket) / len(under_gasket) - lift(center)
        out.append(dict(rotation_deg=abs(turn), bolt_n=preload + share * k_bolts * stretch, gasket_n=gasket_n, dish_mm=dish * 1e3,
                        center_mpa=(radial(at("cover", 0.0, -GASKET_T)) / 1e6, radial(at("cover", 0.0, cover_back)) / 1e6),
                        softest_mpa=GASKET_E / GASKET_T * min(lift(b) - lift(a) for a, b, _ in under_gasket) / 1e6))
    return out


if __name__ == "__main__":
    for name, case in CASES.items():
        print(name)
        for step, r in zip(("bolt-up", "pressure"), solve(case)):
            print(f"  {step}: " + ", ".join(f"{k} {v if isinstance(v, tuple) else round(v, 5)}" for k, v in r.items()))
