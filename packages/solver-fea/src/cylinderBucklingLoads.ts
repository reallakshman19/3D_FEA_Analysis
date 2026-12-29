import {cylinderBucklingPressure,dotVec3,subVec3,type FeaStudySpec,type VolumeMeshPayload,type Vec3} from "@g3d/core-contracts";

/** End caps are replaced by equal and opposite physical dead axial thrust
 * resultants. Shell uses rim edges; solid uses actual planar annular faces.
 * This idealization contains no cap follower tangent or explicit cap shell. */
export function cylinderBucklingEndLoads(study:FeaStudySpec,mesh:VolumeMeshPayload){
 const b=study.bucklingCylinder;
 if(!b?.closedEndThrust)return [];
 if(!Number.isFinite(b.lengthM)||b.lengthM<=0||!b.origin.every(Number.isFinite)||!b.axis.every(Number.isFinite)||Math.abs(Math.hypot(...b.axis)-1)>1e-7)throw Error("Invalid closed-end buckling cylinder axis or length.");
 const shell=Boolean(mesh.shellMeta?.isShellMesh),thrust=cylinderBucklingPressure(b).endThrustN;
 const rims=[930001,930002].map(id=>{
  const groups=mesh.physicalGroups.filter(g=>g.name==="face_"+id);
  if(groups.length!==1||groups[0].nodeIndices.length<3)throw Error("Hydrostatic end thrust requires both distinct physical rims.");
  return groups[0];
 });
 const left=new Set(rims[0].nodeIndices);
 if(rims[1].nodeIndices.some(n=>left.has(n)))throw Error("Hydrostatic end thrust requires both distinct physical rims; end groups overlap.");
 return rims.map((g,i)=>{
  const nodes=new Set(g.nodeIndices),endX=i?b.lengthM:0,tol=Math.max(1e-7,b.lengthM*1e-6);
  const pos=(n:number)=>Array.from(mesh.nodeCoordsF64.subarray(3*n,3*n+3)) as Vec3;
  for(const n of nodes){
   if(n>=mesh.nodeCoordsF64.length/3||!pos(n).every(Number.isFinite)||Math.abs(dotVec3(subVec3(pos(n),b.origin),b.axis)-endX)>tol)throw Error("Hydrostatic end group is not on its expected axial plane.");
  }
  const force_n=b.axis.map(v=>v*(i?-thrust:thrust));
  const validate=(ids:readonly number[],stride:number,corners:number)=>{
   if(!ids.length||ids.length%stride!==0)throw Error("Hydrostatic end connectivity is incomplete.");
   const seen=new Set<string>();
   for(let j=0;j<ids.length;j+=stride){
    const e=ids.slice(j,j+stride);
    if(e.some(n=>!nodes.has(n))||new Set(e).size!==stride)throw Error("Hydrostatic end connectivity contains missing or repeated nodes.");
    const key=e.slice(0,corners).sort((a,b)=>a-b).join(":");
    if(seen.has(key))throw Error("Hydrostatic end connectivity contains duplicate elements.");
    seen.add(key);
   }
  };
  if(shell){
   if(!g.edgeSegments?.length||g.edgeSegments.length%2!==0)throw Error("Hydrostatic shell thrust requires rim edges.");
   const edge_segments=Array.from(g.edgeSegments);
   validate(edge_segments,2,2);
   return {kind:"total_face_force",surface_tris:[],edge_segments,force_n};
  }
  if(!g.surfaceTris?.length)throw Error("Hydrostatic solid thrust requires physical end annular faces.");
  const nodes_per_tri=g.nodesPerSurfaceTri??3,surface_tris=Array.from(g.surfaceTris);
  if(nodes_per_tri!==3&&nodes_per_tri!==6)throw Error("Hydrostatic solid thrust requires Tri3 or Tri6 end faces.");
  validate(surface_tris,nodes_per_tri,3);
  return {kind:"total_face_force",surface_tris,nodes_per_tri,force_n};
 });
}
