"""Example: make a model by hand in the running app, save it, and compare it with a shared model.

    python ui_example.py --dist apps/studio-web/dist

It uses the form that the app has today, so it works before you change anything. Copy it for your tabs:
replace `make_in_the_app` by the clicks, drags and typed sizes of one task of edit_tasks.json.
"""
import argparse, functools, http.server, pathlib, sys, threading

import bench
from playwright.sync_api import expect, sync_playwright


def make_in_the_app(p):
    """Trunnion 168.3 on a 10 inch pipe with a pad of 9.27 x 60 mm, typed into the present form."""
    p.get_by_role("button", name="+ PV / Piping", exact=True).click()
    p.get_by_role("button", name="Nozzle / Trunnion / Lug on Shell").click()
    d = p.get_by_role("dialog")
    d.get_by_label("Attachment Type").select_option("trunnion")
    d.get_by_label("Trunnion construction", exact=True).select_option("HOLLOW")
    for label, mm in {
        "Inside Dia (mm)": 254.51, "Wall Thick t (mm)": 9.27, "Run / Shell L (mm)": 1200, "Station x (mm)": 600, "Angle (° around X)": 0,
        "Att. OD (mm)": 168.3, "Att. Wall (mm)": 7.11, "Attachment projection H (mm)": 200, "Pad OD (mm, 0=off)": 0, "Pad t (mm)": 9.27,
        "Unrolled pad extension (mm, 0=off)": 60,
    }.items():
        d.get_by_label(label, exact=True).first.fill(f"{mm:g}")
    d.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70")
    d.get_by_role("button", name="Create 3D Equipment").click()


def drag(p, handle, dx_mm, dy_mm, px_per_mm):
    """Drag a point of a drawing. The points of your drawings must carry data-handle="...", as in the Flange tab."""
    b = p.locator(f'[data-handle="{handle}"]').bounding_box()
    x, y = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
    p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + dx_mm * px_per_mm, y - dy_mm * px_per_mm, steps=8); p.mouse.up()


def save_project(p, path):
    """The Save button. The file dialog of the browser is switched off below, so the file is downloaded."""
    with p.expect_download(timeout=30000) as f:
        p.get_by_role("button", name="Save *", exact=True).click()
    f.value.save_as(str(path))


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dist", required=True); a.add_argument("--target", default="pad10-10in-with-pad-single-load"); a.add_argument("--out", default="bench-results"); o = a.parse_args()
    h = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(bench.Quiet, directory=str(pathlib.Path(o.dist).resolve()))); threading.Thread(target=h.serve_forever, daemon=True).start()
    out = pathlib.Path(o.out); out.mkdir(parents=True, exist_ok=True); file = out / "ui_example.g3d.json"
    with sync_playwright() as pw:
        browser = bench.browser_of(pw); p = browser.new_page(viewport={"width": 1500, "height": 950}, accept_downloads=True); p.set_default_timeout(15000)
        p.add_init_script("delete window.showSaveFilePicker"); p.goto(f"http://127.0.0.1:{h.server_port}/"); expect(p.get_by_label("Add raw shape")).to_be_visible(timeout=60000)
        make_in_the_app(p); p.wait_for_timeout(1500); save_project(p, file); p.screenshot(path=str(out / "ui_example.png")); browser.close()
    wrong = bench.compare_shape(bench.shared_file(o.target), file)
    print("\n".join("DIFFERENT " + w for w in wrong) or f"SAME: {file} has the shape and sizes of {o.target}")
    return bool(wrong)


if __name__ == "__main__":
    sys.exit(main())
