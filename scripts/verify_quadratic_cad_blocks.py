"""Actual blank UI topology qualification. Complex source geometry is a
partition-required result, not a benchmark pass or silently generated Tet10."""
import argparse,functools,http.server,json,pathlib,re,threading
from playwright.sync_api import sync_playwright,expect
from verify_nx_browser import Handler

def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);a=p.parse_args();out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(a.dist.resolve())));threading.Thread(target=server.serve_forever,daemon=True).start()
    summary=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,args=["--no-sandbox","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        for name in ["box","shoe-padded-E","wrapped-trunnion-EX"]:
            ctx=browser.new_context(viewport={"width":1600,"height":1000},accept_downloads=True);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
            folder=out/name;folder.mkdir(exist_ok=True)
            page.goto(f"http://127.0.0.1:{server.server_port}/",wait_until="domcontentloaded",timeout=90000)
            expect(page.get_by_label("Add raw shape")).to_be_visible(timeout=60000);page.screenshot(path=str(folder/"blank.png"))
            if name=="box":page.get_by_label("Add raw shape").select_option("box")
            else:
                page.get_by_role("button",name="+ PV / Piping",exact=True).click()
                page.get_by_role("button",name="Pipe Shoe (Web + Gussets)" if name=="shoe-padded-E" else "Nozzle / Trunnion / Lug on Shell").click()
                def enter(label,value):page.get_by_label(label,exact=True).fill(str(value))
                if name=="shoe-padded-E":
                    for k,v in [("Inside Dia (mm)",254.51),("Wall Thick t (mm)",9.27),("Run / Shell L (mm)",950),("Web length (mm)",300),("Web thickness (mm)",10),("Gusset span (mm)",120),("Gusset thickness (mm)",10),("Gusset center spacing (mm)",300),("Shoe height from carrier OD (mm)",200),("Pad length (mm)",400),("Pad arc width (mm)",300),("Pad thickness (mm)",9.27),("Weld leg (source station metadata) (mm)",6)]:enter(k,v)
                else:
                    page.get_by_label("Attachment Type",exact=True).select_option("trunnion");page.get_by_label("Trunnion construction",exact=True).select_option("HOLLOW")
                    for k,v in [("Inside Dia (mm)",173.1),("Wall Thick t (mm)",27.8),("Run / Shell L (mm)",1460),("Station x (mm)",730),("Angle (° around X)",0),("Att. OD (mm)",168.275),("Att. Wall (mm)",10.97),("Attachment projection H (mm)",300),("Unrolled pad extension (mm, 0=off)",88),("Pad t (mm)",13),("Pad CAD sections",32)]:enter(k,v)
                page.get_by_label("ASME / Pipe Material",exact=True).select_option("mat_sa516_70");page.screenshot(path=str(folder/"authored-parameters.png"));page.get_by_role("button",name="Create 3D Equipment").click()
            page.get_by_role("button",name="Simulate",exact=True).click();title=page.get_by_text("Structured quadratic CAD preflight",exact=True);expect(title).to_be_visible(timeout=60000);title.click()
            page.get_by_label("CAD block divisions").fill("2");page.get_by_role("button",name="Check structured CAD blocks").click()
            try:expect(page.get_by_role("button",name="Download CAD topology receipt")).to_be_visible(timeout=90000)
            except Exception:
                page.screenshot(path=str(folder/"failure.png"));(folder/"visible.txt").write_text(page.locator("body").inner_text());raise
            with page.expect_download() as dw:page.get_by_role("button",name="Download CAD topology receipt").click()
            f=folder/"quadratic-cad-topology.json";dw.value.save_as(str(f));page.screenshot(path=str(folder/"topology.png"));r=json.loads(f.read_text())
            assert r["brepSha256"] and len(r["blocks"])>0 and len(r["cadFaces"])>0 and not errors
            if name=="box":
                assert r["status"]=="mesh_only" and len(r["mesh"]["cells"])==8 and len(r["mesh"]["boundaryByCadFace"])==6,r["reason"]
            else:
                assert r["status"]=="partition_required" and "mesh" not in r,r["reason"]
            summary.append(dict(case=name,status=r["status"],blocks=r["blocks"],cadFaces=len(r["cadFaces"]),brepSha256=r["brepSha256"],meshCells=len(r.get("mesh",{}).get("cells",[]))))
            ctx.close()
        browser.close()
    (out/"summary.json").write_text(json.dumps(summary,indent=2));server.shutdown()
if __name__=="__main__":main()
