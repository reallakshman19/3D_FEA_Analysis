import type {ShellNozzleAttachmentKind,ShellWrcLoadSet,SolidNode} from "./sceneModel";
/** Stable editable occurrence on a shared cylindrical pressure boundary, SI. */
export interface PvAttachment {
 id:string; kind:ShellNozzleAttachmentKind; stationM:number; angleDeg:number;
 odM:number; wallM:number; heightM:number; lugLengthM:number; lugWidthM:number; construction:"HOLLOW"|"SOLID";
 loads:ShellWrcLoadSet;
}
export const ZERO_WRC:ShellWrcLoadSet={P:0,Vc:0,Vl:0,Mc:0,Ml:0,Mt:0};
export function decodePvAttachments(value:unknown):PvAttachment[]{
 if(value===undefined)return [];
 if(typeof value!=="string")throw Error("Invalid attachment metadata");
 const rows=JSON.parse(value) as PvAttachment[];
 if(!Array.isArray(rows)||rows.length>16)throw Error("Invalid attachment list");
 const ids=new Set<string>();
 for(const r of rows){
  if(!r||!/^A[1-9][0-9]*$/.test(r.id)||ids.has(r.id)||!["nozzle","lug","trunnion"].includes(r.kind)||!["HOLLOW","SOLID"].includes(r.construction)||![r.stationM,r.angleDeg,r.odM,r.wallM,r.heightM,r.lugLengthM,r.lugWidthM,...Object.keys(ZERO_WRC).map(k=>r.loads?.[k as keyof ShellWrcLoadSet])].every(Number.isFinite))throw Error("Invalid attachment occurrence");
  ids.add(r.id);
 }
 return rows;
}

export function attachmentGeometryKey(node:SolidNode):string{return JSON.stringify([node.transform,Object.entries(node.metadata??{}).filter(([k])=>k.startsWith("pv")).sort(([a],[b])=>a.localeCompare(b))]);}
