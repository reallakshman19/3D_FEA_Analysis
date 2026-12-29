import { addVec3, crossVec3, dotVec3, scaleVec3, subVec3, type Vec3 } from "@g3d/core-contracts";
type Sample = {nodes:number[]; shapes:number[]; x:Vec3; normalArea:Vec3; area:number};
export type NodalAction = {force:Vec3; couple:Vec3};
export type NodalActions = Map<number,NodalAction>;
const ZERO:Vec3=[0,0,0];
const a=.816847572980459,b=.091576213509771,c=.108103018168070,d=.445948490915965;
const SIX=[[a,b,.054975871827661],[b,a,.054975871827661],[b,b,.054975871827661],
 [c,d,.1116907948390055],[d,c,.1116907948390055],[d,d,.1116907948390055]];
const THREE=[[1/6,1/6,1/6],[2/3,1/6,1/6],[1/6,2/3,1/6]];
export function point(coords:ArrayLike<number>,i:number):Vec3 {
  if(!Number.isInteger(i)||i<0||i*3+2>=coords.length)throw Error("Invalid surface node");
  const p:Vec3=[coords[3*i],coords[3*i+1],coords[3*i+2]];
  if(!p.every(Number.isFinite))throw Error("Nonfinite mesh node");
  return p;
}
export function addNodal(out:NodalActions,i:number,f:Vec3,m:Vec3=ZERO){
  const old=out.get(i);
  out.set(i,{force:addVec3(old?.force??ZERO,f),couple:addVec3(old?.couple??ZERO,m)});
}
function shape(r:number,s:number,n:number){
 const t=1-r-s;
 if(n===3)return {N:[t,r,s],R:[-1,1,0],S:[-1,0,1]};
 return {N:[t*(2*t-1),r*(2*r-1),s*(2*s-1),4*t*r,4*r*s,4*s*t],
 R:[1-4*t,4*r-1,0,4*(t-r),4*s,-4*s],
 S:[1-4*t,0,4*s-1,-4*r,4*r,4*(t-s)]};
}
function weighted(p:Vec3[],N:number[]):Vec3 {
 return p.reduce((sum,v,i)=>addVec3(sum,scaleVec3(v,N[i])),[0,0,0] as Vec3);
}
function* samples(coords:ArrayLike<number>,tris:number[],n:number,shell:boolean):Generator<Sample>{
 if((n!==3&&n!==6)||!tris.length||tris.length%n)throw Error("Missing or malformed triangles");
 const seen=new Set<string>();
 for(let i=0;i<tris.length;i+=n){
  const nodes=tris.slice(i,i+n),key=[...nodes.slice(0,3)].sort((a,b)=>a-b).join(",");
  if(new Set(nodes).size!==n||seen.has(key))throw Error("Duplicate surface connectivity");
  seen.add(key);
  const P=nodes.map(j=>point(coords,j));
  for(const [r,s,w] of shell?THREE:SIX){
   const {N,R,S}=shape(r,s,n),normalArea=scaleVec3(crossVec3(weighted(P,R),weighted(P,S)),w),area=Math.hypot(...normalArea);
   if(!(area>0)||!Number.isFinite(area))throw Error("Degenerate loaded triangle");
   yield {nodes,shapes:N,x:weighted(P,N),normalArea,area};
  }
 }
}
function solveInertia(A:number[][],b:Vec3):Vec3{
 const work=A.map((row,i)=>[...row,b[i]]),scale=Math.max(...A.flat().map(Math.abs));
 if(!(scale>0))throw Error("Degenerate moment loading surface");
 for(let j=0;j<3;j++){
  const p=[j,...Array.from({length:2-j},(_,i)=>i+j+1)].reduce((best,k)=>Math.abs(work[k][j])>Math.abs(work[best][j])?k:best,j);
  if(Math.abs(work[p][j])<=scale*1e-12)throw Error("Singular moment load distribution");
  [work[p],work[j]]=[work[j],work[p]];const pivot=work[j][j];for(let k=j;k<4;k++)work[j][k]/=pivot;
  for(let i=0;i<3;i++)if(i!==j){const v=work[i][j];for(let k=j;k<4;k++)work[i][k]-=v*work[j][k];}
 }
 return [work[0][3],work[1][3],work[2][3]];
}
export function integrateSurfacePressure(coords:ArrayLike<number>,tris:number[],n:number,pressure:number,alongNormal=false,reference?:ArrayLike<number>):NodalActions{
 if(!Number.isFinite(pressure)||reference&&reference.length!==coords.length)throw Error("Invalid pressure inputs");
 const out:NodalActions=new Map();
 for(const q of samples(reference??coords,tris,n,n===3&&reference!==undefined)){
  for(let a=0;a<n;a++){
   const i=q.nodes[a],f=scaleVec3(q.normalArea,(alongNormal?1:-1)*pressure*q.shapes[a]);
   const m=reference?crossVec3(subVec3(point(reference,i),point(coords,i)),f):ZERO;
   addNodal(out,i,f,m);
  }
 }
 return out;
}
export function integrateSurfaceWrench(coords:ArrayLike<number>,tris:number[],n:number,force:Vec3,moment:Vec3,shell=false):NodalActions{
 if(![...force,...moment].every(Number.isFinite))throw Error("Nonfinite applied wrench");
 let area=0,cent:Vec3=[0,0,0];
 for(const q of samples(coords,tris,n,shell)){area+=q.area;cent=addVec3(cent,scaleVec3(q.x,q.area));}
 if(!(area>0))throw Error("Zero loaded area");
 cent=scaleVec3(cent,1/area);
 let omega:Vec3=[0,0,0];
 if(moment.some(x=>x!==0)){
  const I=Array.from({length:3},()=>[0,0,0]);
  for(const q of samples(coords,tris,n,shell)){
   const r=subVec3(q.x,cent),r2=dotVec3(r,r);
   for(let a=0;a<3;a++)for(let b=0;b<3;b++)I[a][b]+=q.area*((a===b?r2:0)-r[a]*r[b]);
  }
  omega=solveInertia(I,moment);
 }
 const out:NodalActions=new Map();
 for(const q of samples(coords,tris,n,shell)){
  const t=addVec3(scaleVec3(force,1/area),crossVec3(omega,subVec3(q.x,cent)));
  for(let a=0;a<n;a++)addNodal(out,q.nodes[a],scaleVec3(t,q.area*q.shapes[a]));
 }
 const result=nodalWrench(coords,out,cent);
 const tol=(wanted:Vec3,actual:Vec3)=>Math.hypot(...subVec3(wanted,actual))<=1e-7*Math.max(1,Math.hypot(...wanted));
 if(!tol(force,result.forceN)||!tol(moment,result.momentNm))throw Error("Surface wrench recovery does not preserve requested resultant");
 return out;
}
export function nodalWrench(coords:ArrayLike<number>,actions:NodalActions,origin:Vec3=[0,0,0]){
 let forceN:Vec3=[0,0,0],momentNm:Vec3=[0,0,0];
 for(const [i,v] of actions){
  forceN=addVec3(forceN,v.force);
  momentNm=addVec3(momentNm,addVec3(v.couple,crossVec3(subVec3(point(coords,i),origin),v.force)));
 }
 return {forceN,momentNm};
}
/** The shell line route uses consistent line integration and force/moment about the weighted centroid. */
export function integrateEdgeWrench(coords:ArrayLike<number>,edges:number[],force:Vec3,moment:Vec3):NodalActions{
 if(!edges.length||edges.length%2||![...force,...moment].every(Number.isFinite))throw Error("Missing shell edges or invalid wrench");
 function* lineSamples(){const seen=new Set<string>();for(let j=0;j<edges.length;j+=2){
  const ids=edges.slice(j,j+2),key=[...ids].sort((a,b)=>a-b).join(",");
  if(seen.has(key))throw Error("Repeated loaded edge");seen.add(key);
  const p=ids.map(i=>point(coords,i)),len=Math.hypot(...subVec3(p[1],p[0]));if(!(len>0))throw Error("Zero loaded edge");
  for(const t of [(1-1/Math.sqrt(3))/2,(1+1/Math.sqrt(3))/2]){const N=[1-t,t];yield {ids,N,x:weighted(p,N),w:len/2};}
 }}
 let length=0,center:Vec3=[0,0,0];for(const q of lineSamples()){length+=q.w;center=addVec3(center,scaleVec3(q.x,q.w));}
 center=scaleVec3(center,1/length);
 const I=Array.from({length:3},()=>[0,0,0]);
 let omega:Vec3=[0,0,0];
 if(moment.some(x=>x!==0)){
  for(const q of lineSamples()){const r=subVec3(q.x,center),r2=dotVec3(r,r);for(let a=0;a<3;a++)for(let b=0;b<3;b++)I[a][b]+=q.w*((a===b?r2:0)-r[a]*r[b]);}
  omega=solveInertia(I,moment);
 }
 const out:NodalActions=new Map();
 for(const q of lineSamples()){const t=addVec3(scaleVec3(force,1/length),crossVec3(omega,subVec3(q.x,center)));q.ids.forEach((id,a)=>addNodal(out,id,scaleVec3(t,q.w*q.N[a])));}
 const result=nodalWrench(coords,out,center);
 if(Math.hypot(...subVec3(result.forceN,force))>1e-7*Math.max(1,Math.hypot(...force))||Math.hypot(...subVec3(result.momentNm,moment))>1e-7*Math.max(1,Math.hypot(...moment)))throw Error("Edge wrench resultant mismatch");
 return out;
}
