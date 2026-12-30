"""Independent CalculiX reference for pipe shoes built from an editable parts list.

Nothing here comes from the app: the solid is built and meshed with Gmsh/OCC in
Python, the shell mesh is a separate S8R grid, and CalculiX solves both. The
"E-pad" layout exists to check this script against the pinned CalculiX 2.21
shoe values before its results for new layouts are used.

Both pipe ends fixed, shoe base rigid and free to rotate, 1 kN or 100 N.m at the
plates' line centroid. A positive ML or MC tilts the shoe the same way as a positive
force along or across the pipe; MT is right-handed about the axis away from the pipe. Needs: pip install numpy gmsh, and CalculiX (ccx).
"""
import argparse, json, math, os, pathlib, re, subprocess
from concurrent.futures import ThreadPoolExecutor
import numpy as np

E, NU, FORCE, MOMENT = 200e9, .3, 1000., 100.
RI, T, L = .127255, .00927, .95
RO, XC = RI + T, L / 2
HEIGHT, LEG = .2, .006
PAD = dict(length=.4, arc=.3, t=.00927)
web = lambda x, z: dict(kind="web", x=x, z=z, l=.3, t=.01)
gusset = lambda x, z: dict(kind="gusset", x=x, z=z, l=.12, t=.01)
LAYOUTS = {
    "E-pad": dict(plates=[web(0, 0), gusset(-.15, 0), gusset(.15, 0)], pad=PAD),
    "2W1G": dict(plates=[web(0, -.06), web(0, .06), gusset(0, 0)], pad=None),
    "2W1G-pad": dict(plates=[web(0, -.06), web(0, .06), gusset(0, 0)], pad=PAD),
    "4W1G-pad": dict(plates=[web(0, z) for z in (-.06, -.02, .02, .06)] + [gusset(0, 0)], pad=PAD),
}
# Unit force and moment on the rigid base, global axes.
LOADS = {"toward": (0, -1, 0, 0, 0, 0), "along": (1, 0, 0, 0, 0, 0), "across": (0, 0, 1, 0, 0, 0),
         "ML": (0, 0, 0, 0, 0, -1), "MC": (0, 0, 0, 1, 0, 0), "MT": (0, 0, 0, 0, 1, 0)}


def centroid(plates):
    s = sum(p["l"] for p in plates)
    return sum(p["x"] * p["l"] for p in plates) / s, sum(p["z"] * p["l"] for p in plates) / s


def stations(layout, solid):
    """Weld-toe read points as (id, x, angle, component, sign, wall, skin radii)."""
    pad, out = layout["pad"], []
    tw = T + (pad["t"] if pad else 0)
    # Arcs run on the pad's real outer surface in a padded solid. Everywhere else they run on
    # the pipe midsurface, which is the app's convention for shells and for unpadded shoes.
    rs = RI + tw if solid and pad else RI + T / 2
    reach = max(abs(p["z"]) for p in layout["plates"])
    blocked = lambda p: any(q["kind"] == "web" and abs(abs(q["z"]) - p["l"] / 2) < .02 for q in layout["plates"])
    # The thin shell keeps the pad on the pipe midsurface, so its skins sit at R +- wall/2.
    skins = lambda w: dict(top=RI + w, bottom=RI) if solid else dict(top=rs + w / 2, bottom=rs - w / 2)
    for i, p in enumerate(layout["plates"]):
        if p["kind"] == "web":
            for sign in (-1, 1):
                out.append((f"P{i+1}-end-axial-{sign}", XC + p["x"] + sign * (p["l"] / 2 + LEG), math.asin(p["z"] / rs), "axial", sign, tw, rs, skins(tw)))
            if p["z"] and abs(p["z"]) == reach:      # outer face of an outer web, 75 mm from the shoe centre
                sign = 1 if p["z"] > 0 else -1
                out.append((f"P{i+1}-side-hoop-{sign}@75", XC + p["x"] + .075, math.asin(p["z"] / rs) + sign * (p["t"] / 2 + LEG) / rs, "hoop", sign, tw, rs, skins(tw)))
        elif not blocked(p):                       # a gusset that ends in a web has no free end toe
            for sign in (-1, 1):
                a = math.asin((p["z"] + sign * p["l"] / 2) / rs) + sign * LEG / rs
                out.append((f"P{i+1}-end-hoop-{sign}", XC + p["x"], a, "hoop", sign, tw, rs, skins(tw)))
    if pad:
        re_ = RO if solid else rs
        for sign in (-1, 1):
            out.append((f"PAD-end-axial-{sign}", XC + sign * (pad["length"] / 2 + LEG), 0., "axial", sign, T, re_, skins(T)))
            out.append((f"PAD-side-hoop-{sign}", XC, sign * (pad["arc"] / (2 * RO) + LEG / re_), "hoop", sign, T, re_, skins(T)))
    return out


