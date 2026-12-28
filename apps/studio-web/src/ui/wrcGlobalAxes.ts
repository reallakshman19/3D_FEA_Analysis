import {crossVec3,dotVec3,type ShellWrcLoadSet,type Vec3} from "@g3d/core-contracts";
export type AxisName="+X"|"-X"|"+Y"|"-Y"|"+Z"|"-Z";
export const AXIS_NAMES:AxisName[]=["+X","-X","+Y","-Y","+Z","-Z"];
function axisVector(n:AxisName):Vec3{
 const v:Vec3=[0,0,0];v["XYZ".indexOf(n[1])]=n[0]==="+"?1:-1;return v;
}
export function orthogonalDirections(axis:AxisName){return AXIS_NAMES.filter(z=>dotVec3(axisVector(axis),axisVector(z))===0);}
export function wrcFrame(axis:AxisName,zero:AxisName,angleDeg:number){
 if(!orthogonalDirections(axis).includes(zero)||!Number.isFinite(angleDeg))throw Error("Global axes must be orthogonal and angle finite.");
 const L=axisVector(axis),z=axisVector(zero),side=crossVec3(L,z),r=angleDeg*Math.PI/180;
 const n:Vec3=[0,1,2].map(k=>Math.cos(r)*z[k]+Math.sin(r)*side[k]) as Vec3;
 return {L,n,c:crossVec3(n,L)};
}
export function globalToWrc(F:Vec3,M:Vec3,frame:ReturnType<typeof wrcFrame>):ShellWrcLoadSet{
 if(![...F,...M].every(Number.isFinite))throw Error("All six global components must be explicitly provided.");
 const {L,n,c}=frame;
 return {P:dotVec3(F,n),Vc:-dotVec3(F,c),Vl:dotVec3(F,L),Mc:-dotVec3(M,L),Ml:-dotVec3(M,c),Mt:-dotVec3(M,n)};
}
export function wrcToGlobal(w:ShellWrcLoadSet,frame:ReturnType<typeof wrcFrame>):{F:Vec3;M:Vec3}{
 const {L,n,c}=frame;const tidy=(x:number)=>Math.abs(x)<1e-12?0:x;
 return {F:[0,1,2].map(k=>tidy(w.P*n[k]+w.Vl*L[k]-w.Vc*c[k])) as Vec3,M:[0,1,2].map(k=>tidy(-w.Mt*n[k]-w.Mc*L[k]-w.Ml*c[k])) as Vec3};
}
