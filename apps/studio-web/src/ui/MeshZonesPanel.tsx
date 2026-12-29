import {meshZoneGeometryKey,type FeaStudySpec,type Generic3dDocument,type MeshRefinementZone,type Vec3} from "@g3d/core-contracts";
import {useState} from "react";
type Props={doc:Generic3dDocument;study:FeaStudySpec;targetId:string|undefined;pickedPoint?:Vec3;onChange:(s:FeaStudySpec)=>void};
export function MeshZonesPanel({doc,study,targetId,pickedPoint,onChange}:Props){
 const zones=study.meshSettings.refinementZones??[],[shape,S]=useState<"sphere"|"box">("sphere");
 const change=(v:MeshRefinementZone[])=>onChange({...study,meshSettings:{...study.meshSettings,refinementZones:v}});
 const set=(id:string,p:Partial<MeshRefinementZone>)=>change(zones.map(z=>z.id===id?{...z,...p}:z));
 const add=(center?:Vec3)=>{
  if(!targetId||zones.length>=32)return;const target=doc.nodes[targetId],h=study.meshSettings.localJunctionElementSizeM??(study.meshSettings.maxElementSizeM!==undefined?study.meshSettings.maxElementSizeM*.25:.01);
  change([...zones,{id:"mz_"+Date.now().toString(36)+"_"+zones.length,name:"Zone "+(zones.length+1),enabled:true,shape,centerM:[...(center??target.transform.position)] as Vec3,radiusM:h*4,halfSizeM:[h*4,h*4,h*4],targetSizeM:h,transitionM:h*4,targetNodeId:targetId,geometryKey:meshZoneGeometryKey(doc,targetId)}]);
 };
 const structured=study.meshSettings.formulation==="shell_5dof"&&(Boolean(study.radialThermal)||Boolean(study.bearingStudy)||Boolean(study.shoeStudy)||study.branchFlex?.connection==="trunnion");
 return <details className="rounded border border-cyan-700 bg-slate-950/60 p-2 text-[11px]" open={zones.length>0}>
 <summary className="font-semibold text-cyan-300">Mesh Zones · {zones.filter(z=>z.enabled).length} enabled</summary>
 <p className="text-slate-400">Pick a physical point on the canvas or set world coordinates. Finite zones combine by minimum size; graded transition avoids abrupt elements. Solid and general Gmsh shell supported. Audit marks coarse when actual local P90 edge exceeds 1.5× requested size.</p>
 {structured&&<p className="text-amber-300">Structured shell routes use conservative projected grid refinement (may refine a stripe beyond the zone); thick radial layer FE uses through-wall layers instead. Inspect the actual zone audit.</p>}
 <label>Zone shape<select className="w-full bg-slate-900" value={shape} onChange={e=>S(e.target.value as typeof shape)}><option value="sphere">Sphere</option><option value="box">Box</option></select></label>
 <div className="grid grid-cols-2 gap-1"><button type="button" disabled={!targetId||!pickedPoint||zones.length>=32} className="rounded bg-cyan-800 p-1 disabled:opacity-40" onClick={()=>add(pickedPoint)}>Add at selected point</button><button type="button" disabled={!targetId||zones.length>=32} className="rounded bg-cyan-800 p-1 disabled:opacity-40" onClick={()=>add()}>Add coordinate zone</button></div>
 {zones.map((z,i)=>{
 const stale=!targetId||z.targetNodeId!==targetId||z.geometryKey!==meshZoneGeometryKey(doc,targetId);
 const n=(key:"radiusM"|"targetSizeM"|"transitionM",label:string)=> <label key={key}>{label}<input className="w-full bg-slate-900" aria-label={`Zone ${i+1} ${label}`} type="number" min={key==="transitionM"?0:.001} step={.5} value={z[key]*1000} onChange={e=>set(z.id,{[key]:Number(e.target.value)/1000})}/></label>;
 return <section key={z.id} className="mt-2 space-y-1 rounded border border-slate-700 p-1.5">
 <div className="flex items-center gap-1"><input aria-label={`Enable zone ${i+1}`} type="checkbox" checked={z.enabled} onChange={e=>set(z.id,{enabled:e.target.checked})}/><input aria-label={`Zone ${i+1} name`} className="min-w-0 flex-1 bg-slate-900" value={z.name} onChange={e=>set(z.id,{name:e.target.value})}/><button type="button" aria-label={`Remove zone ${i+1}`} className="text-rose-300" onClick={()=>change(zones.filter(a=>a.id!==z.id))}>×</button></div>
 <label>Geometry<select aria-label={`Zone ${i+1} geometry`} value={z.shape} onChange={e=>set(z.id,{shape:e.target.value as typeof z.shape})} className="w-full bg-slate-900"><option value="sphere">Sphere</option><option value="box">Box</option></select></label>
 <div className="grid grid-cols-3 gap-1">{["X","Y","Z"].map((a,j)=><label key={a}>Centre {a} (mm)<input type="number" aria-label={`Zone ${i+1} centre ${a} (mm)`} className="w-full bg-slate-900" value={z.centerM[j]*1000} onChange={e=>set(z.id,{centerM:z.centerM.map((v,k)=>k===j?Number(e.target.value)/1000:v) as Vec3})}/></label>)}</div>
 {z.shape==="sphere"?n("radiusM","Radius (mm)"):<div className="grid grid-cols-3 gap-1">{["X","Y","Z"].map((a,j)=><label key={a}>Box {a} (mm)<input type="number" aria-label={`Zone ${i+1} box ${a} (mm)`} className="w-full bg-slate-900" value={z.halfSizeM[j]*2000} onChange={e=>set(z.id,{halfSizeM:z.halfSizeM.map((v,k)=>k===j?Number(e.target.value)/2000:v) as Vec3})}/></label>)}</div>}
 <div className="grid grid-cols-2 gap-1">{n("targetSizeM","Element size (mm)")}{n("transitionM","Transition (mm)")}</div>
 {stale&&<p className="text-amber-300">Stale target. <button type="button" className="underline" disabled={!targetId} onClick={()=>targetId&&set(z.id,{targetNodeId:targetId,geometryKey:meshZoneGeometryKey(doc,targetId)})}>Confirm current world zone</button></p>}
 </section>})}
 </details>;
}
