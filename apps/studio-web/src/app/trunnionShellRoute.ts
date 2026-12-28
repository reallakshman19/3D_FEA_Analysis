import type {FeaStudySpec,SolidNode} from "@g3d/core-contracts";
/** Closed carrier midsurface is valid for centered hollow dummy attachments
 * under the explicit three source face groups; do not silently reinterpret
 * pressure or arbitrary face constraints as this structured model. */
export function closedTrunnionProjection(node:SolidNode|undefined,study:FeaStudySpec):number|undefined{
 const m=node?.metadata;if(!m||m.pvKind!=="nozzle_on_shell"||m.pvAttachmentKind!=="trunnion"||m.pvTrunnionConstruction!=="HOLLOW"||m.pvAttachments||m.pvHostShape&&m.pvHostShape!=="CYLINDER"||study.analysisType!=="linear_static")return;
 const L=Number(m.pvLengthM),station=Number(m.pvStationM),h=Number(m.pvNozzleHeightM);
 if(!(L>0&&h>0&&Math.abs(station-L/2)<1e-8)||Number(m.pvPadOdM)>0)return;
 const ids=new Set([900001,900002,900003]);
 if(!study.constraints.length||study.constraints.some(c=>!("targets" in c)||c.targets.some(t=>!ids.has(t.entityId)))||!study.loads.length||study.loads.some(l=>l.kind!=="wrench"||l.targets.some(t=>t.entityId!==900003)))return;
 return h;
}
