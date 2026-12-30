import {SHOE_BORE_FACE,dotVec3,subVec3,type PhysicalGroupSet,type ShoeMeshProfile,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
/** The solid's bore, for pressure: every face whose nodes all lie on the inside radius.
 * Its area must match the plain cylinder, so nothing is missed and no plate is taken. */
export function shoeBoreFaces(gmsh:GmshApi,tags:ReadonlySet<number>,p:ShoeMeshProfile):number[]{
 const tol=Math.max(1e-7,p.hostThicknessM*1e-4),{nodeTags,coord}=gmsh.model.mesh.getNodes(),off=new Set<number>();
 for(let i=0;i<nodeTags.length;i++){const d=subVec3([coord[3*i],coord[3*i+1],coord[3*i+2]],p.origin);if(Math.abs(Math.hypot(dotVec3(d,p.up),dotVec3(d,p.transverse))-p.innerRadiusM)>tol)off.add(Math.trunc(nodeTags[i]));}
 const bore=[...tags].filter(tag=>{const n=gmsh.model.mesh.getElements(2,tag).nodeTags.flatMap(a=>Array.from(a));return n.length>0&&n.every(i=>!off.has(Math.trunc(i)));});
 const area=bore.reduce((s,tag)=>s+Math.abs(gmsh.model.occ.getMass(2,tag).mass),0),want=2*Math.PI*p.innerRadiusM*p.lengthM;
 if(!(Math.abs(area-want)<=want*.002))throw Error(`The pipe bore was not found on the shoe solid: ${area} of ${want} m².`);
 return bore;
}
/** Adds the pipe skin of a shell shoe as the pressure face. The push is worked out on the
 * real inside radius and carried to the midsurface the shell stands for. */
export function withShoeBore(mesh:VolumeMeshPayload,p:ShoeMeshProfile):VolumeMeshPayload{
 const R=p.innerRadiusM+p.hostThicknessM/2,xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices,ref=Float64Array.from(xyz),on:boolean[]=[];
 for(let i=0;i<xyz.length/3;i++){
  const d=subVec3([xyz[3*i],xyz[3*i+1],xyz[3*i+2]],p.origin),x=dotVec3(d,p.axis),out=d.map((v,k)=>v-x*p.axis[k]) as Vec3;
  on[i]=Math.abs(Math.hypot(...out)-R)<=1e-9+R*1e-7;if(on[i])for(let k=0;k<3;k++)ref[3*i+k]-=out[k]*(1-p.innerRadiusM/R);
 }
 const surface:number[]=[];
 for(let j=0;j<tri.length;j+=3){const q=[tri[j],tri[j+1],tri[j+2]];if(q.every(i=>on[i]))surface.push(...q);}
 if(!surface.length||!mesh.shellMeta)throw Error("The pipe bore was not found on the shoe shell.");
 const group:PhysicalGroupSet={name:`face_${SHOE_BORE_FACE}`,tag:103,dim:2,nodeIndices:Uint32Array.from([...new Set(surface)].sort((a,b)=>a-b)),surfaceTris:Uint32Array.from(surface),nodesPerSurfaceTri:3,shellOutwardPressure:true,
  qualifiedCylinder:{innerRadiusM:p.innerRadiusM,outerRadiiM:[p.innerRadiusM+p.hostThicknessM],maxDeviationM:0,maxOffsetM:p.hostThicknessM/2,sourceSurface:"inner"}};
 return {...mesh,physicalGroups:[...mesh.physicalGroups,group],shellMeta:{...mesh.shellMeta,pressureReferenceCoordsF64:ref}};
}
