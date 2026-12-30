import {PAD_WELD,shoeJoints,shoePad,type ShoeMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
/** Centres and radius of the refined tube around every weld between the shoe and
 * the pipe or pad. The radius reaches the 1.0-wall stress reading point and
 * through the wall below it, which is where Tet10 toe stresses are recovered. */
export function shoeRefinement(p:ShoeMeshProfile,localM:number):{centres:number[][];radiusM:number}{
 const d=p.dimensions,ro=p.innerRadiusM+p.hostThicknessM,wall=p.hostThicknessM+(shoePad(d)?.thicknessM??0);
 const joints=shoeJoints({...d,welds:d.welds?.legM?{legM:d.welds.legM}:undefined},{outerRadiusM:ro,wallM:p.hostThicknessM,lengthM:p.lengthM}).filter(j=>j.id===PAD_WELD||j.id.endsWith("-base"));
 const radiusM=1.4*wall+Math.max(d.weldLegM,...joints.map(j=>j.legM))+localM,step=radiusM*.7,centres:number[][]=[];
 for(const line of joints.flatMap(j=>j.lines))for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])/step));
  for(let k=i===1?0:1;k<=n;k++)centres.push(a.map((v,c)=>v+(b[c]-v)*k/n));
 }
 return {centres:centres.map(q=>p.origin.map((o,k)=>o+q[0]*p.axis[k]+q[1]*p.up[k]+q[2]*p.transverse[k])),radiusM};
}
/** Tet10 refinement for an authored parts shoe, from the explicit custom junction
 * size. The presets and the six benchmark layouts keep their existing meshes. */
export function configureShoeField(gmsh:GmshApi,p:ShoeMeshProfile,maxSize:number,localM:number,collect:number[]):number{
 const {centres,radiusM}=shoeRefinement(p,localM),f=gmsh.model.mesh.field;
 for(const c of centres){const tag=f.add("Ball");collect.push(tag);for(const [k,v] of Object.entries({XCenter:c[0],YCenter:c[1],ZCenter:c[2],Radius:radiusM,Thickness:Math.max(.02,3*(maxSize-localM)),VIn:localM,VOut:maxSize}))f.setNumber(tag,k,v);}
 return localM;
}
