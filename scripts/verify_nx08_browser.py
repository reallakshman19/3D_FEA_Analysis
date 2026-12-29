"""Model 33: actual from-blank UI authoring, controlled mesh sweeps.
Reference k is unchanged; raw rotations and the subtraction are reported independently.
No state injection or fixture loading. A refusal is retained, never a numerical pass.
"""
import argparse, functools, http.server, json, math, pathlib, re, threading, time
from playwright.sync_api import sync_playwright, expect
from verify_nx07_browser import get_receipt, open_app
from verify_nx_browser import Handler

REF_K=.352
CAP="Branch flexibility k · EPRI TR-110996"
ROW=re.compile(r"LC7–9 both ends fixed; k =")
TIERS=[("draft",None),("standard",None),("fine",None)]
# Same far field, controlled saddle sizing after the preset sweep; no fitting.
SADDLE=[("saddle-3",3.0),("saddle-2",2.0),("saddle-1.333",4/3)]
SOLID_LOCAL=[("saddle-4.5",4.5),("saddle-3",3.0),("saddle-2",2.0)]
def author(p,out,form):
    p.get_by_role("button",name="+ PV / Piping",exact=True).click()
    p.get_by_role("button",name="Nozzle / Trunnion / Lug on Shell").click()
    p.get_by_label("ASME / Pipe Material").select_option("mat_epri_ref")
    p.get_by_label("Attachment Type").select_option("nozzle")
    p.get_by_label("Explicit thin-wall branch benchmark geometry",exact=False).check()
    for label,n in [("Inside Dia (mm)",242.9256),("Wall Thick t (mm)",5.5372),("Run / Shell L (mm)",990.6),("Station x (mm)",495.3),("Angle (° around X)",0),("Att. OD (mm)",73.66),("Att. Wall (mm)",1.905),("Attachment projection H (mm)",368.3),("Pad OD (mm, 0=off)",0),("Pad t (mm)",0),("Design pressure",0)]:
        p.get_by_label(label,exact=True).fill(str(n))
    p.screenshot(path=str(out/"authored.png"))
    p.get_by_role("button",name="Create 3D Equipment").click()
    p.get_by_role("button",name="Simulate",exact=True).click()
    p.get_by_label("Solver element formulation").select_option(form)
    p.get_by_text(CAP,exact=True).click()
    panel=p.get_by_text(CAP,exact=True).locator("..")
    panel.get_by_label("Branch run-end fixture").select_option("both")
    panel.get_by_label("Beam subtraction convention").select_option("epri")
    panel.get_by_label("Branch moment direction").select_option("torsion")
    panel.get_by_role("button",name="Apply branch moment and rigid rings").click()
    return panel

def export_inp(p,d):
    files=[]
    def handler(x):
        path=d/x.suggested_filename;x.save_as(str(path));files.append(path)
    p.on("download",handler)
    try:
        p.get_by_role("button",name=".INP",exact=True).click()
        end=time.monotonic()+60
        while len(files)<2 and time.monotonic()<end:p.wait_for_timeout(200)
        assert len(files)==2,"INP export did not deliver deck and receipt"
        rp=next(x for x in files if x.name.endswith(".receipt.json"))
        deck=next(x for x in files if x.suffix==".inp")
        return {"deck":deck.name,"receipt":rp.name,"export":json.loads(rp.read_text())}
    finally:p.remove_listener("download",handler)

