"""Blank UI authoring, signed cut loads, exact input CCX/native/WASM comparisons.
No fixture injection or direct application state access. Optional --export-only
is a local UI preflight and explicitly not a solve qualification."""
import argparse,functools,http.server,json,math,os,pathlib,re,subprocess,threading,hashlib
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler,deck_signed_wrench
from verify_nx04_browser import frd_displacements
from verify_nx05_browser import parity,signed_component_checks
import csv

def author(page):
    for i,position,material in [(0,0,"mat_steel_a36"),(1,600,"mat_al_6061_t6")]:
        page.get_by_label("Add raw shape").select_option("box")
        expect(page.get_by_label("Size X",exact=True)).to_be_visible(timeout=30000)
        for k,v in [("Size X",600),("Size Y",400),("Size Z",300),("Pos X (mm)",position),("Pos Y (mm)",100),("Pos Z (mm)",-50)]:
            page.get_by_label(k,exact=True).fill(str(v))
        page.get_by_label("Body engineering material").select_option(material)
        if i==0:
            page.get_by_role("button",name="Simulate",exact=True).click()
            expect(page.get_by_text("Bonded beam cut · two solid bodies",exact=True)).to_have_count(0)
            page.get_by_role("button",name="Model",exact=True).click()
    page.get_by_role("button",name="Simulate",exact=True).click()
    page.get_by_text("Bonded beam cut · two solid bodies",exact=True).click()

def field(page,F,M,master="left",patch=False):
    page.get_by_label("Bond master").select_option(master)
    for label,value in [("Left transverse divisions",2 if master=="left" else 4),("Right transverse divisions",4 if master=="left" else 2)]:
        page.get_by_label(label,exact=True).fill(str(value))
    for label,values in [("Cut force (N)",F),("Cut moment (Nm)",M)]:
        for i,k in enumerate("XYZ"):page.get_by_label(label+" "+k,exact=True).fill(str(values[i]))
    page.get_by_label("Mathematical elastic patch",exact=False).set_checked(patch)

def close(actual,target,abs_tol=1e-5):
    assert len(actual)==len(target)
    for a,b in zip(actual,target):assert abs(a-b)<=max(abs_tol,abs(b)*1e-8),(actual,target)

def wrench(xyz,forces,ids,center):
    f=[0.]*3;m=[0.]*3
    for i in ids:
        a=[xyz[i][k]-center[k] for k in range(3)];b=forces[3*i:3*i+3]
        for k in range(3):
            f[k]+=b[k];m[k]+=a[(k+1)%3]*b[(k+2)%3]-a[(k+2)%3]*b[(k+1)%3]
    return f,m

