import {composeTransformMat4,parseShoe,shoeJoints,transformPointMat4,type Generic3dDocument,type ShoeCarrier,type SolidNode} from "@g3d/core-contracts";
import type {WeldLine} from "@g3d/viewport-gpu";
import {editedShoeParts} from "./shoeGeometryMatch";
export function shoeCarrier(node:SolidNode):ShoeCarrier{const m=node.metadata,t=Number(m?.pvWtM);return {outerRadiusM:Number(m?.pvIdM)/2+t,wallM:t,lengthM:Number(m?.pvLengthM)};}
const cache=new WeakMap<Generic3dDocument,WeldLine[]>();
/** World-space weld lines of every visible shoe that has weld lines turned on.
 * A hand-edited shoe draws none, because its joints are no longer where the dimensions say. */
export function shoeWeldLines(doc:Generic3dDocument):WeldLine[]{
 const hit=cache.get(doc);if(hit)return hit;
 const out:WeldLine[]=[];
 for(const id of doc.rootNodeIds){
  const node=doc.nodes[id];if(!node?.visible||node.metadata?.pvKind!=="pipe_shoe")continue;
  try{
   const d=parseShoe(node.metadata.pvShoe);if(!d.welds||editedShoeParts(doc,node).length)continue;
   const A=composeTransformMat4(node.transform);
   for(const j of shoeJoints(d,shoeCarrier(node)))if(j.on)for(const line of j.lines)out.push({points:line.map(p=>transformPointMat4(A,p)),radiusM:(j.type==="groove"?d.weldLegM||.004:j.legM)/2});
  }catch{/* An unreadable shoe is reported by its own panel. */}
 }
 cache.set(doc,out);return out;
}
