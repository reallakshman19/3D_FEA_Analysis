"""Blank UI authoring -> actual CAD mesh export -> same bytes native + CalculiX.
The dedicated external benchmark does not certify browser solver parity."""
import argparse,csv,functools,http.server,json,math,os,pathlib,re,subprocess,threading
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler,deck_signed_wrench

def frd_displacements(path):
    active=False;out={}
    for line in path.read_text(errors="replace").splitlines():
        if line.startswith(" -4"):active="DISP" in line
        elif line.startswith(" -3"):active=False
        elif active and line.startswith(" -1"):
            values=re.findall(r"[-+]?\d+\.\d+[Ee][-+]?\d+",line[13:])
            if len(values)>=3:out[int(line[3:13])]=list(map(float,values[:3]))
    assert out,"CCX displacement records absent"
    return out

def compare(folder,receipt,ccx,root):
    deck=folder/"quadratic-spool.inp"
    signed=deck_signed_wrench(deck)
    assert math.hypot(*signed["forceN"])<1e-6 and abs(signed["momentNm"][1]-1000)<1e-6
    assert math.hypot(signed["momentNm"][0],signed["momentNm"][2])<1e-6
    env=dict(os.environ,G3D_QUADRATIC_INP=str(deck))
    native=subprocess.run(["cargo","test","--release","--locked","quadratic_cad_replay","--","--ignored","--nocapture"],cwd=root/"crates/fea-kernel-rs",env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=900)
    (folder/"native.log").write_text(native.stdout);assert native.returncode==0,native.stdout[-4000:]
    cp=subprocess.run([ccx,"-i","quadratic-spool"],cwd=folder,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=300)
    (folder/"ccx.log").write_text(cp.stdout);assert cp.returncode==0 and "Job finished" in cp.stdout,cp.stdout[-2000:]
    cc=frd_displacements(folder/"quadratic-spool.frd");rows=list(csv.DictReader(deck.with_suffix(".native.csv").open()))
    assert len(cc)==len(rows),(len(cc),len(rows))
    cfg=receipt["mesh"]["request"];center=cfg["center"];L=cfg["lengthM"];a=cfg["innerM"];b=cfg["outerM"]
    E=receipt["load"]["material"]["youngsModulusPa"];nu=receipt["load"]["material"]["poissonsRatio"]
    exact=1000*L/((E/(2*(1+nu)))*(math.pi/2)*(b**4-a**4))
    end=[];node_err=0.;max_u=0.;react=[0.,0.,0.];react_m=0.
    for row in rows:
        i=int(row["node"]);x,y,z=[float(row[k])-center[j] for j,k in enumerate(("x","y","z"))];u=[float(row[k]) for k in ("ux","uy","uz")];f=[float(row[k]) for k in ("fx","fy","fz")]
        max_u=max(max_u,math.hypot(*u));node_err=max(node_err,math.dist(u,cc[i]))
        if abs(y+L/2)<1e-9:
            react=[j+k for j,k in zip(react,f)];react_m+=z*f[0]-x*f[2]
        if abs(y-L/2)<1e-9 and abs(math.hypot(x,z)-b)<1e-9:
            end.append(((z*u[0]-x*u[2])/b**2,(z*cc[i][0]-x*cc[i][2])/b**2))
    assert end
    native_twist=sum(a for a,b in end)/len(end);ccx_twist=sum(b for a,b in end)/len(end)
    meta={k:float(v) for k,v in (x.split("=") for x in deck.with_suffix(".native-metadata.txt").read_text().splitlines())}
    J=math.pi/2*(b**4-a**4)
    stress=[]
    for q in csv.DictReader(deck.with_suffix(".gauss.csv").open()):
        x,y,z=[float(q[k])-center[j] for j,k in enumerate(("x","y","z"))]
        if abs(y)<=.25*L:
            # Signed midspan surface-independent Gauss station; no raw peak extrapolation.
            stress.append(math.hypot(float(q["sxy"])-1000*z/J,float(q["syz"])+1000*x/J)/(1000*b/J)*100)
    assert stress and all(math.isfinite(x) for x in stress)
    result=dict(sampled_volume_m3=meta["volume_m3"],volume_error_pct=abs(meta["volume_m3"]/receipt["mesh"]["cad"]["volumeM3"]-1)*100,min_sampled_jacobian=meta["min_sampled_jacobian"],native_equilibrium_residual=meta["residual"],midspan_gauss_shear_max_error_pct=max(stress),midspan_gauss_shear_rms_error_pct=math.sqrt(sum(x*x for x in stress)/len(stress)),exact_rad=exact,native_rad=native_twist,calculix_rad=ccx_twist,native_error_pct=abs(native_twist/exact-1)*100,calculix_error_pct=abs(ccx_twist/exact-1)*100,same_mesh_max_node_error_pct=node_err/max_u*100,reaction_force_N=react,reaction_torque_Nm=react_m,signed_deck=signed,elements=len(receipt["mesh"]["cells"]),nodes=len(rows))
    (folder/"comparison.json").write_text(json.dumps(result,indent=2))
    assert result["native_error_pct"]<=5 and result["calculix_error_pct"]<=5,result
    assert result["same_mesh_max_node_error_pct"]<=1,result
    assert abs(react_m+1000)<.01 and result["volume_error_pct"]<1 and meta["min_sampled_jacobian"]>0,result
    return result

