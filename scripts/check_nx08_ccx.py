"""Independent CalculiX replay of actual UI exported solid mesh and loads.
Use unmodified deck, reconstruct signed rigid cap rotation from CCX FRD.
No source fitting or alteration to the browser result.
"""
import argparse, json, os, pathlib, re, subprocess, hashlib
import numpy as np
from verify_nx_browser import deck_signed_wrench
def read_deck(p):
    nodes={};cap=[];mode=""
    for ln in p.read_text().splitlines():
        if ln.startswith("**"):continue
        if ln.startswith("*"):
            mode=ln.upper()
            continue
        if not ln.strip():continue
        c=ln.split(",")
        if mode.startswith("*NODE,"):nodes[int(c[0])]=[float(x) for x in c[1:4]]
        if mode.startswith("*NSET,NSET=RIGID_RING_1"):cap.extend(int(x) for x in c if x.strip())
    assert len(cap)>3 and all(i in nodes for i in cap)
    return nodes,cap
def read_frd(p):
    out={};active=False
    for ln in p.read_text(errors="replace").splitlines():
        if ln.startswith(" -4"):
            active="DISP" in ln
            if active:out={}
        elif ln.startswith(" -3"):active=False
        elif active and ln.startswith(" -1"):
            a=re.findall(r"[-+]?\d+\.\d+[Ee][-+]?\d+",ln[13:])
            if len(a)>=3:out[int(ln[3:13])]=[float(x) for x in a[:3]]
    assert out
    return out
def fit(nodes,cap,disp,axis):
    p=np.asarray([nodes[i] for i in cap]);u=np.asarray([disp[i] for i in cap])
    c=p.mean(0);p-=c;u-=u.mean(0)
    # cross(theta, r) = -cross(r, theta); full vector least squares.
    A=np.array([[[0,z,-y],[-z,0,x],[y,-x,0]] for x,y,z in p]).reshape(-1,3)
    theta,_,rank,_=np.linalg.lstsq(A,u.reshape(-1),rcond=None)
    assert rank==3
    residual=np.max(np.linalg.norm((A@theta).reshape(-1,3)-u,axis=1))
    return float(theta@axis),float(residual),c.tolist()
def main():
    a=argparse.ArgumentParser();a.add_argument("--out",type=pathlib.Path,required=True);a.add_argument("--ccx",default="ccx");args=a.parse_args()
    root=args.out.resolve();rows=json.loads((root/"summary.json").read_text());results=[]
    for r in rows:
        if r["status"]!="SOLVED_DIAGNOSTIC":continue
        folder=root/r["level"];deck=folder/r["deck"];a=json.loads((folder/"branch.json").read_text());s=a["study"]["settings"];b=a["result"]
        q={"level":r["level"],"status":"NOT_RUN","deckSha256":hashlib.sha256(deck.read_bytes()).hexdigest()}
        try:
            if r["deckStatus"]=="geometry_only":raise ValueError("Geometry-only deck; independent solve held")
            nodes,cap=read_deck(deck);w=deck_signed_wrench(deck,origin=b["capNodeCentroidM"])
            assert np.linalg.norm(w["forceN"])<1e-4 and np.linalg.norm(np.array(w["momentNm"])-np.array(s["rotationAxis"])*s["momentNm"])<1e-4
            env=dict(os.environ,OMP_NUM_THREADS="1")
            proc=subprocess.run([args.ccx,"-i",deck.stem],cwd=folder,env=env,text=True,capture_output=True,timeout=360)
            (folder/"ccx.log").write_text(proc.stdout+"\n"+proc.stderr)
            frd=folder/(deck.stem+".frd")
            if proc.returncode or not frd.exists() or "Job finished" not in proc.stdout:raise ValueError("CalculiX incomplete; see original log")
            disp=read_frd(frd);theta,residual,c=fit(nodes,cap,disp,np.asarray(s["rotationAxis"]))
            (folder/"ccx-cap-nodes.json").write_text(json.dumps([{"node":i,"xyzM":nodes[i],"uM":disp[i]} for i in cap],indent=2))
            k=(abs(theta)-b["beamRotationRad"])/b["beamAudit"]["normalizationRad"]
            q.update(status="COMPARABLE_DIAGNOSTIC",ccxRotationRad=theta,browserRotationRad=b["rotationRad"],rawRotationDifferencePct=100*(theta/b["rotationRad"]-1),ccxK=k,browserK=b["flexibilityK"],kDifferencePct=100*(k/b["flexibilityK"]-1),capNodeCount=len(cap),capNodeCentroidM=c,fitResidualM=residual,deckWrench=w)
            # FRD is retained only as compressed bytes; original deck and receipts preserved.
            import gzip,shutil
            with frd.open("rb") as src,gzip.open(str(frd)+".gz","wb") as dst:shutil.copyfileobj(src,dst)
            frd.unlink()
        except (ValueError,subprocess.TimeoutExpired) as ex:q.update(status="HELD",reason=str(ex))
        results.append(q);print(json.dumps(q),flush=True);(root/"ccx-comparison.json").write_text(json.dumps(results,indent=2))
    assert results,"No solid solved deck"
if __name__=="__main__":main()
