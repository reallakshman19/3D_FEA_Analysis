import {createDefaultDocument,type Generic3dDocument,type SolidNode} from "@g3d/core-contracts";
import {buildPvSolidNodes,readPvSpecFromNode} from "./pvPipingBuilder";

const TOL=1e-9;
/** Numeric tolerance only absorbs round-off between saved and rebuilt values. */
function same(a:unknown,b:unknown):boolean{
 if(typeof a==="number"&&typeof b==="number")return Math.abs(a-b)<=TOL;
 if(a&&b&&typeof a==="object"&&typeof b==="object"){
  if(Array.isArray(a)!==Array.isArray(b))return false;
  const x=a as Record<string,unknown>,y=b as Record<string,unknown>;
  return [...new Set([...Object.keys(x),...Object.keys(y)])].every(k=>same(x[k],y[k]));
 }
 return a===b;
}
function geometry(n:SolidNode):unknown{
 if(n.type==="primitive")return [n.type,n.transform,n.op,n.modifiers];
 if(n.type==="boolean")return [n.type,n.transform,n.booleanOp,n.operandIds,n.modifiers];
 return [n.type,n.id];
}
/** Names of generated shoe parts whose drawn geometry differs from what the
 * stored shoe dimensions produce. Shell FE, load setup and stress stations read
 * the dimensions, not these parts, so any entry means they describe another shoe.
 * Names, visibility and materials are not geometry and are ignored. */
export function editedShoeParts(doc:Generic3dDocument,node:SolidNode|undefined):string[]{
 if(node?.metadata?.pvKind!=="pipe_shoe")return [];
 let expected:SolidNode[];
 try{expected=buildPvSolidNodes(readPvSpecFromNode(node)!,node.id,undefined,node.transform).nodes;}
 catch(e){return [`${node.name} (${e instanceof Error?e.message:String(e)})`];}
 const out=expected.flatMap(want=>{const got=doc.nodes[want.id];
  return !got?[`${want.name} (missing)`]:same(geometry(got),geometry(want))?[]:[got.name];});
 const reference=createDefaultDocument("reference","reference").workplanes;
 for(const id of new Set(expected.flatMap(n=>n.type==="primitive"&&"workplaneId" in n.op?[n.op.workplaneId]:[])))
  if(!same(doc.workplanes[id],reference[id]))out.push(`workplane ${doc.workplanes[id]?.name??id}`);
 return out;
}
export function assertShoeMatchesDimensions(doc:Generic3dDocument,node:SolidNode|undefined):void{
 const parts=editedShoeParts(doc,node);
 if(parts.length)throw Error(`Shoe geometry was edited by hand and no longer matches its dimensions: ${parts.join(", ")}. Undo the edit, or select the shoe in Model and use "Rebuild from dimensions".`);
}
