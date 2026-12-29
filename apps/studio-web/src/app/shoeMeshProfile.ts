import {parseShoe,composeTransformMat4,transformPointMat4,subVec3,normalizeVec3,type SolidNode,type ShoeMeshProfile,type Vec3} from "@g3d/core-contracts";
export function shoeMeshProfile(node:SolidNode|undefined):ShoeMeshProfile|undefined{
 const m=node?.metadata;if(!node||m?.pvKind!=="pipe_shoe")return;
 if(node.transform.scale.some(x=>Math.abs(x-1)>1e-10))throw Error("Shoe requires actual dimensions rather than model scaling.");
 const A=composeTransformMat4(node.transform),origin=transformPointMat4(A,[0,0,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(transformPointMat4(A,v),origin));
 const innerRadiusM=Number(m.pvIdM)/2,hostThicknessM=Number(m.pvWtM),lengthM=Number(m.pvLengthM);
 if(![innerRadiusM,hostThicknessM,lengthM].every(x=>Number.isFinite(x)&&x>0))throw Error("Invalid shoe carrier geometry.");
 return {dimensions:parseShoe(m.pvShoe),innerRadiusM,hostThicknessM,lengthM,origin,axis:dir([1,0,0]),up:dir([0,1,0]),transverse:dir([0,0,1])};
}
