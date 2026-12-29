"""Actual blank UI authoring and direct ST/MT solver; compare same deck to native.
Four hosting profiles. No application state injection or archived answer reuse."""
import argparse,csv,functools,http.server,json,math,os,pathlib,subprocess,threading,hashlib,re
from collections import defaultdict
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler
from verify_quadratic_shoe import CORNERS,hoop
from verify_quadratic_moments import SRC,flexibility

def author(page,case):
    page.get_by_role("button",name="+ PV / Piping",exact=True).click()
    if case=="spool":
        page.get_by_role("button",name="Pipe Spool (NPS / Sch)").click()
        inputs=[("Inside Dia (mm)",160),("Wall Thick t (mm)",20),("Run / Shell L (mm)",1000)]
        title="Quadratic spool mesh · external torsion benchmark"
    elif case=="shoe":
        page.get_by_role("button",name="Pipe Shoe (Web + Gussets)").click()
        inputs=[("Inside Dia (mm)",254.51),("Wall Thick t (mm)",9.27),("Run / Shell L (mm)",950),("Web length (mm)",300),("Web thickness (mm)",10),("Gusset span (mm)",120),("Gusset thickness (mm)",10),("Gusset center spacing (mm)",300),("Shoe height from carrier OD (mm)",200),("Pad length (mm)",400),("Pad arc width (mm)",300),("Pad thickness (mm)",9.27),("Weld leg (source station metadata) (mm)",6)]
        title="Quadratic padded E shoe · symmetric W benchmark"
    else:
        page.get_by_role("button",name="Nozzle / Trunnion / Lug on Shell").click();page.get_by_label("Attachment Type").select_option("trunnion");page.get_by_label("Trunnion construction",exact=True).select_option("HOLLOW")
        inputs=[("Inside Dia (mm)",173.1),("Wall Thick t (mm)",27.8),("Run / Shell L (mm)",1460),("Station x (mm)",730),("Angle (° around X)",0),("Att. OD (mm)",168.275),("Att. Wall (mm)",10.97),("Attachment projection H (mm)",300),("Unrolled pad extension (mm, 0=off)",88),("Pad t (mm)",13),("Pad CAD sections",32)]
        title="Quadratic wrapped EX · symmetric FA benchmark"
    for k,v in inputs:page.get_by_label(k,exact=True).fill(str(v))
    page.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70")
    page.get_by_role("button",name="Create 3D Equipment").click();page.get_by_role("button",name="Simulate",exact=True).click()
    t=page.get_by_text(title,exact=True);expect(t).to_be_visible(timeout=60000);t.click()
    if case=="spool":
        page.get_by_label("Quadratic cell arrangement").select_option("mixed")
        fields=[("Circumferential divisions",16),("Axial divisions",8),("Radial layers",1)]
    elif case=="shoe":
        fields=[("Shoe local size (mm)",4),("Shoe coarse size (mm)",25),("Carrier wall layers",2),("Pad layers",2),("Local gauge size (mm, blank=global)",2)]
    else:
        page.get_by_label("EX source action").select_option(case)
        fields=[("EX side divisions",6),("EX local size ratio",.12),("EX coarse size ratio",1.5),("EX wall layers",4),("EX pad layers",2),("EX tube layers",2)]
    for k,v in fields:page.get_by_label(k,exact=True).fill(str(v))

def parity(a,b,stride):
    assert len(a)==len(b) and len(a)%stride==0
    scale=max(math.hypot(*a[i:i+stride]) for i in range(0,len(a),stride))
    diff=max(math.dist(a[i:i+stride],b[i:i+stride]) for i in range(0,len(a),stride))
    return diff/max(scale,1e-30)*100

def signed_component_checks(a,b):
    """Never report fictitious zero percent for a zero-scale signed component.
    For near-zero channels the absolute tolerance is 0.01 Pa or 1e-10 of the
    dominant native tensor, whichever is larger (roundoff, not a design limit)."""
    assert len(a)==len(b) and len(a)%6==0 and a and all(map(math.isfinite,a)) and all(map(math.isfinite,b))
    scale=max(map(abs,a));floor=max(.01,scale*1e-10);rows=[]
    for k in range(6):
        av=a[k::6];bv=b[k::6];amp=max(map(abs,av));absolute=max(abs(x-y) for x,y in zip(av,bv))
        rel=absolute/amp*100 if amp>scale*1e-10 and amp>0 else None
        rows.append(dict(native_max_pa=amp,max_abs_difference_pa=absolute,relative_pct=rel,absolute_tolerance_pa=floor if rel is None else None,within=absolute<=floor if rel is None else rel<=1))
    return rows

