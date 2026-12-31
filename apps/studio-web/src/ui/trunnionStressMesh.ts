import type {FeaStudySpec,SolidNode} from "@g3d/core-contracts";
import {PLAIN,withAutoMesh,type StressMesh} from "./shoeStressMesh";
/** Element counts up to which the browser solved the checked trunnions without running out of memory. */
const MOST={tet10:28_500,shell:60_000};
export interface TrunnionSize{outerRadiusM:number;wallM:number;lengthM:number;trunnionRadiusM:number;trunnionWallM:number;padM:number;/** How far the pad reaches beyond the trunnion, when the stress is read at its outer edge too. */padEdgeM?:number}
/** `wall` is the reduced pipe wall when the study uses one; the outside stays. */
export function trunnionSize(node:SolidNode,wall?:number,padEdge=false):TrunnionSize|null{
 const m=node.metadata??{},wallM=wall??Number(m.pvWtM),q={outerRadiusM:Number(m.pvIdM)/2+Number(m.pvWtM),wallM,lengthM:Number(m.pvLengthM),trunnionRadiusM:Number(m.pvNozzleOdM)/2,trunnionWallM:Number(m.pvNozzleWtM),padM:Number(m.pvRepadThickM??0)};
 return m.pvKind==="nozzle_on_shell"&&m.pvAttachmentKind==="trunnion"&&m.pvTrunnionConstruction==="HOLLOW"&&Object.values(q).every(Number.isFinite)&&q.wallM>0&&q.trunnionRadiusM>0?{...q,...(padEdge&&q.padM>0?{padEdgeM:Number(m.pvPadUnrolledWidthM)}:{})}:null;
}
/** Tet10 count near the toe and in the plain pipe, from meshes measured on seven trunnions. A pad on a thinned
 * wall needs many more, because the elements are sized to the wall and have to fill the pad as well. */
const nearToe=(q:TrunnionSize,h:number)=>4500+730*q.trunnionRadiusM/q.wallM*(1.6*q.wallM/h)**.8+(q.padM?Math.max(0,24_000*((q.wallM+q.padM)/h-1)):0);
const plainPipe=(q:TrunnionSize,h:number)=>9*2*Math.PI*q.outerRadiusM*q.lengthM/h**2;
/** What the finer elements along a pad edge and at its four reading places add, from meshes of 6 to 36 inch pipes. */
const padEdge=(q:TrunnionSize)=>q.padEdgeM?3800+130*(q.trunnionRadiusM+q.padEdgeM)/q.wallM:0;
export const trunnionElements=(q:TrunnionSize,toeM:number,farM:number)=>nearToe(q,toeM)+plainPipe(q,farM)+padEdge(q);
/** Mesh that brings a trunnion's toe stresses close to CalculiX. In Tet10 the toe gets 1.6-wall elements and the
 * mesher puts much smaller ones at the four reading points. A large or thin pipe gets coarser elements until the
 * browser can hold it. The plain wall comes first, but only up to a fifth of the pipe radius: beyond that it bends too
 * stiffly and the toe reads low (7% on a corroded 20 inch pipe). Then comes the toe, and both again if needed. When a pad edge is read too, the toe
 * gives way sooner: the band along that edge needs the elements more. The shell gets 0.3 walls around the toe. */
export function trunnionStressMesh(q:TrunnionSize,shell:boolean):StressMesh{
 const mm=(v:number)=>Math.round(v*2000)/2000,tenth=(v:number)=>Number(v.toFixed(4)),t=q.wallM;
 if(shell){
  const r=q.trunnionRadiusM-q.trunnionWallM/2,h=Math.max(.3*t,r/(28.6*(MOST.shell/(q.padM?21_600:16_100))**(1/1.6)));
  return {preset:"custom",minElementSizeM:tenth(h/3),maxElementSizeM:mm(Math.max(4*h,Math.min(4.3*t,q.outerRadiusM/3))),localJunctionElementSizeM:tenth(h)};
 }
 const R=q.outerRadiusM,most=q.trunnionRadiusM/2.5;let far=Math.min(4.3*t,R/2),toe=Math.min(1.6*t,far,most);
 for(const [widest,coarsest] of [[R/5.3,(q.padEdgeM?3.2:2.3)*t],[R/3,Infinity]]){
  while(far<widest&&trunnionElements(q,toe,far)>MOST.tet10)far*=1.03;
  while(toe<Math.min(far,most,coarsest)&&trunnionElements(q,toe,far)>MOST.tet10)toe*=1.03;
 }
 return {preset:"custom",minElementSizeM:tenth(.1*t),maxElementSizeM:mm(far),localJunctionElementSizeM:mm(toe)};
}
/** True when the browser cannot hold a solid mesh as fine as the ones checked against CalculiX: the plain pipe is then
 * coarse for its radius, and not because the wall is thick. */
export const coarserThanChecked=(node:SolidNode,study:FeaStudySpec,m:StressMesh)=>{
 const q=trunnionSize(node,study.trunnionHotspot?.wallM);return Boolean(q&&m.maxElementSizeM&&m.maxElementSizeM>.24*q.outerRadiusM&&m.maxElementSizeM>4.6*q.wallM);
};
/** The stress mesh for this trunnion and element type. Tet4 gives no toe stresses, so it keeps the plain mesh. */
export function trunnionMeshFor(node:SolidNode|undefined,study:FeaStudySpec):StressMesh|null{
 const q=node&&trunnionSize(node,study.trunnionHotspot?.wallM,study.trunnionHotspot?.load==="COMBINED"),s=study.meshSettings,form=s.formulation??(s.elementOrder===1?"tet4":"tet10");
 return q?form==="tet4"?PLAIN:trunnionStressMesh(q,form==="shell_5dof"):null;
}
/** Gives a trunnion toe stress study its stress mesh unless the user picked another one. */
export const withTrunnionMesh=(node:SolidNode|undefined,study:FeaStudySpec):FeaStudySpec=>study.trunnionHotspot?withAutoMesh(study,trunnionMeshFor(node,study)):study;
