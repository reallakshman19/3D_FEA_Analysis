"""Independent CalculiX reference for hollow trunnions on a pipe, for scripts/verify_trunnion_stress.py.

Nothing here comes from the app: Gmsh/OCC builds the solid (C3D10) or the midsurfaces (S6) from the
sizes in trunnion_reference.json and CalculiX solves them. The pipe wall is closed under the trunnion,
there is no weld bead, and a pad edge runs at a constant distance from the toe on the unrolled pipe.
Toe stress is 1.67 x the value at 0.4 wall minus 0.67 x the value at 1.0 wall.
Needs: pip install numpy gmsh, and CalculiX (ccx). Example:
  python scripts/trunnion_reference.py --case plain10 --model solid --toe 0.13 --out /tmp/trunnion
With --service the pipe wall is the one left after corrosion and mill tolerance, all six loads are solved
one by one and read at all four toe places, with the pipe ends clamped and again as pressure needs them:
free to swell, held along and around the pipe. Pressure itself has a free end with the closed-end thrust on it.
A solid with a pad is also read beyond the pad's outer edge, on the pipe wall alone: places EA, EB, EC and ED.
"""
import argparse, json, math, os, pathlib, subprocess
import numpy as np
from shoe_parts_reference import directional, read_frd

HERE = pathlib.Path(__file__).parent
E, NU, COUNT = 200e9, .3, 48
LOADS = ("FA", "ML", "MC")
PLACE = dict(FA="C", ML="A", MC="D")
# Service study: unit loads of the app's combined load form, as force and moment on the rigid cap at the trunnion end.
UNIT = dict(W=(0, -1000, 0, 0, 0, 0), WL=(1000, 0, 0, 0, 0, 0), WC=(0, 0, 1000, 0, 0, 0), ML=(0, 0, 0, 0, 0, -1000), MC=(0, 0, 0, 1000, 0, 0), MT=(0, 0, 0, 0, 1000, 0))


def pad_outline(s, radius, start, count=COUNT):
    """Along the pipe and angle around it of the pad edge: a constant distance from the toe on the unrolled surface."""
    out = []
    for i in range(count):
        q = 2 * math.pi * i / count; x, arc = start * math.cos(q), radius * math.asin(start * math.sin(q) / radius)
        dx, ds = -start * math.sin(q), start * math.cos(q) / math.sqrt(1 - (start * math.sin(q) / radius) ** 2); n = math.hypot(dx, ds)
        out.append((s["xc"] + x + s["pw"] * ds / n, (arc - s["pw"] * dx / n) / radius))
    return out


def pad_angle(s):
    """Angle around the pipe of the pad edge beside the trunnion."""
    return math.asin(s["a"] / s["rs"]) + s["pw"] / s["rs"]


def pad_prism(g, s, radius, start):
    """Vertical tool that marks the pad outline on the shell's midsurface."""
    points = [g.addPoint(x, 0, radius * math.sin(q)) for x, q in pad_outline(s, radius, start)]
    face = g.addPlaneSurface([g.addCurveLoop([g.addSpline(points + points[:1])])])
    volume = [t for d, t in g.extrude([(2, face)], 0, s["top"], 0) if d == 3]; g.remove([(2, face)]); return volume[0]


def pad_block(g, s):
    """The solid pad with its edge square to the pipe: every edge line points at the pipe axis. It reaches
    well inside and outside the pad, which the pipe bore and the pad's outer cylinder then trim."""
    edge = pad_outline(s, s["rs"], s["a"], 4 * COUNT); faces, wires = [], []
    for r in (.5 * s["ro"], 3 * s["rs"]):
        p = [g.addPoint(x, r * math.cos(q), r * math.sin(q)) for x, q in edge]; c = g.addBSpline(p + p[:1]); faces.append(g.addSurfaceFilling(g.addCurveLoop([c]))); wires.append(g.addWire([c]))
    side = [t for d, t in g.addThruSections(wires, makeSolid=False, makeRuled=True) if d == 2]
    return g.addVolume([g.addSurfaceLoop(faces + side, sewing=True)])