def component_falsifier():
    a=[100e6,0.,0.,0.,0.,0.];b=a.copy();b[4]=.5e6
    assert parity(a,b,6)<=1 and not signed_component_checks(a,b)[4]["within"]
    assert signed_component_checks(a,a)[4]["relative_pct"] is None
    return {"inserted_pa":.5e6,"global_percent":parity(a,b,6),"zero_channel":signed_component_checks(a,b)[4]}

def spool_equilibrium(p):
    r=p["result"];m=p["exported"]["receipt"]["mesh"];load=p["exported"]["receipt"]["load"];xyz=m["coordinates"];cx,_,cz=m["request"]["center"];fixed=set(r["fixedDofs"])
    support=sorted({n for f in m["faces"]["start"] for n in f["nodes"]})
    assert support and all(3*i+k in fixed for i in support for k in range(3))
    a=r["appliedForces"];internal=r["internalForces"]
    reaction={i:[internal[3*i+k]-a[3*i+k] for k in range(3)] for i in support}
    def wrench(force):
        F=[sum(v[k] for v in force.values()) for k in range(3)]
        M=sum((xyz[i][2]-cz)*v[0]-(xyz[i][0]-cx)*v[2] for i,v in force.items())
        return F,M
    A,AM=wrench({i:a[3*i:3*i+3] for i in range(len(xyz))});R,RM=wrench(reaction);target=load["torqueNm"]
    assert math.hypot(*A)<.01 and math.hypot(*R)<.01 and abs(AM-target)<.01 and abs(RM+target)<.01
    return {"applied_force_N":A,"support_reaction_N":R,"applied_moment_Nm":AM,"support_reaction_moment_Nm":RM,"target_Nm":target,"support_nodes":len(support)},reaction

def inspect_spool_reaction_ui(page,p):
    eq,rs=spool_equilibrium(p)
    n=max(rs,key=lambda i:math.hypot(*rs[i]));page.get_by_label("Quadratic physical node").fill(str(n))
    text=page.get_by_text("Fixed reaction N:",exact=False).inner_text().split("Fixed reaction N:")[-1].strip()
    values=[float(v.strip()) for v in text.split(",")]
    assert len(values)==3 and all(abs(a-b)<=max(1e-8,abs(a)*1e-4) for a,b in zip(rs[n],values)),(n,rs[n],text)
    free=next(i for i in range(len(p["exported"]["receipt"]["mesh"]["coordinates"])) if i not in rs)
    page.get_by_label("Quadratic physical node").fill(str(free));text=page.get_by_text("Fixed reaction N:",exact=False).inner_text()
    assert text.count("not fixed")==3,text
    label=page.get_by_label("Quadratic quantity Clamp reaction torque",exact=True);expect(label).to_be_visible()
    visible=float(label.inner_text().split(": ",1)[1].split()[0]);assert abs(visible-eq["support_reaction_moment_Nm"])<.01
    return eq

