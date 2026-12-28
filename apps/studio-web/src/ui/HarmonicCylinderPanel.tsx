import {useState} from "react";
import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,type FeaStudySpec,type FeaResultPayload,type SolidNode,type Vec3} from "@g3d/core-contracts";
/** Actual CAD spool only; no preset geometry or automatic model construction. */
export function harmonicSetup(node:SolidNode,waves:number,amplitudePa:number):Pick<FeaStudySpec,"harmonicCylinder"|"constraints"|"loads">{
 const m=node.metadata,ri=Number(m?.pvIdM)/2,t=Number(m?.pvWtM),L=Number(m?.pvLengthM);
 if(m?.pvKind!=="pipe_spool"||![ri,t,L,amplitudePa].every(Number.isFinite)||Math.min(ri,t,L)<=0||!Number.isInteger(waves)||waves<2||waves>32||amplitudePa<=0||node.transform.scale.some(x=>Math.abs(x-1)>1e-9))throw Error("Use an unscaled cylindrical spool with positive dimensions, harmonic order 2–32 and positive amplitude.");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),origin=p([0,-L/2,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),axis=dir([0,1,0]),radialReference=dir([0,0,1]),transverse=dir([1,0,0]);
 const tol=t*.2,Rm=ri+t/2;
 const face=(entityId:number,point:Vec3,n:Vec3)=>({nodeId:node.id,kind:"face" as const,entityId,signature:`pt:${p(point).join(",")}|n:${dir(n).join(",")}|tol:${tol}`});
 const left=face(930001,[0,-L/2,Rm],[0,-1,0]),right=face(930002,[0,L/2,Rm],[0,1,0]),skin=face(930003,[0,0,ri],[0,0,-1]);
 skin.signature+=`|cylinder:${ri},${Rm}|axis:${axis.join(",")}|origin:${origin.join(",")}`;
 return {harmonicCylinder:{origin,axis,radialReference,lengthM:L,meanRadiusM:Rm,surfaceRadiusM:ri,waves,amplitudePa,geometryKey:attachmentGeometryKey(node)},constraints:[{id:"harmonic_rim_1",kind:"sliding",targets:[left,right],normalOverride:radialReference},{id:"harmonic_rim_2",kind:"sliding",targets:[left,right],normalOverride:transverse}],loads:[{id:"harmonic_cylinder_pressure",kind:"pressure",targets:[skin],pressurePa:amplitudePa}]};
}
export function HarmonicCylinderPanel({node,study,result,onChange}:{node:SolidNode;study:FeaStudySpec;result:FeaResultPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const [waves,W]=useState(study.harmonicCylinder?.waves??2),[amp,A]=useState((study.harmonicCylinder?.amplitudePa??1e6)/1e6),[error,E]=useState("");
 return <details className="rounded border border-sky-800 p-2 text-[11px]" open={Boolean(study.harmonicCylinder)}>
 <summary className="font-semibold text-sky-300">Harmonic cylinder pressure</summary>
 <p>Outward p₀ cos(nθ) sin(πx/L). Both rims held round without rotational fixity; one axial datum removes rigid translation. Use a blank pipe spool. Apply replaces existing study loads/restraints. Solid pressure is area-scaled to equivalent midsurface traction for this comparison.</p>
 <div className="grid grid-cols-2 gap-1"><label>Wave order n<input type="number" className="w-full bg-slate-950" min={2} max={32} value={waves} onChange={e=>W(Number(e.target.value))}/></label><label>Amplitude p₀ (MPa)<input type="number" className="w-full bg-slate-950" value={amp} onChange={e=>A(Number(e.target.value))}/></label></div>
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{const setup=harmonicSetup(node,waves,amp*1e6);onChange({...study,...setup,radialThermal:undefined,bearingStudy:undefined,bucklingCylinder:undefined,analysisType:"linear_static",meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}});E("")}catch(e){E(String(e))}}}>Apply harmonic pressure and source restraints</button>
 {study.harmonicCylinder&&<p>Applied n={study.harmonicCylinder.waves}, p₀={study.harmonicCylinder.amplitudePa/1e6} MPa. {result?.harmonicRadialAmplitudeM!==undefined&&result.harmonicSettingsKey===JSON.stringify([study.harmonicCylinder,study.meshSettings])&&<>Projected radial amplitude: <b>{(result.harmonicRadialAmplitudeM*1000).toFixed(6)} mm</b>. Equilibrium is normalized by sums of absolute nodal forces and moments, since this load is self-equilibrating.</>}</p>}
 {error&&<p role="alert">{error}</p>}
 </details>;
}
