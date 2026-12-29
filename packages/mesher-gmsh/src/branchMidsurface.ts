import {crossVec3,dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";

export type BranchSkinKind="host"|"neck"|"shared";
export interface BranchMidsurfaceLimits {
  /** Measured local axial distances from the saddle station to the two end planes. */
  hostStartM:number;
  hostEndM:number;
  /** Measured projection from the saddle station along the neck axis to its end plane. */
  tipM:number;
}

function frame(p:CylindricalNozzleMeshProfile) {
  const o=p.origin.map((v,i)=>v+p.stationM*p.hostAxis[i]) as Vec3,a=p.hostAxis,b=p.attachmentAxis,c=crossVec3(a,b);
  return {
    local:(x:Vec3):Vec3=>{const q=subVec3(x,o);return [dotVec3(q,a),dotVec3(q,b),dotVec3(q,c)];},
    global:([u,v,w]:Vec3):Vec3=>o.map((z,i)=>z+u*a[i]+v*b[i]+w*c[i]) as Vec3,
  };
}

/** Real mesh extents fix end planes; no assumed nozzle height or run length. */
export function branchMidsurfaceLimits(p:CylindricalNozzleMeshProfile,host:Iterable<Vec3>,neck:Iterable<Vec3>):BranchMidsurfaceLimits {
  const {local}=frame(p);
  let start=Infinity,end=-Infinity,tip=-Infinity;
  for(const x of host){const [u]=local(x);start=Math.min(start,u);end=Math.max(end,u);}
  for(const x of neck){const [,v]=local(x);tip=Math.max(tip,v);}
  return {hostStartM:-start,hostEndM:end,tipM:tip};
}

function blend(x:number,lo:number,hi:number) {
  return Math.max(0,Math.min(1,(hi-x)/(hi-lo)));
}
function saddleHeight(radius:number,z:number) {
  const distance=radius-Math.abs(z);
  return distance<=8*Number.EPSILON*radius?0:Math.sqrt(distance*(radius+Math.abs(z)));
}
function mapInterval(x:number,lo:number,loNew:number,hi:number) {
  if(x>=hi)return x;
  return loNew+(x-lo)*(hi-loNew)/(hi-lo);
}

/**
 * A continuous cylinder-to-midsurface map. A simple normal offset of either
 * incident surface does not approach the shared midsurface saddle: it leaves
 * an O(wall) jump at the junction and can fold increasingly fine triangles.
 * Here both sides approach the same analytic intersection, the host axial
 * and angular maps are monotone, and the neck is stretched/compressed along
 * its axis from the saddle to a fixed transition or physical end plane.
 */
export function createBranchMidsurfaceProjector(p:CylindricalNozzleMeshProfile,limits?:BranchMidsurfaceLimits) {
  const {local,global}=frame(p);
  const Ro=p.hostOuterRadiusM,ro=p.attachmentOuterRadiusM,R=Ro-p.hostThicknessM/2,r=ro-p.attachmentThicknessM/2;
  const tol=Math.max(1e-9,Math.min(p.hostThicknessM,p.attachmentThicknessM)*1e-6);
  const continuous=Ro>=ro&&R>=r&&r>0&&(!limits||(
    limits.hostStartM>ro+tol&&limits.hostEndM>ro+tol&&limits.tipM>Math.max(Ro,R)+tol
  ));
  const asn=(x:number)=>Math.asin(Math.max(-1,Math.min(1,x)));
  const alpha=asn(ro/Ro),beta=asn(r/R);
  function project(x:Vec3,kind?:BranchSkinKind):Vec3 {
    const [u,v,w]=local(x),rho=Math.hypot(v,w),rn=Math.hypot(u,w);
    if(!kind){
      // The backside also satisfies both radial equations at some points;
      // only the positive attachment side can be an actual open saddle.
      const host=Math.abs(rho-Ro)<1e-6,neck=Math.abs(rn-ro)<1e-6;
      kind=host&&neck&&v>=-tol?"shared":host?"host":neck?"neck":undefined;
      if(!kind)throw Error("Branch shell CAD node not on the qualified exterior host or neck.");
    }
    if(kind==="shared"){
      const zz=w*r/rn;
      if(Math.abs(zz)>R+tol)throw Error("No physical branch midsurface saddle.");
      return global([u*r/rn,saddleHeight(R,zz),zz]);
    }
    // Keep the established radial-offset approximation, with an explicit
    // warning in the caller, when a physical end truncates the required span.
    if(!continuous)return global(kind==="host"?[u,v*R/rho,w*R/rho]:[u*r/rn,v,w*r/rn]);

    if(kind==="host"){
      const xu=Math.abs(u),end=u<0?limits?.hostStartM:limits?.hostEndM;
      const stop=Math.min(end??Infinity,2*ro);
      // Scale the length of the opening exactly; outside it, reach the
      // unchanged run before the end plane (not by moving only seam nodes).
      const axial=xu<=ro?xu*r/ro:mapInterval(xu,ro,r,stop);
      const theta=Math.atan2(w,v),t=Math.abs(theta);
      const tm=t<=alpha?asn((r*Ro/(R*ro))*Math.sin(t)):beta+(t-alpha)*(Math.PI-beta)/(Math.PI-alpha);
      const weight=blend(axial,r,stop);
      const th=Math.sign(theta)*(t+weight*(tm-t));
      return global([Math.sign(u)*axial,R*Math.cos(th),R*Math.sin(th)]);
    }
    const uu=u*r/rn,ww=w*r/rn;
    const s=saddleHeight(Ro,w),m=saddleHeight(R,ww);
    // Limit the axial reparameterization to the near-saddle segment and
    // never move the real tip. The chosen transition exceeds both saddle
    // heights, so the interior map has positive axial derivative.
    const stop=Math.min(limits?.tipM??Infinity,Math.max(s,m)+ro);
    return global([uu,mapInterval(v,s,m,stop),ww]);
  }
  return {project,continuous};
}

/** Point-level utility retained for analytic fixtures and callers without mesh bounds. */
export function branchMidsurfacePoint(p:CylindricalNozzleMeshProfile,x:Vec3):Vec3 {
  return createBranchMidsurfaceProjector(p).project(x);
}
