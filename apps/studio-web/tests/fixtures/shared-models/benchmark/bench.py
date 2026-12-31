"""Benchmark for models made by the 2D drawing tabs of 3D_Modeller_Simulator.

    python bench.py list
    python bench.py shape NAME candidate.g3d.json [--study]
    python bench.py solve NAME [candidate.g3d.json] --dist apps/studio-web/dist [--out results]
    python bench.py solve all --dist apps/studio-web/dist

NAME is the shared model, for example pad10-10in-with-pad-service. The candidate is the file your tab made.

shape  Compares the candidate with the shared file: every solid, position, size, stored size and material.
       With --study also the supports, loads and mesh sizes. No browser is needed.
solve  Opens a file in the built app, solves it, exports the results and compares them with evidence.json:
       1. with the numbers the app gave for the shared file (nothing may have changed), and
       2. with the independent reference, where there is one (the numbers must be right).
       Without a candidate it solves the shared file itself. Do that first: it proves your set-up.
       With a candidate it takes the body from the candidate and the supports, loads and mesh from the shared
       file. Use --own-study to keep the candidate's own.

The exit code is 0 only when everything passed. Needs Python 3.11+; `solve` also needs playwright and numpy.
"""
import argparse, decimal, copy, functools, http.server, json, math, os, pathlib, re, sys, tempfile, threading, time

HERE = pathlib.Path(__file__).resolve().parent
SHARED = HERE.parent
EVIDENCE = HERE / "evidence.json"
FOLDERS = ("shoe", "pipe-and-trunnion", "pressure-vessel")
ABS_M, REL = 1e-8, 1e-7      # sizes: 0.00001 mm


def shared_file(name):
    for f in FOLDERS:
        p = SHARED / f / f"{name}.g3d.json"
        if p.exists():
            return p
    sys.exit(f"There is no shared model called {name}. Run: python bench.py list")


def load(path):
    d = json.loads(pathlib.Path(path).read_text())
    return d, d.get("document", d)


def study_of(doc):
    s = list((doc.get("studies") or {}).values())
    return s[0] if len(s) == 1 else None


def body_of(doc):
    s = study_of(doc)
    if s and s.get("targetNodeIds"):
        return s["targetNodeIds"][0]
    if len(doc["rootNodeIds"]) != 1:
        # Some app examples list every part as a root. The body is the one that no other part uses.
        used = {i for n in doc["nodes"].values() for i in n.get("operandIds", [])}
        free = [i for i in doc["rootNodeIds"] if i not in used]
        if len(free) != 1:
            sys.exit("The candidate must hold exactly one body.")
        return free[0]
    return doc["rootNodeIds"][0]


def differ(a, b, at, out, tol=(ABS_M, REL)):
    """Every place where two JSON values differ."""
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    if num(a) and num(b):
        if abs(a - b) > max(tol[0], tol[1] * max(abs(a), abs(b))):
            out.append(f"{at}: {b:g}, should be {a:g}")
    elif isinstance(a, dict) and isinstance(b, dict):
        for k in sorted({*a, *b}):
            if a.get(k) is None and b.get(k) is None:
                continue
            if k not in a or k not in b:
                out.append(f"{at}.{k}: " + ("is extra" if k not in a else "is missing"))
            else:
                differ(a[k], b[k], f"{at}.{k}", out, tol)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append(f"{at}: {len(b)} entries, should be {len(a)}")
        for i, (x, y) in enumerate(zip(a, b)):
            differ(x, y, f"{at}[{i}]", out, tol)
    elif isinstance(a, str) and isinstance(b, str) and a[:1] in "[{" and b[:1] in "[{":
        try:
            differ(json.loads(a), json.loads(b), at, out, tol)
        except ValueError:
            if a != b:
                out.append(f"{at}: text differs")
    elif a != b:
        out.append(f"{at}: {b!r}, should be {a!r}")


