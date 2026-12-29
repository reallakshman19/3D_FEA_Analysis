import {shoeArrangementPlates,shoeLineCentroid,type ShoeMeshProfile,type Vec3} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
type Rect={x0:number;x1:number;z0:number;z1:number};
const dot=(a:readonly number[],b:readonly number[])=>a.reduce((s,v,k)=>s+v*b[k],0);

export function shoePhysicalPlan(p:ShoeMeshProfile){
 const d=p.dimensions;if(!d.arrangement)throw Error("Explicit unpadded shoe required.");
 const L=p.lengthM,ro=p.innerRadiusM+p.hostThicknessM,top=ro+d.heightM,plates=shoeArrangementPlates(d,d.arrangement);
 const rects:Rect[]=plates.map(a=>{const w=a.kind==="web"?a.lengthM:a.thicknessM,h=a.kind==="web"?a.thicknessM:a.lengthM;
  return {x0:L/2+a.xM-w/2,x1:L/2+a.xM+w/2,z0:a.zM-h/2,z1:a.zM+h/2};});
 const xs=[...new Set(rects.flatMap(a=>[a.x0,a.x1]))].sort((a,b)=>a-b),zs=[...new Set(rects.flatMap(a=>[a.z0,a.z1]))].sort((a,b)=>a-b);
 let area=0,xm=0,zm=0;
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<zs.length-1;j++){
  const x=(xs[i]+xs[i+1])/2,z=(zs[j]+zs[j+1])/2;
  if(!rects.some(a=>x>=a.x0&&x<=a.x1&&z>=a.z0&&z<=a.z1))continue;
  const a=(xs[i+1]-xs[i])*(zs[j+1]-zs[j]);area+=a;xm+=a*x;zm+=a*z;
 }
 if(!(area>0))throw Error("Empty physical shoe base footprint.");
 const world=(x:number,y:number,z:number)=>p.origin.map((v,k)=>v+x*p.axis[k]+y*p.up[k]+z*p.transverse[k]) as Vec3;
 const line=shoeLineCentroid(plates);
 return {rects,top,ro,capArea:area,endArea:Math.PI*(ro*ro-p.innerRadiusM**2),centroid:world(xm/area,top,zm/area),sourcePoint:world(L/2+line[0],top,line[1])};
}
/** Match *all* genuine planar CAD faces, never a nearest arbitrary plate. Check
 * actual B-Rep area against independently unioned top rectangles/annular ends. */
export function bindShoePhysicalFaces(gmsh:GmshApi,tags:ReadonlySet<number>,p:ShoeMeshProfile){
 const plan=shoePhysicalPlan(p),tol=Math.max(1e-7,p.hostThicknessM*1e-4);
 const {nodeTags,coord}=gmsh.model.mesh.getNodes(),pos=new Map<number,Vec3>();
 for(let i=0;i<nodeTags.length;i++){const q=Array.from(coord.slice(i*3,i*3+3)).map((v,k)=>v-p.origin[k]);pos.set(Math.trunc(nodeTags[i]),[dot(q,p.axis),dot(q,p.up),dot(q,p.transverse)]);}
 const groups=new Map<number,number[]>([[950001,[]],[950002,[]],[950003,[]]]);
 for(const tag of tags){
  const mesh=gmsh.model.mesh.getElements(2,tag),points=[...new Set(mesh.nodeTags.flatMap(a=>Array.from(a)))].map(n=>pos.get(Math.trunc(n)));
  if(points.length<3||points.some(q=>!q))continue;
  const qs=points as Vec3[];
  const onEnd=(x:number)=>qs.every(q=>Math.abs(q[0]-x)<=tol&&Math.hypot(q[1],q[2])>=p.innerRadiusM-tol&&Math.hypot(q[1],q[2])<=plan.ro+tol);
  const onTop=qs.every(q=>Math.abs(q[1]-plan.top)<=tol&&plan.rects.some(r=>q[0]>=r.x0-tol&&q[0]<=r.x1+tol&&q[2]>=r.z0-tol&&q[2]<=r.z1+tol));
  const matches=[onEnd(0)?950001:0,onEnd(p.lengthM)?950002:0,onTop?950003:0].filter(Boolean);
  if(matches.length>1)throw Error("Ambiguous physical shoe boundary.");
  if(matches.length)groups.get(matches[0])!.push(tag);
 }
 for(const [id,group] of groups){
  const expected=id===950003?plan.capArea:plan.endArea,actual=group.reduce((s,tag)=>s+Math.abs(gmsh.model.occ.getMass(2,tag).mass),0);
  if(!group.length||Math.abs(actual-expected)>expected*.002)throw Error(`Physical shoe face ${id} area mismatch: got ${actual}, expected ${expected} m².`);
 }
 return {groups,footprint:{areaM2:plan.capArea,centroid:plan.centroid,sourcePoint:plan.sourcePoint}};
}
