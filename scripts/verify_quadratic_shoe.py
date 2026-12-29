"""Actual UI source Type E outside-pad W-only qualification. Historical source
witness at pinned public solid.json, not the shell expansion or W+H source suite."""
import argparse,csv,functools,http.server,json,math,os,pathlib,subprocess,threading
from collections import defaultdict
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler
from verify_nx04_browser import frd_displacements
SOURCE=-.8507831762031859
SOURCE_COMMIT="9969499ef30a2cdacb72538f14665091cde3c36f"
CORNERS=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]
def read_frd_stress(path):
    active=False;out={}
    for line in path.read_text(errors="replace").splitlines():
        if line.startswith(" -4"):active="STRESS" in line
        elif line.startswith(" -3"):active=False
        elif active and line.startswith(" -1"):out[int(line[3:13])]=[float(line[13+12*i:25+12*i]) for i in range(6)]
    assert out;return out
def hoop(s,b):
    return (math.sin(b)**2*s[1]+math.cos(b)**2*s[2]-2*math.sin(b)*math.cos(b)*s[4])/1e6
def compare(folder,receipt,root,ccx):
    d=folder/"quadratic-shoe.inp";m=receipt["mesh"];load=receipt["load"]
    env=dict(os.environ,G3D_QUADRATIC_INP=str(d))
    p=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=900)
    (folder/"native.log").write_text(p.stdout);assert p.returncode==0,p.stdout[-4000:]
    cp=subprocess.run([ccx,"-i","quadratic-shoe"],cwd=folder,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=300)
    (folder/"ccx.log").write_text(cp.stdout);assert cp.returncode==0 and "Job finished" in cp.stdout,cp.stdout[-3000:]
    meta={k:float(v) for k,v in (v.split("=") for v in d.with_suffix(".native-metadata.txt").read_text().splitlines())}
    rows=list(csv.DictReader(d.with_suffix(".native.csv").open()));cc=frd_displacements(d.with_suffix(".frd"));assert len(cc)==len(rows)
    u=[[float(row[k]) for k in ("ux","uy","uz")] for row in rows];max_u=max(math.hypot(*a) for a in u)
    node_diff=max(math.dist(a,cc[i+1]) for i,a in enumerate(u))/max_u*100
    base=sorted(set(n for f in m["faces"]["base"] for n in f["nodes"]));end=set(n for f in m["faces"]["end"] for n in f["nodes"])
    master=load["masterNode"];assert max(abs(u[i][1]-u[master][1]) for i in base)<1e-12
    end_reaction=sum(float(rows[i]["fy"]) for i in end);base_force=sum(float(rows[i]["fy"]) for i in base)
    stresses=read_frd_stress(d.with_suffix(".frd"));native=defaultdict(list)
    wanted={i for q in m["gauges"] for i in q["touchingCells"]}
    with d.with_suffix(".gauss.csv").open() as f:
        for q in csv.DictReader(f):
            i=int(q["element"])-1
            if i in wanted:native[i].append(q)
    samples=[]
    for q in m["gauges"]:
        node=q["node"];vals=[];angle=q["angleRad"]
        for i in q["touchingCells"]:
            # Gauge intentionally at a corner; extrapolate the eight trilinear
            # Gauss stresses to that natural corner, then average incident cells.
            local=m["cells"][i]["nodes"].index(node);assert local<8
            p=CORNERS[local];g=native[i];assert len(g)==8
            tensor=[0.]*6
            for row in g:
                wt=math.prod((1+p[j]*float(row[k])*3)/2 for j,k in enumerate(("r","s","t")))
                for k,key in enumerate(("sxx","syy","szz","sxy","syz","szx")):tensor[k]+=wt*float(row[key])
            vals.append(hoop(tensor,angle))
        samples.append(dict(native_mpa=sum(vals)/len(vals),calculix_mpa=hoop(stresses[node+1],angle),gauge=q))
    native_h=1.67*samples[0]["native_mpa"]-.67*samples[1]["native_mpa"]
    cc_h=1.67*samples[0]["calculix_mpa"]-.67*samples[1]["calculix_mpa"]
    r=dict(source_pin=SOURCE_COMMIT,source_historical_mpa=SOURCE,native_hotspot_mpa=native_h,calculix_hotspot_mpa=cc_h,native_source_error_pct=abs(native_h/SOURCE-1)*100,calculix_source_error_pct=abs(cc_h/SOURCE-1)*100,same_mesh_hotspot_error_pct=abs(native_h/cc_h-1)*100,same_mesh_max_node_error_pct=node_diff,quarter_volume_error_pct=abs(4*meta["volume_m3"]/m["cad"]["fullVolumeM3"]-1)*100,min_sampled_jacobian=meta["min_sampled_jacobian"],native_residual=meta["residual"],quarter_end_reaction_N=end_reaction,quarter_base_force_N=base_force,native_movement_um=-u[master][1]*1e6,ccx_movement_um=-cc[master+1][1]*1e6,elements=len(m["cells"]),nodes=len(rows),samples=samples)
    (folder/"comparison.json").write_text(json.dumps(r,indent=2))
    # Numerical validity and same physical deck agreement at every level.
    assert node_diff<1 and r["quarter_volume_error_pct"]<1 and r["min_sampled_jacobian"]>0 and abs(end_reaction-250)<.01 and abs(base_force+250)<.01,r
    return r
