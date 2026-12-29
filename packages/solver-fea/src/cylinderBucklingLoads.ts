import type {FeaStudySpec,VolumeMeshPayload} from "@g3d/core-contracts";

/** Hydrostatic end caps are replaced by equal and opposite physical dead axial
 * thrust resultants; shell applies to rim edges, solid to actual annular faces.
 * The barrel pressure's direction is handled independently in the eigensolver. */
export function cylinderBucklingEndLoads(study:FeaStudySpec,mesh:VolumeMeshPayload){
 const b=study.bucklingCylinder;
 if(!b?.closedEndThrust)return [];
 if(!(b.amplitudePa>0&&b.meanRadiusM>0&&b.lengthM>0))throw Error("Invalid closed-end buckling cylinder.");
 const shell=Boolean(mesh.shellMeta?.isShellMesh);
 const thrust=b.amplitudePa*Math.PI*b.meanRadiusM**2;
 const rims=[930001,930002].map(id=>{
  const groups=mesh.physicalGroups.filter(g=>g.name==="face_"+id);
  if(groups.length!==1||groups[0].nodeIndices.length<3)throw Error("Hydrostatic end thrust requires both distinct physical rims.");
  return groups[0];
 });
 const left=new Set(rims[0].nodeIndices);
 if(rims[1].nodeIndices.some(n=>left.has(n)))throw Error("Hydrostatic end thrust requires both distinct physical rims; end groups overlap.");
 return rims.map((g,i)=>{
  const force_n=b.axis.map(v=>v*(i?-thrust:thrust));
  if(shell){
   if(!g.edgeSegments?.length||g.edgeSegments.length%2!==0)throw Error("Hydrostatic shell thrust requires rim edges.");
   return {kind:"total_face_force",surface_tris:[],edge_segments:Array.from(g.edgeSegments),force_n};
  }
  if(!g.surfaceTris?.length)throw Error("Hydrostatic solid thrust requires physical end annular faces.");
  return {kind:"total_face_force",surface_tris:Array.from(g.surfaceTris),nodes_per_tri:g.nodesPerSurfaceTri??3,force_n};
 });
}
