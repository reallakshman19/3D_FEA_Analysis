"""Actual UI wrapped EX, symmetric FA physical hot spots only.
Source historical C3D20R results with outside pad, no weld bead."""
import argparse,csv,functools,http.server,json,math,os,pathlib,subprocess,threading
from collections import defaultdict
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler
from verify_nx04_browser import frd_displacements
from verify_quadratic_shoe import read_frd_stress,hoop,CORNERS,SOURCE_COMMIT
SOURCE={"outer":0.10970981426358344,"inner":-0.04554609491172773}

def compare(folder,receipt,root,ccx):
    d=folder/"quadratic-ex.inp";m=receipt["mesh"];master=receipt["load"]["masterNode"]
    env=dict(os.environ,G3D_QUADRATIC_INP=str(d))
    p=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=900)
    (folder/"native.log").write_text(p.stdout);assert p.returncode==0,p.stdout[-4000:]
    cp=subprocess.run([ccx,"-i","quadratic-ex"],cwd=folder,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=300)
    (folder/"ccx.log").write_text(cp.stdout);assert cp.returncode==0 and "Job finished" in cp.stdout,cp.stdout[-3000:]
    meta={k:float(v) for k,v in (v.split("=") for v in d.with_suffix(".native-metadata.txt").read_text().splitlines())}
    rows=list(csv.DictReader(d.with_suffix(".native.csv").open()));cc=frd_displacements(d.with_suffix(".frd"));assert len(cc)==len(rows)
    u=[[float(row[k]) for k in ("ux","uy","uz")] for row in rows];max_u=max(math.hypot(*a) for a in u);node_diff=max(math.dist(a,cc[i+1]) for i,a in enumerate(u))/max_u*100
    base=set(n for f in m["faces"]["base"] for n in f["nodes"]);end=set(n for f in m["faces"]["end"] for n in f["nodes"])
    assert max(abs(u[i][1]-u[master][1]) for i in base)<1e-12
    end_reaction=sum(float(rows[i]["fy"]) for i in end);base_force=sum(float(rows[i]["fy"]) for i in base)
    stresses=read_frd_stress(d.with_suffix(".frd"));native=defaultdict(list)
    wanted={i for q in m["gauges"] for i in q["touchingCells"]}
    with d.with_suffix(".gauss.csv").open() as f:
        for q in csv.DictReader(f):
            i=int(q["element"])-1
            if i in wanted:native[i].append(q)
    samples=defaultdict(list)
    for q in m["gauges"]:
        node=q["node"];vals=[];angle=q["angleRad"]
        for i in q["touchingCells"]:
            local=m["cells"][i]["nodes"].index(node);assert local<8
            p=CORNERS[local];g=native[i];assert len(g)==8;tensor=[0.]*6
            for row in g:
                wt=math.prod((1+p[j]*float(row[k])*3)/2 for j,k in enumerate(("r","s","t")))
                for k,key in enumerate(("sxx","syy","szz","sxy","syz","szx")):tensor[k]+=wt*float(row[key])
            vals.append(hoop(tensor,angle))
        samples[q["surface"]].append(dict(native_mpa=sum(vals)/len(vals),calculix_mpa=hoop(stresses[node+1],angle),gauge=q))
    hot={}
    for side,s in samples.items():
        assert len(s)==2;nh=1.67*s[0]["native_mpa"]-.67*s[1]["native_mpa"];ch=1.67*s[0]["calculix_mpa"]-.67*s[1]["calculix_mpa"]
        hot[side]=dict(source_mpa=SOURCE[side],native_mpa=nh,ccx_mpa=ch,native_error_pct=abs(nh/SOURCE[side]-1)*100,ccx_error_pct=abs(ch/SOURCE[side]-1)*100,same_mesh_error_pct=abs(nh/ch-1)*100,samples=s)
    r=dict(source_pin=SOURCE_COMMIT,hotspots=hot,same_mesh_max_node_error_pct=node_diff,quarter_volume_error_pct=abs(4*meta["volume_m3"]/m["cad"]["fullVolumeM3"]-1)*100,pad_edge_gap_mm=m["cad"]["padEdgeMaxGapM"]*1000,min_sampled_jacobian=meta["min_sampled_jacobian"],native_residual=meta["residual"],quarter_end_reaction_N=end_reaction,quarter_base_force_N=base_force,elements=len(m["cells"]),nodes=len(rows))
    (folder/"comparison.json").write_text(json.dumps(r,indent=2))
    assert node_diff<1 and r["quarter_volume_error_pct"]<1 and r["min_sampled_jacobian"]>0 and abs(end_reaction+250)<.01 and abs(base_force-250)<.01,r
    return r