def build_solid(g, s):
    parts = [(3, g.addCylinder(0, 0, 0, s["l"], 0, 0, s["ro"]))]
    if s["pt"]:
        pad, _ = g.intersect([(3, g.addCylinder(s["xc"] - .45 * s["l"], 0, 0, .9 * s["l"], 0, 0, s["rs"]))], [(3, pad_block(g, s))]); parts += pad
    tube, _ = g.cut([(3, g.addCylinder(s["xc"], 0, 0, 0, s["top"], 0, s["a"]))], [(3, g.addCylinder(s["xc"], 0, 0, 0, s["top"] + .01, 0, s["a"] - s["at"]))])
    body, _ = g.fuse(parts[:1], parts[1:] + tube); body, _ = g.cut(body, [(3, g.addCylinder(-.01, 0, 0, s["l"] + .02, 0, 0, s["ri"]))])
    g.synchronize(); assert len(body) == 1, body


def build_shell(gmsh, g, s):
    pipe, neck = g.addCylinder(0, 0, 0, s["l"], 0, 0, s["r"]), g.addCylinder(s["xc"], 0, 0, 0, s["top"], 0, s["rt"])
    tools = [neck] + ([pad_prism(g, s, s["r"], s["a"])] if s["pt"] else []); g.synchronize()
    faces = [(2, t) for v in [pipe] + tools for _, t in gmsh.model.getBoundary([(3, v)], oriented=False) if gmsh.model.getType(2, t) != "Plane"]
    g.remove([(3, v) for v in [pipe] + tools]); g.fragment(faces[:1], faces[1:]); g.synchronize()
    for _, t in gmsh.model.getEntities(2):
        lo, hi = gmsh.model.getParametrizationBounds(2, t); q = [[lo[0] + f * (hi[0] - lo[0]), lo[1] + h * (hi[1] - lo[1])] for f in (.23, .5, .71) for h in (.31, .5, .77)]
        p = np.array([gmsh.model.getValue(2, t, u) for u in q if gmsh.model.isInside(2, t, u, True)]); r = np.hypot(p[:, 1], p[:, 2])
        if not (np.all(np.abs(r - s["r"]) < 1e-6) or np.all(np.abs(np.hypot(p[:, 0] - s["xc"], p[:, 2]) - s["rt"]) < 1e-6) and np.all(r > s["r"] - 1e-9)): g.remove([(2, t)])
    g.synchronize()


