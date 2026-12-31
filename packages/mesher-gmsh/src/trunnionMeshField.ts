import {crossVec3,padEdgeAngle,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
import type {ShoeMeshBall} from "./shoeMeshField";
/** Element size at the stress reading points in walls. It does not grow with the size along the toe,
 * so a large trunnion can have a coarse toe and still read its stresses on small elements. */
const POINT_WALLS=.18,POINT_SHARE=.16;
/** Sizes at a pad edge, in walls of the pipe alone. Each reading place gets small elements at the outside
 * surface, where the stress is steep, and somewhat larger ones through the wall. The pipe also bends along
 * the edge beside the trunnion (`side` is the least sine of the angle around it). With coarse elements there
 * it is too stiff, and the edge of a 20 inch pad read up to 24% low under support loads. */
const EDGE_PLACES=[{out:.4,depth:0,radius:.5,size:.25,growth:.7},{out:.7,depth:.5,radius:1,size:.5,growth:1}],EDGE_BANDS=[{side:.75,radius:4,size:1.5,growth:1.5},{side:.6,radius:7,size:2.5,growth:1}];
/** Balls of refined elements along the toe of a trunnion, on the pipe or on its pad, with smaller ones
 * at the four places on the pipe's length and girth where the toe stress is read, and on request beyond the pad edge. */
export function trunnionToeBalls(p:CylindricalNozzleMeshProfile,localM:number):ShoeMeshBall[]{
 const pad=p.padUnrolledWidthM?p.padThicknessM??0:0,wall=p.hostThicknessM+pad,R=p.hostOuterRadiusM+pad,a=p.attachmentOuterRadiusM,side=crossVec3(p.hostAxis,p.attachmentAxis);
 const at=(x:number,angle:number,r=R)=>p.origin.map((o,k)=>o+(p.stationM+x)*p.hostAxis[k]+r*(Math.cos(angle)*p.attachmentAxis[k]+Math.sin(angle)*side[k]));
 const sizeM=localM*Math.min(1.1,wall/p.hostThicknessM),radiusM=1.1*wall+.5*sizeM,n=Math.max(12,Math.ceil(2*Math.PI*a/(.7*radiusM)));
 const toe=Array.from({length:n},(_,i):ShoeMeshBall=>{const q=2*Math.PI*i/n;return {centre:at(a*Math.cos(q),Math.asin(a*Math.sin(q)/R)),radiusM,sizeM,growth:2};});
 const small=Math.min(POINT_WALLS*wall,Math.max(POINT_SHARE*localM,.1*wall),sizeM),off=.55*wall,reach=Math.asin(a/R)+off/R;
 const edge:ShoeMeshBall[]=[];
 if(p.padEdgeRefinement&&pad){
  const t=p.hostThicknessM,r=p.hostOuterRadiusM,out=a+p.padUnrolledWidthM!,turn=padEdgeAngle(a,p.padUnrolledWidthM!,R);
  for(const {out:o,depth,radius,size,growth} of EDGE_PLACES)for(const centre of [at(-out-o*t,0,r-depth*t),at(out+o*t,0,r-depth*t),at(0,turn+o*t/r,r-depth*t),at(0,-turn-o*t/r,r-depth*t)])edge.push({centre,radiusM:radius*t,sizeM:size*t,growth});
  for(const {side,radius,size,growth} of EDGE_BANDS){
   const m=Math.ceil(2*Math.PI*Math.max(out,turn*r)/(radius*t));
   for(let i=0;i<m;i++){const q=2*Math.PI*i/m;if(Math.abs(Math.sin(q))>=side)edge.push({centre:at(out*Math.cos(q),turn*Math.sin(q),r-t/2),radiusM:radius*t,sizeM:size*t,growth});}
  }
 }
 return [...toe,...edge,...[at(-a-off,0),at(a+off,0),at(0,reach),at(0,-reach)].map((centre):ShoeMeshBall=>({centre,radiusM:.6*wall+small,sizeM:small,growth:1.5}))];
}
export function configureTrunnionField(gmsh:GmshApi,p:CylindricalNozzleMeshProfile,maxSize:number,localM:number,collect:number[]):number{
 if(!(localM>0&&localM<=maxSize))throw Error("Custom junction size must be positive and not exceed the maximum mesh size.");
 const balls=trunnionToeBalls(p,localM),f=gmsh.model.mesh.field;
 for(const {centre:c,radiusM,sizeM,growth} of balls){const tag=f.add("Ball");collect.push(tag);for(const [k,v] of Object.entries({XCenter:c[0],YCenter:c[1],ZCenter:c[2],Radius:radiusM,Thickness:Math.max(.02,growth*(maxSize-sizeM)),VIn:sizeM,VOut:maxSize}))f.setNumber(tag,k,v);}
 return Math.min(...balls.map(b=>b.sizeM));
}
