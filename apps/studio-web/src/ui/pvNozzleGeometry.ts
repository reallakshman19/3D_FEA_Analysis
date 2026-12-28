import {attachmentSpecs,ligamentPairs} from "./pvMultiShellGeometry";
import {curvedShellError} from "./pvCurvedShellBuilder";
import type {PvComponentSpec} from "./pvPipingTypes";
export function nozzleGeometryError(spec:PvComponentSpec):string|null{
 if(spec.kind!=="nozzle_on_shell")return null;
 if(spec.thinWallBranch&&((spec.hostShape??"CYLINDER")!=="CYLINDER"||(spec.attachmentKind??"nozzle")!=="nozzle"||spec.additionalAttachments?.length||spec.padOdM||spec.padUnrolledWidthM||spec.repadThicknessM||spec.designPressurePa!==0))return "Thin-wall benchmark option is limited to an open, unreinforced, unpressurized cylindrical branch.";
 if(spec.additionalAttachments?.length){
  if(spec.padUnrolledWidthM)return "Wrapped reinforcement pad is limited to one authored hollow trunnion.";
  if(spec.hostShape&&spec.hostShape!=="CYLINDER")return "Multiple occurrences currently require a cylindrical host.";
  if(spec.additionalAttachments.length>15)return "Maximum 16 attachments.";
  for(const a of attachmentSpecs(spec)){const e=nozzleGeometryError(a);if(e)return e;}
  if(ligamentPairs(spec).some(p=>p.gap<=0))return "Attachment footprints touch or overlap.";
  return null;
 }
 if(spec.hostShape&&spec.hostShape!=="CYLINDER")return spec.padUnrolledWidthM?"Wrapped pad requires a cylindrical carrier.":curvedShellError(spec);
 const t=spec.wallThicknessM,ri=spec.innerDiameterM/2,ro=ri+t,L=spec.lengthM,station=spec.attachmentStationM??L/2;
 const a=spec.attachmentKind??"nozzle",r=spec.nozzleOdM/2,nt=spec.nozzleWallM,H=spec.nozzleHeightM;
 const width=spec.padUnrolledWidthM??0,sections=spec.padSections??32;
 const pad=spec.padOdM??0,pt=spec.repadThicknessM??0,lugL=spec.lugLengthAlongM??.2,lugW=spec.lugWidthAroundM??.1;
 if(![t,ri,ro,L,station,r,nt,H,pad,pt,width,sections,lugL,lugW,spec.attachmentAngleDeg??0].every(Number.isFinite))return "All geometry dimensions must be finite.";
 if(ri<.02||t<.002||L<ro*2.2||station<.08-1e-12||station>L-.08+1e-12||H<.04)return "Geometry outside supported CAD range: ID ≥40 mm, wall ≥2 mm, length ≥2.2 Ro, station ≥80 mm from each end, projection ≥40 mm.";
 if(width!==0){
  if(a!=="trunnion"||spec.trunnionConstruction!=="HOLLOW"||width<=0||pad!==0||pt<=.0001||H<=pt||!Number.isInteger(sections)||sections<16||sections>96||station<r+width||L-station<r+width||(ro+pt)*Math.asin(r/(ro+pt))+width>=.8*Math.PI*(ro+pt))return "Wrapped pad: use one hollow trunnion, zero projected OD, positive pad thickness/width, 16–96 sections and adequate shell length and circumference.";
 }
 if(a==="lug"){
  if(lugL<.02||lugW<.02||station<lugL/2||L-station<lugL/2)return "Lug dimensions must fit the shell span.";
  if(pad>0||pt>0)return "Circular repad is not applicable to the rectangular lug builder.";
 }else{
  // Exact equal-OD, equal-wall, unreinforced open tee is a distinct
  // cylindrical intersection (ORNL-5021). No silent size clamping.
  const equalOpen=a==="nozzle"&&Math.abs(r-ro)<=1e-9&&Math.abs(nt-t)<=1e-9&&!width&&!pad&&!pt;
  if(r<.015||(!equalOpen&&r>ro*.92)||station<r||L-station<r)return "Attachment radius or station is outside valid CAD geometry (equal-OD allowed only for unreinforced equal-wall open tees).";
  if((a==="nozzle"||spec.trunnionConstruction==="HOLLOW")&&(nt<(spec.thinWallBranch?.0005:.002)||r-nt<.005))return spec.thinWallBranch?"Thin-wall benchmark requires actual wall ≥0.5 mm and remaining bore radius ≥5 mm.":"Hollow neck requires wall ≥2 mm and remaining bore radius ≥5 mm.";
  if(!width&&(pad>0||pt>0)){
   if(pad<=2*r||pt<=.0001||pad/2>ro*.98||station<pad/2||L-station<pad/2||H<=pt)return "Pad must exceed attachment diameter, fit shell and leave the attachment tip exposed.";
  }
 }
 return null;
}
