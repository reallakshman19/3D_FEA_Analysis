import {PAD_WELD,shoeJoints,shoePad,shoePlates,shoeWeldLeg,type ShoeMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
export interface ShoeMeshBall{centre:number[];radiusM:number;sizeM:number;growth:number}
/** Element size at the plate ends as a share of the size along the welds, on a wall without a pad. */
const END_SHARE=.23;
/** Weld lines on a pad sit on a thicker wall, so they may use elements this much larger. */
const PAD_SHARE=1.1;
const place=(p:ShoeMeshProfile,q:number[])=>p.origin.map((o,k)=>o+q[0]*p.axis[k]+q[1]*p.up[k]+q[2]*p.transverse[k]);
/** Balls of refined elements along every weld between the shoe and the pipe or pad. They reach
 * the 1.0-wall stress reading point and through the wall below it. */
export function shoeWeldBalls(p:ShoeMeshProfile,localM:number):ShoeMeshBall[]{
 const d=p.dimensions,pad=shoePad(d),t=p.hostThicknessM,ro=p.innerRadiusM+t;
 const joints=shoeJoints({...d,welds:d.welds?.legM?{legM:d.welds.legM}:undefined},{outerRadiusM:ro,wallM:t,lengthM:p.lengthM}).filter(j=>j.id===PAD_WELD||j.id.endsWith("-base"));
 return joints.flatMap(j=>{
  const wall=t+(j.id===PAD_WELD?0:pad?.thicknessM??0),sizeM=localM*Math.min(PAD_SHARE,wall/t),radiusM=1.2*wall+Math.max(d.weldLegM,j.legM)+.5*sizeM,step=radiusM*.7,out:ShoeMeshBall[]=[];
  for(const line of j.lines)for(let i=1;i<line.length;i++){
   const a=line[i-1],b=line[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])/step));
   for(let k=i===1?0:1;k<=n;k++)out.push({centre:place(p,a.map((v,c)=>v+(b[c]-v)*k/n)),radiusM,sizeM,growth:2});
  }
  return out;
 });
}
/** Stress climbs steeply beyond a free plate end and beyond the middle of a pad edge. Each gets a
 * small ball of finer elements around its 0.4 and 1.0-wall reading points. The size follows the wall
 * the point sits on, so a plate on a pad needs no more elements than one on the bare pipe. */
export function shoeEndBalls(p:ShoeMeshProfile,localM:number):ShoeMeshBall[]{
 const d=p.dimensions,pad=shoePad(d),t=p.hostThicknessM,ro=p.innerRadiusM+t,xc=p.lengthM/2,plates=shoePlates(d),out:ShoeMeshBall[]=[];
 const put=(x:number,arc:number,dx:number,ds:number,r:number,wall:number,leg:number)=>{
  const sizeM=Math.min(localM,END_SHARE*localM*wall/t),o=leg+.5*wall,a=(arc+ds*o)/r;
  out.push({centre:place(p,[x+dx*o,r*Math.cos(a),r*Math.sin(a)]),radiusM:.5*wall+leg+sizeM,sizeM,growth:1.5});
 };
 const wall=t+(pad?.thicknessM??0),R=p.innerRadiusM+wall;
 for(const a of plates)for(const s of [-1,1]){
  const web=a.kind==="web",x=a.xM+(web?s*a.lengthM/2:0),z=a.zM+(web?0:s*a.lengthM/2);
  // An end that stops against another plate is not free.
  if(plates.some(b=>b!==a&&Math.abs(x-b.xM)<=(b.kind==="web"?b.lengthM:b.thicknessM)/2+1e-6&&Math.abs(z-b.zM)<=(b.kind==="web"?b.thicknessM:b.lengthM)/2+1e-6))continue;
  put(xc+x,R*Math.asin(z/R),web?s:0,web?0:s,R,wall,shoeWeldLeg(d,`${a.id}-base`));
 }
 if(pad)for(const s of [-1,1]){const leg=shoeWeldLeg(d,PAD_WELD);put(xc+s*pad.lengthM/2,0,s,0,ro,t,leg);put(xc,s*pad.arcWidthM/2,0,s,ro,t,leg);}
 return out;
}
/** Solid refinement at the welds of any shoe, from the explicit custom junction size.
 * The presets keep their existing meshes. */
export function configureShoeField(gmsh:GmshApi,p:ShoeMeshProfile,maxSize:number,localM:number,collect:number[]):number{
 const balls=[...shoeWeldBalls(p,localM),...shoeEndBalls(p,localM)],f=gmsh.model.mesh.field;
 for(const {centre:c,radiusM,sizeM,growth} of balls){const tag=f.add("Ball");collect.push(tag);for(const [k,v] of Object.entries({XCenter:c[0],YCenter:c[1],ZCenter:c[2],Radius:radiusM,Thickness:Math.max(.02,growth*(maxSize-sizeM)),VIn:sizeM,VOut:maxSize}))f.setNumber(tag,k,v);}
 return Math.min(localM,...balls.map(b=>b.sizeM));
}
