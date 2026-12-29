"""Paired from-blank UI evidence for exact release artifact, never change default."""
import argparse, functools, http.server, pathlib, json, hashlib, threading, math
from playwright.sync_api import sync_playwright
from verify_nx_browser import Handler,run_case

def main():
    p=argparse.ArgumentParser();p.add_argument("--dist",required=True);p.add_argument("--out",required=True);p.add_argument("--ccx",required=True)
    a=p.parse_args();dist=pathlib.Path(a.dist).resolve();out=pathlib.Path(a.out).resolve();out.mkdir(parents=True,exist_ok=True)
    receipt=json.loads((dist/"release-receipt.json").read_text());manifest=json.loads((dist/"quadratic-runtime/manifest.json").read_text())
    assert receipt["sourceCommit"]==manifest["sourceCommit"] and receipt["sourceTree"]==manifest["sourceTree"]
    assert set(receipt["files"])=={str(x.relative_to(dist)).replace("\\","/") for x in dist.rglob("*") if x.is_file() and x.name!="release-receipt.json"}
    for name,v in receipt["files"].items():
        b=(dist/name).read_bytes();assert len(b)==v["bytes"] and hashlib.sha256(b).hexdigest()==v["sha256"],name
    legacy="6a5a1bc60c81e85d37342adacec370aeaa2bbf723844e6bfdbe7d37381259bce"
    fresh=manifest["variants"]["st"]["sha256"];assert fresh!=legacy
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(dist)))
    threading.Thread(target=server.serve_forever,daemon=True).start();url=f"http://127.0.0.1:{server.server_port}/"
    rows=[]
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True,args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        for case in ("box_pressure","closed_pipe","branch_wrench"):
            old=run_case(b,url,case,out/"legacy"/case,a.ccx,True)
            new=run_case(b,url+"?kernel=current-source",case,out/"candidate"/case,a.ccx,True)
            row={"case":case,"legacy":old["status"],"candidate":new["status"]}
            if old["status"]=="WITHIN" and new["status"]=="WITHIN":
                o=old["receipt"];n=new["receipt"]
                row["legacy_hash"]=o["receipt"]["wasmSha256"];row["current_hash"]=n["receipt"]["wasmSha256"]
                row["displacement_error_pct"]=100*abs(o["solverSummary"]["maxDisplacementM"]-n["solverSummary"]["maxDisplacementM"])/abs(o["solverSummary"]["maxDisplacementM"])
                row["stress_error_pct"]=100*abs(o["solverSummary"]["maxVonMisesPa"]-n["solverSummary"]["maxVonMisesPa"])/max(abs(o["solverSummary"]["maxVonMisesPa"]),1)
                row["no_page_errors"]=not(old["page_errors"] or new["page_errors"])
                row["report_identity"]=old.get("report_identity_verified") and new.get("report_identity_verified")
                row["support_ownership"]=n["solverEquilibrium"].get("supportReactions")
                support=row["support_ownership"] or {}
                eq=n["solverEquilibrium"]
                sums={key:[sum(r[key][i] for r in support.get("rows",[])) for i in range(3)] for key in ("force_n","moment_origin_nm")}
                row["ownership_balance"]=support.get("status")=="attributed" and bool(support.get("rows")) and all(math.dist(sums[k],eq[q])<=max(1e-6,1e-8*math.hypot(*eq[q])) for k,q in (("force_n","totalReactionForceN"),("moment_origin_nm","totalReactionMomentNm")))
                row["passed"]=row["legacy_hash"]==legacy and row["current_hash"]==fresh and row["displacement_error_pct"]<=2 and row["stress_error_pct"]<=5 and row["no_page_errors"] and row["report_identity"] and row["ownership_balance"]
            rows.append(row);(out/"paired-results.json").write_text(json.dumps(rows,indent=2))
        b.close()
    assert all(r.get("passed") for r in rows),rows
if __name__=="__main__":main()
