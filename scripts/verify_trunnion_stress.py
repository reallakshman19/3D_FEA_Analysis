"""Author hollow trunnions in the real app, press "Use stress mesh", solve and compare the toe
stresses with the committed CalculiX reference (scripts/trunnion_reference.py). Nothing is
injected: the app's own exported file supplies every number. All differences are written out;
the limit applies to readings of at least half the largest one for that load.
"""
import argparse, functools, http.server, json, pathlib, threading, time
from playwright.sync_api import sync_playwright, expect
from verify_nx07_browser import get_receipt, open_app
from verify_nx_browser import Handler

CASES = json.loads((pathlib.Path(__file__).parent / "trunnion_reference.json").read_text())["cases"]
# Measured worst: 4.7 for the solid and 10.3 for the shell. The shell gap does not close on a finer mesh.
LIMIT_PCT = {"tet10": 6, "shell_5dof": 12}


def author(p, q):
    p.get_by_role("button", name="+ PV / Piping", exact=True).click(); p.get_by_role("button", name="Nozzle / Trunnion / Lug on Shell").click(); d = p.get_by_role("dialog")
    d.get_by_label("Attachment Type").select_option("trunnion"); d.get_by_label("Trunnion construction", exact=True).select_option("HOLLOW")
    for label, v in (("Inside Dia (mm)", q["od"] - 2 * q["t"]), ("Wall Thick t (mm)", q["t"]), ("Run / Shell L (mm)", q["l"]), ("Station x (mm)", q["l"] / 2), ("Angle (° around X)", 0), ("Att. OD (mm)", q["aod"]), ("Att. Wall (mm)", q["at"]),
                     ("Attachment projection H (mm)", q["h"]), ("Pad OD (mm, 0=off)", 0), ("Pad t (mm)", q["pt"]), ("Unrolled pad extension (mm, 0=off)", q["pw"])):
        d.get_by_label(label, exact=True).first.fill(f"{v:.6g}")
    d.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70"); d.get_by_role("button", name="Create 3D Equipment").click(); p.get_by_role("button", name="Simulate", exact=True).click()
    p.get_by_text("Trunnion signed source hot spots · IIW").click()


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dist", type=pathlib.Path, required=True); a.add_argument("--out", type=pathlib.Path, required=True)
    a.add_argument("--form", choices=list(LIMIT_PCT), required=True); a.add_argument("--cases", default="plain8,wide12,thin20,pad10"); args = a.parse_args()
    out = args.out.resolve(); out.mkdir(parents=True, exist_ok=True); rows, failures, shell = [], [], args.form == "shell_5dof"
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(args.dist.resolve()))); threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for name in args.cases.split(","):
            folder = out / f"{name}-{args.form}"; folder.mkdir(exist_ok=True); p = open_app(browser, f"http://127.0.0.1:{httpd.server_port}/", folder)
            try:
                author(p, CASES[name]["sizeMm"]); p.get_by_label("Solver element formulation").select_option(args.form)
                for load, ref in CASES[name]["shell" if shell else "solid"]["toeMpa"].items():
                    p.get_by_label("Trunnion source load").select_option(load); p.get_by_label("Source magnitude").fill("1000"); p.get_by_role("button", name="Apply signed hot-spot source load").click()
                    check = p.get_by_label("Trunnion mesh check"); expect(check).to_be_visible(); pick = check.get_by_role("button", name="Use stress mesh")
                    if pick.count(): pick.click()
                    expect(check.get_by_text("Stress mesh is set.")).to_be_visible(); start = time.monotonic()
                    p.get_by_role("button", name="Solve Shell FE" if shell else "Mesh & Solve", exact=True).click()
                    export = "Export trunnion signed stations (.JSON)"; expect(p.get_by_role("button", name=export, exact=True)).to_be_visible(timeout=300000)
                    r = get_receipt(p, export, folder / f"{load}.json")["result"]; largest = max(abs(v) for v in ref.values())
                    for row in r["rows"]:
                        face = row["location"][-1]; value = row["hotSpotMpa"]; pct = None if value is None else round(100 * (value / ref[face] - 1), 2); main_reading = abs(ref[face]) >= largest / 2
                        rows.append(dict(case=name, load=load, face=face, appMpa=value, calculixMpa=ref[face], differencePct=pct, main=main_reading, method=row["samples"][0] and row["samples"][0].get("recoveryMethod")))
                        if pct is None or main_reading and abs(pct) > LIMIT_PCT[args.form]: failures.append(f"{name} {load} {face}: {pct}")
                    print(name, args.form, load, f"{time.monotonic() - start:.0f}s", [(q["face"], q["differencePct"], q["method"]) for q in rows[-2:]], flush=True)
            except Exception: p.screenshot(path=str(folder / "failure.png")); raise
            finally: p.close()
        browser.close()
    (out / f"summary-{args.form}.json").write_text(json.dumps(dict(form=args.form, limitPct=LIMIT_PCT[args.form], rows=rows, failures=failures), indent=1)); assert not failures, failures


if __name__ == "__main__": main()