def metrics(p,case):
    r=p["result"];m=p["exported"]["receipt"]["mesh"];load=p["exported"]["receipt"]["load"];u=r["displacements"]
    if case=="spool":
        q=m["request"];center=q["center"];b=q["outerM"];L=q["lengthM"]
        end=[(u[3*i]*(v[2]-center[2])-u[3*i+2]*(v[0]-center[0]))/b**2 for i,v in enumerate(m["coordinates"]) if abs(v[1]-center[1]-L/2)<1e-9 and abs(math.hypot(v[0]-center[0],v[2]-center[2])-b)<1e-9]
        return {"twist":(sum(end)/len(end),load["expectedTwistRad"])}
    o={}
    if case in SRC:
        k=flexibility(m["request"],load["material"]["youngsModulusPa"],load["material"]["poissonsRatio"],case,u[3*load["rotationReference"]:3*load["rotationReference"]+3]);o["k"]=(k,SRC[case]["k"])
        if case=="MT":return o
    source={"outer":-.8507831762031859} if case=="shoe" else {"outer":.10970981426358344,"inner":-.04554609491172773} if case=="FA" else SRC[case]
    element_index={v-1:i for i,v in enumerate(r["elementIds"])};samples=defaultdict(list)
    for q in m["gauges"]:
        if case in ("ML","MC") and q["location"]!=("A" if case=="ML" else "D"):continue
        vals=[]
        for i in q["touchingCells"]:
            slot=element_index[i];node=m["cells"][i]["nodes"].index(q["node"]);assert node<8;xyz=CORNERS[node];tensor=[0.]*6
            for j in range(r["gaussOffsets"][slot],r["gaussOffsets"][slot+1]):
                g=r["gauss"][12*j:12*j+12];w=math.prod((1+xyz[k]*g[k]*3)/2 for k in range(3))
                for k in range(6):tensor[k]+=w*g[6+k]
            vals.append(tensor[0]/1e6 if case=="ML" else hoop(tensor,q["angleRad"]))
        samples[q.get("surface","outer")].append(sum(vals)/len(vals))
    for s,v in samples.items():assert len(v)==2;o[s]=(1.67*v[0]-.67*v[1],source[s])
    return o

def native_compare(p,folder,root,cache,case):
    r=p["result"];deck=p["exported"]["deck"];digest=hashlib.sha256(deck.encode()).hexdigest();assert digest==r["deckSha256"]
    if digest not in cache:
        d=folder/"solved.inp";d.write_text(deck);env=dict(os.environ,G3D_QUADRATIC_INP=str(d))
        proc=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=900);(folder/"native.log").write_text(proc.stdout);assert proc.returncode==0,proc.stdout[-4000:]
        rows=list(csv.DictReader(d.with_suffix(".native.csv").open()));g=list(csv.DictReader(d.with_suffix(".gauss.csv").open()));meta={k:float(v) for k,v in (x.split("=") for x in d.with_suffix(".native-metadata.txt").read_text().splitlines())}
        cache[digest]=(rows,g,meta)
    rows,g,meta=cache[digest]
    disp=[float(q[k]) for q in rows for k in ("ux","uy","uz")];forces=[float(q[k]) for q in rows for k in ("fx","fy","fz")];tensor=[float(q[k]) for q in g for k in ("sxx","syy","szz","sxy","syz","szx")]
    rt=[r["gauss"][i+j] for i in range(0,len(r["gauss"]),12) for j in range(6,12)]
    # Independently compare every signed component as well as global vector norm.
    summary={"displacement_pct":parity(disp,r["displacements"],3),"internal_force_pct":parity(forces,r["internalForces"],3),"signed_tensor_pct":parity(tensor,rt,6),"component_pct":[q["relative_pct"] for q in signed_component_checks(tensor,rt)],"component_checks":signed_component_checks(tensor,rt),"volume_pct":abs(r["summary"]["volume_m3"]/meta["volume_m3"]-1)*100,"residual":r["summary"]["residual"],"runtime":r["runtime"],"threads":r["summary"]["threads"],"wasmSha256":r["wasmSha256"],"deckSha256":digest,"solve_ms":r["solveTimeMs"],"linear_memory_bytes":r.get("linearMemoryBytes"),"memory_limit_bytes":r.get("memoryLimitBytes"),"nodes":r["summary"]["nodes"],"elements":r["summary"]["elements"]}
    summary["physical"]= {k:{"wasm":a,"reference":b,"error_pct":abs(a/b-1)*100} for k,(a,b) in metrics(p,case).items()}
    print(case,summary,flush=True);(folder/"parity.json").write_text(json.dumps(summary,indent=2))
    assert max(summary[k] for k in ("displacement_pct","internal_force_pct","signed_tensor_pct","volume_pct"))<=1 and all(q["within"] for q in summary["component_checks"]) and summary["residual"]<=1e-7
    assert all(v["error_pct"]<=5 for v in summary["physical"].values()),summary
    return summary

