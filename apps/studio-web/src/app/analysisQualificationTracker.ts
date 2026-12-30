import {analysisInputSha,analysisMeshSha,normalizeAnalysisStudy,assertCurrentFaceBindings,auditCornerTopology,auditNamedRegions,convergenceStudySha,convergenceMetrics,compareMeshLevels,shoeWeldStress,type FeaStudySpec,type Generic3dDocument,type MeshLevelReceipt} from "@g3d/core-contracts";
import type {SimulationRunOutput} from "../ui/SimulateInspector";
/** Runtime-only bounded receipts. Reopening and rerunning recreates evidence;
 * a historical or missing result is never called fresh. */
export function createQualificationTracker(){
 const histories=new Map<string,MeshLevelReceipt[]>();
 return async (doc:Generic3dDocument,study:FeaStudySpec,out:SimulationRunOutput)=>{
  const mesh=out.mesh;
  mesh.meshQualification={topology:auditCornerTopology(mesh),regions:auditNamedRegions(doc,study,mesh)};
  if(!out.staticResult||study.analysisType!=="linear_static"||study.bearingStudy||out.staticResult.contactAudit||mesh.meshQualification.topology.status!=="measured"||mesh.meshQualification.topology.connectedComponents!==1||mesh.meshQualification.topology.orientationConflicts!==0)return;
  const key=await convergenceStudySha(doc,study),sha=mesh.engineeringReceipt?.meshSha256;
  if(!key||!sha)return;
  const list=(histories.get(key)??[]).filter(l=>l.meshSha!==sha);
  list.push({meshSha:sha,elements:mesh.qualityStats.elementCount,metrics:convergenceMetrics(out.staticResult),weldStress:shoeWeldStress(out.staticResult)});
  histories.delete(key);histories.set(key,list.slice(-6));
  if(histories.size>12)histories.delete(histories.keys().next().value!);
  mesh.meshQualification.convergence=compareMeshLevels(list);
 };
}

export async function beginEngineeringReceipt(doc:Generic3dDocument,study:FeaStudySpec){
 const normalized=normalizeAnalysisStudy(doc,study);assertCurrentFaceBindings(doc,normalized);
 return {normalized,inputSha256:await analysisInputSha(doc,normalized)};
}
export async function finishEngineeringReceipt(study:FeaStudySpec,inputSha256:string|null,out:SimulationRunOutput){
 const mesh=out.mesh;
 mesh.engineeringReceipt={schema:"g3d-engineering-receipt/1",inputSha256,meshSha256:await analysisMeshSha(mesh),wasmSha256:out.staticResult?.kernelWasmSha256??out.modalResult?.kernelWasmSha256??out.thermalResult?.kernelWasmSha256??null,
  analysisType:study.analysisType,targetNodeIds:study.targetNodeIds,formulation:out.staticResult?.solverUsed==="rust_shell_cst_dkt"?"wrc_polar_cst_dkt":mesh.shellMeta?.isShellMesh?"general_shell_cst_dkt":mesh.elementType};
}