def solid_mesh(layout, fine, coarse, toe):
    """`toe` is the element size at the reading points, in walls. The weld toe stress there is steep:
    7 mm elements (0.75 wall) read plate ends 6-8% high, 0.2 wall is settled to about 1%."""
    import gmsh
    gmsh.initialize(); gmsh.option.setNumber("General.Terminal", 0); gmsh.option.setNumber("General.NumThreads", 4)
    g, top, pad = gmsh.model.occ, RO + HEIGHT, layout["pad"]
    parts = [(3, g.addCylinder(0, 0, 0, L, 0, 0, RO))]
    if pad:
        a = pad["arc"] / (2 * RO)
        c = g.addCylinder(XC - pad["length"] / 2, 0, 0, pad["length"], 0, 0, RO + pad["t"], angle=2 * a)
        # Gmsh starts the sector on an axis normal to x; centre it on +y by measuring it.
        com = g.getCenterOfMass(3, c); g.rotate([(3, c)], 0, 0, 0, 1, 0, 0, -math.atan2(com[2], com[1]))
        com = g.getCenterOfMass(3, c); assert abs(com[2]) < 1e-9 and com[1] > 0
        parts.append((3, c))
    for p in layout["plates"]:
        lx, lz = (p["l"], p["t"]) if p["kind"] == "web" else (p["t"], p["l"])
        parts.append((3, g.addBox(XC + p["x"] - lx / 2, 0, p["z"] - lz / 2, lx, top, lz)))
    body, _ = g.fuse(parts[:1], parts[1:])
    body, _ = g.cut(body, [(3, g.addCylinder(-.01, 0, 0, L + .02, 0, 0, RI))])
    g.synchronize(); assert len(body) == 1
    b = gmsh.model.mesh.field.add("Box")
    hx = max([.15] + ([pad["length"] / 2] if pad else [])) + .03
    half = max([.06] + ([RO * math.sin(pad["arc"] / (2 * RO))] if pad else [])) + .03
    for k, v in dict(VIn=fine, VOut=coarse, XMin=XC - hx, XMax=XC + hx, YMin=.03, YMax=RO + .035, ZMin=-half, ZMax=half, Thickness=.12).items():
        gmsh.model.mesh.field.setNumber(b, k, v)
    fields = [b]
    for _, x, a, comp, sign, wall, rs, skins in stations(layout, True):
        px, pa = (x + sign * .4 * wall, a) if comp == "axial" else (x, a + sign * .4 * wall / rs); q = gmsh.model.mesh.field.add("Ball"); fields.append(q)
        for k, v in dict(XCenter=px, YCenter=skins["top"] * math.cos(pa), ZCenter=skins["top"] * math.sin(pa), Radius=1.3 * wall + LEG, Thickness=.03, VIn=min(fine, toe * wall), VOut=coarse).items(): gmsh.model.mesh.field.setNumber(q, k, v)
    b = gmsh.model.mesh.field.add("Min"); gmsh.model.mesh.field.setNumbers(b, "FieldsList", fields)
    gmsh.model.mesh.field.setAsBackgroundMesh(b)
    for k in ("MeshSizeExtendFromBoundary", "MeshSizeFromPoints", "MeshSizeFromCurvature"): gmsh.option.setNumber("Mesh." + k, 0)
    gmsh.option.setNumber("Mesh.Algorithm3D", 10); gmsh.option.setNumber("Mesh.HighOrderOptimize", 1)
    gmsh.model.mesh.generate(3); gmsh.model.mesh.setOrder(2)
    tags, xyz, _ = gmsh.model.mesh.getNodes(); xyz = np.asarray(xyz).reshape(-1, 3)
    index = {int(t): i for i, t in enumerate(tags)}
    _, _, conn = gmsh.model.mesh.getElements(3); tet = np.vectorize(index.get)(np.asarray(conn[0], int)).reshape(-1, 10)[:, [0, 1, 2, 3, 4, 5, 6, 7, 9, 8]]
    _, _, conn = gmsh.model.mesh.getElements(2); tri = np.vectorize(index.get)(np.asarray(conn[0], int)).reshape(-1, 6)
    gmsh.finalize()
    used = np.unique(tet); remap = -np.ones(len(xyz), int); remap[used] = np.arange(len(used))
    return xyz[used], remap[tet], remap[tri]


