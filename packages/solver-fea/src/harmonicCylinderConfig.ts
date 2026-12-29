import {harmonicRadial,type FeaStudySpec,type PhysicalGroupSet,type VolumeMeshPayload} from "@g3d/core-contracts";
export function harmonicAxialDatum(study:FeaStudySpec,mesh:VolumeMeshPayload):unknown[]{
 const s=study.harmonicCylinder;if(!s)return [];
 const g=mesh.physicalGroups.find(g=>g.name==="face_930001");if(!g?.nodeIndices.length)throw Error("Harmonic cylinder axial datum rim missing.");
 // Single nearest node to the source's θ=0 axial datum, no end clamp.
 let best=g.nodeIndices[0],score=-Infinity;
 for(const i of g.nodeIndices){const p=Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as [number,number,number],r=harmonicRadial(p,s);const dot=r.unit.reduce((sum,v,k)=>sum+v*s.radialReference[k],0);if(dot>score){score=dot;best=i;}}
 return [{kind:"sliding_plane",node_indices:[best],normal:s.axis}];
}
export function harmonicPressureConfig(study:FeaStudySpec,g:PhysicalGroupSet,mesh:VolumeMeshPayload){
 const s=study.harmonicCylinder;if(!s||!g.surfaceTris?.length)throw Error("Missing harmonic pressure skin.");
 if(study.loads.filter(l=>l.id==="harmonic_cylinder_pressure").length!==1||study.constraints.filter(c=>c.id.startsWith("harmonic_rim_")).length!==2)throw Error("Incomplete source harmonic setup; reapply setup.");
 return {kind:"harmonic_cylinder",surface_tris:Array.from(g.surfaceTris),nodes_per_tri:g.nodesPerSurfaceTri??3,origin:s.origin,axis:s.axis,radial_reference:s.radialReference,length_m:s.lengthM,waves:s.waves,amplitude_pa:s.amplitudePa,area_factor:mesh.shellMeta?.isShellMesh?1:s.meanRadiusM/s.surfaceRadiusM};
}
