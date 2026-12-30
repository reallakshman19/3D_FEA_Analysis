"""Compare the app's shoe FE with bore pressure and a reduced pipe wall against CalculiX.

The shoe is authored in the real app with a design pressure, corrosion allowance and mill
tolerance. CalculiX solves an independent mesh from shoe_parts_reference.py of the same
corroded pipe. Its pressure case lets one pipe end move freely along the pipe with the full
closed-end thrust on it, which gives the exact end stretch; the combined case then adds the
shoe loads with the ends held at that stretch. The app only estimates the stretch, so the
pull it reports at the pipe ends is checked too: never short of the thrust, and little above it.
Shell FE is compared only without a pad, because the app refuses a padded shell with pressure.
"""
import argparse, functools, http.server, json, math, os, pathlib, re, subprocess, threading
import numpy as np
from playwright.sync_api import sync_playwright, expect
import shoe_parts_reference as ref
from verify_nx07_browser import get_receipt, open_app
from verify_nx_browser import Handler
from verify_shoe_parts import LAYOUTS, LOAD_LABELS

PRESSURE, CORROSION, MILL = 5e6, .002, 12.5
SHOE = dict(toward=10000., along=3000., across=0., ML=200., MC=0., MT=0.)
NONE = dict.fromkeys(SHOE, 0.)
LIMITS = {"shell_5dof": dict(pull=10, movement=8, stress=9), "tet10": dict(pull=6, movement=6, stress=6)}
rows10 = lambda v: "\n".join(",".join(map(str, v[k:k + 10])) for k in range(0, len(v), 10))


def bore_load(xyz, elems, solid, tri):
    """*DLOAD lines for the bore. Solid: element faces on the inside radius. Shell: CalculiX
    loads the skin behind the element normal, half a wall off the midsurface, so the pressure
    is scaled to give the push of the real inside radius. Without this a pad gets a false net force."""
    r, R = np.hypot(xyz[:, 1], xyz[:, 2]), ref.RI + ref.T / 2
    if solid:
        bore = {tuple(sorted(int(i) for i in f[:3])) for f in tri if np.all(np.abs(r[f[:3]] - ref.RI) < 1e-7)}
        faces = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))
        found = [(e + 1, k + 1) for e, t in enumerate(elems) for k, f in enumerate(faces) if tuple(sorted(int(t[i]) for i in f)) in bore]
        assert len(found) == len(bore)
        return "".join(f"{e},P{k},{PRESSURE:.8g}\n" for e, k in found)
    out = []
    for e, t in enumerate(elems):
        if np.all(np.abs(r[t[:4]] - R) < 1e-6):
            q = xyz[t[:4]]; n, m = np.cross(q[1] - q[0], q[2] - q[0]), q.mean(0)
            sign = math.copysign(1, n[1] * m[1] + n[2] * m[2])
            out.append(f"{e + 1},P,{sign * PRESSURE * ref.RI / (R - sign * tri[e] / 2):.8g}\n")
    return "".join(out)


def deck(path, mesh, layout, loads, bore, stretch):
    """The ends may swell but not turn or slide around the pipe. stretch None: free end with thrust."""
    solid = len(mesh[2]) and mesh[1].shape[1] == 10; xyz, el = mesh[0], mesh[1]; n = len(xyz)
    ref.write_deck(path, xyz, el, layout, "toward", *(() if solid else mesh[2:])); s = path.read_text()
    lo, hi = ([i + 1 for i in np.where(np.abs(xyz[:, 0] - x) < 1e-7)[0]] for x in (0, ref.L)); pull = n + 3
    eq = f"*NSET,NSET=LO\n{rows10(lo)}\n*NSET,NSET=HI\n{rows10(hi)}\n"
    for i in lo + hi:
        a = math.atan2(xyz[i - 1, 2], xyz[i - 1, 1]); t = [(3, math.cos(a)), (2, -math.sin(a))]; t.sort(key=lambda v: -abs(v[1]))
        eq += "*EQUATION\n2\n" + ",".join(f"{i},{d},{c:.12g}" for d, c in t) + "\n"
    if stretch is None:
        eq += "".join(f"*EQUATION\n2\n{i},1,1.,{pull},1,-1.\n" for i in hi); ends = "LO,1,1\n"
    else: ends = f"LO,1,1,{-stretch / 2:.10g}\nHI,1,1,{stretch / 2:.10g}\n"
    s = s.replace("*ELEMENT", f"{pull},{ref.L},0,0\n*ELEMENT", 1).replace("*BOUNDARY\n", eq + "*BOUNDARY\n", 1)
    s = re.sub(r"ENDS,1,[36]\n", ends, s)
    total = sum((np.array(ref.LOADS[k]) * v for k, v in loads.items()), np.zeros(6))
    cload = "".join(f"{n + 1 + k // 3},{k % 3 + 1},{v:.8g}\n" for k, v in enumerate(total) if v)
    if stretch is None: cload += f"{pull},1,{PRESSURE * math.pi * ref.RI ** 2:.8g}\n"
    s = re.sub(r"\*CLOAD\n[^*]*", "*CLOAD\n" + cload + "*DLOAD\n" + bore, s)
    s = s.replace("*NODE PRINT,NSET=REF", f"*NSET,NSET=PULL\n{pull}\n*NODE PRINT,NSET=PULL\nU\n*NODE PRINT,NSET=REF") if stretch is None else s
    path.write_text(s); return pull


