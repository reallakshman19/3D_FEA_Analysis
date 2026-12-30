import type {Generic3dDocument,SolidNode} from "@g3d/core-contracts";
import {editedShoeParts} from "./shoeGeometryMatch";
export function ShoeMismatchNotice({doc,node,onRebuild}:{doc:Generic3dDocument;node:SolidNode;onRebuild?:()=>void}){
 const parts=editedShoeParts(doc,node);if(!parts.length)return null;
 return <div role="alert" className="space-y-1 rounded border border-amber-600 bg-amber-950/40 p-2 text-[11px] text-amber-200"><b>Shoe edited by hand</b><p>These parts no longer match the shoe dimensions: {parts.join(", ")}. Shell FE and shoe studies use the dimensions, so they are blocked for this shoe.</p>
 {onRebuild?<button type="button" className="w-full rounded bg-amber-800 p-1 text-amber-50" onClick={onRebuild}>Rebuild from dimensions</button>:<p>Undo the edit, or select the shoe in Model and use &quot;Rebuild from dimensions&quot;.</p>}{onRebuild&&<p>Rebuilding discards the hand edits. You can undo it.</p>}</div>;
}
