import {quadraticEdges,type QuadraticKind} from "@g3d/core-contracts";
export const referenceCorners:Record<QuadraticKind,number[][]>={
 hex20:[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]],
 wedge15:[[0,0,-1],[1,0,-1],[0,1,-1],[0,0,1],[1,0,1],[0,1,1]]
};
/** Derive the destination-to-source gather permutation from pinned runtime
 * reference coordinates; reject complete or unexpected element types. */
export function gmshQuadraticGather(kind:QuadraticKind,properties:{dim:number;order:number;numNodes:number;numPrimaryNodes:number;localNodeCoord:number[]}):number[]{
 const corners=referenceCorners[kind],expected=[...corners,...quadraticEdges[kind].map(([a,b])=>corners[a].map((x,k)=>(x+corners[b][k])/2))];
 if(properties.dim!==3||properties.order!==2||properties.numNodes!==expected.length||properties.numPrimaryNodes!==corners.length||properties.localNodeCoord.length!==3*expected.length)throw Error("Unsupported or complete quadratic Gmsh type; no node truncation.");
 const gather=expected.map(p=>{
  const hits=Array.from({length:properties.numNodes},(_,i)=>i).filter(i=>p.every((x,k)=>Math.abs(x-properties.localNodeCoord[3*i+k])<1e-12));
  if(hits.length!==1)throw Error("Missing or ambiguous quadratic reference point.");
  return hits[0];
 });
 if(new Set(gather).size!==expected.length)throw Error("Nonbijective Gmsh quadratic node order.");
 return gather;
}

import type {QuadraticCell,Vec3} from "@g3d/core-contracts";
/** Read an actual Gmsh mixed volume without losing IDs or higher-order
 * connectivity. Do not silently reinterpret tetrahedra, pyramids or Hex27. */
export function extractGmshQuadraticCells(
 nodes:{nodeTags:number[];coord:number[]},
 volumes:{elementTypes:number[];elementTags:number[][];nodeTags:number[][]},
 properties:(t:number)=>Parameters<typeof gmshQuadraticGather>[1]
):{coordinates:Vec3[];cells:QuadraticCell[];sourceElementTags:number[]}{
 if(nodes.coord.length!==nodes.nodeTags.length*3||new Set(nodes.nodeTags).size!==nodes.nodeTags.length||nodes.nodeTags.some(t=>!Number.isSafeInteger(t)||t<=0)||nodes.coord.some(v=>!Number.isFinite(v)))throw Error("Invalid actual Gmsh coordinate table.");
 if(volumes.elementTypes.length!==volumes.elementTags.length||volumes.elementTypes.length!==volumes.nodeTags.length)throw Error("Inconsistent actual Gmsh element blocks.");
 const coordinates=nodes.nodeTags.map((_,i)=>nodes.coord.slice(3*i,3*i+3) as Vec3),
 map=new Map(nodes.nodeTags.map((t,i)=>[t,i])),cells:QuadraticCell[]=[],sourceElementTags:number[]=[];
 volumes.elementTypes.forEach((t,b)=>{
  const kind=t===17?"hex20":t===18?"wedge15":null;if(!kind)throw Error("Unsupported Gmsh volume element type "+t+"; no fallback or truncation.");
  const gather=gmshQuadraticGather(kind,properties(t)),tags=volumes.elementTags[b],conn=volumes.nodeTags[b],width=gather.length;
  if(conn.length!==width*tags.length||tags.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error("Malformed quadratic Gmsh block.");
  tags.forEach((tag,i)=>{const ids=gather.map(j=>map.get(conn[i*width+j]));if(ids.some(id=>id===undefined))throw Error("Missing Gmsh node from element "+tag);cells.push({kind,nodes:ids as number[]});sourceElementTags.push(tag);});
 });
 if(!cells.length||new Set(sourceElementTags).size!==cells.length)throw Error("Empty or duplicate actual Gmsh element records.");
 return {coordinates,cells,sourceElementTags};
}