def run(browser,url,case,modes,folder,root,cache,isolated,cancel=False):
    folder.mkdir(parents=True,exist_ok=True);ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True,service_workers="block");page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)));results=[]
    try:
        page.goto(url,wait_until="domcontentloaded",timeout=90000);expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);assert page.evaluate("crossOriginIsolated")==isolated;page.screenshot(path=str(folder/"blank.png"));author(page,case)
        page.screenshot(path=str(folder/"model.png"))
        for mode in modes:
            d=folder/mode;d.mkdir(exist_ok=True);page.get_by_label("Quadratic browser runtime").select_option(mode);page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Quadratic WASM solve complete",exact=True)).to_be_visible(timeout=240000);expect(page.get_by_label("Quadratic physical mesh result overlay")).to_be_visible()
            with page.expect_download(timeout=60000) as f:page.get_by_role("button",name="Save quadratic result receipt").click()
            receipt=d/"result.json";f.value.save_as(str(receipt));p=json.loads(receipt.read_text())["payload"];assert p["result"]["runtime"]==("mt" if mode=="mt" or mode=="auto" and isolated else "st")
            page.get_by_label("Quadratic overlay field").select_option("syz");page.get_by_label("Quadratic deformation factor").fill("10");page.screenshot(path=str(d/"overlay.png"))
            results.append(native_compare(p,d,root,cache,case))
            if case=="spool":
                results[-1]["spool_equilibrium"]=inspect_spool_reaction_ui(page,p);(d/"parity.json").write_text(json.dumps(results[-1],indent=2))
            # Verify visible source-linked values, not only downloaded numerical arrays.
            for key,(value,_ref) in metrics(p,case).items():
                label="Signed end twist" if key=="twist" else "Source-definition flexibility k" if key=="k" else key+" signed hot spot"
                q=page.get_by_label("Quadratic quantity "+label,exact=True);expect(q).to_be_visible()
                visible=float(q.inner_text().split(": ",1)[1].split()[0]);assert abs(visible-value)<=max(1e-12,abs(value)*1e-5),(label,visible,value)
            page.get_by_role("button",name="Expand quadratic overlay").click();expect(page.get_by_role("button",name="Close expanded quadratic overlay")).to_be_visible();page.screenshot(path=str(d/"expanded.png"));page.get_by_role("button",name="Close expanded quadratic overlay").click()
            # Verify receipt reopen via the actual file input, even if it is historical.
            page.get_by_label("Reopen quadratic result").set_input_files(str(receipt));expect(page.get_by_text("Historical quadratic receipt reopened; not applied to current model.",exact=True)).to_be_visible(timeout=60000)
        if not isolated:
            page.get_by_label("Quadratic browser runtime").select_option("mt");page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Multi-thread runtime requires COOP/COEP",exact=False)).to_be_visible(timeout=90000)
        if cancel:
            invalid=json.loads(receipt.read_text());invalid["payload"]["result"]["displacements"][0]+=1
            corrupted=folder/"tampered.json";corrupted.write_text(json.dumps(invalid))
            page.get_by_label("Reopen quadratic result").set_input_files(str(corrupted));expect(page.get_by_text("Result receipt SHA-256 mismatch",exact=False)).to_be_visible(timeout=60000)
            page.get_by_label("Circumferential divisions").fill("24");page.get_by_label("Axial divisions").fill("12");page.get_by_label("Radial layers").fill("2")
            expect(page.get_by_role("button",name="Save quadratic result receipt")).to_have_count(0)
            page.get_by_label("Quadratic browser runtime").select_option("st");page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Solving physical quadratic system",exact=False)).to_be_visible(timeout=150000);expect(page.get_by_role("button",name="Cancel quadratic solve")).to_be_visible();page.get_by_role("button",name="Cancel quadratic solve").click()
            expect(page.get_by_text("Quadratic solve cancelled.",exact=False)).to_be_visible(timeout=60000);expect(page.get_by_role("button",name="Save quadratic result receipt")).to_have_count(0);page.screenshot(path=str(folder/"cancel.png"))
            # MT pool is initialized before this stage. Terminate it and prove
            # a subsequent same-tab run succeeds, with the opposite signed action.
            expect(page.get_by_role("button",name="Solve quadratic in browser")).to_be_enabled(timeout=60000)
            page.get_by_label("Quadratic browser runtime").select_option("mt")
            page.get_by_role("button",name="Solve quadratic in browser").click()
            stage=page.get_by_text(re.compile(r"Solving physical quadratic system · [2-9] thread"))
            expect(stage).to_be_visible(timeout=150000);observed=stage.inner_text()
            page.get_by_role("button",name="Cancel quadratic solve").click()
            expect(page.get_by_text("Quadratic solve cancelled.",exact=False)).to_be_visible(timeout=60000)
            expect(page.get_by_role("button",name="Save quadratic result receipt")).to_have_count(0)
            expect(page.get_by_label("Quadratic physical mesh result overlay")).to_have_count(0)
            expect(page.get_by_role("button",name="Solve quadratic in browser")).to_be_enabled(timeout=60000)
            page.screenshot(path=str(folder/"mt-cancel.png"))
            for k,v in [("Circumferential divisions",16),("Axial divisions",8),("Radial layers",1),("Signed torque (Nm)",-1000)]:page.get_by_label(k,exact=True).fill(str(v))
            page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Quadratic WASM solve complete",exact=True)).to_be_visible(timeout=240000)
            d=folder/"mt-negative-retry";d.mkdir(exist_ok=True)
            with page.expect_download(timeout=60000) as f:page.get_by_role("button",name="Save quadratic result receipt").click()
            negative=d/"result.json";f.value.save_as(str(negative));p=json.loads(negative.read_text())["payload"]
            result=native_compare(p,d,root,cache,case);eq=inspect_spool_reaction_ui(page,p)
            assert p["result"]["runtime"]=="mt" and p["result"]["summary"]["threads"]>=2 and abs(eq["target_Nm"]+1000)<1e-6
            positive=next(x for x in results if x["runtime"]=="mt")["physical"]["twist"]["wasm"];neg=result["physical"]["twist"]["wasm"]
            assert positive>0 and neg<0 and abs(neg+positive)<=abs(positive)*1e-6
            result.update(spool_equilibrium=eq,mt_cancel_stage=observed,positive_twist_rad=positive,negative_twist_rad=neg)
            (d/"parity.json").write_text(json.dumps(result,indent=2));results.append(result);page.screenshot(path=str(d/"negative-retry.png"))
        assert not errors,errors
    except Exception:
        page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());(folder/"pageerrors.json").write_text(json.dumps(errors));raise
    finally:ctx.close()
    return results

