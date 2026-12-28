import {crossVec3,subVec3,dotVec3,normalizeVec3,type FeaConstraint,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
/** Preserve legacy radial support; explicitly expose otherwise-free radial displacement or
 * prescribed radial movement and an independent shell meridional rotation constraint. */
export function cylindricalConstraint(c:Extract<FeaConstraint,{kind:"cylindrical"}>,mesh:VolumeMeshPayload,nodeIndices:number[]):unknown[]{
 if(c.fixRadial!==false&&c.radialDisplacementM===undefined&&!c.fixMeridionalSlope)return [{kind:"cylindrical_support",node_indices:nodeIndices,axis_origin:c.axisOrigin,axis_dir:c.axisDir,fix_axial:c.fixAxial,fix_tangential:c.fixTangential}];
 const axis=normalizeVec3(c.axisDir);
 if(Math.hypot(...axis)<.9||c.radialDisplacementM!==undefined&&(!Number.isFinite(c.radialDisplacementM)||c.fixRadial===false))throw Error("Invalid explicit cylindrical support.");
 if(c.fixMeridionalSlope&&(!mesh.shellMeta?.isShellMesh||!c.fixTangential))throw Error("Meridional slope restraint requires shell and aligned tangent direction.");
 const out:unknown[]=[];
 if(c.fixAxial)out.push({kind:"prescribed_displacement",node_indices:nodeIndices,direction:axis,value_m:0});
 for(const i of nodeIndices){
  const p=subVec3(Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3,c.axisOrigin),x=dotVec3(p,axis),radial=normalizeVec3(p.map((v,j)=>v-x*axis[j]) as Vec3);
  if(Math.hypot(...radial)<.9)throw Error("Cylindrical support node on axis.");
  const tangent=crossVec3(axis,radial);
  if(c.fixTangential)out.push({kind:"prescribed_displacement",node_indices:[i],direction:tangent,value_m:0});
  if(c.fixRadial!==false)out.push({kind:"prescribed_displacement",node_indices:[i],direction:radial,value_m:c.radialDisplacementM??0});
  if(c.fixMeridionalSlope)out.push({kind:"shell_rotation_fixed",node_indices:[i],direction:tangent});
 }
 return out;
}