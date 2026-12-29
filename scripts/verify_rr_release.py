"""Paired from-blank UI evidence for exact release artifact, never change default."""
import argparse, functools, http.server, pathlib, json, hashlib, threading, math
from playwright.sync_api import sync_playwright
from verify_nx_browser import Handler,run_case
from urllib.parse import urlsplit

class ScopedHandler(Handler):
    """Serve the same sealed bytes at independent test paths on one origin."""
    def translate_path(self,path):
        for prefix in ("/rr-scope-a/","/rr-scope-b/"):
            if path.startswith(prefix):
                path="/"+path[len(prefix):]
                break
        return super().translate_path(path)
    def do_GET(self):
        if urlsplit(self.path).path=="/rr-seed.html":
            self.send_response(200)
            self.send_header("Content-Type","text/html")
            self.end_headers()
            self.wfile.write(b"<html><title>Disposable cache test</title></html>")
        else:
            super().do_GET()

def verify_cache_scope(browser,url,out):
    ctx=browser.new_context(service_workers="allow")
    page=ctx.new_page(); logs=[]
    page.on("console",lambda msg:logs.append({"type":msg.type,"text":msg.text}))
    page.on("pageerror",lambda err:logs.append({"type":"pageerror","text":str(err)}))
    try:
        page.goto(url+"rr-seed.html")
        seeded=page.evaluate("""async (base)=>{
          const prefix=u=>"g3d-studio:"+encodeURIComponent(u)+":";
          const a=prefix(base+"rr-scope-a/"), b=prefix(base+"rr-scope-b/");
          const other="unrelated-rr-test", oldA=a+"old", oldB=b+"old";
          for(const name of [other,oldA,oldB]){
            const cache=await caches.open(name);
            await cache.put(base+"rr-seed.html",new Response(name));
          }
          return {a,b,other,oldA,oldB};
        }""",url)
        page.goto(url+"rr-scope-a/")
        page.wait_for_function("navigator.serviceWorker.controller !== null",timeout=30000)
        keys=page.evaluate("caches.keys()")
        assert seeded["other"] in keys and seeded["oldB"] in keys and seeded["oldA"] not in keys,keys
        activeA=next(k for k in keys if k.startswith(seeded["a"]))
        # Inject a stale *test-only* manifest in the same isolated browser cache.
        page.evaluate("""async (name)=>{
          const cache=await caches.open(name);
          await cache.put(new URL("quadratic-runtime/manifest.json",location.href),new Response('{"sourceCommit":"stale-test"}'));
        }""",activeA)
        ctx.set_offline(True)
        refused=page.evaluate("""async ()=>{
          try {await fetch("./quadratic-runtime/manifest.json",{cache:"no-store"});return false;}
          catch{return true;}
        }""")
        assert refused,"offline stale runtime manifest was served"
        ctx.set_offline(False)
        page.goto(url+"rr-scope-b/")
        page.wait_for_function("navigator.serviceWorker.controller !== null",timeout=30000)
        keys2=page.evaluate("caches.keys()")
        assert seeded["other"] in keys2 and activeA in keys2 and seeded["oldB"] not in keys2,keys2
        retained=page.evaluate("""async ([name,url])=>{
          const cache=await caches.open(name);
          const response=await cache.match(url+"rr-seed.html");
          return response?await response.text():null;
        }""",[seeded["other"],url])
        assert retained==seeded["other"]
        result={"scope_a_after":keys,"scope_b_after":keys2,"offline_stale_manifest_refused":refused,"unrelated_cache_retained":retained==seeded["other"],"passed":True}
        (out/"actual-cache-scope.json").write_text(json.dumps(result,indent=2))
    except Exception as exc:
        try: registrations=page.evaluate("async()=> (await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,active:r.active?.state,installing:r.installing?.state}))")
        except Exception: registrations=[]
        (out/"actual-cache-scope.json").write_text(json.dumps({"passed":False,"error":str(exc),"logs":logs,"registrations":registrations,"url":page.url},indent=2))
        raise
    finally:
        ctx.close()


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
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(ScopedHandler,directory=str(dist)))
    threading.Thread(target=server.serve_forever,daemon=True).start();url=f"http://127.0.0.1:{server.server_port}/"
    rows=[]
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True,args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        try: verify_cache_scope(b,url,out);cache_passed=True
        except Exception as ex: print("Scope browser test held:",ex);cache_passed=False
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
        elastic=run_case(b,url,"box_pressure",out/"elastic-reference",a.ccx,True,"mat_epri_ref")
        (out/"elastic-reference-summary.json").write_text(json.dumps({"status":elastic["status"],"strength_hold":elastic.get("elastic_strength_hold_verified",False),"page_errors":elastic["page_errors"]},indent=2))
        assert elastic["status"]=="WITHIN" and elastic.get("elastic_strength_hold_verified") and not elastic["page_errors"],elastic.get("error")
        b.close()
    assert cache_passed and all(r.get("passed") for r in rows),rows
if __name__=="__main__":main()