def mesh(gmsh, s, solid, toe, both=False):
    """Half a wall along the toe and `toe` walls around the reading points (`both`: also at +x, and
    in a solid at the pad's outer edge, sized to the pipe wall alone), where the stress is steep."""
    f, tp = gmsh.model.mesh.field, s["tp"]; edge, skin = (s["a"], s["rs"]) if solid else (s["rt"], s["r"])
    d, r, size = f"Fabs(Sqrt((x-{s['xc']})^2+z^2)-{edge})", "Sqrt(y^2+z^2)", max(toe, .45) * tp
    def value(text): k = f.add("MathEval"); f.setString(k, "F", str(text)); return k
    grown = f.add("Max"); f.setNumbers(grown, "FieldsList", [value(f"{size}+0.28*({d}-{1.4*tp}+Fabs({d}-{1.4*tp}))+0.168*Fabs({r}-{skin})+0.25*(Fabs(y)-y)"), value(size)])
    fields, reach, deep = [grown, value(.035)], math.asin(s["a"] / skin) + .6 * tp / skin, skin - (tp / 2 if solid else 0)
    for x, a in ((s["xc"] - s["a"] - .6 * tp, 0.), (s["xc"], reach), (s["xc"], -reach)) + (((s["xc"] + s["a"] + .6 * tp, 0.),) if both else ()):
        k = f.add("Ball"); fields.append(k)
        for name, v in dict(XCenter=x, YCenter=deep * math.cos(a), ZCenter=deep * math.sin(a), Radius=1.15 * tp, Thickness=3 * tp, VIn=toe * tp, VOut=.035).items(): f.setNumber(k, name, v)
    if both and solid and s["pt"]:
        def ball(p, radius, size, out):
            k = f.add("Ball"); fields.append(k)
            for name, v in dict(XCenter=p[0], YCenter=p[1], ZCenter=p[2], Radius=radius, Thickness=out, VIn=size, VOut=.035).items(): f.setNumber(k, name, v)
        t, r = s["t"], s["ro"]
        for x, q in pad_outline(s, s["rs"], s["a"]): ball((x, r * math.cos(q), r * math.sin(q)), 1.2 * t, .7 * t, .1)
        for x, q in ((s["xc"] - s["a"] - s["pw"] - .6 * t, 0.), (s["xc"] + s["a"] + s["pw"] + .6 * t, 0.), (s["xc"], pad_angle(s) + .6 * t / r), (s["xc"], -pad_angle(s) - .6 * t / r)):
            ball((x, (r - t / 2) * math.cos(q), (r - t / 2) * math.sin(q)), 1.2 * t, max(toe, .15) * t, 4 * t)
    least = f.add("Min"); f.setNumbers(least, "FieldsList", fields); f.setAsBackgroundMesh(least)
    for k in ("MeshSizeExtendFromBoundary", "MeshSizeFromPoints", "MeshSizeFromCurvature"): gmsh.option.setNumber("Mesh." + k, 0)
    gmsh.option.setNumber("Mesh.Algorithm3D", 10); gmsh.option.setNumber("Mesh.HighOrderOptimize", 1)
    gmsh.model.mesh.generate(3 if solid else 2); gmsh.model.mesh.setOrder(2)
    tags, xyz, _ = gmsh.model.mesh.getNodes(); xyz = np.asarray(xyz).reshape(-1, 3); index = {int(t): i for i, t in enumerate(tags)}
    read = lambda dim, n: np.vectorize(index.get)(np.concatenate([np.asarray(q, int) for q in gmsh.model.mesh.getElements(dim)[2]])).reshape(-1, n)
    tri = read(2, 6); el = read(3, 10)[:, [0, 1, 2, 3, 4, 5, 6, 7, 9, 8]] if solid else tri
    used = np.unique(el); new = -np.ones(len(xyz), int); new[used] = np.arange(len(used)); return xyz[used], new[el], new[tri]


def in_pad(s, centres):
    """Inside the pad outline: nearer to the toe curve than the pad's width, on the unrolled midsurface."""
    q = np.linspace(0, 2 * math.pi, 721); arc = lambda z: s["r"] * np.arcsin(np.clip(z / s["r"], -1, 1)); x, a = s["a"] * np.cos(q), arc(s["a"] * np.sin(q))
    px, pa = centres[:, 0] - s["xc"], s["r"] * np.arctan2(centres[:, 2], centres[:, 1]); near = np.array([np.min(np.hypot(x - u, a - v)) for u, v in zip(px, pa)])
    return (near < s["pw"]) | (np.hypot(px, centres[:, 2]) < s["a"]) & (centres[:, 1] > 0)


