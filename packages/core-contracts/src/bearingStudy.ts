import {dotVec3,subVec3,type Vec3} from "./math3d";
export interface BearingStudy{
 geometryKey:string;mode:"prescribed"|"compression";origin:Vec3;axis:Vec3;normal:Vec3;transverse:Vec3;innerM:number;outerM:number;lengthM:number;footprintLengthM:number;footprintWidthM:number;forceN:number;stiffnessNm3:number;gapM:number;
}

export function measureBearing(b:BearingStudy,mesh:{nodeCoordsF64:Float64Array;shellMeta?:{isShellMesh:boolean}},result:{nodalDisplacementF32:Float32Array}){
 const r=mesh.shellMeta?.isShellMesh?(b.innerM+b.outerM)/2:b.outerM;
 const target=b.origin.map((o,k)=>o+b.lengthM/2*b.axis[k]+r*b.normal[k]) as Vec3;
 let node=-1,distance=Infinity;
 for(let i=0;i<mesh.nodeCoordsF64.length/3;i++){
  const p=Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3,d=Math.hypot(...subVec3(p,target));
  if(d<distance){distance=d;node=i;}
 }
 if(node<0)throw Error("Bearing centre is absent from solved mesh.");
 return {key:JSON.stringify(b),inwardMm:-1000*dotVec3(Array.from(result.nodalDisplacementF32.slice(3*node,3*node+3)) as Vec3,b.normal),stationOffsetMm:distance*1000};
}