def tree(doc, i):
    """The body without ids and names, so that two files with other ids can be compared."""
    n = doc["nodes"][i]
    t = {k: v for k, v in n.items() if k not in ("id", "name", "operandIds", "visible", "revision")}
    if "metadata" in t:      # the pipe size name is only a label
        t["metadata"] = {k: v for k, v in t["metadata"].items() if k not in ("pvNps", "pvSchedule")}
        t["metadata"].setdefault("pvMillTolPct", 0)      # "not entered" makes the same shape as zero
    if "operandIds" in n:
        t["parts"] = [tree(doc, k) for k in n["operandIds"]]
    return t


def signature(text):
    return {k: [float(x) for x in v.split(",")] if re.match(r"^[-+0-9.e,]+$", v) else v for k, v in (p.split(":", 1) for p in text.split("|") if ":" in p)}


def plain_study(s):
    keep = {k: copy.deepcopy(s.get(k)) for k in ("analysisType", "meshSettings", "constraints", "loads", "thermalSettings")}

    def clean(v):
        if isinstance(v, dict):
            if "signature" in v and isinstance(v["signature"], str):
                v["signature"] = signature(v["signature"])
            v.pop("nodeId", None), v.pop("id", None)
            [clean(x) for x in v.values()]
        elif isinstance(v, list):
            [clean(x) for x in v]
    clean(keep)
    return keep


def compare_shape(gold, cand, with_study=False):
    _, g = load(gold); _, c = load(cand)
    out = []
    differ(tree(g, body_of(g)), tree(c, body_of(c)), "body", out)
    m = lambda d: (d["materials"].get(d["nodes"][body_of(d)].get("materialId")) or {}).get("engineering")
    differ(m(g), m(c), "material", out, (0, 1e-9))
    if with_study:
        a, b = study_of(g), study_of(c)
        if not b:
            out.append("study: is missing")
        else:
            differ(plain_study(a), plain_study(b), "study", out, (1e-7, 1e-6))
    return out


def js(v):
    """Text of a value exactly as the app writes it (JSON.stringify)."""
    if isinstance(v, dict):
        return "{" + ",".join(js(k) + ":" + js(x) for k, x in v.items()) + "}"
    if isinstance(v, list):
        return "[" + ",".join(map(js, v)) + "]"
    if isinstance(v, float):
        if v == int(v) and abs(v) < 1e21:
            return str(int(v))
        t = repr(v)
        if "e" in t:
            t = format(decimal.Decimal(t), "f") if 1e-6 <= abs(v) < 1e21 else re.sub(r"e([+-])0+", r"e\1", t)
        return t
    return json.dumps(v, ensure_ascii=False)


def part_key(node):
    """The mark by which the app knows that loads belong to a part (attachmentGeometryKey in core-contracts)."""
    return js([node["transform"], [[k, v] for k, v in sorted((node.get("metadata") or {}).items(), key=lambda q: q[0].lower()) if k.startswith("pv")]])


def with_shared_study(gold, cand, path):
    """The candidate's body with the supports, loads and mesh of the shared file."""
    _, g = load(gold); whole, c = load(cand)
    s, old, new = copy.deepcopy(study_of(g)), body_of(g), body_of(c)

    def swap(v):
        if isinstance(v, dict):
            return {k: new if k == "nodeId" and x == old else swap(x) for k, x in v.items()}
        if isinstance(v, list):
            return [new if x == old else swap(x) for x in v]
        return v.replace(f'"nodeId":{js(old)}', f'"nodeId":{js(new)}') if isinstance(v, str) else v
    s = swap(s); key = part_key(c["nodes"][new])
    # The app refuses loads that were made for another part. Here they are moved on purpose, so the mark is renewed.
    for k in ("trunnionHotspot", "shoeStudy", "skirtBenchmark"):
        if s.get(k):
            s[k]["geometryKey"] = key
    if s.get("managedAttachmentGeometry"):
        s["managedAttachmentGeometry"] = key
    c["studies"] = {s["id"]: s}
    path.write_text(json.dumps(whole))
    return path


# ---------------------------------------------------------------- results