def deck(s, solid, xyz, el, load):
    n = len(xyz); listed = lambda v: "\n".join(",".join(str(i + 1) for i in v[k:k + 10]) for k in range(0, len(v), 10))
    ends = np.where((np.abs(xyz[:, 0]) < 1e-7) | (np.abs(xyz[:, 0] - s["l"]) < 1e-7))[0]; cap = np.where(np.abs(xyz[:, 1] - s["top"]) < 1e-7)[0]
    if solid: groups = [(None, np.arange(len(el)))]
    else:
        neck = np.abs(np.hypot(xyz[el][:, :, 1], xyz[el][:, :, 2]) - s["r"]).max(1) > 1e-6; pad = in_pad(s, xyz[el[:, :3]].mean(1)) if s["pt"] else np.zeros(len(el), bool)
        groups = [g for g in ((s["at"], np.where(neck)[0]), (s["tp"], np.where(~neck & pad)[0]), (s["t"], np.where(~neck & ~pad)[0])) if len(g[1])]
    o = ["*NODE,NSET=ALL"] + [f"{i+1},{p[0]:.12g},{p[1]:.12g},{p[2]:.12g}" for i, p in enumerate(xyz)] + [f"{n+k},{s['xc']},{s['top']},0" for k in (1, 2)]
    for k, (_, ids) in enumerate(groups): o += [f"*ELEMENT,TYPE={'C3D10' if solid else 'S6'},ELSET=S{k}"] + [f"{e+1}," + ",".join(str(v + 1) for v in el[e]) for e in ids]
    o += ["*MATERIAL,NAME=M", "*ELASTIC", f"{E},{NU}"]
    for k, (h, _) in enumerate(groups): o += [f"*SOLID SECTION,ELSET=S{k},MATERIAL=M"] if solid else [f"*SHELL SECTION,ELSET=S{k},MATERIAL=M", f"{h:.9g}"]
    o += ["*NSET,NSET=ENDS", listed(ends), "*NSET,NSET=CAP", listed(cap), f"*RIGID BODY,NSET=CAP,REF NODE={n+1},ROT NODE={n+2}", "*BOUNDARY", f"ENDS,1,{3 if solid else 6}"]
    node, axis, size = {"FA": (n + 1, 2, 1000.), "ML": (n + 2, 3, -1000.), "MC": (n + 2, 1, 1000.)}[load]
    return "\n".join(o + ["*STEP", "*STATIC", "*CLOAD", f"{node},{axis},{size}", "*NODE FILE,OUTPUT=3D", "U", "*EL FILE,OUTPUT=3D", "S", "*END STEP"]) + "\n"


def service_deck(s, solid, xyz, el, tri, load, guided, pressure):
    """The deck for one unit load, or for pressure (load None), which also gives the end stretch at node n+3."""
    text, n = deck(s, solid, xyz, el, "FA"), len(xyz); r = np.hypot(xyz[:, 1], xyz[:, 2]); rows = lambda v: "\n".join(",".join(str(i) for i in v[k:k + 10]) for k in range(0, len(v), 10))
    if guided:
        lo, hi = ([i + 1 for i in np.where(np.abs(xyz[:, 0] - x) < 1e-7)[0]] for x in (0, s["l"])); eq = f"*NSET,NSET=LO\n{rows(lo)}\n*NSET,NSET=HI\n{rows(hi)}\n"
        for i in lo + hi:
            a = math.atan2(xyz[i - 1, 2], xyz[i - 1, 1]); t = sorted([(3, math.cos(a)), (2, -math.sin(a))], key=lambda v: -abs(v[1])); eq += "*EQUATION\n2\n" + ",".join(f"{i},{d},{c:.12g}" for d, c in t) + "\n"
        if load is None: eq += "".join(f"*EQUATION\n2\n{i},1,1.,{n+3},1,-1.\n" for i in hi)
        text = text.replace("*ELEMENT", f"{n+3},{s['l']},0,0\n*ELEMENT", 1).replace("*BOUNDARY\n", eq + "*BOUNDARY\n", 1).replace(f"ENDS,1,{3 if solid else 6}", "LO,1,1" if load is None else f"LO,1,1\nHI,1,1\n{n+3},1,1")
    if load: return text.replace(f"{n+1},2,1000.0", "\n".join(f"{n+1+k//3},{k%3+1},{v}" for k, v in enumerate(UNIT[load]) if v))
    if solid:
        bore = {tuple(sorted(int(i) for i in f[:3])) for f in tri if np.all(np.abs(r[f[:3]] - s["ri"]) < 1e-7)}; faces = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))
        found = [(e + 1, k + 1) for e, t in enumerate(el) for k, f in enumerate(faces) if tuple(sorted(int(t[i]) for i in f)) in bore]; assert len(found) == len(bore) > 0
        push = "\n".join(f"{e},P{k},{pressure:.8g}" for e, k in found)
    else:
        # CalculiX loads the skin behind the element normal; scaled to the push on the real inside radius.
        q = xyz[el[:, :3]]; m = q.mean(1); c = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]); sign = np.sign(c[:, 1] * m[:, 1] + c[:, 2] * m[:, 2]); on = np.all(np.abs(r[el[:, :3]] - s["r"]) < 1e-6, axis=1)
        push = "\n".join(f"{e+1},P,{sign[e] * pressure * s['ri'] / (s['r'] - sign[e] * s['t'] / 2):.8g}" for e in np.where(on)[0])
    return text.replace(f"{n+1},2,1000.0", f"{n+3},1,{pressure * math.pi * s['ri'] ** 2:.8g}\n*DLOAD\n{push}").replace("*NODE FILE", f"*NSET,NSET=PULL\n{n+3}\n*NODE PRINT,NSET=PULL\nU\n*NODE FILE")


