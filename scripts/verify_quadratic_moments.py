"""Physical EX half-model moment benchmarks. Source-based sign conventions,
beam subtraction and gauges; exact visible UI export and independent CCX."""
import argparse,csv,functools,http.server,json,math,os,pathlib,re,subprocess,threading
from collections import defaultdict
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler
from verify_nx04_browser import frd_displacements
from verify_quadratic_shoe import read_frd_stress,hoop,CORNERS,SOURCE_COMMIT
SRC={"ML":{"k":.28541151039885027,"outer":2.0442348227911564,"inner":-1.6602864897665623},"MC":{"k":.4476867249907038,"outer":3.672112770345776,"inner":-3.503514441373903},"MT":{"k":.14547307966765882}}
def flexibility(r,E,nu,act,rotation):
    Rm=(r["outerM"]+r["innerM"])/2;T=r["outerM"]-r["innerM"];ro=r["attachmentOuterM"];tw=r["attachmentWallM"];ri=ro-tw;rt=ro-tw/2;L=r["lengthM"];H=r["projectionM"]
    G=E/(2*(1+nu));Ip=math.pi*Rm**3*T;Itb=math.pi*rt**3*tw;I=math.pi/4*(ro**4-ri**4);M=1000
    beam=M*H/(E*Itb)+M*L/(16*E*Ip) if act=="ML" else M*H/(E*Itb)+M*L/(8*G*Ip) if act=="MC" else M*H/(2*G*Itb)+M*L/(16*E*Ip)
    return(-rotation[{"ML":2,"MC":0,"MT":1}[act]]-beam)*E*I/(M*2*ro)
def dat_ref(path,ids):
    result={};active=False
    for l in path.read_text().splitlines():
        if "displacements" in l.lower() and "CAPREF" in l.upper():active=True;continue
        if active:
            s=l.split()
            if len(s)==4 and s[0].isdigit():
                i=int(s[0]); 
                if i in ids:result[i]=[float(v) for v in s[1:]]
    return result
def compare(folder,receipt,root,ccx):
    m=receipt["mesh"];load=receipt["load"];act=load["action"];N=load["physicalNodeCount"];d=folder/("quadratic-ex-"+act+".inp")
    assert len(m["coordinates"])==N
    env=dict(os.environ,G3D_QUADRATIC_INP=str(d));pr=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=900)
    (folder/"native.log").write_text(pr.stdout);assert pr.returncode==0,pr.stdout[-4000:]
    cp=subprocess.run([ccx,"-i",d.stem],cwd=folder,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=300)
    (folder/"ccx.log").write_text(cp.stdout);assert cp.returncode==0 and "Job finished" in cp.stdout,cp.stdout[-3000:]
    rows=list(csv.DictReader(d.with_suffix(".native.csv").open()));assert len(rows)==N+2
    cc=frd_displacements(d.with_suffix(".frd"));assert set(range(1,N+1)).issubset(cc)
    u=[[float(q[k]) for k in ("ux","uy","uz")] for q in rows];node_diff=max(math.dist(u[i],cc[i+1]) for i in range(N))/max(math.hypot(*u[i]) for i in range(N))*100
    rr=load["rotationReference"];refs=dat_ref(d.with_suffix(".dat"),[load["translationReference"]+1,rr+1])
    rot=cc.get(rr+1) or refs.get(rr+1);assert rot is not None,"CCX physical rotation proxy absent"
    mat=load["material"];E=mat["youngsModulusPa"];nu=mat["poissonsRatio"];source=SRC[act];native_k=flexibility(m["request"],E,nu,act,u[rr]);cc_k=flexibility(m["request"],E,nu,act,rot)
    meta={k:float(v) for k,v in (x.split("=") for x in d.with_suffix(".native-metadata.txt").read_text().splitlines())}
    result=dict(action=act,source_pin=SOURCE_COMMIT,k_source=source["k"],native_k=native_k,ccx_k=cc_k,native_k_error_pct=abs(native_k/source["k"]-1)*100,ccx_k_error_pct=abs(cc_k/source["k"]-1)*100,same_mesh_k_error_pct=abs(native_k/cc_k-1)*100,same_mesh_max_node_error_pct=node_diff,physical_nodes=N,elements=len(m["cells"]),volume_error_pct=abs(2*meta["volume_m3"]/m["cad"]["fullVolumeM3"]-1)*100,min_sampled_jacobian=meta["min_sampled_jacobian"],native_residual=meta["residual"],native_rotation=u[rr],ccx_rotation=rot)
    if act!="MT":
        wanted=[q for q in m["gauges"] if q["location"]==("A" if act=="ML" else "D")];sample_ids={i for q in wanted for i in q["touchingCells"]};gauss=defaultdict(list)
        for q in csv.DictReader(d.with_suffix(".gauss.csv").open()):
            i=int(q["element"])-1
            if i in sample_ids:gauss[i].append(q)
        stress=read_frd_stress(d.with_suffix(".frd"));samples=defaultdict(list)
        for q in wanted:
            node=q["node"];vals=[]
            for i in q["touchingCells"]:
                local=m["cells"][i]["nodes"].index(node);assert local<8 and len(gauss[i])==8
                p=CORNERS[local];tensor=[0.]*6
                for row in gauss[i]:
                    w=math.prod((1+p[j]*float(row[k])*3)/2 for j,k in enumerate(("r","s","t")))
                    for k,key in enumerate(("sxx","syy","szz","sxy","syz","szx")):tensor[k]+=w*float(row[key])
                vals.append(tensor[0]/1e6 if act=="ML" else hoop(tensor,q["angleRad"]))
            ext=stress[node+1][0]/1e6 if act=="ML" else hoop(stress[node+1],q["angleRad"])
            samples[q["surface"]].append((sum(vals)/len(vals),ext))
        result["hotspots"]={}
        for side,ss in samples.items():
            nh=1.67*ss[0][0]-.67*ss[1][0];ch=1.67*ss[0][1]-.67*ss[1][1]
            result["hotspots"][side]=dict(source_mpa=source[side],native_mpa=nh,ccx_mpa=ch,native_error_pct=abs(nh/source[side]-1)*100,ccx_error_pct=abs(ch/source[side]-1)*100,same_mesh_error_pct=abs(nh/ch-1)*100,samples=ss)
    (folder/"comparison.json").write_text(json.dumps(result,indent=2))
    assert node_diff<1 and result["volume_error_pct"]<1 and result["min_sampled_jacobian"]>0,result
    return result