def main():
    ap=argparse.ArgumentParser();ap.add_argument("--dist",type=pathlib.Path,required=True);ap.add_argument("--out",type=pathlib.Path,required=True);ap.add_argument("--group",choices=["spool","shoe","FA","ML","MC","MT"],required=True);a=ap.parse_args();root=pathlib.Path.cwd();out=a.out.resolve();out.mkdir(parents=True,exist_ok=True);(out/"component-falsifier.json").write_text(json.dumps(component_falsifier(),indent=2))
    class Plain(http.server.SimpleHTTPRequestHandler):
        def log_message(self,*a):pass
    import shutil
    # Real subpath root without redirects/rewrites masking relative asset bugs.
    host=out/"host";host.mkdir(exist_ok=True);(host/"tool").symlink_to(a.dist.resolve(),target_is_directory=True)
    cache={};results=[]
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        profiles=[(True,False),(False,False),(True,True),(False,True)] if a.group=="spool" else [(True,False)]
        for iso,sub in profiles:
            srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler if iso else Plain,directory=str(host if sub else a.dist.resolve())));threading.Thread(target=srv.serve_forever,daemon=True).start()
            url=f"http://127.0.0.1:{srv.server_port}/"+("tool/" if sub else "")
            label=("isolated" if iso else "plain")+("-subpath" if sub else "-root")
            try:results.append(dict(profile=label,results=run(b,url,a.group,["st","mt"] if iso and not sub else ["auto"],out/label,root,cache,iso,cancel=a.group=="spool" and iso and not sub)))
            finally:srv.shutdown()
        b.close()
    (out/"summary.json").write_text(json.dumps({"group":a.group,"profiles":results},indent=2))
if __name__=="__main__":main()