def toe_stress(frd, s, solid, tri, load, places=None):
    ids, x, sig = read_frd(frd); r, th = np.hypot(x[:, 1], x[:, 2]), np.arctan2(x[:, 2], x[:, 1]); tp, out = s["tp"], {}; skin = s["rs"] if solid else s["r"]
    if solid: at = {int(i): k for k, i in enumerate(ids)}; f = np.array([[at[int(i) + 1] for i in q] for q in tri]); f = f[np.ptp(th[f], axis=1) < math.pi]
    for place, face in [(q, f) for q in places or [PLACE[load]] for f in "ul"]:
        edge, place = place[0] == "E", place[-1]; step, base = (s["t"], s["ro"]) if edge else (tp, skin); start = (s["a"] + s["pw"], pad_angle(s)) if edge else (s["a"], math.asin(s["a"] / skin))
        rad = (base if face == "u" else s["ri"]) if solid else s["r"] + (tp / 2 if face == "u" else -tp / 2); v = []
        for far in (.4, 1.):
            px, pa = (s["xc"] + (-1 if place == "A" else 1) * (start[0] + far * step), 0.) if place in "AB" else (s["xc"], (1 if place == "C" else -1) * (start[1] + far * step / base))
            if solid:
                k = f[np.all(np.abs(r[f[:, :3]] - rad) < 2e-6, axis=1)]; q = np.stack([x[k][:, :3, 0], th[k][:, :3] * rad], -1); d = np.array([px, pa * rad]) - q[:, 0]; u, w = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
                det = u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0]; b, c = (d[:, 0] * w[:, 1] - d[:, 1] * w[:, 0]) / det, (u[:, 0] * d[:, 1] - u[:, 1] * d[:, 0]) / det; z = np.stack([1 - b - c, b, c], -1); j = int(np.argmax(z.min(1))); assert z[j].min() > -1e-3
                a0, a1, a2 = z[j]; t = np.array([a0 * (2 * a0 - 1), a1 * (2 * a1 - 1), a2 * (2 * a2 - 1), 4 * a0 * a1, 4 * a1 * a2, 4 * a2 * a0]) @ sig[k[j]]
            else:
                near = np.where(np.abs(r - rad) < tp * .02)[0]; dx, da = x[near, 0] - px, (th[near] - pa) * rad; o = np.argsort(np.hypot(dx, da))[:14]
                t = np.linalg.lstsq(np.stack([np.ones(14), dx[o], da[o], dx[o] ** 2, da[o] ** 2, dx[o] * da[o]], -1), sig[near[o]], rcond=None)[0][0]
            v.append(directional(t, pa, "axial" if place in "AB" else "hoop"))
        out[("E" * edge + place if places else "") + face] = 1.67 * v[0] - .67 * v[1]
    return out


def run_ccx(args, name, text):
    path = args.out / f"{name}.inp"; path.write_text(text)
    p = subprocess.run([args.ccx, "-i", path.stem], cwd=args.out, env=dict(os.environ, OMP_NUM_THREADS="2"), text=True, capture_output=True, timeout=1200)
    assert "Job finished" in p.stdout, p.stdout[-600:]
    return path.with_suffix(".frd")


