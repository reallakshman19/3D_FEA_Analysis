import {decodePvAttachments,composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,type SolidNode,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";

/** Only derive a profile when the actual physical geometry has explicit,
 * unclamped round nozzle dimensions. Nonuniform scaling and repads require
 * a separate reviewed thickness map, not a guessed shell profile. */
export function nozzleMeshProfile(node:SolidNode|undefined,equivalent=false,forSolid=false):CylindricalNozzleMeshProfile|undefined{
 const m=node?.metadata;
 if(node&&m?.pvAttachments){
  const extra=decodePvAttachments(m.pvAttachments),base={...m,pvAttachments:""};
  const p=nozzleMeshProfile({...node,metadata:base},equivalent,forSolid);
  const all=extra.map(r=>nozzleMeshProfile({...node,metadata:{...base,pvAttachmentKind:r.kind,pvStationM:r.stationM,pvAngleDeg:r.angleDeg,pvNozzleOdM:r.odM,pvNozzleWtM:r.wallM,pvNozzleHeightM:r.heightM,pvLugLengthM:r.lugLengthM,pvLugWidthM:r.lugWidthM,pvTrunnionConstruction:r.construction,pvPadOdM:0,pvPadUnrolledWidthM:0,pvRepadThickM:0}},equivalent,forSolid));
  if(!p||all.some(x=>!x))return;
  return {...p,additionalProfiles:all as CylindricalNozzleMeshProfile[]};
 }
 if(!node||m?.pvKind!=="nozzle_on_shell"||m.pvHostShape!==undefined&&m.pvHostShape!=="CYLINDER")return;
 const lug=m.pvAttachmentKind==="lug",solid=lug||m.pvAttachmentKind==="trunnion"&&m.pvTrunnionConstruction!=="HOLLOW";
 if(solid&&!equivalent&&!forSolid)return;
 if(!solid&&m.pvAttachmentKind!=="nozzle"&&m.pvAttachmentKind!=="trunnion")return;
 const [sx,sy,sz]=node.transform.scale;
 if(Math.max(Math.abs(sx-1),Math.abs(sy-1),Math.abs(sz-1))>1e-10)return;
 const [id,t,L,station,od,at,height,angle]=[m.pvIdM,m.pvWtM,m.pvLengthM,m.pvStationM,m.pvNozzleOdM,m.pvNozzleWtM,m.pvNozzleHeightM,m.pvAngleDeg].map(Number);
 const ro=id/2+t;
 const thin=m.pvThinWallBranch===true&&m.pvAttachmentKind==="nozzle"&&!Number(m.pvPadOdM)&&!Number(m.pvRepadThickM)&&!Number(m.pvPadUnrolledWidthM)&&Number(m.pvDesignPressurePa)===0;
 if(m.pvThinWallBranch===true&&!thin)return;
 const equalOpen=m.pvAttachmentKind==="nozzle"&&Math.abs(od/2-ro)<=1e-9&&Math.abs(at-t)<=1e-9&&!Number(m.pvPadOdM)&&!Number(m.pvRepadThickM)&&!Number(m.pvPadUnrolledWidthM);
 const halfAlong=lug?Number(m.pvLugLengthM)/2:od/2,halfAround=lug?Number(m.pvLugWidthM)/2:od/2;
 if(![id,t,L,station,od,at,height,angle,halfAlong,halfAround].every(Number.isFinite)||id/2<.02||t<.002||L<ro*2.2||station<.08||station>L-.08||halfAlong<=0||halfAround<=0||(!solid&&(od/2<.015||(!equalOpen&&od/2>ro*.92)||at<(thin?.0005:.002)||od/2-at<.005))||height<.04)return;
 const mat=composeTransformMat4(node.transform),origin=transformPointMat4(mat,[0,0,0]),r=angle*Math.PI/180;
 return {origin,hostAxis:normalizeVec3(subVec3(transformPointMat4(mat,[1,0,0]),origin)),attachmentAxis:normalizeVec3(subVec3(transformPointMat4(mat,[0,Math.cos(r),Math.sin(r)]),origin)),stationM:station,hostOuterRadiusM:ro,hostThicknessM:t,attachmentOuterRadiusM:solid?Math.max(halfAlong,halfAround):od/2,attachmentThicknessM:solid?t:at,...(solid&&equivalent?{rigidFootprint:{kind:lug?"rectangle" as const:"round" as const,halfAlongM:halfAlong,halfAroundM:halfAround,plugFactor:lug?4:10,tipCenter:transformPointMat4(mat,[station,(ro+height)*Math.cos(r),(ro+height)*Math.sin(r)])}}:{}),...(Number(m.pvPadUnrolledWidthM)>0&&Number(m.pvRepadThickM)>0?{padUnrolledWidthM:Number(m.pvPadUnrolledWidthM),padThicknessM:Number(m.pvRepadThickM)}:{}),...(Number(m.pvPadOdM)>od&&Number(m.pvRepadThickM)>0?{padFootprintRadiusM:Number(m.pvPadOdM)/2,padThicknessM:Number(m.pvRepadThickM)}:{})};
}
