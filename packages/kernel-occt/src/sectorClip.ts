import {draw,Plane,type Shape3D} from "replicad";
import {crossVec3,normalizeVec3,type Vec2,type Vec3,type Workplane3D} from "@g3d/core-contracts";
/** Physical sector of an already revolved solid. A true B-Rep wedge intersects
 * the complete meridian volume; legacy revolve angleDeg remains unchanged. */
export function clipRevolvedSolidToSector(full:Shape3D,profile:readonly Vec2[],wp:Workplane3D|undefined,degrees:number):Shape3D{
 if(!Number.isFinite(degrees)||degrees<2||degrees>30)throw Error("Physical analysis sector must be between 2 and 30 degrees.");
 const normal=normalizeVec3(wp?.normal??[0,0,1]),x=normalizeVec3(wp?.xAxis??[1,0,0]),axis=normalizeVec3(crossVec3(normal,x)),origin=wp?.origin??[0,0,0];
 const r=Math.max(...profile.map(p=>Math.abs(p[0]))),lo=Math.min(...profile.map(p=>p[1])),hi=Math.max(...profile.map(p=>p[1]));
 if(!(r>0&&hi>lo))throw Error("Invalid axisymmetric meridian extent.");
 const a=degrees*Math.PI/360,far=2*r/Math.cos(a),margin=Math.max(.01,r*.05);
 const base=origin.map((v,k)=>v+(lo-margin)*axis[k]) as Vec3,plane=new Plane(base,x,axis);
 const sketch=draw([0,0]).lineTo([-far*Math.sin(a),-far*Math.cos(a)]).lineTo([far*Math.sin(a),-far*Math.cos(a)]).close().sketchOnPlane(plane);
 try{
  const tool=sketch.extrude(hi-lo+2*margin);
  try{return full.intersect(tool) as Shape3D;}finally{tool.delete();}
 }finally{plane.delete();}
}