def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--ccx",default="/usr/bin/ccx");a=p.parse_args();root=pathlib.Path.cwd();out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(a.dist.resolve())));threading.Thread(target=srv.serve_forever,daemon=True).start();results=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{srv.server_port}/",wait_until="domcontentloaded",timeout=90000);expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(out/"blank.png"))
        page.get_by_role("button",name="+ PV / Piping",exact=True).click();page.get_by_role("button",name="Pipe Shoe (Web + Gussets)").click()
        for k,v in [("Inside Dia (mm)",254.51),("Wall Thick t (mm)",9.27),("Run / Shell L (mm)",950),("Web length (mm)",300),("Web thickness (mm)",10),("Gusset span (mm)",120),("Gusset thickness (mm)",10),("Gusset center spacing (mm)",300),("Shoe height from carrier OD (mm)",200),("Pad length (mm)",400),("Pad arc width (mm)",300),("Pad thickness (mm)",9.27),("Weld leg (source station metadata) (mm)",6)]:page.get_by_label(k,exact=True).fill(str(v))
        page.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70");page.screenshot(path=str(out/"authored-parameters.png"));page.get_by_role("button",name="Create 3D Equipment").click();page.get_by_role("button",name="Simulate",exact=True).click()
        title=page.get_by_text("Quadratic padded E shoe · symmetric W benchmark",exact=True);expect(title).to_be_visible(timeout=60000);title.click()
        for fine,coarse,layers,local in [(10,40,1,None),(6,30,2,None),(4,25,2,None),(4,25,2,2)]:
            folder=out/f"f{fine}-c{coarse}-l{layers}-g{local}";folder.mkdir(exist_ok=True);downloads=[]
            def handler(d):d.save_as(str(folder/d.suggested_filename));downloads.append(d.suggested_filename)
            page.on("download",handler)
            for k,v in [("Shoe local size (mm)",fine),("Shoe coarse size (mm)",coarse),("Carrier wall layers",layers),("Pad layers",layers)]:page.get_by_label(k,exact=True).fill(str(v))
            page.get_by_label("Local gauge size (mm, blank=global)",exact=True).fill("" if local is None else str(local))
            page.get_by_role("button",name="Generate shoe W benchmark deck").click()
            try:expect(page.get_by_text("external solve not run",exact=False)).to_be_visible(timeout=90000)
            except Exception:page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());raise
            page.wait_for_timeout(700);assert set(downloads)=={"quadratic-shoe.inp","quadratic-shoe.receipt.json"},downloads;page.remove_listener("download",handler);page.screenshot(path=str(folder/"exported.png"))
            receipt=json.loads((folder/"quadratic-shoe.receipt.json").read_text())
            assert receipt["meshSha256"] and len(receipt["mesh"]["cad"]["gaugeFaceTags"])==2
            results.append(dict(fine_mm=fine,coarse_mm=coarse,layers=layers,gauge_fine_mm=local,**compare(folder,receipt,root,a.ccx)))
        assert not errors,errors
        browser.close()
    last_change=abs(results[-1]["native_hotspot_mpa"]/results[-2]["native_hotspot_mpa"]-1)*100
    qualifies=last_change<=3 and max(results[-1]["native_source_error_pct"],results[-1]["calculix_source_error_pct"])<=5 and results[-1]["same_mesh_hotspot_error_pct"]<=5
    (out/"summary.json").write_text(json.dumps(dict(rows=results,last_change_pct=last_change,physical_W_status="WITHIN" if qualifies else "HOLD",scope="W:gussetEnd:out historical physical source only"),indent=2))
    assert qualifies,"Physical shoe W hot spot not yet qualified"
    srv.shutdown()
if __name__=="__main__":main()
