import type {PvAttachment} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
export function attachmentSpec(s:PvComponentSpec,r:PvAttachment):PvComponentSpec{
 return {...s,additionalAttachments:undefined,attachmentKind:r.kind,attachmentStationM:r.stationM,attachmentAngleDeg:r.angleDeg,nozzleOdM:r.odM,nozzleWallM:r.wallM,nozzleHeightM:r.heightM,lugLengthAlongM:r.lugLengthM,lugWidthAroundM:r.lugWidthM,trunnionConstruction:r.construction,padOdM:0,padUnrolledWidthM:0,repadThicknessM:0};
}
export function attachmentSpecs(s:PvComponentSpec):PvComponentSpec[]{
 return [{...s,additionalAttachments:undefined},...(s.additionalAttachments??[]).map(r=>attachmentSpec(s,r))];
}
export function ligamentPairs(s:PvComponentSpec){
 const Rm=(s.innerDiameterM+s.wallThicknessM+(s.corrosionAllowanceM??0))/2,T=s.wallThicknessM-(s.corrosionAllowanceM??0),limit=2.5*Math.sqrt(Rm*T);
 const feet=attachmentSpecs(s).map(a=>({x:a.attachmentStationM??a.lengthM/2,angle:a.attachmentAngleDeg??0,hx:a.attachmentKind==="lug"?(a.lugLengthAlongM??.2)/2:0,hs:a.attachmentKind==="lug"?(a.lugWidthAroundM??.1)/2:0,r:a.attachmentKind==="lug"?0:Math.max(a.nozzleOdM,a.padOdM??0)/2}));
 return feet.flatMap((a,i)=>feet.slice(i+1).map((b,k)=>{const turn=Math.abs(a.angle-b.angle)%360;const ds=Math.min(turn,360-turn)*Math.PI/180*Rm,dx=Math.abs(a.x-b.x);return {a:i,b:i+k+1,gap:Math.hypot(Math.max(0,dx-a.hx-b.hx),Math.max(0,ds-a.hs-b.hs))-a.r-b.r,limit};}));
}