def shell_mesh(layout, fine, coarse, toe):
    """S8R midsurface grid; the pad thickens the pipe wall on its midsurface. Grid lines are `toe`
    walls apart around the plate ends, where the stress is steepest."""
    R, top, pad, plates = RI + T / 2, RO + HEIGHT, layout["pad"], layout["plates"]
    arc = lambda z: R * math.asin(z / R)
    xk, sk = [0, L, XC], [-math.pi * R, math.pi * R, 0]
    for p in plates:
        if p["kind"] == "web": xk += [XC + p["x"] - p["l"] / 2, XC + p["x"] + p["l"] / 2]; sk += [arc(p["z"])]
        else: xk += [XC + p["x"]]; sk += [arc(p["z"] - p["l"] / 2), arc(p["z"] + p["l"] / 2)]
    ex, es = .15, arc(.06)
    if pad: ex, es = pad["length"] / 2, pad["arc"] / 2 * R / RO; xk += [XC - ex, XC + ex]; sk += [-es, es]
    tw = T + (pad["t"] if pad else 0); near_end = LEG + 1.3 * tw
    xe = [XC + p["x"] + s * p["l"] / 2 for p in plates if p["kind"] == "web" for s in (-1, 1)]; se = [arc(p["z"]) for p in plates if p["kind"] == "web"]
    xk += [v + s * near_end for v in xe for s in (-1, 1)]; sk += [v + s * near_end for v in se for s in (-1, 1)]
    def grid(keys, lo, hi, ends):
        keys = sorted(set(round(k, 12) for k in keys)); out = []
        for a, b in zip(keys, keys[1:]):
            h = fine if lo - .03 <= (a + b) / 2 <= hi + .03 else None
            if h and min(abs((a + b) / 2 - e) for e in ends) < near_end: h = min(h, toe * tw)
            if h: n = max(1, math.ceil((b - a) / h)); out += [a + (b - a) * i / n for i in range(n)]
            else:                                    # grade away from the shoe
                near = b if b <= lo + 1e-9 else a; d, pts, step = 0., [0.], fine
                while d < b - a: d += step; step = min(step * 1.35, coarse); pts.append(d)
                pts = np.array(pts) * (b - a) / d; pts = pts if near == a else (b - a) - pts[::-1]
                out += list(a + pts[:-1])
        return np.array(out + [keys[-1]])
    mids = lambda v: np.sort(np.r_[v, (v[1:] + v[:-1]) / 2])
    xs, ss = mids(grid(xk, XC - ex, XC + ex, xe)), mids(grid(sk, -es, es, se))
    nodes, ids, elems, thick, cap = [], {}, [], [], set()
    def node(x, y, z):
        k = (round(x * 1e9), round(y * 1e9), round(z * 1e9))
        if k not in ids: ids[k] = len(nodes); nodes.append((x, y, z))
        return ids[k]
    def patch(us, vs, at, th):
        for i in range(0, len(us) - 2, 2):
            for j in range(0, len(vs) - 2, 2):
                q = [(0, 0), (2, 0), (2, 2), (0, 2), (1, 0), (2, 1), (1, 2), (0, 1)]
                elems.append([node(*at(us[i + a], vs[j + b])) for a, b in q]); thick.append(th(us[i + 1], vs[j + 1]))
    patch(xs, ss, lambda x, s: (x, R * math.cos(s / R), R * math.sin(s / R)), lambda x, s: T + pad["t"] if pad and abs(x - XC) < ex and abs(s) < es else T)
    H, q, step = top - math.sqrt(R * R - .06 ** 2), [0.], fine
    while q[-1] < H: q.append(q[-1] + step); step = min(step * 1.3, coarse)
    lv = mids(np.array(q) / q[-1])
    for p in plates:
        w = p["kind"] == "web"
        us = xs[(xs >= XC + p["x"] - p["l"] / 2 - 1e-9) & (xs <= XC + p["x"] + p["l"] / 2 + 1e-9)] if w else ss[(ss >= arc(p["z"] - p["l"] / 2) - 1e-9) & (ss <= arc(p["z"] + p["l"] / 2) + 1e-9)]
        def at(u, f):
            x, z = (u, p["z"]) if w else (XC + p["x"], R * math.sin(u / R)); y = math.sqrt(R * R - z * z); return x, y + (top - y) * f, z
        patch(us, lv, at, lambda *_: p["t"]); cap |= {node(*at(u, 1.)) for u in us}
    return np.array(nodes), np.array(elems), np.array(thick), sorted(cap)


