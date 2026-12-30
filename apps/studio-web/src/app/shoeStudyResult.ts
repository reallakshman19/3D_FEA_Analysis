import {shoeBenchmarkRows,type FeaResultPayload,type ShoeMeshProfile,type ShoeStudyResult,type ShoeStudySettings,type VolumeMeshPayload} from "@g3d/core-contracts";
import {shoeMethodLabel} from "./shoeRoute";
/** Movement of the rigid shoe base along the load, weld stress stations and, when
 * one exists for exactly this shoe, the independent CalculiX comparison. */
export async function shoeStudyResult(p:ShoeMeshProfile|undefined,s:ShoeStudySettings,mesh:VolumeMeshPayload,result:FeaResultPayload,shell:boolean,material?:{youngsModulusPa:number;poissonsRatio:number}):Promise<ShoeStudyResult>{
 const g=mesh.physicalGroups.find(g=>g.name==="face_950003");if(!g?.nodeIndices.length)throw Error("Missing rigid shoe base.");
 const u=result.nodalDisplacementF32,disp=(i:number)=>s.unitDirection.reduce((sum,v,k)=>sum+v*u[3*i+k],0);let m=0,weight=0;
 if(p?.dimensions.arrangement&&g.edgeSegments?.length){
  for(let j=0;j<g.edgeSegments.length;j+=2){const a=g.edgeSegments[j],b=g.edgeSegments[j+1],l=Math.hypot(...[0,1,2].map(k=>mesh.nodeCoordsF64[3*a+k]-mesh.nodeCoordsF64[3*b+k]));m+=l*(disp(a)+disp(b))/2;weight+=l;}
 }else{for(const i of g.nodeIndices)m+=disp(i);weight=g.nodeIndices.length;}
 if(!(weight>0))throw Error("Invalid rigid shoe base integration.");
 const movement=!shell&&g.qualifiedShoeFootprint?(await import("./shoePhysicalMovement")).shoePhysicalMovement(p!,s,mesh,result,g):m/weight;
 const movementUm=1e6*movement,hotSpots=p?(await import("./shoeStressSampling")).sampleShoeStress(p,s,mesh,result):undefined;
 const benchmark=p?shoeBenchmarkRows(p,s,shell?"shell":"solid",{movementUm,hotSpots},material)??undefined:undefined;
 return {movementUm,key:JSON.stringify(s),method:shoeMethodLabel(p?.dimensions,shell?"Parametric shell":"Physical Tet10",Boolean(benchmark)),hotSpots,...(benchmark?{benchmark}:{})};
}
