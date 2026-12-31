import {dotVec3,shoeLineCentroid,shoePlates,subVec3,type RunPipe,type ShoeBaseMotion,type ShoeMeshProfile,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
/** The rigid shoe base, reported at the plates' line centroid. */
export const shoeBaseMotion=(p:ShoeMeshProfile,mesh:VolumeMeshPayload,u:Float32Array,nodes:ArrayLike<number>):ShoeBaseMotion=>rigidEndMotion(p,shoeLineCentroid(shoePlates(p.dimensions)),mesh,u,nodes);
/** Movement and turn of a support's flat rigid end, fitted to its solved nodes and reported
 * at the load point, given along and across the pipe from mid-length. The end is flat, so vertical movement
 * gives both tilts and in-plane movement gives the twist. */
export function rigidEndMotion(p:RunPipe,[cx,cz]:readonly [number,number],mesh:VolumeMeshPayload,u:Float32Array,nodes:ArrayLike<number>):ShoeBaseMotion{
 const rows=Array.from(nodes,i=>{
  const d=subVec3([mesh.nodeCoordsF64[3*i],mesh.nodeCoordsF64[3*i+1],mesh.nodeCoordsF64[3*i+2]],p.origin),v:Vec3=[u[3*i],u[3*i+1],u[3*i+2]];
  return {x:dotVec3(d,p.axis)-p.lengthM/2-cx,z:dotVec3(d,p.transverse)-cz,ux:dotVec3(v,p.axis),uy:dotVec3(v,p.up),uz:dotVec3(v,p.transverse)};
 });
 if(rows.length<2)throw Error("Missing rigid end of the support.");
 const mean=(f:(r:typeof rows[number])=>number)=>rows.reduce((s,r)=>s+f(r),0)/rows.length,x0=mean(r=>r.x),z0=mean(r=>r.z),mx=mean(r=>r.ux),my=mean(r=>r.uy),mz=mean(r=>r.uz);
 const xx=mean(r=>(r.x-x0)**2),zz=mean(r=>(r.z-z0)**2),xz=mean(r=>(r.x-x0)*(r.z-z0)),xy=mean(r=>(r.x-x0)*(r.uy-my)),zy=mean(r=>(r.z-z0)*(r.uy-my));
 // Rigid motion u = a + θ×r on a flat base: uy = ay + θz·x - θx·z, ux = ax + θy·z, uz = az - θy·x.
 const size=xx+zz,flatX=xx<1e-9*size,flatZ=zz<1e-9*size,det=xx*zz-xz*xz;
 const slopeX=flatX?null:flatZ?xy/xx:(xy*zz-zy*xz)/det,slopeZ=flatZ?null:flatX?zy/zz:(zy*xx-xy*xz)/det;
 const twist=mean(r=>(r.z-z0)*(r.ux-mx)-(r.x-x0)*(r.uz-mz))/size,um=(v:number)=>1e6*v,neg=(v:number|null)=>v===null?null:-1e6*v;
 return {towardUm:um(-(my-(slopeX??0)*x0-(slopeZ??0)*z0)),alongUm:um(mx-twist*z0),acrossUm:um(mz+twist*x0),tiltAlongUrad:neg(slopeX),tiltAcrossUrad:neg(slopeZ),twistUrad:um(twist)};
}