def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--ccx",default="/usr/bin/ccx");a=p.parse_args();root=pathlib.Path.cwd();out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(a.dist.resolve())));threading.Thread(target=srv.serve_forever,daemon=True).start();results=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]);ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{srv.server_port}/",wait_until="domcontentloaded",timeout=90000);expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(out/"blank.png"))
        page.get_by_role("button",name="+ PV / Piping",exact=True).click();page.get_by_role("button",name="Nozzle / Trunnion / Lug on Shell").click();page.get_by_label("Attachment Type").select_option("trunnion");page.get_by_label("Trunnion construction",exact=True).select_option("HOLLOW")
        for k,v in [("Inside Dia (mm)",173.1),("Wall Thick t (mm)",27.8),("Run / Shell L (mm)",1460),("Station x (mm)",730),("Angle (° around X)",0),("Att. OD (mm)",168.275),("Att. Wall (mm)",10.97),("Attachment projection H (mm)",300),("Unrolled pad extension (mm, 0=off)",88),("Pad t (mm)",13),("Pad CAD sections",32)]:page.get_by_label(k,exact=True).fill(str(v))
        page.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70");page.screenshot(path=str(out/"authored-parameters.png"));page.get_by_role("button",name="Create 3D Equipment").click();page.get_by_role("button",name="Simulate",exact=True).click()
        title=page.get_by_text("Quadratic wrapped EX · symmetric FA benchmark",exact=True);expect(title).to_be_visible(timeout=60000);title.click()
        for act in ("ML","MC","MT"):
            page.get_by_label("EX source action").select_option(act)
            for side,fine,wall,pad in [(4,.35,2,1),(5,.2,3,1),(6,.12,4,2)]:
                folder=out/f"{act}-n{side}";folder.mkdir(exist_ok=True);downloads=[]
                def handler(d):d.save_as(str(folder/d.suggested_filename));downloads.append(d.suggested_filename)
                page.on("download",handler)
                for k,v in [("EX side divisions",side),("EX local size ratio",fine),("EX coarse size ratio",1.5),("EX wall layers",wall),("EX pad layers",pad),("EX tube layers",2)]:page.get_by_label(k,exact=True).fill(str(v))
                page.get_by_role("button",name=f"Generate EX {act} benchmark deck").click()
                try:expect(page.get_by_text("eight CAD-bound gauges; external solve not run",exact=False)).to_be_visible(timeout=90000)
                except Exception:page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());raise
                page.wait_for_timeout(700);assert set(downloads)=={f"quadratic-ex-{act}.inp",f"quadratic-ex-{act}.receipt.json"},downloads;page.remove_listener("download",handler);page.screenshot(path=str(folder/"exported.png"))
                receipt=json.loads((folder/f"quadratic-ex-{act}.receipt.json").read_text());assert len(receipt["mesh"]["cad"]["halfGaugeFaceTags"])==8
                results.append(dict(side=side,**compare(folder,receipt,root,a.ccx)))
        assert not errors,errors;browser.close()
    statuses={}
    for act in SRC:
        rr=[r for r in results if r["action"]==act];last=rr[-1];kdelta=abs(last["native_k"]/rr[-2]["native_k"]-1)*100
        ok=kdelta<=3 and max(last[k] for k in ("native_k_error_pct","ccx_k_error_pct","same_mesh_k_error_pct"))<=5
        deltas={}
        for side,row in last.get("hotspots",{}).items():
            delta=abs(row["native_mpa"]/rr[-2]["hotspots"][side]["native_mpa"]-1)*100;deltas[side]=delta;ok=ok and delta<=3 and max(row[x] for x in ("native_error_pct","ccx_error_pct","same_mesh_error_pct"))<=5
        statuses[act]=dict(status="WITHIN" if ok else "HOLD",k_last_delta_pct=kdelta,hotspot_last_deltas=deltas)
    (out/"summary.json").write_text(json.dumps(dict(rows=results,status=statuses),indent=2));srv.shutdown()
    assert all(s["status"]=="WITHIN" for s in statuses.values()),statuses
if __name__=="__main__":main()