def read_vtu(path):
    import numpy as np
    text = path.read_text(); out = {}
    for m in re.finditer(r'<DataArray ([^>]*)>([^<]*)</DataArray>', text):
        name = re.search(r'Name="([^"]+)"', m[1]); n = re.search(r'NumberOfComponents="(\d+)"', m[1])
        v = np.array(m[2].split(), dtype=float)
        out[name[1] if name else "points"] = v.reshape(-1, int(n[1])) if n else v
    return out


def mesh_values(v):
    import numpy as np
    p, c = v["points"], v["connectivity"].astype(int); kind = int(v["types"][0]); n = {10: 4, 24: 10, 5: 3}[kind]
    c = c.reshape(-1, n); out = {}
    if kind == 5:
        a, b, d = (p[c[:, i]] for i in range(3)); out["surface mm2"] = float(np.linalg.norm(np.cross(b - a, d - a), axis=1).sum() / 2 * 1e6)
    else:
        a, b, d, e = (p[c[:, i]] for i in range(4)); out["volume mm3"] = float(abs(np.einsum("ij,ij->i", np.cross(b - a, d - a), e - a)).sum() / 6 * 1e9)
    for k, axis in enumerate("xyz"):
        out[f"size {axis} mm"] = float(np.ptp(p[:, k]) * 1000)
    out["nodes"] = len(p)
    if "Displacement_m" in v:
        out["largest movement um"] = float(np.linalg.norm(v["Displacement_m"], axis=1).max() * 1e6)
    if "VonMises_Pa" in v:
        out["largest von Mises MPa"] = float(v["VonMises_Pa"].max() / 1e6)
    return out


def vessel_values(v, spec):
    """Stress of a closed vessel at the places of references/vessel_reference.json. The axis is y; y = 0 is the middle of the shell.
    Nodes within 14 mm on the same face are averaged round the axis with a second degree fit along the wall."""
    import numpy as np
    p, s = v["points"], v["CauchyStress_Pa_xx_yy_zz_xy_yz_zx"] / 1e6; r = np.hypot(p[:, 0], p[:, 2]); y = p[:, 1]
    co, si = p[:, 0] / np.maximum(r, 1e-12), p[:, 2] / np.maximum(r, 1e-12)
    xx, yy, zz, xy, yz, zx = s.T
    rr = xx * co * co + zz * si * si + 2 * zx * co * si; hoop = xx * si * si + zz * co * co - 2 * zx * co * si; ry = xy * co + yz * si
    a, t, H, out = spec["insideRadiusM"], spec["wallM"], spec["halfShellLengthM"], {}
    for name, q in json.loads((SHARED / "references" / "vessel_reference.json").read_text())["heads"][spec["head"]]["points"].items():
        r0, y0, off = q["rMm"] / 1000, q["yMm"] / 1000, t if name.endswith("outside") else 0
        if name.startswith("head-centre"):
            # On the axis both directions are the same; the small circle is averaged and extended to the centre.
            on = (np.abs(y - y0) < 1e-3) & (r < .03); X = np.stack([np.ones(on.sum()), r[on] ** 2], 1); f = lambda z: float(np.linalg.lstsq(X, z[on], rcond=None)[0][0])
            out[f"{name} along MPa"] = out[f"{name} hoop MPa"] = f((xx + zz) / 2); continue
        if spec["head"] == "flat":
            on = np.abs(r - a - off) < 1e-6; d = (0., 1.)
        else:
            b = (a if spec["head"] == "hemispherical" else a / 2) + off; A = a + off
            on = np.where(y > H + 1e-9, np.abs(np.hypot(r / A, (y - H) / b) - 1) < 2e-4, np.abs(r - A) < 1e-6)
            d = (-(y0 - H) / b * A, r0 / A * b) if y0 > H else (0., 1.); L = math.hypot(*d); d = (d[0] / L, d[1] / L)
        on &= np.hypot(r - r0, y - y0) < .014; w = (r[on] - r0) * d[0] + (y[on] - y0) * d[1]
        along = rr * d[0] ** 2 + yy * d[1] ** 2 + 2 * ry * d[0] * d[1]; X = np.stack([np.ones(len(w)), w, w * w], 1)
        if on.sum() < 6:
            continue        # the wall is not where it should be: "no reading"
        for label, z in (("along", along), ("hoop", hoop)):
            out[f"{name} {label} MPa"] = float(np.linalg.lstsq(X, z[on], rcond=None)[0][0])
    return out