def main():
    ap=argparse.ArgumentParser();ap.add_argument("--dist",type=pathlib.Path,required=True);ap.add_argument("--out",type=pathlib.Path,required=True);ap.add_argument("--ccx",default="/usr/bin/ccx");args=ap.parse_args()
    root=pathlib.Path.cwd();out=args.out.resolve();out.mkdir(parents=True,exist_ok=True)
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist.resolve())));threading.Thread(target=srv.serve_forever,daemon=True).start()
    results=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True)
        page=ctx.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
        page.goto(f"http://127.0.0.1:{srv.server_port}/",wait_until="domcontentloaded",timeout=90000)
        expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(out/"blank.png"))
        page.get_by_role("button",name="+ PV / Piping",exact=True).click()
        page.get_by_role("button",name="Pipe Spool (NPS / Sch)").click()
        for label,value in [("Inside Dia",160),("Wall Thick t",20),("Run / Shell L",1000)]:
            loc=page.get_by_label(re.compile(label));text=loc.locator("..").inner_text()
            if "(mm)" not in text:raise AssertionError("Expected mm authoring UI: "+text)
            loc.fill(str(value))
        page.get_by_label("ASME / Pipe Material").select_option("mat_sa516_70")
        page.get_by_role("button",name="Create 3D Equipment").click()
        page.get_by_role("button",name="Simulate",exact=True).click()
        title=page.get_by_text("Quadratic spool mesh · external torsion benchmark",exact=True);expect(title).to_be_visible(timeout=60000);title.click()
        for mode,n in [("hex20",16),("mixed",12),("mixed",16),("mixed",24)]:
            folder=out/f"{mode}-{n}";folder.mkdir(exist_ok=True)
            downloads=[]
            def handler(d):
                d.save_as(str(folder/d.suggested_filename));downloads.append(d.suggested_filename)
            page.on("download",handler)
            page.get_by_label("Quadratic cell arrangement").select_option(mode)
            page.get_by_label("Circumferential divisions").fill(str(n))
            page.get_by_label("Axial divisions").fill(str(n//2))
            page.get_by_label("Radial layers").fill("1" if n<=16 else "2")
            page.get_by_role("button",name="Generate quadratic benchmark deck").click()
            try:expect(page.get_by_text(re.compile(r"Exported \d+ Hex20R"))).to_be_visible(timeout=90000)
            except Exception:
                page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());raise
            page.wait_for_timeout(500)
            assert set(downloads)=={"quadratic-spool.inp","quadratic-spool.receipt.json"},downloads
            page.remove_listener("download",handler);page.screenshot(path=str(folder/"exported.png"))
            receipt=json.loads((folder/"quadratic-spool.receipt.json").read_text());m=receipt["mesh"]
            assert receipt["status"]=="mesh_and_external_deck_only" and receipt["meshSha256"] and m["cad"]["brepSha256"]
            assert abs(m["request"]["innerM"]-.08)<1e-8 and abs(m["request"]["outerM"]-.1)<1e-8 and abs(m["request"]["lengthM"]-1)<1e-8
            assert len(set(m["cad"]["faceTags"].values()))==4
            assert (m["topology"]["mixedInterfaces"]>0)==(mode=="mixed")
            results.append(dict(mode=mode,divisions=n,**compare(folder,receipt,args.ccx,root)))
        assert not errors,errors
        browser.close()
    mixed=[r for r in results if r["mode"]=="mixed"];mixed_changes=[abs(mixed[i]["native_rad"]/mixed[i-1]["native_rad"]-1)*100 for i in range(1,len(mixed))]
    (out/"summary.json").write_text(json.dumps({"rows":results,"mixed_twist_level_changes_pct":mixed_changes},indent=2));srv.shutdown()
    assert len(mixed)==3 and mixed_changes[-1]<=3,mixed_changes
if __name__=="__main__":main()
