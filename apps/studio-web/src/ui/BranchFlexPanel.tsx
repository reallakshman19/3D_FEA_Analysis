import {saveCodeReceipt} from "./CodeQualificationPanel";
import {withoutAutoMesh} from "./shoeStressMesh";
import {useState} from "react";
import {trunnionEmpiricalFlex,attachmentGeometryKey,normalizeVec3,ZERO_WRC,type SolidNode,type BranchMode,type BranchRunEnds,type BranchBeamConvention,type FeaStudySpec,type FeaResultPayload,type Generic3dDocument} from "@g3d/core-contracts";
import {readPvSpecFromNode} from "./pvPipingBuilder";
import {buildWrcBenchmarkFaceActions} from "./pvWrcFaceActions";
export function branchSetup(node:SolidNode,mode:BranchMode,momentNm:number,E:number,nu:number,runEnds:BranchRunEnds="one",beamConvention:BranchBeamConvention="epri"):Pick<FeaStudySpec,"branchFlex"|"constraints"|"loads">{
 const s=readPvSpecFromNode(node);
 if(!s||s.kind!=="nozzle_on_shell"||s.hostShape&&s.hostShape!=="CYLINDER"||(s.attachmentKind!=="nozzle"&&!(s.attachmentKind==="trunnion"&&s.trunnionConstruction==="HOLLOW"))||s.additionalAttachments?.length||(s.attachmentKind==="nozzle"&&s.repadThicknessM>0)||s.designPressurePa>0||Math.abs((s.attachmentStationM??s.lengthM/2)-s.lengthM/2)>1e-8||!Number.isFinite(momentNm)||momentNm<=0||!(E>0)||!Number.isFinite(nu)||nu<=-1||nu>=.5)throw Error("Use an open unreinforced branch or hollow dummy trunnion centered on an unpressurized cylindrical run.");
 const trunnion=s.attachmentKind==="trunnion";
 if(runEnds!=="one"&&runEnds!=="both")throw Error("Select a source run-end fixture.");
 const w={...ZERO_WRC,[mode==="inPlane"?"Ml":mode==="outOfPlane"?"Mc":"Mt"]:-momentNm};
 const a=buildWrcBenchmarkFaceActions(node.id,s,w,node.transform),clamp=a.constraints[0].targets[0],right=a.constraints[0].targets[1],wrench=a.loads[0];
 if(wrench?.kind!=="wrench"||!wrench.targets[0])throw Error("No branch tip.");
 const tip=wrench.targets[0];
 // Extract along the actual world-space moment applied by the study, not a
 // second independently reconstructed axis that might diverge after rotation.
 const rotationAxis=normalizeVec3([wrench.momentNm[0]/momentNm,wrench.momentNm[1]/momentNm,wrench.momentNm[2]/momentNm]);
 const constraints:FeaStudySpec["constraints"]=[{id:"branch_run_fixed",kind:"fixed",targets:[clamp]},{id:"branch_run_rigid",kind:trunnion||runEnds==="both"?"fixed":"rigid_ring",targets:[right]},{id:"branch_cap_rigid",kind:"rigid_ring",targets:[tip]}],loads=a.loads.map(l=>({...l,id:"branch_unit_wrench"}));
 return {branchFlex:{...(trunnion?{}:{runEnds,beamConvention}),actionKey:JSON.stringify([constraints,loads]),geometryKey:attachmentGeometryKey(node),connection:trunnion?"trunnion":"branch",mode,momentNm,rotationAxis,elasticModulusPa:E,poissonsRatio:nu,runLengthM:s.lengthM,projectionM:s.nozzleHeightM,runOdM:s.innerDiameterM+2*s.wallThicknessM,runWallM:s.wallThicknessM,branchOdM:s.nozzleOdM,branchWallM:s.nozzleWallM},constraints,loads};
}
export function BranchFlexPanel({node,doc,study,result,onChange}:{node:SolidNode;doc:Generic3dDocument;study:FeaStudySpec;result?:FeaResultPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const [mode,M]=useState<BranchMode>(study.branchFlex?.mode??"inPlane"),[force,F]=useState(study.branchFlex?.momentNm??1000),[err,E]=useState("");
 const trunnion=node.metadata?.pvAttachmentKind==="trunnion";
 const [runEnds,R]=useState<BranchRunEnds>(study.branchFlex?.runEnds??"one");
 const [beamConvention,B]=useState<BranchBeamConvention>(study.branchFlex?.beamConvention??"epri");
 const a=result?.branchFlexResult?.key===JSON.stringify(study.branchFlex)?result?.branchFlexResult?.beamAudit:undefined;
 const material="materialId" in node?doc.materials[node.materialId]?.engineering:undefined;
 return <details className="rounded border border-sky-800 p-2 text-[11px]" open={Boolean(study.branchFlex)}>
 <summary className="font-semibold text-sky-300">{trunnion?"Trunnion flexibility k · EPRI TR-110162":"Branch flexibility k · EPRI TR-110996"}</summary>
 <p>{trunnion?"Hollow dummy trunnion; both carrier ends fixed, rigid attachment cap, carrier wall remains intact.":"Open tee; explicit EPRI LC1–3 or LC7–9 run-end fixture, rigid branch cap. Existing one-end fixture remains default."} Apply replaces prior study loads/restraints. Reference material is elastic-only; no design-strength claim. C/SIF requires source-defined stress recovery, not global peak.</p>{study.meshSettings.useWrcPolarBenchmark&&<p className="text-amber-300">Apply the source load first to leave the polar screening route and unlock explicit mesh settings.</p>}
 {!trunnion&&<label>Branch run-end fixture<select className="w-full bg-slate-950" value={runEnds} onChange={e=>R(e.target.value as BranchRunEnds)}><option value="one">LC1–3: one end fixed, opposite free rigid ring</option><option value="both">LC7–9: both run ends fixed</option></select></label>}
 {!trunnion&&<label>Beam subtraction convention<select className="w-full bg-slate-950" value={beamConvention} onChange={e=>B(e.target.value as BranchBeamConvention)}><option value="epri">Published EPRI (1.3 torsion factor)</option><option value="material">Material-consistent shear (1 + ν)</option></select></label>}
 <label>Branch moment direction<select className="w-full bg-slate-950" value={mode} onChange={e=>M(e.target.value as BranchMode)}><option value="inPlane">In-plane (ML)</option><option value="outOfPlane">Out-of-plane (MC)</option><option value="torsion">Torsion (MT)</option></select></label>
 <label>Branch unit moment (N·m)<input type="number" className="w-full bg-slate-950" value={force} onChange={e=>F(Number(e.target.value))}/></label>
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{if(!material)throw Error("Select engineering material");const a=branchSetup(node,mode,force,material.youngsModulusPa,material.poissonsRatio,runEnds,beamConvention);onChange({...study,...a,trunnionHotspot:undefined,analysisType:"linear_static",harmonicCylinder:undefined,radialThermal:undefined,meshSettings:{...withoutAutoMesh(study.meshSettings),useWrcPolarBenchmark:false}});E("")}catch(e){E(String(e))}}}>Apply branch moment and rigid rings</button>
 {study.branchFlex?.connection==="trunnion"&&!Number(node.metadata?.pvPadUnrolledWidthM)&&<p>Empirical EPRI §7 k: {trunnionEmpiricalFlex(study.branchFlex).value?.toFixed(6)??"out of range"} (separate regression, not FE).</p>}
 {study.branchFlex&&<button type="button" className="block text-amber-300" onClick={()=>onChange({...study,branchFlex:undefined,constraints:[],loads:[]})}>Clear branch study</button>}
 {result?.branchFlexResult&&result.branchFlexResult.key===JSON.stringify(study.branchFlex)&&<p>{study.branchFlex?.connection==="trunnion"?"Both carrier ends fixed":study.branchFlex?.runEnds==="both"?"LC7–9 both ends fixed":"LC1–3 one end fixed"}; k = <b>{result.branchFlexResult.flexibilityK.toFixed(6)}</b>; cap rotation {result.branchFlexResult.rotationRad.toExponential(4)} rad; beam {result.branchFlexResult.beamRotationRad.toExponential(4)} rad; rigid fit residual {result.branchFlexResult.rigidFitResidualM.toExponential(2)} m.</p>}
 {result?.branchFlexResult&&result.branchFlexResult.key===JSON.stringify(study.branchFlex)&&result.branchFlexResult.capNodeCentroidM&&<button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>saveCodeReceipt("branch-flex-actual.json",{schema:"branch-flex-observation/1",authority:"physical FE diagnostic, not code or source qualification",nodeTransform:node.transform,study:{settings:study.branchFlex,mesh:study.meshSettings,loads:study.loads,constraints:study.constraints},solver:result.solverUsed,dofCount:result.dofCount,result:result.branchFlexResult})}>Export actual branch flexibility receipt</button>}
 {a&&<div>
 <p>Beam convention: {a.selected.convention==="epri"?"published EPRI":a.selected.convention==="material"?"material-consistent":"source trunnion thin-wall"} (torsion factor {a.selected.torsionFactor.toFixed(4)}). Branch {a.selected.branchRotationRad.toExponential(4)} rad; run {a.selected.runRotationRad.toExponential(4)} rad; junction residual {a.junctionRotationRad.toExponential(4)} rad. Off-axis rotation {a.orthogonalRotationRad===undefined?"not extracted":a.orthogonalRotationRad.toExponential(2)+" rad"}.</p>
 {a.epriK!==undefined&&<p>FE k with EPRI subtraction: {a.epriK.toFixed(6)}; material-consistent FE k: {a.materialK.toFixed(6)}. Compare published benchmark values only using the published convention; the alternate is a mechanics sensitivity, not a retuned reference.</p>}
 </div>}
 {result?.branchFlexResult&&result.branchFlexResult.key===JSON.stringify(study.branchFlex)&&result.branchFlexResult.stressIndex&&<p className="text-amber-300">Provisional C = {result.branchFlexResult.stressIndex.candidateC?.toFixed(4)??"not evaluated"}, C/2-based i = {result.branchFlexResult.stressIndex.candidateSif?.toFixed(4)??"held"}; sampled run {result.branchFlexResult.stressIndex.stationCounts.run}/64 and branch {result.branchFlexResult.stressIndex.stationCounts.branch}/64. {result.branchFlexResult.stressIndex.reason}</p>}
 {result?.branchFlexResult&&result.branchFlexResult.key===JSON.stringify(study.branchFlex)&&result.branchFlexResult.stressIndex?.elementRecovery&&(()=>{const r=result.branchFlexResult.stressIndex.elementRecovery;return <p className="text-amber-300">Element-centroid provisional C = {r.candidateC?.toFixed(4)??"held"}; C/2-based i = {r.candidateSif?.toFixed(4)??"held"}; run {r.stationCounts.run}/64, branch {r.stationCounts.branch}/64; support {(r.maxSupportDistanceM*1000).toFixed(2)} mm. {r.reason}</p>})()}
 {err&&<p role="alert">{err}</p>}
 </details>;
}