def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--ccx",default="/usr/bin/ccx");a=p.parse_args();root=pathlib.Path.cwd();out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(a.dist.resolve())));threading.Thread(target=srv.serve_forever,daemon=True).start();results=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]);ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{srv.server_port}/",wait_until="domcontentloaded",timeout=90000);expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(out/"blank.png"))
        page.get_by_role("button",name="+ PV / Piping",exact=True).click();page.get_by_role("button",name="Nozzle / Trunnion / Lug on Shell").click()
        page.get_by_label("Attachment Type").select_option("trunnion");page.get_by_label("Trunnion construction",exact=True).select_option("HOLLOW")
        for k,v in [("Inside Dia (mm)",173.1),("Wall Thick t (mm)",27.8),("Run / Shell L (mm)",1460),("Station x (mm)",730),("Angle (° around X)",0),("Att. OD (mm)",168.275),("Att. Wall (mm)",10.97),("Attachment projection H (mm)",300),("Unrolled pad extension (mm, 0=off)",88),("Pad t (mm)",13),("Pad CAD sections",32)]:page.get_by_label(k,exact=True).fill(str(v))
        page.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70");page.screenshot(path=str(out/"authored-parameters.png"));page.get_by_role("button",name="Create 3D Equipment").click();page.get_by_role("button",name="Simulate",exact=True).click()
        title=page.get_by_text("Quadratic wrapped EX · symmetric FA benchmark",exact=True);expect(title).to_be_visible(timeout=60000);title.click()
        # Preserve actual UI-authored STEP for CAD diagnostics even if the
        # bounded BRep-to-mesh geometry gate correctly refuses a run.
        with page.expect_download(timeout=90000) as exported:page.get_by_role("button",name=".STEP",exact=True).click()
        exported.value.save_as(str(out/"authored-ex.step"))
        for side,fine,wall,pad in [(4,.35,2,1),(5,.2,3,1),(6,.12,4,2)]:
            folder=out/f"n{side}-f{fine}-w{wall}-p{pad}";folder.mkdir(exist_ok=True);downloads=[]
            def handler(d):d.save_as(str(folder/d.suggested_filename));downloads.append(d.suggested_filename)
            page.on("download",handler)
            for k,v in [("EX side divisions",side),("EX local size ratio",fine),("EX coarse size ratio",1.5),("EX wall layers",wall),("EX pad layers",pad),("EX tube layers",2)]:page.get_by_label(k,exact=True).fill(str(v))
            page.get_by_role("button",name="Generate EX FA benchmark deck").click()
            try:expect(page.get_by_text("four CAD-bound gauges; external solve not run",exact=False)).to_be_visible(timeout=90000)
            except Exception:page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());raise
            page.wait_for_timeout(700);assert set(downloads)=={"quadratic-ex.inp","quadratic-ex.receipt.json"},downloads;page.remove_listener("download",handler);page.screenshot(path=str(folder/"exported.png"))
            receipt=json.loads((folder/"quadratic-ex.receipt.json").read_text());assert receipt["meshSha256"] and len(receipt["mesh"]["cad"]["gaugeFaceTags"])==4
            results.append(dict(side=side,fine=fine,wall=wall,pad=pad,**compare(folder,receipt,root,a.ccx)))
        assert not errors,errors;browser.close()
    changes={k:abs(results[-1]["hotspots"][k]["native_mpa"]/results[-2]["hotspots"][k]["native_mpa"]-1)*100 for k in SOURCE}
    qualifies=all(changes[k]<=3 and max(results[-1]["hotspots"][k][x] for x in ("native_error_pct","ccx_error_pct","same_mesh_error_pct"))<=5 for k in SOURCE)
    (out/"summary.json").write_text(json.dumps(dict(rows=results,last_changes_pct=changes,physical_FA_status="WITHIN" if qualifies else "HOLD",scope="Historical EX FA Cu/Cl physical source only"),indent=2));srv.shutdown()
    assert qualifies,"EX physical FA hot spots not yet qualified"
if __name__=="__main__":main()
