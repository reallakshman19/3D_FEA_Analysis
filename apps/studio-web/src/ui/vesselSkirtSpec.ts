import {validateVesselSkirtGeometry,type VesselSkirtDimensions} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
export function vesselSkirtDimensions(s:PvComponentSpec):VesselSkirtDimensions{
 const g={insideRadiusM:s.innerDiameterM/2,shellWallM:s.wallThicknessM,shellLengthM:s.lengthM,headWallM:s.headWallM??0,skirtInsideRadiusM:s.skirtInsideRadiusM??0,skirtWallM:s.skirtWallM??0,skirtHeightM:s.skirtHeightM??0,junctionDepthM:s.junctionDepthM??0};
 validateVesselSkirtGeometry(g);return g;
}
export function vesselSkirtError(s:PvComponentSpec):string|null{
 if(s.kind!=="vessel_skirt")return null;
 try{vesselSkirtDimensions(s);if(s.sectorAngleDeg===undefined||!Number.isFinite(s.sectorAngleDeg)||s.sectorAngleDeg<2||s.sectorAngleDeg>30)throw Error("Select explicit physical 2–30° sector for this benchmark.");return null}catch(e){return String(e)}
}/** The usual slice angles, plus the present one when it was typed in. */
export function sectorAngleChoices(current:number|undefined):number[]{
 const usual=[2,5,10,15,30];return current===undefined||usual.includes(current)?usual:[...usual,current].sort((a,b)=>a-b);
}