def reference(name, solid, out, ccx):
    """CalculiX: exact end stretch, then movement and weld-toe stress for both cases."""
    layout = ref.LAYOUTS[name]; mesh = ref.solid_mesh(layout, .008, .04, .3) if solid else ref.shell_mesh(layout, .005, .03, .3)
    bore = bore_load(mesh[0], mesh[1], solid, mesh[2])   # surface triangles, or shell thicknesses
    tri = mesh[2] if solid else None; kind = "solid" if solid else "shell"
    result, stretch = {}, None
    for case, loads in (("pressure", NONE), ("combined", SHOE)):
        path = out / f"{name}-{kind}-{case}.inp"; pull = deck(path, mesh, layout, loads, bore, stretch); u = ref.solve(path, ccx, 2)
        if stretch is None: stretch = float(next(l.split() for l in path.with_suffix(".dat").read_text().splitlines() if l.split()[:1] == [str(pull)])[1])
        result[case] = dict(base=u.tolist(), hotSpotsMpa=ref.hot_spots(path.with_suffix(".frd"), layout, solid, tri)); path.with_suffix(".frd").unlink()
    return dict(stretchUm=stretch * 1e6, nodes=len(mesh[0]), cases=result)


def author(p, preset, pad):
    p.get_by_role("button", name="+ PV / Piping", exact=True).click(); p.get_by_role("button", name="Pipe Shoe (Web + Gussets)").click()
    d = p.get_by_role("dialog"); d.get_by_label("Shoe arrangement").select_option(preset); d.get_by_label("Reinforcing pad").set_checked(pad)
    d.get_by_label("Design pressure unit").select_option("MPa")
    for label, v in (("Design pressure", PRESSURE / 1e6), ("Corrosion allowance (mm)", 1000 * CORROSION), ("Mill tolerance (%)", MILL)):
        f = d.get_by_label(label, exact=True); f.fill(f"{v:g}"); f.blur()
    d.get_by_role("button", name="Create 3D Equipment").click(); p.get_by_role("button", name="Simulate", exact=True).click()
    p.get_by_label("Use the reduced pipe wall").check(); p.get_by_label("Add the design pressure").check()


def app_solve(p, form, loads, path, sizes):
    p.get_by_label("Solver element formulation").select_option(form)
    if sizes:
        p.get_by_label("Mesh density preset").select_option("custom")
        for label, v in zip(("Min size (mm)", "Max size (mm)", "Junction size (mm)"), sizes): p.get_by_label(label, exact=True).fill(str(v))
    for k, label in LOAD_LABELS.items(): p.get_by_label(label, exact=True).fill(f"{loads[k]:g}")
    p.get_by_role("button", name="Apply shoe load and rigid base").click()
    expect(p.get_by_label("Shoe mesh check")).to_be_visible(); pick = p.get_by_role("button", name="Use stress mesh")   # loads a moment after the panel
    if not sizes and pick.count(): pick.click()
    b = p.get_by_role("button", name="Solve Shell FE" if form == "shell_5dof" else "Mesh & Solve", exact=True); b.click(); expect(b).to_be_enabled(timeout=300000)
    s = p.get_by_text("Signed stress stations"); expect(s).to_be_visible(timeout=10000); s.click()
    r = get_receipt(p, "Export signed station receipt (.JSON)", path); s.click(); return r


