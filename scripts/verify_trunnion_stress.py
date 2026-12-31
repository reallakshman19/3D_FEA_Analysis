"""Author hollow trunnions in the real app, solve on the mesh it sets by itself and compare the toe
stresses with the committed CalculiX reference (scripts/trunnion_reference.py). Nothing is
injected: the app's own exported file supplies every number. All differences are written out;
the limit applies to readings of at least half the largest one for that load.
With --service the app uses the wall left after corrosion and mill tolerance and solves several loads
together, the pressure alone and both together. The reference is the sum of CalculiX unit cases.
With a pad, a solid is also read beyond the outer edge of the pad (EA to ED).
"""
import argparse, functools, http.server, json, math, pathlib, threading, time
from playwright.sync_api import sync_playwright, expect
from verify_nx07_browser import get_receipt, open_app
from verify_nx_browser import Handler

CASES = json.loads((pathlib.Path(__file__).parent / "trunnion_reference.json").read_text())["cases"]
# Measured worst: 4.0 for the solid, 5.7 on a corroded wall, and 10.3 for the shell. The shell gap does not close on a finer mesh.
LIMIT_PCT = {"tet10": 6, "shell_5dof": 12}
# Beyond a pad edge. Measured worst: 7.6 with the support loads together and 8.8 with one alone, both on the corroded 20 inch pipe.
EDGE_LIMIT_PCT = 10
# kN and kN.m on the trunnion end: the size of real support loads, all six at once.
TOGETHER = dict(W=12, WL=5, WC=3, ML=.8, MC=.5, MT=.6)
LABELS = dict(W="W toward pipe (N)", WL="WL along pipe (N)", WC="WC across pipe (N)", ML="ML tilt along (N·m)", MC="MC tilt across (N·m)", MT="MT twist (N·m)")
EXPORT = "Export trunnion signed stations (.JSON)"
# The wall pulls a little harder than the closed-end thrust because the trunnion stiffens the pipe.
PULL_PCT = {"tet10": 6, "shell_5dof": 10}


def author(p, q, design=None):
    p.get_by_role("button", name="+ PV / Piping", exact=True).click(); p.get_by_role("button", name="Nozzle / Trunnion / Lug on Shell").click(); d = p.get_by_role("dialog")
    d.get_by_label("Attachment Type").select_option("trunnion"); d.get_by_label("Trunnion construction", exact=True).select_option("HOLLOW")
    for label, v in (("Inside Dia (mm)", q["od"] - 2 * q["t"]), ("Wall Thick t (mm)", q["t"]), ("Run / Shell L (mm)", q["l"]), ("Station x (mm)", q["l"] / 2), ("Angle (° around X)", 0), ("Att. OD (mm)", q["aod"]), ("Att. Wall (mm)", q["at"]),
                     ("Attachment projection H (mm)", q["h"]), ("Pad OD (mm, 0=off)", 0), ("Pad t (mm)", q["pt"]), ("Unrolled pad extension (mm, 0=off)", q["pw"])):
        d.get_by_label(label, exact=True).first.fill(f"{v:.6g}")
    if design:
        d.get_by_label("Design pressure unit").select_option("MPa")
        for label, v in (("Design pressure", design["pressureMpa"]), ("Corrosion Allow. (mm)", design["corrosionMm"]), ("Mill tolerance (%)", design["millPct"])): d.get_by_label(label, exact=True).fill(f"{v:g}")
    d.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70"); d.get_by_role("button", name="Create 3D Equipment").click(); p.get_by_role("button", name="Simulate", exact=True).click()
    p.get_by_text("Trunnion loads and toe stress · IIW").click()


def solve(p, shell, path):
    expect(p.get_by_label("Trunnion mesh check").get_by_text("Stress mesh is set.")).to_be_visible(); start = time.monotonic()
    p.get_by_role("button", name="Solve Shell FE" if shell else "Mesh & Solve", exact=True).click()
    expect(p.get_by_role("button", name=EXPORT, exact=True)).to_be_visible(timeout=300000); return get_receipt(p, EXPORT, path), time.monotonic() - start