def station(res, plates, key):
    """One shoe reading by the key used in the CalculiX result, for example P1-side-hoop--1@75:top."""
    m = re.match(r"(P(\d+)|PAD)-(end|side)-(axial|hoop)-(-?1)(@75)?:(top|bottom)$", key); order = sorted(range(len(plates)), key=lambda i: (plates[i]["kind"] != "web", plates[i]["zM"], plates[i]["xM"]))
    hs = [h for h in res["hotSpots"] if h["face"] == m[7] and h["hotSpotMpa"] is not None]; st = lambda h: h["station"]
    hs = [h for h in hs if st(h)["edge"] == m[3] and st(h)["component"] == m[4] and st(h)["sign"] == int(m[5]) and st(h)["plateIndex"] == (order[int(m[2]) - 1] if m[2] else len(plates))]
    xc = .475
    if m[2] is None:
        hs = [h for h in hs if abs(st(h)["toeArcM"] if m[4] == "axial" else st(h)["toeXM"] - xc) < 1e-6]
    if m[6]:
        q = sorted((st(h)["toeXM"], h["hotSpotMpa"]) for h in hs)
        for (x0, v0), (x1, v1) in zip(q, q[1:]):
            if x0 <= xc + .075 <= x1:
                return v0 + (v1 - v0) * (xc + .075 - x0) / (x1 - x0)
        return None
    return hs[0]["hotSpotMpa"] if hs else None


def read_results(page, folder, entry):
    """Everything as one flat list of named numbers. Only what the app itself exports is used."""
    def save(button, name):
        with page.expect_download(timeout=90000) as f:
            button.click()
        f.value.save_as(str(folder / name)); return folder / name
    v = read_vtu(save(page.get_by_role("button", name=".VTU", exact=True), "result.vtu")); out = mesh_values(v)
    if entry.get("vesselSizes"):
        out |= vessel_values(v, entry["vesselSizes"])
    b = page.get_by_role("button", name="Export trunnion signed stations (.JSON)", exact=True)
    if b.count():
        r = json.loads(save(b, "trunnion.json").read_text())["result"]
        for row in r["rows"]:
            if row["hotSpotMpa"] is not None:
                out[("pad edge " if row["location"].startswith("E") else "weld ") + row["location"] + " MPa"] = row["hotSpotMpa"]
        if r.get("endPullN") is not None:
            out["pull at the pipe ends N"] = r["endPullN"]
    s = page.get_by_text("Signed stress stations")
    if s.count():
        s.first.click(); r = json.loads(save(page.get_by_role("button", name="Export signed station receipt (.JSON)", exact=True), "shoe.json").read_text()); res = r["result"]
        for k, x in res["base"].items():
            out["shoe " + re.sub(r"(Um|Urad)$", lambda m: " um" if m[0] == "Um" else " urad", k)] = x
        hot = [h["hotSpotMpa"] for h in res["hotSpots"] if h["hotSpotMpa"] is not None]
        if hot:
            out["largest weld stress MPa"] = max(map(abs, hot))
        for row in (res.get("benchmark") or {}).get("rows", []):
            out["compared: " + row["label"]] = row["value"]
        for key in entry.get("stations", []):
            x = station(res, entry["plates"], key)
            if x is not None:
                out["weld " + key + " MPa"] = x
        if res.get("endPullN") is not None:
            out["pull at the pipe ends N"] = res["endPullN"]
    for i in ("skirt-fitness-receipt", "skirt-stress-receipt", "skirt-junction-receipt"):
        q = page.get_by_test_id(i)
        if q.count():
            text = " ".join(q.first.inner_text().split()); (folder / "skirt.txt").write_text(text); out |= skirt_values(text)
    return out