def service(args, s, solid, xyz, el, tri, pressure):
    """MPa per kN or kN.m, and MPa and end stretch for the pressure."""
    out = dict(clamped={}, guided={}); places = [*"ABCD"] + (["EA", "EB", "EC", "ED"] if solid and s["pt"] else [])
    for mode, load in [("guided", None)] + [(m, k) for m in out for k in (args.loads.split(",") if args.loads else UNIT)]:
        frd = run_ccx(args, f"{args.case}-{args.model}-{mode}-{load or 'P'}", service_deck(s, solid, xyz, el, tri, load, mode == "guided", pressure))
        value = {k: round(float(v), 4) for k, v in toe_stress(frd, s, solid, tri, load, places).items()}; frd.unlink()
        if load: out[mode][load] = value
        else: out["pressure"] = value; out["stretchUm"] = round(1e6 * float(next(l.split() for l in frd.with_suffix(".dat").read_text().splitlines() if l.split()[:1] == [str(len(xyz) + 3)])[1]), 3)
    return out


def main():
    import gmsh
    a = argparse.ArgumentParser(); a.add_argument("--case", required=True); a.add_argument("--model", choices=["solid", "shell"], required=True); a.add_argument("--toe", type=float, default=.13, help="element size at the reading points in walls")
    a.add_argument("--out", type=pathlib.Path, required=True); a.add_argument("--ccx", default="ccx"); a.add_argument("--check", action="store_true", help="fail unless within 2%% of the committed values")
    a.add_argument("--service", action="store_true", help="reduced wall, pressure and all six loads"); a.add_argument("--loads", default="", help="with --service: only these unit loads, for example W,ML")
    args = a.parse_args(); args.out.mkdir(parents=True, exist_ok=True); case = json.loads((HERE / "trunnion_reference.json").read_text())["cases"][args.case]; solid = args.model == "solid"
    s = {k: v / 1000 for k, v in case["sizeMm"].items()}; design = case.get("service", {}).get("design")
    if args.service: s["t"] = s["t"] * (1 - design["millPct"] / 100) - design["corrosionMm"] / 1000
    s["a"] = s.pop("aod") / 2; s["ro"] = s["od"] / 2; s["ri"] = s["ro"] - s["t"]; s["r"] = s["ro"] - s["t"] / 2; s["rt"] = s["a"] - s["at"] / 2; s["rs"] = s["ro"] + s["pt"]; s["tp"] = s["t"] + s["pt"]; s["top"] = s["ro"] + s["h"]; s["xc"] = s["l"] / 2
    gmsh.initialize(); gmsh.option.setNumber("General.Terminal", 0); g = gmsh.model.occ
    build_solid(g, s) if solid else build_shell(gmsh, g, s)
    xyz, el, tri = mesh(gmsh, s, solid, args.toe, args.service); gmsh.finalize(); bad, out = [], {}; known = case.get(args.model, {}).get("toeMpa")
    if args.service:
        out = service(args, s, solid, xyz, el, tri, design["pressureMpa"] * 1e6); known = case["service"].get(args.model) if args.check else None
        for group, load, got in [("pressure", None, out["pressure"])] + [(m, k, v) for m in ("clamped", "guided") for k, v in out[m].items()] if known else []:
            old = known[group][load] if load else known[group]; top = lambda k: max(abs(v) for q, v in old.items() if (q[0] == "E") == (k[0] == "E")); bad += [f"{group} {load} {k}: {v} against {old[k]}" for k, v in got.items() if abs(v - old[k]) > .02 * max(abs(old[k]), top(k) / 2)]
        print(json.dumps(dict(case=args.case, model=args.model, elements=len(el), service=out), indent=1)); assert not bad, bad
        return
    for load in LOADS:
        frd = run_ccx(args, f"{args.case}-{args.model}-{load}", deck(s, solid, xyz, el, load)); out[load] = toe_stress(frd, s, solid, tri, load); frd.unlink()
        if known: bad += [f"{load}{k}: {v:.4f} against {known[load][k]}" for k, v in out[load].items() if abs(v / known[load][k] - 1) > .02]
    print(json.dumps(dict(case=args.case, model=args.model, elements=len(el), toeMpa=out), indent=1)); assert not (args.check and bad), bad


if __name__ == "__main__": main()