def write_deck(path, xyz, elems, layout, load, thick=None, cap=None):
    solid = thick is None; n = len(xyz); cx, cz = centroid(layout["plates"]); top = RO + HEIGHT
    ends = np.where((np.abs(xyz[:, 0]) < 1e-7) | (np.abs(xyz[:, 0] - L) < 1e-7))[0]
    cap = np.where(np.abs(xyz[:, 1] - top) < 1e-7)[0] if solid else np.array(cap)
    rows = lambda v: "\n".join(",".join(str(i + 1) for i in v[k:k + 10]) for k in range(0, len(v), 10))
    o = ["*NODE,NSET=ALL"] + [f"{i+1},{p[0]:.12g},{p[1]:.12g},{p[2]:.12g}" for i, p in enumerate(xyz)]
    o += [f"{n+1},{XC+cx:.12g},{top:.12g},{cz:.12g}", f"{n+2},{XC+cx:.12g},{top:.12g},{cz:.12g}"]
    groups = [(None, np.arange(len(elems)))] if solid else [(h, np.where(np.abs(thick - h) < 1e-9)[0]) for h in np.unique(np.round(thick, 9))]
    for k, (_, idx) in enumerate(groups):
        o.append(f"*ELEMENT,TYPE={'C3D10' if solid else 'S8R'},ELSET=S{k}"); o += [f"{e+1}," + ",".join(str(i + 1) for i in elems[e]) for e in idx]
    o += [f"*MATERIAL,NAME=M", "*ELASTIC", f"{E:.6g},{NU}"]
    for k, (h, _) in enumerate(groups): o += [f"*SOLID SECTION,ELSET=S{k},MATERIAL=M"] if solid else [f"*SHELL SECTION,ELSET=S{k},MATERIAL=M", f"{h:.9g}"]
    o += ["*NSET,NSET=ENDS", rows(ends), "*NSET,NSET=CAP", rows(cap), f"*RIGID BODY,NSET=CAP,REF NODE={n+1},ROT NODE={n+2}", "*BOUNDARY", f"ENDS,1,{3 if solid else 6}", "*STEP", "*STATIC", "*CLOAD"]
    o += [f"{n+1+k//3},{k%3+1},{(FORCE if k < 3 else MOMENT)*c:.6g}" for k, c in enumerate(LOADS[load]) if c]   # moments go on the ROT NODE
    o += [f"*NODE FILE,OUTPUT=3D", "U", "*EL FILE,OUTPUT=3D", "S", "*NSET,NSET=REF", f"{n+1},{n+2}", "*NODE PRINT,NSET=REF", "U", "*END STEP"]
    path.write_text("\n".join(o) + "\n")