def validate(p,F,M,patch,folder,ccx,root):
    r=p["result"];e=p["exported"];mesh=e["receipt"]["mesh"];q=mesh["request"];xyz=mesh["coordinates"];u=r["displacements"];cut=e["receipt"]["load"]["center"]
    d=folder/"solved.inp";d.write_text(e["deck"]);assert hashlib.sha256(d.read_bytes()).hexdigest()==r["deckSha256"]
    a=deck_signed_wrench(d,cut);close(a["forceN"],F);close(a["momentNm"],M)
    assert q["left"]["material"]["youngsModulusPa"]==200e9 and q["right"]["material"]["youngsModulusPa"]==68.9e9
    assert abs(q["right"]["center"][0]-.6)<1e-10 and q["left"]["size"]==[.6,.4,.3]
    support=sorted({i for face in mesh["faces"]["start"] for i in face["nodes"]})
    assert all(3*i+k in r["fixedDofs"] for i in support for k in range(3))
    rf,rm=wrench(xyz,r["internalForces"],support,cut);close(rf,[-x for x in F]);close(rm,[-x for x in M])
    right_nodes={n for cell in mesh["cells"][mesh["bodySplit"]:] for n in cell["nodes"]}
    interface=[n for n in right_nodes if abs(xyz[n][0]-.3)<1e-9]
    inf,inm=wrench(xyz,r["internalForces"],interface,cut);close(inf,[-x for x in F]);close(inm,[-x for x in M])
    jump=max(abs(u[3*t["slave"]+k]-sum(w["weight"]*u[3*w["node"]+k] for w in t["masters"])) for t in mesh["ties"] for k in range(3))
    assert jump<1e-11
    end=sorted({i for face in mesh["faces"]["end"] for i in face["nodes"]})
    # Independent native run of the actual browser deck.
    proc=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=dict(os.environ,G3D_QUADRATIC_INP=str(d)),stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=900)
    (folder/"native.log").write_text(proc.stdout);assert proc.returncode==0,proc.stdout[-4000:]
    native=list(csv.DictReader(d.with_suffix(".native.csv").open()));gauss=list(csv.DictReader(d.with_suffix(".gauss.csv").open()))
    disp=[float(x[k]) for x in native for k in ("ux","uy","uz")];internal=[float(x[k]) for x in native for k in ("fx","fy","fz")]
    tensor=[float(x[k]) for x in gauss for k in ("sxx","syy","szz","sxy","syz","szx")]
    actual_tensor=[r["gauss"][i+j] for i in range(0,len(r["gauss"]),12) for j in range(6,12)]
    diffs=[parity(disp,u,3),parity(internal,r["internalForces"],3),parity(tensor,actual_tensor,6)]
    assert max(diffs)<1 and all(x["within"] for x in signed_component_checks(tensor,actual_tensor))
    # Same mesh/constraints, independent CalculiX 2.21.
    proc=subprocess.run([ccx,"-i","solved"],cwd=folder,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=180)
    (folder/"ccx.log").write_text(proc.stdout);assert proc.returncode==0 and "Job finished" in proc.stdout,proc.stdout[-4000:]
    ref=frd_displacements(d.with_suffix(".frd"));refv=[v for i in end for v in ref[i+1]];av=[u[3*i+k] for i in end for k in range(3)]
    error=parity(refv,av,3);assert error<=5,(error,refv,av)
    result=dict(force=F,moment=M,clamp_force=rf,clamp_moment=rm,interface_force=inf,interface_moment=inm,jump_m=jump,native_pct=diffs,calculix_tip_vector_pct=error,deck_sha256=r["deckSha256"],runtime=r["runtime"],threads=r["summary"]["threads"],master=q["master"],nodes=len(xyz),cells=len(mesh["cells"]))
    if patch and F[0]!=0:
        expected=F[0]/(.4*.3)*(.6/200e9+.6/68.9e9)
        tip=sum(u[3*i] for i in end)/len(end)
        stress=F[0]/(.4*.3);stress_error=max(abs(r["gauss"][i+6]/stress-1)*100 for i in range(0,len(r["gauss"]),12))
        result.update(expected_tip_m=expected,tip_m=tip,analytic_tip_pct=abs(tip/expected-1)*100,analytic_stress_max_pct=stress_error)
        assert result["analytic_tip_pct"]<=.1 and stress_error<=.1,result
    elif patch:
        # Independent exact small-strain ν=0 piecewise-quadratic bending patch.
        # Coordinates measured from clamp and centroid; E changes at x=0.6 m.
        assert F==[0,0,0] and M[0]==0 and M[1]!=0 and M[2]!=0
        assert q["left"]["material"]["poissonsRatio"]==0 and q["right"]["material"]["poissonsRatio"]==0
        Iy=.4*.3**3/12;Iz=.3*.4**3/12;E1=200e9;E2=68.9e9
        expected=[]
        for x,y,z in xyz:
            s=x+.3;a=min(s,.6);b=max(0,s-.6)
            phi=a/E1+b/E2;integral=a*a/(2*E1)+a*b/E1+b*b/(2*E2)
            expected.extend([(z+.05)*M[1]/Iy*phi-(y-.1)*M[2]/Iz*phi,M[2]/Iz*integral,-M[1]/Iy*integral])
        expected_stress=[M[1]*(r["gauss"][i+5]+.05)/Iy-M[2]*(r["gauss"][i+4]-.1)/Iz for i in range(0,len(r["gauss"]),12)]
        smax=max(map(abs,expected_stress))
        stress_pct=max(abs(r["gauss"][i*12+6]-v) for i,v in enumerate(expected_stress))/smax*100
        offaxis_pct=max(abs(r["gauss"][i+j]) for i in range(0,len(r["gauss"]),12) for j in range(7,12))/smax*100
        disp_pct=parity(expected,u,3)
        result.update(bending_field_pct=disp_pct,bending_sxx_pct=stress_pct,bending_offaxis_pct=offaxis_pct,expected_end_uy_mm=expected[3*end[0]+1]*1000,expected_end_uz_mm=expected[3*end[0]+2]*1000,actual_end_uy_mm=u[3*end[0]+1]*1000,actual_end_uz_mm=u[3*end[0]+2]*1000)
        assert max(disp_pct,stress_pct,offaxis_pct)<=.1,result
    (folder/"comparison.json").write_text(json.dumps(result,indent=2));print(result,flush=True);return result

