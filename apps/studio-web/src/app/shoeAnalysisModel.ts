import type {Generic3dDocument,ShoeStudySettings,SolidNode} from "@g3d/core-contracts";
import {buildPvSolidNodes,readPvSpecFromNode} from "../ui/pvPipingBuilder";
/** The document as the FE model sees it: the same shoe or trunnion with a thinner pipe wall, taken off
 * the bore so that the outside, pad and plates stay where they are. The user's model is untouched. */
export function withPipeWall(doc:Generic3dDocument,node:SolidNode,wallM:number):Generic3dDocument{
 const spec=readPvSpecFromNode(node);if(!spec||spec.kind!=="pipe_shoe"&&spec.kind!=="nozzle_on_shell")throw Error("Select a physical pipe shoe or trunnion.");
 const outside=spec.innerDiameterM+2*spec.wallThicknessM;
 if(!(wallM>0&&wallM<=spec.wallThicknessM))throw Error("The pipe wall left for the FE model must be above zero and not above the drawn wall.");
 const built=buildPvSolidNodes({...spec,innerDiameterM:outside-2*wallM,wallThicknessM:wallM},node.id,"materialId" in node?node.materialId:undefined,node.transform);
 return {...doc,nodes:{...doc.nodes,...Object.fromEntries(built.nodes.map(n=>[n.id,n]))}};
}
/** The end stretch was worked out for one material, so a later change of material makes it wrong. */
export function assertShoePressure(s:ShoeStudySettings,material:{youngsModulusPa:number;poissonsRatio:number}|undefined):void{
 const p=s.pressure;if(p&&(!material||material.youngsModulusPa!==p.youngsModulusPa||material.poissonsRatio!==p.poissonsRatio))throw Error("The material changed after the shoe load was applied. Apply the shoe load again.");
}
