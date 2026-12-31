import {crossVec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
import type {ShoeMeshBall} from "./shoeMeshField";
/** Element size at the stress reading points in walls. It does not grow with the size along the toe,
 * so a large trunnion can have a coarse toe and still read its stresses on small elements. */
const POINT_WALLS=.18,POINT_SHARE=.16;
/** Balls of refined elements along the toe of a trunnion, on the pipe or on its pad, with smaller ones
 * at the four places on the pipe's length and girth where the toe stress is read. */
export function trunnionToeBalls(p:CylindricalNozzleMeshProfile,localM:number):ShoeMeshBall[]{
 const pad=p.padUnrolledWidthM?p.padThicknessM??0:0,wall=p.hostThicknessM+pad,R=p.hostOuterRadiusM+pad,a=p.attachmentOuterRadiusM,side=crossVec3(p.hostAxis,p.attachmentAxis);
 const at=(x:number,angle:number)=>p.origin.map((o,k)=>o+(p.stationM+x)*p.hostAxis[k]+R*(Math.cos(angle)*p.attachmentAxis[k]+Math.sin(angle)*side[k]));
 const sizeM=localM*Math.min(1.1,wall/p.hostThicknessM),radiusM=1.1*wall+.5*sizeM,n=Math.max(12,Math.ceil(2*Math.PI*a/(.7*radiusM)));
 const toe=Array.from({length:n},(_,i):ShoeMeshBall=>{const q=2*Math.PI*i/n;return {centre:at(a*Math.cos(q),Math.asin(a*Math.sin(q)/R)),radiusM,sizeM,growth:2};});
 const small=Math.min(POINT_WALLS*wall,Math.max(POINT_SHARE*localM,.1*wall),sizeM),off=.55*wall,reach=Math.asin(a/R)+off/R;
 return [...toe,...[at(-a-off,0),at(a+off,0),at(0,reach),at(0,-reach)].map((centre):ShoeMeshBall=>({centre,radiusM:.6*wall+small,sizeM:small,growth:1.5}))];
}
export function configureTrunnionField(gmsh:GmshApi,p:CylindricalNozzleMeshProfile,maxSize:number,localM:number,collect:number[]):number{
 if(!(localM>0&&localM<=maxSize))throw Error("Custom junction size must be positive and not exceed the maximum mesh size.");
 const balls=trunnionToeBalls(p,localM),f=gmsh.model.mesh.field;
 for(const {centre:c,radiusM,sizeM,growth} of balls){const tag=f.add("Ball");collect.push(tag);for(const [k,v] of Object.entries({XCenter:c[0],YCenter:c[1],ZCenter:c[2],Radius:radiusM,Thickness:Math.max(.02,growth*(maxSize-sizeM)),VIn:sizeM,VOut:maxSize}))f.setNumber(tag,k,v);}
 return Math.min(...balls.map(b=>b.sizeM));
}
