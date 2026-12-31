import {TRUNNION_BORE_FACE,TRUNNION_PRESSURE_ID,type FeaStudySpec,type SolidNode} from "@g3d/core-contracts";
/** Closed carrier midsurface is valid for centered hollow dummy attachments
 * under the explicit three source face groups and the study's own bore pressure; do not
 * silently reinterpret other pressure or arbitrary face constraints as this structured model. */
export function closedTrunnionProjection(node:SolidNode|undefined,study:FeaStudySpec):number|undefined{
 const m=node?.metadata;if(!m||m.pvKind!=="nozzle_on_shell"||m.pvAttachmentKind!=="trunnion"||m.pvTrunnionConstruction!=="HOLLOW"||m.pvAttachments||m.pvHostShape&&m.pvHostShape!=="CYLINDER"||study.analysisType!=="linear_static")return;
 const L=Number(m.pvLengthM),station=Number(m.pvStationM),h=Number(m.pvNozzleHeightM);
 if(!(L>0&&h>0&&Math.abs(station-L/2)<1e-8)||Number(m.pvPadOdM)>0)return;
 const bore=study.loads.find(l=>l.id===TRUNNION_PRESSURE_ID);
 if(bore&&Number(m.pvPadUnrolledWidthM)>0)throw Error("With a pad, pressure needs 3D Solid Tet10. Shell FE misses much of the stress at the pad edge.");
 const ids=new Set([900001,900002,900003]);
 if(!study.constraints.length||study.constraints.some(c=>!("targets" in c)||c.targets.some(t=>!ids.has(t.entityId)))||!study.loads.length||study.loads.some(l=>l===bore?l.kind!=="pressure"||l.targets.some(t=>t.entityId!==TRUNNION_BORE_FACE):l.kind!=="wrench"||l.targets.some(t=>t.entityId!==900003)))return;
 return h;
}