def skirt_values(text):
    out = {}
    for label, rx in (("skirt top C", r"Skirt top ([-\d.]+)"), ("skirt factor F", r"F (?:candidate )?([-\d.]+) \| WRC"), ("skirt growth mm", r"growth ([-\d.]+) mm"), ("skirt heat W", r"actual sector ([-\d.]+) W")):
        m = re.search(rx, text)
        if m:
            out[label] = float(m[1])
    for m in re.finditer(r"(Hoop inner|Hoop outer|Axial inner|Axial outer|Radial compressive peak): raw ([-\d.]+)", text):
        out[f"cylinder {m[1].lower()} MPa"] = float(m[2])
    for m in re.finditer(r"x=([\d.]+) mm: signed axial bending ([-\d.]+) vs WRC [-\d.]+ MPa .*?M\+B intensity ([-\d.]+)", text):
        out[f"skirt bending at {float(m[1]):.0f} mm MPa"] = float(m[2]); out[f"skirt M+B at {float(m[1]):.0f} mm MPa"] = float(m[3])
    return out


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm"}

    def log_message(self, *a):
        pass


def browser_of(pw):
    args = ["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    own = os.environ.get("CHROMIUM") or ("/opt/pw-browsers/chromium" if os.path.exists("/opt/pw-browsers/chromium") else None)
    return pw.chromium.launch(args=args, **({"executable_path": own} if own else {}))


def solve_file(browser, url, file, folder, entry, limit_s=300):
    from playwright.sync_api import expect
    folder.mkdir(parents=True, exist_ok=True); errors = []
    page = browser.new_page(viewport={"width": 1500, "height": 950}, accept_downloads=True); page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        page.goto(url, wait_until="load", timeout=90000); expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000)
        page.locator('input[type=file][accept*=".g3d.json"]').set_input_files(str(file)); page.wait_for_timeout(2500)
        page.get_by_role("button", name="Simulate", exact=True).click(); b = page.get_by_role("button", name=re.compile(r"^(Mesh & Solve|Solve Shell FE)$")); expect(b).to_be_enabled(timeout=60000)
        t = time.monotonic(); b.click(); page.wait_for_timeout(500)
        while not (b.count() and b.is_enabled()):
            if time.monotonic() - t > limit_s:
                raise RuntimeError(f"not solved after {limit_s} s")
            page.wait_for_timeout(400)
        seconds = time.monotonic() - t; page.wait_for_timeout(700)
        if not page.get_by_role("button", name=".VTU", exact=True).is_enabled():
            told = page.get_by_text(re.compile("The last solve stopped"))
            raise RuntimeError("the app did not solve it. " + (" ".join(told.first.inner_text().split())[:600] if told.count() else "See failure.png."))
        out = read_results(page, folder, entry)
        if errors:
            raise RuntimeError("page error: " + errors[0])
        return out, seconds
    except Exception:
        page.screenshot(path=str(folder / "failure.png")); raise
    finally:
        page.close()


