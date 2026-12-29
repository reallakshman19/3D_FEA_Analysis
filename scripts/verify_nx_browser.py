"""Actual visible, from-blank CAD + physical load/mesh/solve/CCX journeys.
No fixture injection, store mutations, source deck or cached result adoption.
Writes screenshots and per-case receipts to isolated evidence directory.
"""
import argparse, functools, http.server, json, math, os, pathlib, re, subprocess, threading, time
from playwright.sync_api import sync_playwright, expect

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self,*args): pass

def faces(page):
    summary=page.get_by_text("Select CAD face by list",exact=True)
    expect(summary).to_be_visible(timeout=30000)
    summary.click()
    page.get_by_role("button",name="Load CAD faces").click()
    buttons=page.get_by_role("button",name=re.compile("^Select CAD face "))
    expect(buttons.first).to_be_visible(timeout=90000)
    out=[]
    for b in buttons.all():
        t=b.inner_text()
        ctr=re.search(r"Centroid\s+([-\d., ]+) mm",t)
        nor=re.search(r"; n\s+([-\d., ]+)",t)
        ar=re.search(r"·\s+([\d.eE+\-]+) mm²",t)
        if ctr and nor and ar:
            out.append(dict(button=b.get_attribute("aria-label"),text=t,center=[float(x.strip()) for x in ctr[1].split(",")],normal=[float(x.strip()) for x in nor[1].split(",")],area=float(ar[1])))
    assert len(out)>=3, f"Actual CAD face list too small: {out}"
    return out

def select_face(page,f):
    page.get_by_role("button",name=f["button"],exact=True).click()
    expect(page.get_by_text("Target Picked:",exact=False)).to_be_visible()

def bc(page,f):
    select_face(page,f)
    page.get_by_role("button",name="+ Apply Support to Selected Face",exact=True).click()

def load(page,f,kind,force=None,moment=None,pressure=10):
    select_face(page,f)
    sec=page.locator("section").filter(has_text="3. Pressure & Piping Loads")
    sec.locator("select").first.select_option(kind)
    if kind=="pressure":
        sec.locator("input[type=number]").first.fill(str(pressure))
    else:
        for lbl,value in zip(("Fx","Fy","Fz"),force or (0,0,0)):
            page.get_by_label(lbl,exact=True).fill(str(value))
        if kind=="wrench":
            for lbl,value in zip(("Mx","My","Mz"),moment or (0,0,0)):
                page.get_by_label(lbl,exact=True).fill(str(value))
    page.get_by_role("button",name="+ Apply Load",exact=True).click()

def deck_signed_wrench(deck,origin=(0,0,0),radial_axis=None):
    # Parse the actual CCX text, not the exporter-generated sidecar.
    nodes={};loads={};mode=""
    for line in deck.read_text().splitlines():
        if line.startswith("**"):continue
        if line.startswith("*"):
            mode=line.split(",")[0].upper();continue
        if not line.strip():continue
        cells=line.split(",")
        if mode=="*NODE":nodes[int(cells[0])]=[float(x) for x in cells[1:4]]
        if mode=="*CLOAD":
            n,dof,val=int(cells[0]),int(cells[1]),float(cells[2])
            assert 1<=dof<=3,"Physical solid deck cannot have rotational CLOAD"
            f=loads.setdefault(n,[0,0,0]);f[dof-1]+=val
    F=[0.,0.,0.];M=[0.,0.,0.];radial=0.
    for n,f in loads.items():
        r=[x-y for x,y in zip(nodes[n],origin)]
        cross=[r[1]*f[2]-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]-r[1]*f[0]]
        F=[x+y for x,y in zip(F,f)];M=[x+y for x,y in zip(M,cross)]
        if radial_axis:
            c,ax=radial_axis;q=[x-y for x,y in zip(nodes[n],c)];dot=sum(x*y for x,y in zip(q,ax))
            rp=[x-dot*y for x,y in zip(q,ax)];norm=math.hypot(*rp)
            if norm>1e-10:radial+=sum(x*y for x,y in zip(f,rp))/norm
    return {"forceN":F,"momentNm":M,"radialPressureProjectionN":radial if radial_axis else None}

