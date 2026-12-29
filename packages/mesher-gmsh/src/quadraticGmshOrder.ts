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
