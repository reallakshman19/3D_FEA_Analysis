import {useState} from "react";
import {harmonicSetup} from "./HarmonicCylinderPanel";
import type {FeaStudySpec,SolidNode,FeaLoad,Vec3} from "@g3d/core-contracts";
export function BucklingCylinderPanel({node,study,onChange}:{node:SolidNode;study:FeaStudySpec;onChange:(s:FeaStudySpec)=>void}){
 const [p,P]=useState((study.bucklingCylinder?.amplitudePa??.5e6)/1e6),[err,E]=useState("");
 const [direction,D]=useState<"fixed"|"follower">(study.bucklingCylinder?.pressureDirection??"fixed");
 const [closed,C]=useState(study.bucklingCylinder?.closedEndThrust??false);
 const applied=study.bucklingCylinder;
 function apply(){
  try{
   const a=harmonicSetup(node,2,p*1e6),{waves:_,...b}=a.harmonicCylinder!,ro=2*b.meanRadiusM-b.surfaceRadiusM;
   const pt=b.origin.map((o,k)=>o+b.axis[k]*b.lengthM/2+ro*b.radialReference[k]);
   const loads:FeaLoad[]=[{id:"buckling_reference_pressure",kind:"pressure",pressurePa:p*1e6,targets:[{nodeId:node.id,kind:"face",entityId:930003,signature:`pt:${pt.join(",")}|n:${b.radialReference.join(",")}`}]}];
   if(closed){
    const force=p*1e6*Math.PI*b.meanRadiusM**2;
    const [left,right]=a.constraints[0].targets;
    [left,right].forEach((target,i)=>loads.push({id:"buckling_end_thrust_"+i,kind:"force",vectorN:b.axis.map(v=>v*force*(i?-1:1)) as Vec3,targets:[target]}));
   }
   onChange({...study,...a,bucklingCylinder:{...b,pressureDirection:direction,closedEndThrust:closed},harmonicCylinder:undefined,bearingStudy:undefined,radialThermal:undefined,loads,analysisType:"buckling",meshSettings:{...study.meshSettings,formulation:"shell_5dof",useWrcPolarBenchmark:false}});E("");
  }catch(e){E(String(e))}
 }
 return <details className="rounded border border-sky-800 p-2 text-[11px]" open={Boolean(applied)}><summary className="font-semibold text-sky-300">External pressure buckling – ring-held cylinder</summary>
 <p>Physical prestress, geometric stiffness and eigenmodes; simply supported end rings and one axial datum. Linear elastic perfect-shell stability only, not collapse or code allowable pressure.</p>
 <label>Reference pressure (MPa)<input type="number" className="w-full bg-slate-950" value={p} onChange={e=>P(Number(e.target.value))}/></label>
 <label>Pressure direction<select className="w-full bg-slate-950" value={direction} onChange={e=>D(e.target.value==="follower"?"follower":"fixed")}>
 <option value="fixed">Fixed direction (geometric stiffness only)</option><option value="follower">Follower (shell pressure tangent)</option></select></label>
 <label className="flex items-center gap-2"><input type="checkbox" checked={closed} onChange={e=>C(e.target.checked)}/>Closed ends — hydrostatic axial thrust</label>
 {closed&&<p>End-cap idealization: equal and opposite axial dead-load resultants pπRₘ² at the two separate rims; no explicit cap shell or follower cap tangent.</p>}
 {direction==="follower"&&<p className="text-amber-300">Follower linearization is currently available for 5-DOF shell only. Physical solid follower result is held, not replaced by a fixed-direction result.</p>}
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={apply}>Apply external pressure and ring restraints</button>
 {applied&&<p>Applied: {applied.pressureDirection==="follower"?"follower pressure (symmetric load tangent)":"fixed direction pressure"}, {applied.closedEndThrust?`closed ends, ${(applied.amplitudePa*Math.PI*applied.meanRadiusM**2/1000).toFixed(3)} kN per end`:"open ends, no axial thrust"}. Reference pressure {(applied.amplitudePa/1e6).toFixed(4)} MPa.</p>}
 {err&&<p role="alert">{err}</p>}</details>;
}
