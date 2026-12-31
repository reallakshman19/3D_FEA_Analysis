import type {DisplayUnit} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
import {displayToMeters,metersToDisplay} from "./units";
import {sectorAngleChoices} from "./vesselSkirtSpec";
export function VesselSkirtFields({spec,displayUnit,onChange}:{spec:PvComponentSpec;displayUnit:DisplayUnit;onChange:(s:PvComponentSpec)=>void}){
 const fields=[["headWallM","Head normal wall"],["skirtInsideRadiusM","Skirt inside radius"],["skirtWallM","Skirt wall"],["skirtHeightM","Skirt height"],["junctionDepthM","Junction ring depth"]] as const;
 return <div className="grid grid-cols-2 gap-1 text-[11px]">
 {fields.map(([k,label])=><label key={k}>{label} ({displayUnit})<input type="number" className="w-full rounded bg-slate-950 p-1" value={Number(metersToDisplay(spec[k]??0,displayUnit).toFixed(8))} onChange={e=>onChange({...spec,[k]:displayToMeters(Number(e.target.value),displayUnit)})}/></label>)}
 <label>Physical axisymmetric analysis sector<select className="w-full bg-slate-950 p-1" value={spec.sectorAngleDeg??2} onChange={e=>onChange({...spec,sectorAngleDeg:Number(e.target.value)})}>{sectorAngleChoices(spec.sectorAngleDeg).map(v=><option key={v} value={v}>{v}° physical sector</option>)}</select></label>
 <p className="col-span-2">Upper shell length is Run / Shell L. Lower 2:1 ellipse with true normal-offset outer wall; joined via explicit solid ring; sector mirror cuts.</p>
 </div>;
}