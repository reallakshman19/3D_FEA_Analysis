"""Actual UI qualification of source-bound arithmetic and engineering HOLDs.
Model 33 physical replay is diagnostic: published table values are fixed; it
must not alter the qualified solver or transform an unmatched result into PASS."""
import argparse,functools,http.server,json,math,pathlib,re,threading
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler
def get_receipt(page,button,path):
    with page.expect_download(timeout=30000) as f:page.get_by_role("button",name=button,exact=True).click()
    f.value.save_as(str(path));return json.loads(path.read_text())
def open_app(browser,url,out):
    page=browser.new_page(viewport={"width":1600,"height":1000},accept_downloads=True)
    page.goto(url,wait_until="domcontentloaded",timeout=90000)
    expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000)
    page.screenshot(path=str(out/"blank.png"));return page
def test_code(browser,url,out):
    out.mkdir(exist_ok=True);p=open_app(browser,url,out);errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
    try:
        p.get_by_role("button",name="+ PV / Piping",exact=True).click()
        p.get_by_role("button",name="Pipe Spool (NPS / Sch)").click()
        for label,n in [("Inside Dia (mm)",100),("Wall Thick t (mm)",5),("Run / Shell L (mm)",1000),("Corrosion Allow. (mm)",1)]:
            p.get_by_label(label,exact=True).fill(str(n))
        p.get_by_label("Design pressure unit",exact=True).select_option("MPa")
        p.get_by_label("Design pressure",exact=True).fill("2")
        p.get_by_label("Weld Joint Eff. (E)").select_option("1")
        p.get_by_role("button",name="Create 3D Equipment").click()
        p.get_by_text("Straight pipe pressure · source evidence required",exact=True).click()
        p.get_by_role("button",name="Evaluate typed pressure screen").click()
        expect(p.get_by_text("HOLD — missing or invalid evidence",exact=True)).to_be_visible()
        p.screenshot(path=str(out/"missing-source.png"))
        for label,value in [("Pressure code edition","B31.3 2022 owner entered"),("Pressure material specification","Synthetic pipe witness"),("Pressure grade","X"),("Pressure product form","Straight pipe"),("Pressure allowable source","Independent synthetic limit record"),("Pressure factor source","Independent synthetic E W Y inputs"),("Pressure temperature (°C)","150"),("Pressure allowable S (MPa)","100"),("Pressure weld W","0.85"),("Pressure coefficient Y","0.4"),("Pressure mill tolerance (%)","12.5"),("Other mechanical / erosion loss (mm)","0.5")]:
            p.get_by_label(label,exact=True).fill(value)
        p.get_by_label("I confirm these exact CAD, material and source inputs apply to this straight-pipe case").check()
        p.get_by_role("button",name="Evaluate typed pressure screen").click()
        expect(p.get_by_text("Within entered limit (arithmetic only)",exact=True)).to_be_visible()
        q=get_receipt(p,"Export pressure screen receipt",out/"typed-pressure-within.json")
        i=q["input"];v=q["result"]["values"];assert i["odMm"]==110 and i["nominalWallMm"]==5 and i["pressureMpa"]==2 and i["allowanceMm"]==1.5
        hand=(2*110/(2*(100*.85+2*.4))+1.5)/.875
        assert math.isclose(v["requiredNominalMm"],hand,rel_tol=1e-12) and q["result"]["codeStatus"]=="UNVERIFIED"
        p.screenshot(path=str(out/"typed-pressure-within.png"))
        p.get_by_label("Pressure allowable S (MPa)").fill("20")
        p.get_by_role("button",name="Evaluate typed pressure screen").click()
        expect(p.get_by_text("HOLD — missing or invalid evidence",exact=True)).to_be_visible()
        p.get_by_label("I confirm these exact CAD, material and source inputs apply to this straight-pipe case").check()
        p.get_by_role("button",name="Evaluate typed pressure screen").click()
        expect(p.get_by_text("Exceeds entered limit (arithmetic only)",exact=True)).to_be_visible()
        q=get_receipt(p,"Export pressure screen receipt",out/"typed-pressure-exceeds.json");assert q["result"]["values"]["utilization"]>1
        p.screenshot(path=str(out/"typed-pressure-exceeds.png"))
        p.get_by_role("button",name="Simulate",exact=True).click()
        p.get_by_text("Engineering code qualification register",exact=True).click()
        p.get_by_role("button",name="Load LANL straight-pipe benchmark").click()
        expect(p.get_by_text("Historical nominal arithmetic: REFERENCE MATCH",exact=True)).to_be_visible()
        b=get_receipt(p,"Export benchmark receipt",out/"lanl-public-benchmark.json")
        assert b["referencePsi"]==2199.3 and abs(b["actualPsi"]-2199.3)<=.05 and b["result"]["codeStatus"]=="UNVERIFIED"
        p.screenshot(path=str(out/"public-benchmark.png"))
        p.get_by_text("Compare a classified demand and cited limit",exact=True).click()
        p.get_by_role("button",name="Compare entered stress limit").click()
        expect(p.get_by_text("HOLD — missing or invalid evidence",exact=True)).to_be_visible()
        for label,value in [("Governing edition","2023 owner entered"),("Station, load case and classification","SCL X; general primary membrane (synthetic)"),("Material specification","Synthetic"),("Grade","X"),("Product form","Plate"),("Demand and classification source","Independent typed synthetic demand"),("Limit clause / table source","Typed synthetic comparison limit"),("Comparison temperature (°C)","100"),("Classified demand (MPa)","100"),("Cited limit (MPa)","100")]:
            p.get_by_label(label,exact=True).fill(value)
        p.get_by_label("I confirm this demand, classification and limit refer to the same case and edition").check()
        p.get_by_role("button",name="Compare entered stress limit").click()
        expect(p.get_by_text("Within entered limit (arithmetic only) · ratio 1.00000",exact=True)).to_be_visible()
        a=get_receipt(p,"Export comparison receipt",out/"typed-stress-boundary.json");assert a["result"]["utilization"]==1 and a["result"]["codeStatus"]=="UNVERIFIED"
        p.get_by_label("Classified demand (MPa)",exact=True).fill("100.01")
        p.get_by_role("button",name="Compare entered stress limit").click()
        expect(p.get_by_text("HOLD — missing or invalid evidence",exact=True)).to_be_visible()
        p.get_by_label("I confirm this demand, classification and limit refer to the same case and edition").check()
        p.get_by_role("button",name="Compare entered stress limit").click()
        expect(p.get_by_text(re.compile("Exceeds entered limit .*ratio")).first).to_be_visible()
        a=get_receipt(p,"Export comparison receipt",out/"typed-stress-exceeds.json");assert a["result"]["utilization"]>1
        p.screenshot(path=str(out/"stress-exceeds.png"))
        assert not errors,errors
    finally:
        p.screenshot(path=str(out/"last.png"));(out/"page-errors.json").write_text(json.dumps(errors));p.close()