def sweep(browser,url,out,form,local):
    out.mkdir(parents=True,exist_ok=True);p=open_app(browser,url,out);errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
    rows=[]
    try:
        panel=author(p,out,form)
        for name,h in TIERS+(SADDLE if form=="shell_5dof" and local else SOLID_LOCAL if form=="tet10" else []):
            d=out/name;d.mkdir(exist_ok=True)
            # A prior WASM allocation refusal can leave the renderer/mesher high-water state.
            # Re-author the identical case in a fresh browser context before another level.
            if rows and rows[-1]["status"]=="HELD":
                p.close();restart=d/"fresh";restart.mkdir(exist_ok=True)
                p=open_app(browser,url,restart);p.on("pageerror",lambda e:errors.append(str(e)))
                panel=author(p,restart,form)
            r={"formulation":form,"level":name,"status":"NOT_RUN"}
            try:
                preset="custom" if h is not None else name
                p.get_by_label("Mesh density preset").select_option(preset)
                if h is not None:
                    for lab,x in [("Min size (mm)",h),("Max size (mm)",34 if form=="shell_5dof" else 60),("Junction size (mm)",h)]:p.get_by_label(lab,exact=True).fill(str(x))
                    p.get_by_label("Refine exact saddle ring").check()
                q=panel.get_by_text(ROW)
                expect(q).to_have_count(0,timeout=15000) # no inherited/stale cap result
                solve=p.get_by_role("button",name="Solve Shell FE" if form=="shell_5dof" else "Mesh & Solve",exact=True)
                start=time.monotonic();solve.click()
                expect(solve).to_be_enabled(timeout=240000)
                r["elapsedSeconds"]=time.monotonic()-start
                if not q.is_visible():
                    # Record an actual solver refusal only if a visible error occurred.
                    err=p.locator('div[class*="border-rose-800"][class*="font-mono"][class*="text-rose-200"]')
                    expect(err).to_be_visible(timeout=10000)
                    message=err.inner_text()
                    assert message.strip(),"No cap result and no identifiable application error"
                    r.update(status="HELD",solverError=message,visible=p.locator("body").inner_text()[-12000:])
                else:
                    a=get_receipt(p,"Export actual branch flexibility receipt",d/"branch.json")
                    s=a["study"]["settings"];v=a["result"];mesh=a["study"]["mesh"]
                    assert s["runEnds"]=="both" and s["mode"]=="torsion" and s["beamConvention"]=="epri" and s["momentNm"]==1000
                    assert mesh["formulation"]==form and mesh["preset"]==preset
                    assert abs(v["capNodeCentroidM"][1]-.4953)<1e-8
                    arithmetic=(abs(v["rotationRad"])-v["beamRotationRad"])/v["beamAudit"]["normalizationRad"]
                    assert math.isclose(arithmetic,v["flexibilityK"],rel_tol=1e-12,abs_tol=1e-12)
                    audit=p.get_by_text(re.compile(r"^Mesh Audit \(")).locator("..").inner_text()
                    m=re.search(r"Elems: ([\d,]+) · Nodes: ([\d,]+)",audit);assert m,audit
                    detail=p.get_by_test_id("engineering-qualification")
                    if detail.get_attribute("open") is None:detail.locator("summary").click()
                    evidence=detail.inner_text()
                    mh=re.search(r"Mesh ([a-f0-9]{64})",evidence);assert mh,evidence
                    r.update(status="SOLVED_DIAGNOSTIC",k=v["flexibilityK"],kErrorPct=100*(v["flexibilityK"]/REF_K-1),rotationRad=v["rotationRad"],beamRotationRad=v["beamRotationRad"],beamAudit=v["beamAudit"],capNodeCentroidM=v["capNodeCentroidM"],dofCount=a["dofCount"],solver=a["solver"],elements=int(m[1].replace(",","")),nodes=int(m[2].replace(",","")),meshSha=mh[1],meshAudit=audit,engineeringAudit=evidence)
                    # Tet10 same-deck independent solver. Shell INP is an alternative, not DKT parity.
                    if form=="tet10":
                        assert "Physical cap:" in audit, "Source-bound solid cap audit missing"
                        e=export_inp(p,d)
                        r.update(deck=e["deck"],deckReceipt=e["receipt"],deckStatus=e["export"]["status"])
                p.screenshot(path=str(d/"result.png"))
            except Exception as ex:
                r.update(status="HARNESS_FAILURE",reason=str(ex),visible=p.locator("body").inner_text()[-12000:])
                p.screenshot(path=str(d/"failure.png"))
            rows.append(r);(out/"summary.json").write_text(json.dumps(rows,indent=2));print(name,r["status"],r.get("elements"),r.get("k"),flush=True)
            if r["status"]=="HARNESS_FAILURE":raise RuntimeError(r["reason"])
        assert not errors,errors
        assert any(x["status"]=="SOLVED_DIAGNOSTIC" for x in rows),rows
    finally:
        (out/"page-errors.json").write_text(json.dumps(errors));p.close()
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--dist",type=pathlib.Path,required=True);ap.add_argument("--out",type=pathlib.Path,required=True);ap.add_argument("--form",choices=["shell_5dof","tet10"],required=True);ap.add_argument("--chromium-path");ap.add_argument("--local",action="store_true");args=ap.parse_args()
    args.out=args.out.resolve();args.out.mkdir(parents=True,exist_ok=True)
    httpd=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist.resolve())));threading.Thread(target=httpd.serve_forever,daemon=True).start()
    with sync_playwright() as pw:
        kw={"executable_path":args.chromium_path} if args.chromium_path else {}
        browser=pw.chromium.launch(**kw,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        sweep(browser,f"http://127.0.0.1:{httpd.server_port}/",args.out,args.form,args.local);browser.close()
    httpd.shutdown()
if __name__=="__main__":main()
