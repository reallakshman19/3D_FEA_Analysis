import {sameMesh,type StressMesh} from "./shoeStressMesh";
import type {FeaStudySpec,ShoeStudyResult,VolumeMeshPayload} from "@g3d/core-contracts";
const NAMES:Record<string,string>={"shoe movement":"movement","shoe rotation":"rotation"};
/** Element size at the welds, in pipe walls, that the stress mesh reaches with some room. */
export const FINE_ENOUGH_WALLS=1.5;
/** Shoes of about 35,000 Tet10 elements ran out of browser memory, so stay below that. */
const MOST_ELEMENTS=30_000;
/** Next size as a share of this one: a 20% step, or less when that would pass the limit.
 * Undefined when there is no room for a useful step. */
export function finerStep(elements:number):number|undefined{
 const step=Math.max(.8,(elements/MOST_ELEMENTS)**(1/2.2));return step<=.93?step:undefined;
}
/** Tells the user if the solved mesh is fine enough at the shoe welds and what to press next. */
export function ShoeMeshCheck({study,wallM,stress,solved,mesh,errorText,onChange}:{study:FeaStudySpec;wallM:number;stress:StressMesh;solved?:ShoeStudyResult;mesh?:VolumeMeshPayload|null;errorText?:string|null;onChange:(s:FeaStudySpec)=>void}){
 const s=study.meshSettings,solid=s.formulation==="tet10",mm=(v:number)=>(1000*v).toFixed(1),size=solved?.weldElementM,walls=size?size/wallM:undefined,coarse=walls!==undefined&&walls>FINE_ENOUGH_WALLS;
 const same=sameMesh(s,stress),fineSet=s.preset==="custom"&&s.localJunctionElementSizeM!==undefined&&s.localJunctionElementSizeM<=stress.localJunctionElementSizeM!;
 const change=solved?mesh?.meshQualification?.convergence?.latest:undefined,weldPct=change?.weldStressPct,rows:[string,number|null][]=[...(change?.rows??[]).flatMap((r):[string,number|null][]=>NAMES[r.id]?[[NAMES[r.id],r.changePct]]:[]),...(weldPct===undefined?[]:[["largest weld stress",weldPct] as [string,number]])],moving=rows.some(([,v])=>v===null||Math.abs(v)>3);
 const step=finerStep(mesh?.qualityStats.elementCount??0),memory=Boolean(errorText&&/MEMORY|OutOfMemory/i.test(errorText));
 const resize=(by:number)=>{const cut=(v?:number)=>v===undefined?undefined:Number((v*by).toFixed(5));onChange({...study,meshSettings:{...s,minElementSizeM:cut(s.minElementSizeM),maxElementSizeM:cut(s.maxElementSizeM),localJunctionElementSizeM:cut(s.localJunctionElementSizeM)}});};
 return <div role="note" aria-label="Shoe mesh check" className="space-y-1 rounded border border-slate-700 p-1"><b>Mesh check</b>
  {errorText&&<p className="text-rose-300">The last solve stopped. {memory?`This mesh needs more memory than the browser allows. ${same?"Use a larger mesh.":"Use larger sizes, for example the stress mesh."}`:errorText}</p>}
  {!solid&&(fineSet&&s.localJunctionElementSizeM!<=.33*wallM?<p className="text-emerald-300">Stress mesh: {mm(s.localJunctionElementSizeM!)} mm at the shoe, smaller at plate ends. In the checked layouts its larger weld stresses were within 7% of CalculiX.</p>:<p className="text-amber-300">{fineSet?"This shoe is too long for the mesh that came closest to CalculiX, so its stress mesh is coarser. Expect the larger weld stresses":"In the checked layouts a plain shell mesh put the larger weld stresses"} up to 9% away from CalculiX{!fineSet&&(s.localJunctionElementSizeM??0)>.5*wallM?", and this one is coarser still":""}.{!fineSet&&" The stress mesh is closer and takes longer."}</p>)}
  {solid&&(walls===undefined?<p>Draft, Standard and Fine give almost the same elements at the shoe welds. Only the junction size makes them finer there, and the stress mesh sets it for you.</p>
   :coarse?<p className="text-amber-300">Too coarse at the welds. Elements there are about {mm(size!)} mm, {walls.toFixed(1)} times the {mm(wallM)} mm pipe wall. In the checked layouts, meshes like this were up to 29% away from CalculiX on the larger weld stresses. {!same||!fineSet?"Use the stress mesh and solve again.":step?"Make the mesh finer and solve again.":"This shoe needs more elements than the browser can solve at once, so refine one weld at a time with Mesh Zones."}</p>
   :<p className="text-emerald-300">Fine enough at the welds for a first answer. Elements there are about {mm(size!)} mm, {walls.toFixed(1)} times the {mm(wallM)} mm pipe wall.{!rows.length&&" To confirm it, make the mesh finer, solve again and compare."}</p>)}
  {rows.length>0&&<p className={moving||weldPct===undefined?"text-amber-300":"text-emerald-300"}>Your two finest meshes, {change!.fromElements.toLocaleString()} and {change!.toElements.toLocaleString()} elements: {rows.map(([n,v])=>`${n} ${v===null?"cannot be compared":`${v>=0?"+":""}${v.toFixed(1)}%`}`).join(", ")}. {moving?`The result still changes by more than 3%.${step?" Make the mesh finer and solve again.":""}`:weldPct===undefined?"These change by 3% or less. No weld stress could be compared.":"The result changes by 3% or less, which is a good sign but not a proof."}</p>}
  {(!fineSet||memory&&!same)&&<button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>onChange({...study,meshSettings:{...s,...stress,autoMesh:stress}})}>Use stress mesh ({mm(stress.localJunctionElementSizeM!)} mm at welds)</button>}
  {memory&&same&&<button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>resize(1.2)}>Use larger mesh ({mm(s.localJunctionElementSizeM!*1.2)} mm at welds)</button>}
  {fineSet&&!memory&&(same&&!solved||coarse&&!same)&&<p>Stress mesh is set. Press {solid?<>Mesh &amp; Solve</>:"Solve Shell FE"} to use it. It often takes 20 to 60 seconds. For a quick look, set the mesh density to Draft.</p>}
  {solid&&fineSet&&solved&&!coarse&&!step&&<p>This mesh is near the largest one the browser can solve. To go further, refine one weld with Mesh Zones or compare with the Shell model.</p>}
  {solid&&fineSet&&solved&&(!coarse||same)&&step&&<button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>resize(step)}>Make mesh finer ({mm(s.localJunctionElementSizeM!*step)} mm at welds)</button>}
 </div>;
}
export default ShoeMeshCheck;