def model33(browser,url,out):
    out.mkdir(exist_ok=True);p=open_app(browser,url,out);errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
    ref={"inPlane":5.11,"outOfPlane":14.5,"torsion":.352}
    runs=[]
    try:
        p.get_by_role("button",name="+ PV / Piping",exact=True).click()
        p.get_by_role("button",name="Nozzle / Trunnion / Lug on Shell").click()
        p.get_by_label("ASME / Pipe Material").select_option("mat_epri_ref")
        p.get_by_label("Attachment Type").select_option("nozzle")
        p.get_by_label("Explicit thin-wall branch benchmark geometry",exact=False).check()
        for label,n in [("Inside Dia (mm)",242.9256),("Wall Thick t (mm)",5.5372),("Run / Shell L (mm)",990.6),("Station x (mm)",495.3),("Angle (° around X)",0),("Att. OD (mm)",73.66),("Att. Wall (mm)",1.905),("Attachment projection H (mm)",368.3),("Pad OD (mm, 0=off)",0),("Pad t (mm)",0),("Design pressure",0)]:
            p.get_by_label(label,exact=True).fill(str(n))
        p.screenshot(path=str(out/"authored-inputs.png"))
        p.get_by_role("button",name="Create 3D Equipment").click()
        p.get_by_role("button",name="Simulate",exact=True).click()
        p.get_by_label("Solver element formulation").select_option("shell_5dof")
        p.get_by_text("Branch flexibility k · EPRI TR-110996",exact=True).click()
        panel=p.get_by_text("Branch flexibility k · EPRI TR-110996",exact=True).locator("..")
        panel.get_by_label("Branch run-end fixture").select_option("both")
        panel.get_by_label("Beam subtraction convention").select_option("epri")
        for form,mode,mesh in [("shell_5dof","inPlane","fine"),("shell_5dof","outOfPlane","fine"),("shell_5dof","torsion","fine"),("tet10","torsion","draft")]:
            result={"formulation":form,"mode":mode,"meshPreset":mesh,"referenceK":ref[mode],"status":"NOT_RUN"}
            try:
                p.get_by_label("Solver element formulation").select_option(form)
                if not panel.get_by_label("Branch moment direction").is_visible():p.get_by_text("Branch flexibility k · EPRI TR-110996",exact=True).click()
                panel.get_by_label("Branch run-end fixture").select_option("both")
                panel.get_by_label("Branch moment direction").select_option(mode)
                panel.get_by_role("button",name="Apply branch moment and rigid rings").click()
                p.get_by_label("Mesh density preset").select_option(mesh)
                solve=p.get_by_role("button",name="Solve Shell FE" if form=="shell_5dof" else "Mesh & Solve",exact=True)
                solve.click()
                expect(solve).to_be_enabled(timeout=180000)
                q=panel.get_by_text(re.compile(r"LC7–9 both ends fixed; k ="))
                expect(q).to_be_visible(timeout=180000)
                t=q.inner_text();v=float(re.search(r"k\s*=\s*([-+\d.eE]+)",t)[1])
                actual=get_receipt(p,"Export actual branch flexibility receipt",out/(form+"-"+mode+".json"))
                a=actual["result"];settings=actual["study"]["settings"]
                assert settings["mode"]==mode and settings["runEnds"]=="both" and settings["beamConvention"]=="epri"
                assert actual["study"]["mesh"]["formulation"]==form
                assert abs(a["flexibilityK"]-v)<=.00000051
                result.update(k=a["flexibilityK"],absoluteErrorPct=abs(a["flexibilityK"]/ref[mode]-1)*100,status="DIAGNOSTIC_ONLY",receiptText=t,capNodeCentroidM=a["capNodeCentroidM"],rotationRad=a["rotationRad"],beamRotationRad=a["beamRotationRad"],beamAudit=a["beamAudit"],settings=settings)
            except Exception as e:
                result.update(status="HELD",reason=str(e)[-1400:],visible=p.locator("body").inner_text()[-5000:])
            runs.append(result);p.screenshot(path=str(out/(form+"-"+mode+".png")));(out/"model33.json").write_text(json.dumps(runs,indent=2))
        # Source-equivalent full field cannot be qualified from one mesh and a reference table alone.
        assert len(runs)==4
        assert not errors,errors
    finally:
        (out/"page-errors.json").write_text(json.dumps(errors));p.screenshot(path=str(out/"last.png"));p.close()
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--dist",type=pathlib.Path,required=True);ap.add_argument("--out",type=pathlib.Path,required=True);args=ap.parse_args()
    args.out=args.out.resolve();args.out.mkdir(parents=True,exist_ok=True)
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist.resolve())));threading.Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]);url=f"http://127.0.0.1:{server.server_port}/"
        test_code(browser,url,args.out/"code-ui")
        model33(browser,url,args.out/"model33-ui")
        browser.close()
    server.shutdown()
if __name__=="__main__":main()
