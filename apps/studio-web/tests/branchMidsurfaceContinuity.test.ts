import {describe,it} from "vitest";
import assert from "node:assert/strict";
import {crossVec3,dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import {branchMidsurfaceLimits,branchMidsurfacePoint,createBranchMidsurfaceProjector} from "../../../packages/mesher-gmsh/src/branchMidsurface";

const p:CylindricalNozzleMeshProfile={origin:[0,0,0],hostAxis:[1,0,0],attachmentAxis:[0,1,0],stationM:.5,hostOuterRadiusM:.127,hostThicknessM:.009,attachmentOuterRadiusM:.055,attachmentThicknessM:.003,exactBranchMidsurface:true};
const Ro=p.hostOuterRadiusM,ro=p.attachmentOuterRadiusM,R=Ro-p.hostThicknessM/2,r=ro-p.attachmentThicknessM/2;
const limits={hostStartM:.5,hostEndM:.7,tipM:.4};
const map=createBranchMidsurfaceProjector(p,limits);
const tol=1e-11;
const diff=(a:Vec3,b:Vec3)=>Math.hypot(...subVec3(a,b));
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<tol);
const host=(rad:number,phi:number):Vec3=>{const w=rad*Math.sin(phi);return [p.stationM+rad*Math.cos(phi),Math.sqrt(Ro*Ro-w*w),w];};
const neck=(d:number,phi:number):Vec3=>{const w=ro*Math.sin(phi);return [p.stationM+ro*Math.cos(phi),Math.sqrt(Ro*Ro-w*w)+d,w];};
const oldHost=(q:Vec3):Vec3=>[q[0],q[1]*R/Ro,q[2]*R/Ro];
const oldNeck=(q:Vec3):Vec3=>[p.stationM+(q[0]-p.stationM)*r/ro,q[1],q[2]*r/ro];
function shape(a:Vec3,b:Vec3,c:Vec3) {
  const area2=Math.hypot(...crossVec3(subVec3(b,a),subVec3(c,a)));
  return 2*Math.sqrt(3)*area2/(diff(a,b)**2+diff(b,c)**2+diff(c,a)**2);
}
describe("continuous open-branch geometry",()=>{
  it("preserves both exact midsurface radii and a common host-neck boundary",()=>{
    assert.ok(map.continuous);
    for(let j=0;j<128;j++){
      const q=host(ro,j*Math.PI/64),a=map.project(q,"host"),b=map.project(q,"neck"),s=map.project(q,"shared");
      near(Math.hypot(s[0]-p.stationM,s[2]),r);near(Math.hypot(s[1],s[2]),R);
      assert.ok(diff(a,s)<tol&&diff(b,s)<tol);
    }
  });
  it("adjacent CAD points approach a shared saddle without a finite wall-scale jump",()=>{
    const phi=1.2,q=host(ro,phi),s=map.project(q,"shared");
    for(const h of [1e-4,1e-6,1e-8]){
      const a=host(ro+h,phi),b=neck(h,phi);
      assert.ok(diff(map.project(a,"host"),s)<3*h);
      assert.ok(diff(map.project(b,"neck"),s)<3*h);
      if(h===1e-8){
        assert.ok(diff(oldHost(a),s)>500*h);
        assert.ok(diff(oldNeck(b),s)>500*h);
      }
    }
  });
  it("retains fine host-ring and neck-ring triangle shape near the saddle",()=>{
    const n=768,h=.0002;let oldMin=1,newMin=1,flippedOld=0,flippedNew=0;
    for(const kind of ["host","neck"] as const){
      for(let j=0;j<n;j++){
        const phi=j*2*Math.PI/n,t=(j+1)*2*Math.PI/n;
        for(const d of [0,h,2*h]){
          const at=(f:number,s:number)=>kind==="host"?host(ro+s,f):neck(s,f);
          const vertices=[at(phi,d),at(t,d),at(phi,d+h),at(t,d+h)];
          const projected=vertices.map((x,k)=>map.project(x,d===0&&k<2?"shared":kind));
          const legacy=vertices.map((x,k)=>d===0&&k<2?map.project(x,"shared"):(kind==="host"?oldHost(x):oldNeck(x)));
          for(const [a,b,c] of [[0,1,2],[1,3,2]]){
            oldMin=Math.min(oldMin,shape(legacy[a],legacy[b],legacy[c]));
            newMin=Math.min(newMin,shape(projected[a],projected[b],projected[c]));
            const orient=(v:Vec3[])=>{
              const normal=crossVec3(subVec3(v[b],v[a]),subVec3(v[c],v[a]));
              const center=v[a].map((x,k)=>(x+v[b][k]+v[c][k])/3) as Vec3;
              const radial:Vec3=kind==="host"?[0,center[1],center[2]]:[center[0]-p.stationM,0,center[2]];
              return dotVec3(normal,radial);
            };
            const sign=Math.sign(orient(vertices));if(sign*orient(projected)<=0)flippedNew++;if(sign*orient(legacy)<=0)flippedOld++;
          }
        }
      }
    }
    assert.ok(newMin>0.4 && newMin>3*oldMin,"continuous map must retain narrow ring quality");
    assert.equal(flippedNew,0);
    assert.ok(flippedOld>0,"previous axial seam offset reverses fine elements for this geometry");
  });
  it("uses measured extents and preserves run end planes, tip plane and ring circumference",()=>{
    const left:Vec3=[p.stationM-limits.hostStartM,Ro,0],right:Vec3=[p.stationM+limits.hostEndM,Ro,0],tip:Vec3=[p.stationM+ro,limits.tipM,0];
    const measured=branchMidsurfaceLimits(p,[left,right],[tip]);
    near(measured.hostStartM,limits.hostStartM);near(measured.hostEndM,limits.hostEndM);near(measured.tipM,limits.tipM);
    for(let j=0;j<32;j++){
      const phi=j*Math.PI/16;
      for(const x of [p.stationM-limits.hostStartM,p.stationM+limits.hostEndM]){
        const q=map.project([x,Ro*Math.cos(phi),Ro*Math.sin(phi)],"host");
        assert.ok(diff(q,[x,R*Math.cos(phi),R*Math.sin(phi)])<tol);
      }
      const q=map.project([p.stationM+ro*Math.cos(phi),limits.tipM,ro*Math.sin(phi)],"neck");
      assert.ok(diff(q,[p.stationM+r*Math.cos(phi),limits.tipM,r*Math.sin(phi)])<tol);
    }
  });
  it("keeps an opposite-side carrier point even if it satisfies both radius equations",()=>{
    const q:Vec3=[p.stationM+ro,-Ro,0];
    assert.ok(map.project(q,"host")[1]<0);
    assert.ok(branchMidsurfacePoint(p,q)[1]<0);
  });
  it("is invariant to translated/rotated CAD axes",()=>{
    const shift:Vec3=[.2,-.4,.7];const rigid=(q:Vec3):Vec3=>[q[2]+shift[0],q[0]+shift[1],q[1]+shift[2]];
    const other=createBranchMidsurfaceProjector({...p,origin:shift,hostAxis:[0,1,0],attachmentAxis:[0,0,1]},limits);
    for(const kind of ["host","neck","shared"] as const){
      const q=kind==="host"?host(ro+.001,.72):neck(kind==="neck"?.001:0,.72);
      assert.ok(diff(other.project(rigid(q),kind),rigid(map.project(q,kind)))<tol);
    }
  });
  it("handles the equal-wall equal-OD saddle at the equator and screens truncated end geometry",()=>{
    const equal={...p,attachmentOuterRadiusM:Ro,attachmentThicknessM:p.hostThicknessM};
    const e=createBranchMidsurfaceProjector(equal,limits);
    const q:Vec3=[p.stationM,0,Ro],s=e.project(q,"shared");
    assert.ok(e.continuous);near(s[1],0);near(s[2],R);
    assert.ok(diff(e.project(q,"host"),e.project(q,"neck"))<tol);
    const truncated=createBranchMidsurfaceProjector(p,{...limits,tipM:Ro});
    assert.equal(truncated.continuous,false);
    const remote=truncated.project([p.stationM+ro,Ro,0],"neck");
    near(Math.hypot(remote[0]-p.stationM,remote[2]),r);
  });
});
