import {matchGroups} from "./rustConfigAdapter";
import {resolveStudyMaterial} from "./memoryEstimator";
import type {Generic3dDocument,FeaStudySpec,VolumeMeshPayload} from "@g3d/core-contracts";
export function buildShellThermalConfig(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload){
 const p=resolveStudyMaterial(doc,study).props,t=mesh.shellMeta;if(!t?.isShellMesh)throw Error("Not a shell thermal mesh.");
 const boundaries=[];
 for(const b of study.thermalSettings?.boundaries??[]){
  const g=matchGroups(b.targets,mesh);if(!g.length)throw Error("Unmapped shell thermal boundary "+b.id);
  if(b.kind==="fixed_temp")boundaries.push({kind:"fixed_temperature",node_indices:[...new Set(g.flatMap(f=>Array.from(f.nodeIndices)))],temperature:b.temperatureC});
  else{
   const surface_tris=g.flatMap(f=>Array.from(f.surfaceTris??[])),edge_segments=g.flatMap(f=>Array.from(f.edgeSegments??[]));
   if(!surface_tris.length&&!edge_segments.length)throw Error("Thermal boundary lacks a resolved shell face or edge.");
   boundaries.push(b.kind==="convection"?{kind:"convection",surface_tris,edge_segments,h_w_m2k:b.hWm2K,ambient_temp:b.ambientTempC}:{kind:"heat_flux",surface_tris,edge_segments,flux_w_m2:b.fluxWm2});
  }
 }
 return {conductivity_w_mk:p.thermalConductivityWmK??50,default_thickness_m:t.defaultThicknessM,element_thicknesses_m:t.elementThicknessesM?Array.from(t.elementThicknessesM):null,boundaries};
}
