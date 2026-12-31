import {shoeBaseLoads,shoeBenchmarkRows,shoeResultKey,shoeSetupIntact,type FeaStudySpec,type FeaResultPayload,type ShoeMeshProfile,type ShoeStudyResult,type ShoeStudySettings,type VolumeMeshPayload} from "@g3d/core-contracts";
import {shoeMethodLabel} from "./shoeRoute";
/** Movement and turn of the rigid shoe base, weld stress stations and, when one exists
 * for exactly this shoe and this single load, the independent CalculiX comparison. */
export async function shoeStudyResult(p:ShoeMeshProfile|undefined,study:Pick<FeaStudySpec,"loads"|"constraints">&{shoeStudy?:ShoeStudySettings},mesh:VolumeMeshPayload,result:FeaResultPayload,shell:boolean,material?:{youngsModulusPa:number;poissonsRatio:number}):Promise<ShoeStudyResult>{
 const s=study.shoeStudy;if(!s)throw Error("Missing shoe load setup.");
 const g=mesh.physicalGroups.find(g=>g.name==="face_950003");if(!g?.nodeIndices.length)throw Error("Missing rigid shoe base.");
 const u=result.nodalDisplacementF32,disp=(i:number)=>s.unitDirection.reduce((sum,v,k)=>sum+v*u[3*i+k],0);let m=0,weight=0;
 if(p?.dimensions.arrangement&&g.edgeSegments?.length){
  for(let j=0;j<g.edgeSegments.length;j+=2){const a=g.edgeSegments[j],b=g.edgeSegments[j+1],l=Math.hypot(...[0,1,2].map(k=>mesh.nodeCoordsF64[3*a+k]-mesh.nodeCoordsF64[3*b+k]));m+=l*(disp(a)+disp(b))/2;weight+=l;}
 }else{for(const i of g.nodeIndices)m+=disp(i);weight=g.nodeIndices.length;}
 if(!(weight>0))throw Error("Invalid rigid shoe base integration.");
 const movement=!shell&&g.qualifiedShoeFootprint?(await import("./shoePhysicalMovement")).shoePhysicalMovement(p!,s,mesh,result,g):m/weight;
 const movementUm=1e6*movement,hotSpots=p?(await import("./shoeStressSampling")).sampleShoeStress(p,s,mesh,result,material):undefined;
 const base=p?(await import("./shoeBaseMotion")).shoeBaseMotion(p,mesh,u,g.nodeIndices):undefined;
 const on=p&&s.loads?shoeBaseLoads(s.loads,p.dimensions.heightM):undefined,M=on?Math.hypot(on.ML,on.MC,on.MT):0;
 const turns=on&&base&&M>0?([[on.ML,base.tiltAlongUrad],[on.MC,base.tiltAcrossUrad],[on.MT,base.twistUrad]] as const).filter(([m])=>m!==0):[];
 const rotationUrad=turns.length&&turns.every(([,r])=>r!==null)?turns.reduce((sum,[m,r])=>sum+m*r!,0)/M:undefined;
 const intact=!p||shoeSetupIntact(study,p.dimensions.heightM);
 const benchmark=p&&intact&&!s.pressure?shoeBenchmarkRows(p,s,shell?"shell":"solid",{movementUm,hotSpots,base},material)??undefined:undefined;
 const weldElementM=p&&!shell?(await import("./shoeMeshCheck")).weldElementSizeM(p,mesh):undefined;
 const endPullN=p&&s.pressure?(await import("./shoeEndPull")).pipeEndPull(p,mesh,result,["face_950001","face_950002"]):undefined;
 return {movementUm,...(endPullN===undefined?{}:{endPullN}),...(weldElementM===undefined?{}:{weldElementM}),...(rotationUrad===undefined?{}:{rotationUrad}),...(base?{base}:{}),...(intact?{}:{setupChanged:true}),key:shoeResultKey(study),method:shoeMethodLabel(p?.dimensions,shell?"Parametric shell":"Physical Tet10",Boolean(benchmark)),hotSpots,...(benchmark?{benchmark}:{})};
}
