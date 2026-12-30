"""Author the new shoe layouts in the real app and compare them with the committed
CalculiX reference (scripts/shoe_parts_reference.py). Nothing is injected: the app's
own exported receipt supplies every number. All differences are written out; the
limits below apply to movement and to the largest hot spots only.
"""
import argparse, functools, http.server, json, pathlib, threading, time
from playwright.sync_api import sync_playwright, expect
from verify_nx07_browser import get_receipt, open_app
from verify_nx_browser import Handler

LAYOUTS = {"2W1G": ("two-webs", False), "2W1G-pad": ("two-webs", True), "4W1G-pad": ("J", True)}
LOAD_LABELS = {"toward": "W toward pipe (N)", "along": "WL along pipe (N)", "across": "WC across pipe (N)", "ML": "ML tilt along (N·m)", "MC": "MC tilt across (N·m)", "MT": "MT twist (N·m)"}
DIRECTIONS = list(LOAD_LABELS)   # one force of 1 kN or one moment of 100 N·m at a time
MOVEMENT_PCT = {"shell_5dof": 6, "tet10": 5}
# The CalculiX S8R model is soft in twist (one web: 1905 µrad against 1058 for its own solid model
# and 1075 here), so the shell limit for rotations is wider. A finer mesh does not change the gap.
ROTATION_PCT = {"shell_5dof": 8, "tet10": 5}
# Stations carrying at least half of the case maximum, on the stress mesh (--sizes stress). Measured worst: 7.2 and 5.5.
# The default meshes are coarser: 9 and 29 percent.
HOTSPOT_PCT = {"shell_5dof": 8, "tet10": 7}


def author(p, preset, pad, beads=False):
    p.get_by_role("button", name="+ PV / Piping", exact=True).click()
    p.get_by_role("button", name="Pipe Shoe (Web + Gussets)").click()
    dialog = p.get_by_role("dialog")
    dialog.get_by_label("Shoe arrangement").select_option(preset)
    dialog.get_by_label("Reinforcing pad").set_checked(pad)
    dialog.get_by_label("Weld lines").set_checked(True)
    if beads: dialog.get_by_label("Solid weld beads (Tet10 only)").check()
    dialog.get_by_role("button", name="Create 3D Equipment").click()
    p.get_by_role("button", name="Simulate", exact=True).click()


