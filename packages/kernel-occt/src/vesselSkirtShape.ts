import {draw,drawEllipse,makeCompound,Plane,Drawing,Blueprint,Curve2D,getOC,type Shape3D} from "replicad";
import {validateVesselSkirtGeometry,vesselSkirtRadii,normalOffsetEllipseDistance,type VesselSkirtDimensions,type Vec2} from "@g3d/core-contracts";
import {clipRevolvedSolidToSector} from "./sectorClip";
const rect=(a:number,b:number,c:number,d:number)=>draw([a,b]).lineTo([c,b]).lineTo([c,d]).lineTo([a,d]).close();
/** Use OCCT's actual normal-offset curve then its own tight C1 B-spline
 * approximation, not the default 0.1mm conversion or enlarged semiaxes. */
function tightOuterEllipse(inner:Drawing,a:number,b:number,t:number){
 const oc=getOC(),curves:Curve2D[]=[];
 for(const c of inner.blueprint.curves){
  // The source ellipse drawing is clockwise; native Geom2d offset sign is negative outward.
  const exact=new Curve2D(new oc.Handle_Geom2d_Curve_2(new oc.Geom2d_OffsetCurve(c.wrapped,-t,true))),adaptor=exact.adaptor();
  const conversion=new oc.Geom2dConvert_ApproxCurve_2(adaptor.ShallowCopy(),1e-7,oc.GeomAbs_Shape.GeomAbs_C1 as unknown as ConstructorParameters<typeof oc.Geom2dConvert_ApproxCurve_2>[2],200,3);
  try{
   if(!conversion.IsDone()||!conversion.HasResult()||conversion.MaxError()>1e-7)throw Error("OCCT exact offset approximation failed its 0.1µm target.");
   curves.push(new Curve2D(conversion.Curve()));
  }finally{conversion.delete();adaptor.delete();exact.delete();}
 }
 let direct=0,inverse=0;
 for(let i=0;i<=6;i++){
  const p=Math.PI*i/12,qr=Math.cos(p)/a,qz=Math.sin(p)/b,n=Math.hypot(qr,qz),point:Vec2=[a*Math.cos(p)+t*qr/n,-b*Math.sin(p)-t*qz/n];
  direct=Math.max(direct,Math.min(...curves.map(c=>c.distanceFrom(point))));
 }
 for(const c of curves)for(let i=0;i<=128;i++){
  const [r,z]=c.value(c.firstParameter+(c.lastParameter-c.firstParameter)*i/128);
  inverse=Math.max(inverse,normalOffsetEllipseDistance(a,b,0,t,Math.abs(r),-Math.abs(z)));
 }
 if(direct>1e-5||inverse>1e-5)throw Error("OCCT outer head normal-offset profile exceeds 10µm witness tolerance.");
 return new Drawing(new Blueprint(curves));
}
/** Four exact contacting material regions retain physical thermal face boundaries.
 * Gmsh conformal OCC fragmentation must produce one connected FE body; no contact or gaps. */
export function buildVesselSkirtShape(s:VesselSkirtDimensions,degrees?:number):Shape3D{
 validateVesselSkirtGeometry(s);
 const a=s.insideRadiusM,b=a/2,w=s.junctionDepthM,H=s.skirtHeightM,L=s.shellLengthM,t=s.headWallM,{shellOuter,skirtOuter,ringOuter}=vesselSkirtRadii(s);
 const inner=drawEllipse(a,b),outer=tightOuterEllipse(inner,a,b,t);
 const head=outer.cut(inner).intersect(rect(0,-b-t-.01,a+t+.01,0)).translate(0,-w);
 const parts:{drawing:Drawing;extent:Vec2[]}[]=[
  {drawing:rect(a,0,shellOuter,L),extent:[[a,0],[shellOuter,L]]},
  {drawing:rect(a,-w,ringOuter,0),extent:[[a,-w],[ringOuter,0]]},
  {drawing:rect(s.skirtInsideRadiusM,-w-H,skirtOuter,-w),extent:[[s.skirtInsideRadiusM,-w-H],[skirtOuter,-w]]},
  {drawing:head,extent:[[0,-w-b-t],[a+t,-w]]}
 ];
 const xy=new Plane([0,0,0],[1,0,0],[0,0,1]),solids:Shape3D[]=[];let transferred=false;
 try{
  for(const part of parts){
   const full=part.drawing.sketchOnPlane(xy).revolve([0,1,0]) as Shape3D;
   if(degrees===undefined)solids.push(full);
   else try{solids.push(clipRevolvedSolidToSector(full,part.extent,undefined,degrees));}finally{full.delete();}
  }
  // Replicad makeCompound consumes every added input wrapper. Ownership transfers
  // on successful return; on partial failure clean up only wrappers still alive.
  const compound=makeCompound(solids) as Shape3D;transferred=true;return compound;
 }finally{
  xy.delete();
  if(!transferred)for(const solid of solids){
   try{solid.delete();}catch(e){if(!(e instanceof Error)||e.message!=="This object has been deleted")throw e;}
  }
 }
}