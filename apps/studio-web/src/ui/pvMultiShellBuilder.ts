import {IDENTITY_TRANSFORM,type SolidNode,type MetadataMap,type Transform3D} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
import {attachmentSpecs} from "./pvMultiShellGeometry";
import {nozzleGeometryError} from "./pvNozzleGeometry";
import {buildNozzleOnShellNodes} from "./pvNozzleBuilder";
/** Combine the exterior features into one host and subtract every bore once.
 * Unioning complete independently bored shells would refill their openings. */
export function buildMultiShellNodes(spec:PvComponentSpec,id:string,materialId:string,transform:Transform3D,metadata:MetadataMap){
 const invalid=nozzleGeometryError(spec);if(invalid)throw Error(invalid);
 const nodes:SolidNode[]=[],exterior:string[]=[],cutters:string[]=[];
 for(const [i,s] of attachmentSpecs(spec).entries()){
  const base=id+"_a"+i,part=buildNozzleOnShellNodes(s,base,materialId,IDENTITY_TRANSFORM,{});
  const union=part.nodes.find(n=>n.id===base+"_u_out"),root=part.nodes.find(n=>n.id===base);
  if(union?.type!=="boolean"||root?.type!=="boolean")throw Error("Invalid attachment CSG");
  exterior.push(...union.operandIds.filter(x=>i===0||x!==base+"_h_out"));
  cutters.push(...root.operandIds.slice(1).filter(x=>i===0||x!==base+"_h_bore"));
  nodes.push(...part.nodes.filter(n=>n.id!==base&&n.id!==union.id&&(i===0||![base+"_h_out",base+"_h_bore"].includes(n.id))));
 }
 const outer=id+"_multi_outer";
 nodes.push({id:outer,type:"boolean",name:"Shared shell and all attachment exteriors",visible:true,transform:IDENTITY_TRANSFORM,materialId,booleanOp:"union",operandIds:exterior,modifiers:[]},{id,type:"boolean",name:spec.name,visible:true,transform,materialId,booleanOp:"subtract",operandIds:[outer,...cutters],modifiers:[],metadata});
 return {rootNodeId:id,nodes};
}