def solve(p, form, direction, path, sizes):
    p.get_by_label("Solver element formulation").select_option(form)
    if sizes == "stress":
        expect(p.get_by_label("Shoe mesh check")).to_be_visible(); pick = p.get_by_role("button", name="Use stress mesh")   # loads a moment after the panel
        if pick.count(): pick.click()
    elif sizes:
        p.get_by_label("Mesh density preset").select_option("custom")
        for label, v in zip(("Min size (mm)", "Max size (mm)", "Junction size (mm)"), sizes): p.get_by_label(label, exact=True).fill(str(v))
    for k, label in LOAD_LABELS.items(): p.get_by_label(label, exact=True).fill(("100" if k.startswith("M") else "1000") if k == direction else "0")
    p.get_by_role("button", name="Apply shoe load and rigid base").click()
    button = p.get_by_role("button", name="Solve Shell FE" if form == "shell_5dof" else "Mesh & Solve", exact=True)
    start = time.monotonic(); button.click(); expect(button).to_be_enabled(timeout=300000)
    moved = p.get_by_text("Shoe base at the load point"); expect(moved).to_be_visible(timeout=10000)
    summary = p.get_by_text("Signed stress stations"); expect(summary).to_be_visible(); summary.click()
    r = get_receipt(p, "Export signed station receipt (.JSON)", path)["result"]; summary.click()
    r["elapsedSeconds"] = round(time.monotonic() - start, 1); return r


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dist", type=pathlib.Path); a.add_argument("--url"); a.add_argument("--out", type=pathlib.Path, required=True)
    a.add_argument("--form", choices=["shell_5dof", "tet10"], required=True); a.add_argument("--layouts", default=",".join(LAYOUTS)); a.add_argument("--chromium-path"); a.add_argument("--sizes", default="", help="min,max,junction in mm, or 'stress' for the app's own Use stress mesh button")
    args = a.parse_args(); out = args.out.resolve(); out.mkdir(parents=True, exist_ok=True); url = args.url; failures, rows = [], []
    sizes = args.sizes if args.sizes in ("", "stress") else [float(v) for v in args.sizes.split(",")]
    if not url:
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(args.dist.resolve())))
        threading.Thread(target=httpd.serve_forever, daemon=True).start(); url = f"http://127.0.0.1:{httpd.server_port}/"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**({"executable_path": args.chromium_path} if args.chromium_path else {}), args=["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for name in args.layouts.split(","):
            folder = out / name; folder.mkdir(exist_ok=True); p = open_app(browser, url, folder); errors = []; p.on("pageerror", lambda e: errors.append(str(e)))
            author(p, *LAYOUTS[name])
            for direction in DIRECTIONS:
                r = solve(p, args.form, direction, folder / f"{direction}.json", sizes); b = r.get("benchmark")
                assert b and b["id"] == name, f"No CalculiX comparison for {name}: {r['method']}"
                held = [h["id"] for h in r["hotSpots"] if h["hotSpotMpa"] is None]; top = max(abs(q["reference"]) for q in b["rows"][1:])
                print(f"{name} {args.form} {direction} {r['elapsedSeconds']}s stations {len(r['hotSpots'])-len(held)}/{len(r['hotSpots'])}", flush=True)
                for q in b["rows"]:
                    first = q["unit"] != "MPa"; limit = (ROTATION_PCT if q["unit"] == "µrad" else MOVEMENT_PCT)[args.form] if first else HOTSPOT_PCT[args.form] if abs(q["reference"]) >= .5 * top else None
                    bad = limit is not None and abs(q["differencePct"]) > limit
                    print(f"   {q['label']:52s} {q['value']:9.4f} {q['reference']:9.4f} {q['unit']:3s} {q['differencePct']:+7.1f}%  (reference mesh {q['meshChangePct']:.1f}%){'  OVER LIMIT' if bad else ''}", flush=True)
                    if bad: failures.append(f"{name} {direction} {q['label']}: {q['differencePct']:.1f}%")
                if len(held) > .02 * len(r["hotSpots"]): failures.append(f"{name} {direction}: {len(held)} of {len(r['hotSpots'])} stations not recovered")
                rows.append(dict(layout=name, form=args.form, direction=direction, method=r["method"], movementUm=r["movementUm"], rows=b["rows"], held=len(held), stations=len(r["hotSpots"])))
            p.screenshot(path=str(folder / "result.png")); assert not errors, errors; p.close()
        if args.form == "tet10" and "2W1G-pad" in args.layouts:
            # Solid beads add stiffness; no reference is claimed for them.
            folder = out / "2W1G-pad-beads"; folder.mkdir(exist_ok=True); p = open_app(browser, url, folder); author(p, "two-webs", True, True)
            r = solve(p, "tet10", "toward", folder / "toward.json", sizes); plain = next(q["movementUm"] for q in rows if q["layout"] == "2W1G-pad" and q["direction"] == "toward")
            print("2W1G-pad with solid beads", r["movementUm"], r["method"], "without", plain); p.screenshot(path=str(folder / "result.png"))
            if not (.85 * plain < r["movementUm"] < plain and "benchmark" not in r and "not benchmarked" in r["method"]): failures.append("Solid bead case is not slightly stiffer, or claims a reference")
        browser.close()
    (out / "summary.json").write_text(json.dumps(dict(rows=rows, failures=failures), indent=1))
    assert not failures, "\n".join(failures)


if __name__ == "__main__": main()
