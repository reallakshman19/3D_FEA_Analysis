import {analysisInputSha, analysisMeshSha, canonicalEngineeringJson, engineeringFreshness, normalizeAnalysisStudy, assertCurrentFaceBindings, type FeaStudySpec,type Generic3dDocument,type VolumeMeshPayload} from "@g3d/core-contracts";
import type {ResolvedDeckInput} from "@g3d/exporter-fea";

/** Use the same material and physical target compiler as the native solver. Each
 * source ID is carried through expansion; compare the flattened config to that
 * of the whole study, never silently map a solver override as the user input. */
export async function resolveEngineeringExport(doc:Generic3dDocument, study:FeaStudySpec,mesh:VolumeMeshPayload):Promise<ResolvedDeckInput>{
 const s=normalizeAnalysisStudy(doc,study);
 assertCurrentFaceBindings(doc,s);
 const freshness=engineeringFreshness(mesh.engineeringReceipt,await analysisInputSha(doc,s),await analysisMeshSha(mesh),null);
 if(freshness==="stale"||freshness==="not_verified")throw Error("Current mesh and study identity not verified; rerun the study.");
 if(s.analysisType!=="linear_static"||s.bearingStudy||s.harmonicCylinder||s.bucklingCylinder||mesh.shellMeta?.isShellMesh&&s.meshSettings.useWrcPolarBenchmark&&s.shellNozzleSettings)throw Error("The solved route is not a supported linear-static deck export.");
 const {buildRustSolveConfig,buildRustGeneralShellConfig}=await import("@g3d/solver-fea");
 const build=mesh.shellMeta?.isShellMesh?buildRustGeneralShellConfig:buildRustSolveConfig;
 const config=build(doc,s,mesh);
 const loads=s.loads.flatMap(l=>build(doc,{...s,loads:[l]},mesh).loads.map(value=>({id:l.id,value})));
 const supports=s.constraints.flatMap(c=>build(doc,{...s,constraints:[c]},mesh).constraints.map(value=>({id:c.id,value})));
 if(canonicalEngineeringJson(loads.map(l=>l.value))!==canonicalEngineeringJson(config.loads)||
    canonicalEngineeringJson(supports.map(c=>c.value))!==canonicalEngineeringJson(config.constraints))throw Error("Solver-expanded loads or restraints differ from source inventory.");
 return {config,loads,supportIds:supports.map(c=>c.id),freshness};
}