def count_deck_elements(deck):
    count=0;active=False
    for line in deck.read_text().splitlines():
        if line.startswith("**"):continue
        if line.startswith("*"):
            active=line.split(",")[0].upper()=="*ELEMENT";continue
        if active and line.strip():count+=1
    assert count>0,"No serialized elements"
    return count

def max_frd_displacement(path):
    ds=[]; active=False
    for line in path.read_text(errors="replace").splitlines():
        if line.startswith(" -4"):
            active="DISP" in line
        elif line.startswith(" -3"):
            active=False
        elif active and line.startswith(" -1"):
            vals=re.findall(r"[-+]?\d+\.\d+[Ee][-+]?\d+",line[13:])
            if len(vals)>=3:ds.append(math.hypot(*map(float,vals[:3])))
    assert ds, "CCX FRD contains no readable displacement values"
    return max(ds)

def run_case(browser,url,name,path,ccx,report_check=False,material_id="mat_steel_a36"):
    path.mkdir(parents=True,exist_ok=True)
    ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True)
    # Feature-unavailable path of the real Save button; no model or result injection.
    ctx.add_init_script("Object.defineProperty(window, 'showSaveFilePicker', {value:undefined, configurable:true})")
    page=ctx.new_page();errors=[];downloads=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def downloaded(d):
        p=path/d.suggested_filename
        if p.exists():
            n=2
            while (path/(f"repeat-{n}-"+d.suggested_filename)).exists():n+=1
            p=path/(f"repeat-{n}-"+d.suggested_filename)
        d.save_as(str(p));downloads.append(p)
    page.on("download",downloaded)
    result={"case":name,"status":"NOT_RUN"}
    try:
        page.goto(url,wait_until="domcontentloaded",timeout=90000)
        expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000)
        page.screenshot(path=str(path/"01-blank.png"))
        if name=="box_pressure":
            page.get_by_label("Add raw shape").select_option("box")
        elif name=="closed_pipe":
            page.get_by_role("button",name="+ Pipe",exact=True).click()
        else:
            page.get_by_role("button",name="+ PV / Piping",exact=True).click()
            page.get_by_role("button",name=re.compile(r"Shell \+ Nozzle Branch Tee")).click()
            page.get_by_role("button",name="Create 3D Equipment").click()
        page.get_by_role("button",name="Simulate",exact=True).click()
        expect(page.get_by_label("Solver element formulation")).to_be_visible(timeout=30000)
        page.get_by_label("Solver element formulation").select_option("tet10")
        page.get_by_label("Mesh density preset").select_option("draft")
        if name=="box_pressure":
            mat=page.locator("section").filter(has_text="1. Code Material")
            mat.locator("select").select_option(material_id)
            expect(mat.locator("select")).to_have_value(material_id)
        fs=faces(page)
        result["face_list"]=[{k:v for k,v in f.items()} for f in fs]
        if name=="box_pressure":
            lo=min(fs,key=lambda f:f["center"][0]);hi=max(fs,key=lambda f:f["center"][0])
            bc(page,lo);load(page,hi,"pressure",pressure=10)
            expected_force=[-hi["area"],0,0] # 1MPa = 1 N/mm²
        elif name=="closed_pipe":
            ends=[f for f in fs if abs(f["normal"][1])>.97 and "plane" in f["text"].lower()]
            assert len(ends)>=2, "No two physical pipe annuli"
            lo=min(ends,key=lambda f:f["center"][1]);hi=max(ends,key=lambda f:f["center"][1])
            cyl=[f for f in fs if "cylinder" in f["text"].lower()]
            assert len(cyl)>=2, "No distinct bore and exterior cylinder"
            bore=min(cyl,key=lambda f:f["area"])
            bc(page,lo);load(page,bore,"pressure",pressure=10)
            thrust=math.pi*(154.08e-3)**2/4*1e6
            load(page,hi,"force",force=[0,thrust,0]);expected_force=[0,thrust,0]
        else:
            planes=[f for f in fs if "plane" in f["text"].lower()]
            assert len(planes)>=3, "No main-run/branch cap planes"
            lo=min(planes,key=lambda f:f["center"][1])
            hi=max([f for f in planes if f!=lo],key=lambda f:abs(f["normal"][0])+abs(f["normal"][2]))
            bc(page,lo);load(page,hi,"wrench",force=[1000,-500,200],moment=[100,200,300]);expected_force=[1000,-500,200]
        page.screenshot(path=str(path/"02-authored.png"))
        page.get_by_role("button",name="Mesh & Solve",exact=True).click(timeout=30000)
        inp=page.get_by_role("button",name=".INP",exact=True)
        expect(inp).to_be_enabled(timeout=240000)
        panel=page.get_by_text("Engineering evidence / mesh audit",exact=True)
        expect(panel).to_be_visible(timeout=30000);panel.click()
        page.screenshot(path=str(path/"03-solved.png"))
        inp.click()
        deadline=time.monotonic()+45
        while len(downloads)<2 and time.monotonic()<deadline:page.wait_for_timeout(300)
        deck=next((p for p in downloads if p.suffix==".inp"),None)
        rp=next((p for p in downloads if p.name.endswith(".receipt.json")),None)
        assert deck and rp,"Visible .INP did not deliver both artifacts"
        receipt=json.loads(rp.read_text())
        result["deck_status"]=receipt["status"];result["receipt"]=receipt
        if report_check:
            page.get_by_role("button",name="report",exact=True).click()
            with page.expect_download(timeout=30000) as dl:
                page.get_by_role("button",name="Download Engineering Report (.HTML)",exact=True).click()
            report=path/"actual-report.html";dl.value.save_as(str(report))
            html=report.read_text()
            for field in ["inputSha256","meshSha256","wasmSha256"]:
                assert receipt["receipt"][field] in html,field
            assert "DEVELOPMENT PREVIEW ONLY" in html and "Engineering approval and code compliance UNVERIFIED" in html
            if name=="box_pressure":
                expected_name="A36 Mild Steel" if material_id=="mat_steel_a36" else "EPRI reference elastic material"
                assert expected_name in html and "200.00 GPa" in html and f"material identity: {material_id}" in html,expected_name
                if material_id=="mat_epri_ref":
                    assert "HELD — elastic only / unknown" in html and "<td>HELD</td>" in html
                    expect(page.locator('option[value="safety_factor"]')).to_be_disabled()
                    expect(page.get_by_role("checkbox",name="Nominal Yield Flag")).to_be_disabled()
                    result["elastic_strength_hold_verified"]=True
            result["report_identity_verified"]=True
            page.screenshot(path=str(path/"03-report.png"))

        assert receipt["status"]=="mapped_static",receipt.get("reasons")
        assert receipt["receipt"]["meshSha256"] and receipt["receipt"]["inputSha256"] and receipt["receipt"]["wasmSha256"],"Missing actual source/mesh/solver identity"
        # The source force is checked against the numerical deck load receipt, not the solver's own answer.
        f=receipt["audit"]["loads"][-1]["forceN"]
        assert math.dist(f,expected_force)<max(1e-4,math.hypot(*expected_force)*.005),(expected_force,f)
        # Independent signed readback of the serialized input; a zero net Cartesian
        # cylinder pressure force cannot establish that its radial direction is correct.
        axis=None
        if name=="closed_pipe":
            c=[x/1000 for x in lo["center"]]
            v=[(y-x)/1000 for x,y in zip(lo["center"],hi["center"])]
            axis=(c,[x/math.hypot(*v) for x in v])
        center=[x/1000 for x in hi["center"]] if name=="branch_wrench" else [0,0,0]
        witness=deck_signed_wrench(deck,center,axis)
        result["serialized_wrench"]=witness
        assert math.dist(witness["forceN"],expected_force)<max(1e-3,math.hypot(*expected_force)*.005),witness
        if name=="branch_wrench":
            assert math.dist(witness["momentNm"],[100,200,300])<=.02*math.hypot(100,200,300),witness
        elif name=="closed_pipe":
            assert witness["radialPressureProjectionN"]>0,witness
            assert abs(witness["radialPressureProjectionN"]-bore["area"])<=.05*bore["area"],witness
        # Actual CCX on the exported deck (same element mesh, independent solve).
        env={**os.environ,"OMP_NUM_THREADS":"1","UCX_VFS_ENABLE":"n"}
        proc=subprocess.run([ccx,"-i",deck.stem],cwd=path,env=env,text=True,capture_output=True,timeout=240)
        (path/"ccx.log").write_text(proc.stdout+"\n"+proc.stderr)
        assert proc.returncode==0 and "Job finished" in proc.stdout,(proc.returncode,proc.stdout[-1500:])
        u=max_frd_displacement(path/f"{deck.stem}.frd")
        g=receipt["solverSummary"]["maxDisplacementM"]
        assert g>0,"Native UI displacement is zero"
        err=abs(g-u)/max(abs(u),1e-14)*100
        result.update(ccx_max_displacement_m=u,ui_max_displacement_m=g,relative_error_pct=err,expected_force_n=expected_force,export_force_n=f)
        assert err<=2, f"Same-mesh displacement difference {err:.4g}% exceeds 2%"
        eq=receipt["solverEquilibrium"];assert eq["forceBalanceRelError"]<=1e-6 and eq["momentBalanceRelError"]<=1e-6,eq
        # Real UI Save; reload from the exported file, not an invented project object.
        page.get_by_role("button",name=re.compile(r"^(Save|Saved)( \*)?$")).click()
        deadline=time.monotonic()+30
        while not any(p.name.endswith(".g3d.json") for p in downloads) and time.monotonic()<deadline:page.wait_for_timeout(250)
        project=next((p for p in downloads if p.name.endswith(".g3d.json")),None)
        assert project,"Project was not downloaded by Save"
        if name=="box_pressure":
            page.get_by_role("button",name="Model",exact=True).click()
            size=page.get_by_label("Size X",exact=True)
            expect(size).to_be_visible(timeout=20000)
            size.fill(str(float(size.input_value())*1.1))
            page.get_by_role("button",name="Simulate",exact=True).click()
            page.get_by_role("button",name="Mesh & Solve",exact=True).click()
            expect(page.get_by_text("STALE FACE:",exact=False)).to_be_visible(timeout=20000)
            page.screenshot(path=str(path/"04-stale-refused.png"))
            result["stale_face_refused"]=True

        saved=json.loads(project.read_text())
        if name=="box_pressure":
            target_id=receipt["receipt"]["targetNodeIds"][0]
            assert saved["nodes"][target_id]["materialId"]==material_id, "Authored material was not persisted"
        assert saved["studies"][next(iter(saved["studies"]))]["targetNodeIds"]==receipt["receipt"]["targetNodeIds"],"Save must persist the actual solved target IDs"
        # Wait for the real async file reader and its successful import status.
        page.get_by_role("button",name="Perf",exact=True).click()
        page.locator('input[type=file][accept*=".g3d.json"]').set_input_files(str(project))
        expect(page.get_by_text("Status: Loaded scenario: "+project.name,exact=True)).to_be_visible(timeout=30000)
        page.get_by_role("button",name="Perf",exact=True).click()
        page.get_by_role("button",name="Simulate",exact=True).click()
        expect(page.get_by_role("button",name=".INP",exact=True)).to_be_disabled(timeout=20000)
        page.get_by_role("button",name="Mesh & Solve",exact=True).click(timeout=30000)
        expect(page.get_by_role("button",name=".INP",exact=True)).to_be_enabled(timeout=240000)
        page.screenshot(path=str(path/"05-reopened-solved.png"))

        # Download a second actual export instead of inferring equivalence from enabled buttons.
        n_downloads=len(downloads)
        inp.click()
        deadline=time.monotonic()+45
        while len(downloads)<n_downloads+2 and time.monotonic()<deadline:page.wait_for_timeout(300)
        p2=next((p for p in downloads[n_downloads:] if p.name.endswith(".receipt.json")),None)
        assert p2,"Reopened project did not produce a fresh comparison receipt"
        r2=json.loads(p2.read_text())
        assert r2["status"]=="mapped_static",r2.get("reasons")
        assert r2["receipt"]["inputSha256"]==receipt["receipt"]["inputSha256"],"Reopened analysis inputs changed"
        assert r2["receipt"]["wasmSha256"]==receipt["receipt"]["wasmSha256"],"Reopened solver binary changed"
        g2=r2["solverSummary"]["maxDisplacementM"]
        assert abs(g2-g)/g<=.005,(g,g2)
        result["reopen_solved"]=True
        result["reopen_receipt"]={"inputSha256":r2["receipt"]["inputSha256"],"meshSha256":r2["receipt"]["meshSha256"],"wasmSha256":r2["receipt"]["wasmSha256"],"maxDisplacementM":g2,"differencePct":100*abs(g2-g)/g}
        if name=="box_pressure":
            # Exercise the actual mesh qualification tracker with three distinct authored
            # density settings. Independent deck counts/receipts are retained.
            level_data=[{"preset":"draft","displacementM":g2,"meshSha256":r2["receipt"]["meshSha256"],
                         "elements":count_deck_elements(deck),"rawPeakVonMisesPa":r2["solverSummary"]["maxVonMisesPa"]}]
            # The prior actual fine preset exhausted WASM sparse-factorization memory.
            # Use an intermediate size (75 mm, between 99 mm draft and 54 mm standard)
            # to form three genuinely distinct meshes without claiming fine is solved.
            for preset in ("custom","standard"):
                page.get_by_label("Mesh density preset").select_option(preset)
                if preset=="custom":page.get_by_label("Max size (mm)",exact=True).fill("75")
                expect(inp).to_be_disabled(timeout=20000)
                page.get_by_role("button",name="Mesh & Solve",exact=True).click(timeout=30000)
                expect(inp).to_be_enabled(timeout=240000)
                n_downloads=len(downloads)
                inp.click()
                deadline=time.monotonic()+45
                while len(downloads)<n_downloads+2 and time.monotonic()<deadline:page.wait_for_timeout(300)
                dp=next((p for p in downloads[n_downloads:] if p.suffix==".inp"),None)
                rr=next((p for p in downloads[n_downloads:] if p.name.endswith(".receipt.json")),None)
                assert dp and rr, f"{preset}: missing actual exports"
                r=json.loads(rr.read_text())
                assert r["status"]=="mapped_static",r.get("reasons")
                level_data.append({"preset":preset,"displacementM":r["solverSummary"]["maxDisplacementM"],"meshSha256":r["receipt"]["meshSha256"],"elements":count_deck_elements(dp),"rawPeakVonMisesPa":r["solverSummary"]["maxVonMisesPa"]})
                panel=page.get_by_test_id("engineering-qualification")
                if not panel.evaluate("(e)=>e.open"):panel.locator("summary").click()
                level_data[-1]["panelText"]=panel.inner_text()
                page.screenshot(path=str(path/f"06-{preset}-mesh.png"))
            result["mesh_levels"]=level_data
            assert len({x["meshSha256"] for x in level_data})==3
            assert all(a["elements"]<b["elements"] for a,b in zip(level_data,level_data[1:])),level_data
            v=[x["displacementM"] for x in level_data]
            last_pct=100*abs(v[2]-v[1])/abs(v[1])
            result["last_mesh_change_pct"]=last_pct
            stress=[x["rawPeakVonMisesPa"] for x in level_data]
            result["raw_peak_stress_last_change_pct"]=100*abs(stress[2]-stress[1])/abs(stress[1])
            result["mesh_screen_scope"]="Global displacement only; raw peak stress separately recorded and not a finite-station convergence claim."
            qualified=level_data[-1]["panelText"]
            # A legitimate large change must remain HELD, not masquerade as convergence.
            assert "(3/3 levels)" in qualified and ("last_change_screen" if last_pct<=3 else "held") in qualified,qualified
            assert last_pct<=3,f"Box pressure displacement refinement changed {last_pct:.4g}%"
        result["status"]="WITHIN"
    except Exception as exc:
        result.update(status="HELD",error=str(exc) or type(exc).__name__)
        page.screenshot(path=str(path/"04-held.png"))
        (path/"visible-text.txt").write_text(page.locator("body").inner_text())
    finally:
        result["page_errors"]=errors
        (path/"result.json").write_text(json.dumps(result,indent=2));ctx.close()
    return result

def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",required=True);p.add_argument("--out",required=True);p.add_argument("--ccx",default="/usr/bin/ccx")
    args=p.parse_args();out=pathlib.Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(pathlib.Path(args.dist).resolve())))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True,args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        results=[run_case(b,f"http://127.0.0.1:{server.server_port}/",name,out/name,args.ccx) for name in ("box_pressure","closed_pipe","branch_wrench")]
        b.close()
    (out/"index.json").write_text(json.dumps(results,indent=2))
    for r in results:print(r["case"],r["status"],r.get("relative_error_pct"),r.get("error",""))
    if not all(r["status"]=="WITHIN" and not r["page_errors"] for r in results):raise SystemExit(1)
if __name__=="__main__":main()
