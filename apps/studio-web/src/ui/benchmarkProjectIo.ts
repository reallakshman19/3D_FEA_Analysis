import {normalizeAnalysisStudy,type Generic3dDocument,type FeaStudySpec} from "@g3d/core-contracts";
import {parseProjectJson} from "../state/projectArchive";
import {damagedPartMessage} from "./partDataCheck";
export function withActiveStudy(doc:Generic3dDocument,study:FeaStudySpec):Generic3dDocument{
 const {cachedMeshAssetHash,cachedResultAssetHash,...safe}=normalizeAnalysisStudy(doc,study);
 return {...doc,studies:{[study.id]:safe}};
}
export function readBenchmarkProject(text:string):{document:Generic3dDocument;study:FeaStudySpec}{
 let document:Generic3dDocument;
 try{document=parseProjectJson(text);}catch(e){throw e instanceof SyntaxError?Error("This is not a complete project file. It may be cut short or changed by another program. Open an earlier copy of it."):e;}
 const damaged=damagedPartMessage(document);if(damaged)throw Error(damaged);
 if(Object.values(document.nodes).some(n=>n.type==="imported_mesh"))throw Error("This JSON reader supports parametric geometry only; imported-asset project archives need their assets.");
 const studies=Object.values(document.studies??{});
 if(studies.length!==1)throw Error("Expected a single explicitly saved active analysis study.");
 const study=studies[0];
 if(!study||typeof study.id!=="string"||!Array.isArray(study.targetNodeIds)||
 !study.targetNodeIds.every(id=>document.nodes[id])||!Array.isArray(study.constraints)||!Array.isArray(study.loads)||!study.meshSettings||
 !["linear_static","shell_nozzle","modal","buckling","thermal_steady","coupled_thermal_static"].includes(study.analysisType))throw Error("Saved analysis study is invalid.");
 for(const x of [...study.constraints,...study.loads]){
  if("targets" in x&&(!Array.isArray(x.targets)||!x.targets.every(t=>document.nodes[t.nodeId])))throw Error("Saved study contains missing geometry targets.");
 }
 // A legacy raw-primitive save may have an empty target list. Resolve exactly
 // as the solver does, not from a guessed new body or a stale cached result.
 const normalized=withActiveStudy(document,study);
 return {document:normalized,study:normalized.studies![study.id]};
}