def compare_results(entry, got):
    """Two lists of failures: changed against the app before, and wrong against the reference."""
    changed, wrong, lines = [], [], []
    for k, want in entry["app"].items():
        v = got.get(k)
        if v is None:
            changed.append(f"{k}: no reading"); continue
        # Small readings next to large ones of the same kind are judged against the large ones.
        top = max([abs(x) for n, x in entry["app"].items() if n.split()[0] == k.split()[0] and n.split()[-1] == k.split()[-1]] or [abs(want)])
        if abs(v - want) > entry["samePct"] / 100 * max(abs(want), top / 5):
            changed.append(f"{k}: {v:.5g}, was {want:.5g}")
    ref = entry.get("reference")
    for k, q in (ref["values"] if ref else {}).items():
        v = got.get(k); pct = None if v is None else 100 * (v / q["value"] - 1) if q["value"] else 0
        bad = pct is None or q["main"] and abs(pct) > q["limitPct"]
        app = "none" if v is None else str(round(v, 4)); off = "" if pct is None else f"{pct:+.1f}%"
        limit = f"(limit {q['limitPct']:g}%)" if q["main"] else "(small, not judged)"
        lines.append(f"   {k:46s} app {app:>10}  reference {q['value']:>10.4g}  {off:>7} {limit}{'  WRONG' if bad else ''}")
        if bad:
            wrong.append(f"{k}: {off or 'no reading'}, limit {q['limitPct']:g}%")
    return changed, wrong, lines


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); sub = a.add_subparsers(dest="what", required=True)
    sub.add_parser("list")
    q = sub.add_parser("shape"); q.add_argument("name"); q.add_argument("candidate"); q.add_argument("--study", action="store_true")
    q = sub.add_parser("solve"); q.add_argument("name"); q.add_argument("candidate", nargs="?"); q.add_argument("--dist"); q.add_argument("--url"); q.add_argument("--out", default="bench-results")
    q.add_argument("--own-study", action="store_true"); q.add_argument("--record", help=argparse.SUPPRESS)
    o = a.parse_args(); ev = json.loads(EVIDENCE.read_text()) if EVIDENCE.exists() else {"models": {}}
    if o.what == "list":
        for n, e in ev["models"].items():
            print(f"{n:48s} {'solve and shape' if e.get('app') else 'shape only':16s} {e['compared']}")
        return 0
    if o.what == "shape":
        out = compare_shape(shared_file(o.name), o.candidate, o.study)
        print("\n".join("DIFFERENT " + x for x in out[:60]) or f"SAME: the candidate has the shape and sizes of {o.name}" + (", and the same study" if o.study else "")); print(f"{len(out)} differences") if out else None
        return bool(out)
    from playwright.sync_api import sync_playwright
    names = [n for n, e in ev["models"].items() if e.get("app") or o.record] if o.name == "all" else o.name.split(",")
    url = o.url
    if not url:
        if not o.dist or not (pathlib.Path(o.dist) / "index.html").exists():
            sys.exit("Build the app first (npm run build) and pass --dist apps/studio-web/dist")
        h = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(pathlib.Path(o.dist).resolve()))); threading.Thread(target=h.serve_forever, daemon=True).start(); url = f"http://127.0.0.1:{h.server_port}/"
    failed = 0; rec = {}
    with sync_playwright() as pw:
        browser = browser_of(pw)
        for n in names:
            gold = shared_file(n); e = ev["models"].get(n, {}); folder = pathlib.Path(o.out) / n; folder.mkdir(parents=True, exist_ok=True); file = gold
            if o.candidate:
                file = pathlib.Path(o.candidate) if o.own_study else with_shared_study(gold, o.candidate, folder / "candidate.g3d.json")
            try:
                got, seconds = solve_file(browser, url, file.resolve(), folder, e)
            except Exception as x:
                print(f"FAIL {n}: {str(x)[:300]}", flush=True); failed += 1; continue
            (folder / "values.json").write_text(json.dumps(got, indent=1))
            if o.record:
                rec[n] = got; print("RECORDED", n, f"{seconds:.0f} s", len(got), flush=True); continue
            changed, wrong, lines = compare_results(e, got); ok = not changed and not wrong; failed += not ok
            print(f"{'PASS' if ok else 'FAIL'} {n} ({seconds:.0f} s): " + ("same numbers as before" if not changed else f"{len(changed)} numbers CHANGED") + "; " + ("no independent reference" if not e.get("reference") else f"within the limits of {e['reference']['source']}" if not wrong else f"{len(wrong)} numbers WRONG against {e['reference']['source']}"), flush=True)
            print("\n".join(lines + ["   CHANGED " + x for x in changed[:20]]), flush=True)
        browser.close()
    if o.record:
        pathlib.Path(o.record).write_text(json.dumps(rec, indent=1))
    print(f"{len(names) - failed} of {len(names)} passed"); return bool(failed)


if __name__ == "__main__":
    sys.exit(main())
