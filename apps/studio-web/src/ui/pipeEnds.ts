import {shoeEndStretch,type FeaConstraint,type FeaLoad,type ShoePressure,type TopoEntityRef,type Vec3} from "@g3d/core-contracts";
/** What the FE model takes from the design data. Nothing here means the drawn wall and no pressure. */
export interface ServiceChoice{reducedWall?:boolean;pressure?:{endThrust:boolean;material:{youngsModulusPa:number;poissonsRatio:number}}}
export interface PipeEnds{left:TopoEntityRef;right:TopoEntityRef;/** Builds the bore reference from its signature end. */bore:(extra:string)=>TopoEntityRef;origin:Vec3;axis:Vec3;innerRadiusM:number;wallM:number;lengthM:number}
/** Pressure in the bore of a run pipe whose ends may swell but not turn. With closed ends they are moved
 * apart until the wall carries the end thrust; half at each end leaves the support in the middle where it is. */
export function pressedPipe(name:"shoe"|"trunnion",e:PipeEnds,pressurePa:number,{endThrust,material:{youngsModulusPa,poissonsRatio}}:NonNullable<ServiceChoice["pressure"]>):{pressure:ShoePressure;load:FeaLoad;constraints:FeaConstraint[]}{
 const stretchM=endThrust?shoeEndStretch(e.innerRadiusM,e.wallM,e.lengthM,pressurePa,youngsModulusPa,poissonsRatio):0,direction=e.axis;
 return {pressure:{pressurePa,endThrust,stretchM,youngsModulusPa,poissonsRatio},
  load:{id:`${name}_bore_pressure`,kind:"pressure",pressurePa,targets:[e.bore(`|cylinder:${e.innerRadiusM},${e.innerRadiusM+e.wallM/2}|axis:${e.axis.join(",")}|origin:${e.origin.join(",")}`)]},
  constraints:[{id:`${name}_end_guides`,kind:"cylindrical",targets:[e.left,e.right],axisOrigin:e.origin,axisDir:e.axis,fixAxial:false,fixTangential:true,fixRadial:false},
   {id:`${name}_end_start`,kind:"prescribed",targets:[e.left],direction,valueM:-stretchM/2},{id:`${name}_end_far`,kind:"prescribed",targets:[e.right],direction,valueM:stretchM/2}]};
}