def service(p, name, form, folder, each, rows, failures):
    """Loads, pressure, and both, on the reduced wall. --each solves the six loads one by one instead."""
    q, ref = CASES[name]["sizeMm"], CASES[name]["service"]; design = ref["design"]; cx = ref["shell" if form == "shell_5dof" else "solid"]
    wall = q["t"] * (1 - design["millPct"] / 100) - design["corrosionMm"]; thrust = design["pressureMpa"] * math.pi * (q["od"] / 2 - wall) ** 2
    runs = [(k, {k: 1.}, False) for k in TOGETHER] if each else [("loads", TOGETHER, False), ("pressure", {}, True), ("both", TOGETHER, True)]
    p.get_by_label("Trunnion source load").select_option("COMBINED"); p.get_by_label("Use the reduced pipe wall").check()
    for label, loads, pressure in runs:
        for k, field in LABELS.items(): p.get_by_label(field, exact=True).fill(f"{1000 * loads.get(k, 0):g}")
        p.get_by_label("Add the design pressure").set_checked(pressure); p.get_by_role("button", name="Apply trunnion loads", exact=True).click(); r, seconds = solve(p, form == "shell_5dof", folder / f"{label}.json")
        study, res = r["study"], r["result"]; assert abs(1000 * study["wallM"] - wall) < 1e-6 and bool(study.get("pressure")) == pressure, study
        want = {k: cx["pressure"][k] * pressure + sum(v * cx["guided" if pressure else "clamped"][n][k] for n, v in loads.items()) for k in cx["pressure"]}; shown = []
        for row in res["rows"]:
            at, value = row["location"], row["hotSpotMpa"]; largest = max(abs(v) for k, v in want.items() if len(k) == len(at)); main_reading = largest > .5 and abs(want[at]) >= largest / 2; pct = None if value is None or largest <= .5 or abs(want[at]) < .02 * largest else round(100 * (value / want[at] - 1), 2)
            rows.append(dict(case=name, load=label, face=at, appMpa=value, calculixMpa=round(want[at], 4), differencePct=pct, main=main_reading, method=row["samples"][0] and row["samples"][0].get("recoveryMethod"))); shown.append((at, value and round(value, 1), round(want[at], 1), pct, main_reading))
            # A twist gives no stress across the toe at all, so there the app must read next to nothing.
            if value is None or main_reading and abs(pct) > (EDGE_LIMIT_PCT if at[0] == "E" else LIMIT_PCT[form]) or largest <= .5 and abs(value) > .5: failures.append(f"{name} {label} {at}: {pct}")
        assert {row["location"] for row in res["rows"]} == set(want) and res["tip"]; print(name, form, label, f"{seconds:.0f}s", *shown, flush=True)
        if pressure:
            off = 100 * (res["endPullN"] / thrust - 1); print(f"   end stretch {1e6 * study['pressure']['stretchM']:.1f} um, CalculiX {cx['stretchUm']:.1f}; pull at the ends {off:+.1f}% off the thrust", flush=True)
            if label == "pressure" and not -1 < off < PULL_PCT[form]: failures.append(f"{name} end pull {off:.1f}%")


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dist", type=pathlib.Path, required=True); a.add_argument("--out", type=pathlib.Path, required=True)
    a.add_argument("--form", choices=list(LIMIT_PCT), required=True); a.add_argument("--cases", default="plain8,wide12,thin20,pad10")
    a.add_argument("--service", action="store_true"); a.add_argument("--each", action="store_true", help="with --service: one load at a time"); args = a.parse_args()
    out = args.out.resolve(); out.mkdir(parents=True, exist_ok=True); rows, failures, shell = [], [], args.form == "shell_5dof"
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(args.dist.resolve()))); threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for name in args.cases.split(","):
            folder = out / f"{name}-{args.form}"; folder.mkdir(exist_ok=True); p = open_app(browser, f"http://127.0.0.1:{httpd.server_port}/", folder)
            try:
                author(p, CASES[name]["sizeMm"], CASES[name]["service"]["design"] if args.service else None); p.get_by_label("Solver element formulation").select_option(args.form)
                if args.service: service(p, name, args.form, folder, args.each, rows, failures); continue
                for load, ref in CASES[name]["shell" if shell else "solid"]["toeMpa"].items():
                    p.get_by_label("Trunnion source load").select_option(load); p.get_by_label("Source magnitude").fill("1000"); p.get_by_role("button", name="Apply signed hot-spot source load").click()
                    r, seconds = solve(p, shell, folder / f"{load}.json"); r = r["result"]; largest = max(abs(v) for v in ref.values())
                    for row in r["rows"]:
                        face = row["location"][-1]; value = row["hotSpotMpa"]; pct = None if value is None else round(100 * (value / ref[face] - 1), 2); main_reading = abs(ref[face]) >= largest / 2
                        rows.append(dict(case=name, load=load, face=face, appMpa=value, calculixMpa=ref[face], differencePct=pct, main=main_reading, method=row["samples"][0] and row["samples"][0].get("recoveryMethod")))
                        if pct is None or main_reading and abs(pct) > LIMIT_PCT[args.form]: failures.append(f"{name} {load} {face}: {pct}")
                    print(name, args.form, load, f"{seconds:.0f}s", [(q["face"], q["differencePct"], q["method"]) for q in rows[-2:]], flush=True)
            except Exception: p.screenshot(path=str(folder / "failure.png")); raise
            finally: p.close()
        browser.close()
    (out / f"summary-{args.form}{'-service' if args.service else ''}.json").write_text(json.dumps(dict(form=args.form, limitPct=LIMIT_PCT[args.form], rows=rows, failures=failures), indent=1)); assert not failures, failures


if __name__ == "__main__": main()
