import {dotVec3,subVec3,crossVec3,cylinderBucklingPressure,type FeaStudySpec,type VolumeMeshPayload,type ModalResultPayload,type Vec3} from "@g3d/core-contracts";
import {cylinderBucklingEndLoads} from "./cylinderBucklingLoads";
import {buildRustGeneralShellConfig,buildRustSolveConfig} from "./rustConfigAdapter";
import {run_shell_buckling_wasm,run_solid_buckling_wasm} from "./wasmSolverWorker";
import type {Generic3dDocument} from "@g3d/core-contracts";
export function solveCylinderBuckling(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload):ModalResultPayload{
 const b=study.bucklingCylinder;if(!b)throw Error("Apply qualified ring-held cylinder buckling setup first.");
 const shell=Boolean(mesh.shellMeta?.isShellMesh),common={num_modes:Math.min(8,study.modalSettings?.numModes??4),max_iterations:60,rel_tol:1e-7};
 const follower=b.pressureDirection==="follower";
 if(follower&&!shell)throw Error("Follower pressure buckling of physical solids is not qualified. Select fixed-direction pressure or 5-DOF shell; no substitute result generated.");
 const pressure=cylinderBucklingPressure(b),endLoads=cylinderBucklingEndLoads(study,mesh);
 const shellConfig=shell?buildRustGeneralShellConfig(doc,study,mesh):undefined;
 const solidConfig=!shell?buildRustSolveConfig(doc,study,mesh):undefined;
 const h=shellConfig?run_shell_buckling_wasm(mesh.nodeCoordsF64,mesh.boundaryTriIndices,{shell:{...shellConfig,loads:[...shellConfig.loads,...endLoads]},follower_pressure:follower,...common}):run_solid_buckling_wasm(mesh.nodeCoordsF64,new Uint32Array(mesh.elementConn.buffer,mesh.elementConn.byteOffset,mesh.elementConn.length),{solid:{...solidConfig!,loads:[...solidConfig!.loads,...endLoads]},...common});
 try{
  const s=h.summary() as {equation_dofs:number;factors:number[];iterations:number;converged:boolean;residuals:number[]};
  const modeShapesF32=h.take_mode_shapes(),n=mesh.nodeCoordsF64.length/3,dof=3*n,axis2=crossVec3(b.axis,b.radialReference),lobes:number[]=[];
  for(let m=0;m<s.factors.length;m++){
   const re=new Float64Array(21),im=new Float64Array(21);
   for(let i=0;i<n;i++){
    const p=Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3,v=subVec3(p,b.origin),x=dotVec3(v,b.axis);
    if(Math.abs(x-b.lengthM/2)>.15*b.lengthM)continue;
    const a=Math.atan2(dotVec3(v,axis2),dotVec3(v,b.radialReference)),rad=b.radialReference.map((r,k)=>r*Math.cos(a)+axis2[k]*Math.sin(a)) as Vec3,u=dotVec3(rad,Array.from(modeShapesF32.subarray(m*dof+3*i,m*dof+3*i+3)) as Vec3);
    for(let k=0;k<21;k++){re[k]+=u*Math.cos(k*a);im[k]+=u*Math.sin(k*a);}
   }
   let best=0;for(let k=1;k<21;k++)if(Math.hypot(re[k],im[k])>Math.hypot(re[best],im[best]))best=k;lobes.push(best);
  }
  return {dofCount:dof,equationDofCount:s.equation_dofs,formulation:shell?"shell_cst_dkt":"solid",totalMassKg:0,iterations:s.iterations,converged:s.converged,modes:s.factors.map((_,i)=>({modeIndex:i+1,frequencyHz:0,omegaRadS:0,participationFactors:[0,0,0],effectiveMassKg:[0,0,0],effectiveMassRatio:[0,0,0]})),modeShapesF32,buckling:{factors:s.factors,pressuresMpa:s.factors.map(f=>f*b.amplitudePa/1e6),lobes,residuals:s.residuals,referencePressureMpa:b.amplitudePa/1e6,pressureDirection:follower?"follower":"fixed",closedEndThrustN:pressure.endThrustN,pressureBasis:pressure.pressureBasis,barrelPressureMpa:(shell?pressure.shellPressurePa:pressure.solidPressurePa)/1e6}};
 }finally{h.free();}
}
