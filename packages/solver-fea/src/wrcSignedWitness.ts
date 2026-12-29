import {wrcSourceStationM,type ShellNozzleStudySettings,type WrcSignedWitness,type WrcSignedReferencePoint} from "@g3d/core-contracts";
import type {evaluateWrcRoundAttachment} from "./wrc537Cylindrical";
const locs=new Set(["Au","Al","Bu","Bl","Cu","Cl","Du","Dl"]);
/** Solved input receipt, never derived from subsequent UI edits. Pressure values are point superposition, not coupled FE. */
export function makeWrcSignedWitness(s:ShellNozzleStudySettings,material:{elasticModulusPa:number;poissonsRatio:number},locations:ReturnType<typeof evaluateWrcRoundAttachment>,points:readonly unknown[]):WrcSignedWitness{
 const valid=(p:unknown):p is WrcSignedReferencePoint=>{if(!p||typeof p!=="object")return false;const r=p as Record<string,unknown>;return typeof r.location==="string"&&locs.has(r.location)&&["circumferentialMpa","longitudinalMpa","shearMpa","stressIntensityMpa"].every(k=>typeof r[k]==="number"&&Number.isFinite(r[k]));};
 const pad=(s.padThicknessM??0)>0&&(s.padOdM??0)>s.attachmentOdM;
 return {schema:"wrc-polar-signed/1",method:"polar-CST-DKT",externalLocation:pad?"PAD_EDGE":"ATTACHMENT",polarSourceStationM:wrcSourceStationM(s.cylinderLengthM,s.attachmentStationM),settings:structuredClone(s),material:{elasticModulusPa:material.elasticModulusPa,poissonsRatio:material.poissonsRatio},analyticalLocations:locations.map(x=>({locationId:x.locationId,ok:x.result.ok,tier:x.result.tier,rows:x.result.ok?x.result.rows.map(r=>({...r})):[],notes:[...x.result.notes]})),pressureSuperpositionPoints:points.filter(valid).map(p=>({...p}))};
}