def solve(path, ccx, threads):
    p = subprocess.run([ccx, "-i", path.stem], cwd=path.parent, env=dict(os.environ, OMP_NUM_THREADS=str(threads)), text=True, capture_output=True, timeout=1500)
    if p.returncode or "Job finished" not in p.stdout: raise RuntimeError(f"CalculiX failed for {path}: {p.stdout[-600:]}")
    rows = [l.split() for l in path.with_suffix(".dat").read_text().splitlines() if re.match(r"\s+\d+\s+[-\d.]+E", l)][-2:]
    return np.array([float(v) for r in rows for v in r[1:4]])            # three movements, three rotations


def read_frd(path):
    xyz, s, mode = {}, {}, ""
    for l in open(path, errors="replace"):
        if l.startswith("    2C"): mode = "xyz"
        elif l.startswith(" -4"): mode = "s" if "STRESS" in l else ""
        elif l.startswith(" -3"): mode = ""
        elif mode and l.startswith(" -1"): (xyz if mode == "xyz" else s)[int(l[3:13])] = [float(l[13 + 12 * k:25 + 12 * k]) for k in range(3 if mode == "xyz" else 6)]
    ids = sorted(set(xyz) & set(s)); return np.array(ids), np.array([xyz[i] for i in ids]), np.array([s[i] for i in ids])


def directional(sig, angle, comp):                  # FRD order xx yy zz xy yz zx
    v = np.array([1, 0, 0]) if comp == "axial" else np.array([0, -math.sin(angle), math.cos(angle)])
    m = np.array([[sig[0], sig[3], sig[5]], [sig[3], sig[1], sig[4]], [sig[5], sig[4], sig[2]]]); return float(v @ m @ v) / 1e6


def hot_spots(frd, layout, solid, tri=None):
    ids, xyz, sig = read_frd(frd); r = np.hypot(xyz[:, 1], xyz[:, 2]); th = np.arctan2(xyz[:, 2], xyz[:, 1]); out = {}
    pos = {int(i): k for k, i in enumerate(ids)}
    faces = np.array([[pos[int(i) + 1] for i in f] for f in tri]) if solid else None
    if solid: faces = faces[np.ptp(th[faces], axis=1) < math.pi]   # drop triangles across the +-180 degree seam
    for sid, x, a, comp, sign, wall, rs, skins in stations(layout, solid):
        for face, rad in skins.items():
            vals = []
            for f in (.4, 1.):
                px, pa = (x + sign * f * wall, a) if comp == "axial" else (x, a + sign * f * wall / rs)
                if solid:
                    k = faces[np.all(np.abs(r[faces[:, :3]] - rad) < 2e-6, axis=1)]; q = np.stack([xyz[k][:, :3, 0], th[k][:, :3] * rad], -1)
                    d = np.array([px, pa * rad]) - q[:, 0]; u, v = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]; det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
                    b = (d[:, 0] * v[:, 1] - d[:, 1] * v[:, 0]) / det; c = (u[:, 0] * d[:, 1] - u[:, 1] * d[:, 0]) / det; w = np.stack([1 - b - c, b, c], -1)
                    m = int(np.argmax(w.min(1))); w0, w1, w2 = w[m]; assert w[m].min() > -1e-3, (sid, face, w[m])
                    n = np.array([w0 * (2 * w0 - 1), w1 * (2 * w1 - 1), w2 * (2 * w2 - 1), 4 * w0 * w1, 4 * w1 * w2, 4 * w2 * w0]); s = n @ sig[k[m]]
                else:                                # least-squares plane-quadratic fit of nearby skin nodes
                    near = np.where(np.abs(r - rad) < wall * .02)[0]; dx, da = xyz[near, 0] - px, (th[near] - pa) * rad; o = np.argsort(np.hypot(dx, da))[:12]
                    A = np.stack([np.ones(12), dx[o], da[o], dx[o] ** 2, da[o] ** 2, dx[o] * da[o]], -1); s = np.linalg.lstsq(A, sig[near[o]], rcond=None)[0][0]
                vals.append(directional(s, pa, comp))
            out[f"{sid}:{face}"] = 1.67 * vals[0] - .67 * vals[1]
    return out