def compare(name, form, case, r, c, thrust, failures):
    study, res = r["study"], r["result"]; lim = LIMITS[form]; b = res["base"]; u = c["cases"][case]["base"]
    assert abs(study["wallM"] - ref.T) < 1e-12 and "benchmark" not in res, "Wrong wall, or a reference claimed with pressure"
    if case == "pressure":
        off = 100 * (res["endPullN"] / thrust - 1)
        print(f"{name} {form}: end stretch {study['pressure']['stretchM'] * 1e6:.2f} um, CalculiX {c['stretchUm']:.2f}; pull at the ends {off:+.1f}% off the thrust")
        if not -1 < off < lim["pull"]: failures.append(f"{name} {form} end pull {off:.1f}%")
    # Base movement of pressure and loads: away from the pipe, along, and tilt along.
    for label, mine, theirs, floor in (("toward pipe", b["towardUm"], -u[1] * 1e6, 5), ("along pipe", b["alongUm"], u[0] * 1e6 - (c["stretchUm"] / 2 if case == "pressure" else 0), 5), ("tilt along", b["tiltAlongUrad"], -u[5] * 1e6, 20)):
        if mine is None or abs(theirs) < floor: continue
        d = 100 * (mine / theirs - 1); print(f"   {case:9s} {label:44s} {mine:9.3f} {theirs:9.3f} {d:+6.1f}%")
        if abs(d) > lim["movement"]: failures.append(f"{name} {form} {case} {label}: {d:.1f}%")
    plates = ref.LAYOUTS[name]["plates"]; hot = c["cases"][case]["hotSpotsMpa"]; top = max(map(abs, hot.values())); index = {}
    first = r["plates"]
    for i, q in enumerate(plates): index[i] = next(j for j, z in enumerate(first) if z["kind"] == q["kind"] and abs(z["zM"] - q["z"]) < 1e-9 and abs(z["xM"] - q["x"]) < 1e-9)
    for key, theirs in hot.items():
        m = re.match(r"(P(\d+)|PAD)-(end|side)-(axial|hoop)-(-?1)(@75)?:(top|bottom)$", key)
        rows = [h for h in res["hotSpots"] if h["face"] == m[7] and h["hotSpotMpa"] is not None and h["station"]["edge"] == m[3] and h["station"]["component"] == m[4] and h["station"]["sign"] == int(m[5])
                and h["station"]["plateIndex"] == (index[int(m[2]) - 1] if m[2] else len(plates))]
        if m[2] is None: rows = [h for h in rows if abs(h["station"]["toeArcM"] if m[4] == "axial" else h["station"]["toeXM"] - ref.XC) < 1e-6]
        if m[6]:                                      # interpolate the row of side stations at 75 mm from the centre
            q = sorted((h["station"]["toeXM"], h["hotSpotMpa"]) for h in rows); mine = float(np.interp(ref.XC + .075, *zip(*q))) if q else None
        else: mine = rows[0]["hotSpotMpa"] if rows else None
        if mine is None: failures.append(f"{name} {form} {case} {key}: no reading"); continue
        d = 100 * (mine / theirs - 1); large = abs(theirs) >= .5 * top; bad = large and abs(d) > lim["stress"]
        print(f"   {case:9s} {key:44s} {mine:9.2f} {theirs:9.2f} {d:+6.1f}%{'' if large else '  (small)'}{'  OVER LIMIT' if bad else ''}")
        if bad: failures.append(f"{name} {form} {case} {key}: {d:.1f}%")


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dist", type=pathlib.Path, required=True); a.add_argument("--out", type=pathlib.Path, required=True); a.add_argument("--ccx", default="ccx")
    a.add_argument("--layouts", default="2W1G,2W1G-pad"); a.add_argument("--forms", default="shell_5dof,tet10"); a.add_argument("--sizes", default="", help="min,max,junction in mm; empty presses the app's own Use stress mesh button"); a.add_argument("--chromium-path"); args = a.parse_args()
    ref.T = ref.T * (1 - MILL / 100) - CORROSION; ref.RI = ref.RO - ref.T; thrust = PRESSURE * math.pi * ref.RI ** 2
    out = args.out.resolve(); out.mkdir(parents=True, exist_ok=True); failures, forms, names = [], args.forms.split(","), args.layouts.split(",")
    runs = {n: [f for f in forms if f == "tet10" or not LAYOUTS[n][1]] for n in names}
    known = {(n, f): reference(n, f == "tet10", out, args.ccx) for n in names for f in runs[n]}
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(args.dist.resolve()))); threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**({"executable_path": args.chromium_path} if args.chromium_path else {}), args=["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for name in names:
            folder = out / name; folder.mkdir(exist_ok=True); p = open_app(browser, f"http://127.0.0.1:{httpd.server_port}/", folder); errors = []; p.on("pageerror", lambda e: errors.append(str(e))); author(p, *LAYOUTS[name])
            for form in runs[name]:
                for case, loads in (("pressure", NONE), ("combined", SHOE)):
                    r = app_solve(p, form, loads, folder / f"{form}-{case}.json", [float(v) for v in args.sizes.split(",")] if args.sizes else None); r["plates"] = [dict(kind=q["kind"], xM=q["x"], zM=q["z"]) for q in ref.LAYOUTS[name]["plates"]]
                    compare(name, form, case, r, known[name, form], thrust, failures)
            p.screenshot(path=str(folder / "result.png")); assert not errors, errors; p.close()
        browser.close()
    (out / "summary.json").write_text(json.dumps(dict(reference={f"{n}/{f}": v for (n, f), v in known.items()}, failures=failures), indent=1)); assert not failures, "\n".join(failures)


if __name__ == "__main__": main()