def main():
    ap=argparse.ArgumentParser();ap.add_argument("--dist",type=pathlib.Path,required=True);ap.add_argument("--out",type=pathlib.Path,required=True);ap.add_argument("--ccx",default="/usr/bin/ccx");ap.add_argument("--export-only",action="store_true");ap.add_argument("--chromium");o=ap.parse_args()
    root=pathlib.Path(__file__).resolve().parents[1];o.out=o.out.resolve();o.out.mkdir(parents=True,exist_ok=True)
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(o.dist.resolve())));threading.Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=o.chromium,args=["--no-sandbox"]);page=b.new_page(viewport={"width":1600,"height":1000},accept_downloads=True);errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{server.server_port}/",wait_until="domcontentloaded");expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(o.out/"blank.png"))
        try:
            author(page);page.screenshot(path=str(o.out/"model.png"))
            field(page,[1000,0,0],[0,0,0],patch=True)
            with page.expect_download(timeout=60000) as f:page.get_by_role("button",name="Export bonded CalculiX deck").click()
            f.value.save_as(str(o.out/"ui-export.inp"))
            if o.export_only:return
            cases=[("axial-patch-left",[1000,0,0],[0,0,0],"left",True),
                   ("axial-patch-right",[-1000,0,0],[0,0,0],"right",True),
                   ("bending-patch",[0,0,0],[0,-100,70],"left",True),
                   ("Fy",[0,500,0],[0,0,0],"left",False),("Fz",[0,0,-500],[0,0,0],"left",False),
                   ("Mx",[0,0,0],[100,0,0],"left",False),("My",[0,0,0],[0,-100,0],"left",False),("Mz",[0,0,0],[0,0,100],"left",False),
                   ("six-resultants",[1000,-300,200],[80,-130,70],"left",False)]
            results=[]
            for name,F,M,master,patch in cases:
                field(page,F,M,master,patch);page.get_by_label("Quadratic browser runtime").select_option("st")
                page.get_by_role("button",name="Solve quadratic in browser").click()
                expect(page.get_by_text("Quadratic WASM solve complete",exact=True)).to_be_visible(timeout=120000)
                folder=o.out/name;folder.mkdir(exist_ok=True)
                with page.expect_download(timeout=60000) as f:page.get_by_role("button",name="Save quadratic result receipt").click()
                f.value.save_as(str(folder/"result.json"));receipt=json.loads((folder/"result.json").read_text())["payload"]
                results.append(validate(receipt,F,M,patch,folder,o.ccx,root));page.screenshot(path=str(folder/"overlay.png"))
            # Runtime parity from exact same last deck, no synthetic worker injection.
            page.get_by_label("Quadratic browser runtime").select_option("mt");page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Quadratic WASM solve complete",exact=True)).to_be_visible(timeout=120000)
            folder=o.out/"six-mt";folder.mkdir(exist_ok=True)
            with page.expect_download(timeout=60000) as f:page.get_by_role("button",name="Save quadratic result receipt").click()
            f.value.save_as(str(folder/"result.json"));mt=json.loads((folder/"result.json").read_text())["payload"]
            st=json.loads((o.out/"six-resultants/result.json").read_text())["payload"]
            assert mt["result"]["deckSha256"]==st["result"]["deckSha256"] and mt["result"]["runtime"]=="mt"
            assert parity(st["result"]["displacements"],mt["result"]["displacements"],3)<1
            results.append(validate(mt,*cases[-1][1:3],False,folder,o.ccx,root))
            # Incompatible interface and gap via visible controls, no stale result.
            page.get_by_label("Right transverse divisions").fill("3");page.get_by_role("button",name="Solve quadratic in browser").click()
            expect(page.get_by_text("Bond refused: slave transverse divisions",exact=False)).to_be_visible(timeout=30000)
            page.get_by_role("button",name="Model",exact=True).click()
            page.get_by_label("Pos X (mm)",exact=True).fill("601")
            page.get_by_role("button",name="Simulate",exact=True).click()
            page.get_by_text("Bonded beam cut · two solid bodies",exact=True).click()
            page.get_by_role("button",name="Export bonded CalculiX deck").click()
            expect(page.get_by_text("Bond refused: two distinct boxes",exact=False)).to_be_visible(timeout=30000);page.screenshot(path=str(o.out/"gap-refused.png"))
            assert not errors,errors;(o.out/"summary.json").write_text(json.dumps(results,indent=2))
        finally:
            page.screenshot(path=str(o.out/"last.png"));(o.out/"page-errors.json").write_text(json.dumps(errors));b.close()
    server.shutdown()
if __name__=="__main__":main()