PINNED = dict(toward=2.623172, along=3.62577, across=19.73915)     # calculix-2.21-pinned-summary.json, shoe


def check(result):
    data = (pathlib.Path(__file__).parent.parent / "packages/core-contracts/src/shoePartsReferenceData.ts").read_text(); bad = []
    for key, r in result.items():
        layout, model = key.split("/")
        for load, v in r["loads"].items():
            m = re.search(r'"' + re.escape(f"{key}/{load}") + r'":\{"(?:movementUm|rotationUrad)":\[([\d.]+),', data)
            ref = PINNED.get(load) if layout == "E-pad" and model == "shell" else float(m[1]) if m else None
            if ref is None: continue
            value = v["movementUm" if load in PINNED else "rotationUrad"]; diff = 100 * (value / ref - 1); print(f"{key} {load}: {value:.4f} against {ref:.4f} {'um' if load in PINNED else 'urad'} ({diff:+.2f}%)")
            if abs(diff) > 1: bad.append(f"{key} {load}")
    assert not bad, bad


def main():
    a = argparse.ArgumentParser(); a.add_argument("--out", type=pathlib.Path, required=True); a.add_argument("--ccx", default="ccx")
    a.add_argument("--layouts", default=",".join(LAYOUTS)); a.add_argument("--models", default="shell,solid"); a.add_argument("--loads", default=",".join(LOADS)); a.add_argument("--fine", type=float, default=0); a.add_argument("--toe", type=float, default=.2, help="element size at the reading points, in walls"); a.add_argument("--jobs", type=int, default=3)
    a.add_argument("--check", action="store_true", help="fail unless results agree with the pinned E-pad values and the committed reference data")
    args = a.parse_args(); args.out.mkdir(parents=True, exist_ok=True); result = {}
    for name in args.layouts.split(","):
        for model in args.models.split(","):
            layout, solid = LAYOUTS[name], model == "solid"; h = args.fine or (.008 if solid else .005)
            mesh = solid_mesh(layout, h, .04, args.toe) if solid else shell_mesh(layout, h, .03, args.toe)
            xyz, el = mesh[0], mesh[1]; tri = mesh[2] if solid else None
            def one(load):
                p = args.out / f"{name}-{model}-{load}.inp"; write_deck(p, xyz, el, layout, load, *(() if solid else mesh[2:]))
                u = solve(p, args.ccx, 1); return load, dict({"movementUm" if load in PINNED else "rotationUrad": float(u @ np.array(LOADS[load])) * 1e6}, baseMotion=u.tolist(), hotSpotsMpa=hot_spots(p.with_suffix(".frd"), layout, solid, tri))
            with ThreadPoolExecutor(args.jobs) as ex: rows = dict(ex.map(one, args.loads.split(",")))
            result[f"{name}/{model}"] = dict(nodes=len(xyz), elements=len(el), fineM=h, loads=rows)
            print(name, model, len(xyz), "nodes", {k: round(v.get("movementUm", v.get("rotationUrad")), 5) for k, v in rows.items()}, flush=True)
            for f in args.out.glob(f"{name}-{model}-*.frd"): f.unlink()
    (args.out / "summary.json").write_text(json.dumps(dict(schema="g3d-shoe-parts-reference/1", solver="CalculiX", E=E, nu=NU, forceN=FORCE, momentNm=MOMENT, results=result), indent=1))
    if args.check: check(result)


if __name__ == "__main__": main()
