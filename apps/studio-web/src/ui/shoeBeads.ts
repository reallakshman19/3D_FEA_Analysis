import {DEFAULT_WORKPLANE_XY_ID,IDENTITY_TRANSFORM,PAD_WELD,shoeJoints,shoePad,shoeWeldFillet,type PrimitiveOp,type ShoeCarrier,type ShoeDimensions,type ShoeWeldRun,type Transform3D,type Vec2} from "@g3d/core-contracts";
import {eulerDegToQuat} from "./pvPipingLibrary";
export interface ShoeSolidTools{
 primitive:(suffix:string,name:string,op:PrimitiveOp,pose?:Transform3D)=>string;
 intersect:(suffix:string,name:string,operands:string[])=>string;
}
/** Solid fillet beads with flat faces and their own two legs for every weld that is on. Each bead overlaps the
 * parts it joins slightly, so the union is one body. Beads between plates stop two
 * legs below the rigid base, which keeps the loaded face free of weld metal. */
export function buildShoeBeads(d:ShoeDimensions,c:ShoeCarrier,tool:ShoeSolidTools):string[]{
 const pad=shoePad(d),bury=Math.min(.002,c.wallM*.25),top=c.outerRadiusM+d.heightM,out:string[]=[],reach=2*(c.outerRadiusM+(pad?.thicknessM??0)+.05);
 const along=(suffix:string,name:string,yz:Vec2[],x0:number,x1:number)=>tool.primitive(suffix,name,{kind:"extrude",workplaneId:DEFAULT_WORKPLANE_XY_ID,outerLoop2d:yz,depth:x1-x0},{...IDENTITY_TRANSFORM,position:[x0,0,0],rotation:[.5,.5,.5,.5]});
 const bead=(suffix:string,name:string,r:ShoeWeldRun,leg:number,plateLeg:number,onPad:boolean):string|null=>{
  if(r.along==="x"){
   const s=r.side||1,at=(rad:number,t:number):Vec2=>[rad*Math.cos(t),rad*Math.sin(t)],toe=r.angle+s*leg/r.r;
   if(onPad){const inner=r.angle-s*.01;return along(suffix,name,[at(r.r-2*bury,inner),at(r.r+plateLeg,inner),at(r.r+plateLeg,r.angle),at(r.r,toe),at(r.r-2*bury,toe)],r.x0,r.x1);}
   const [y,z]=at(r.r,r.angle),inner=z-s*.002,[ty,tz]=at(r.r,toe);
   return along(suffix,name,[[Math.min(y,ty)-2*bury,inner],[y+plateLeg,inner],[y+plateLeg,z],[ty,tz],[Math.min(y,ty)-2*bury,tz]],r.x0,r.x1);
  }
  if(r.along==="arc"){
   const s=r.side||1,profile:Vec2[]=[[r.r-bury,0],[r.r+plateLeg,0],[r.r,s*leg],[r.r-bury,s*leg]];
   const ring=tool.primitive(suffix+"_ring",name+" ring",{kind:"revolve",workplaneId:DEFAULT_WORKPLANE_XY_ID,profile2d:s>0?profile:[...profile].reverse(),angleDeg:360,segments:48},{...IDENTITY_TRANSFORM,position:[r.x,0,0],rotation:eulerDegToQuat(0,0,-90)});
   // Pad ends are radial; plate ends are flat. The limiter follows the part it stops at.
   const z0=r.r*Math.sin(r.a0),z1=r.r*Math.sin(r.a1),wide=reach/Math.cos((r.a1-r.a0)/2),mid=(r.a0+r.a1)/2,half=(r.a1-r.a0)/2;
   const loop:Vec2[]=onPad?[[0,0],[wide*Math.cos(mid-half),wide*Math.sin(mid-half)],[wide*Math.cos(mid+half),wide*Math.sin(mid+half)]]:[[0,z0],[reach,z0],[reach,z1],[0,z1]];
   return tool.intersect(suffix,name,[ring,along(suffix+"_limit",name+" limit",loop,r.x-2*leg,r.x+2*leg)]);
  }
  const sx=r.sx||1,sz=r.sz||1,y0=r.y0-2*bury,long=Math.max(leg,plateLeg),y1=Math.min(r.y1,top-2*long);
  if(y1-y0<long)return null;
  // Local (u,v,depth) maps to world (u,depth,-v) after the -90 degree turn about x.
  const loop:Vec2[]=[[r.x-sx*.002,-(r.z-sz*.002)],[r.x+sx*plateLeg,-(r.z-sz*.002)],[r.x+sx*plateLeg,-r.z],[r.x,-(r.z+sz*leg)],[r.x-sx*.002,-(r.z+sz*leg)]];
  return tool.primitive(suffix,name,{kind:"extrude",workplaneId:DEFAULT_WORKPLANE_XY_ID,outerLoop2d:loop,depth:y1-y0},{...IDENTITY_TRANSFORM,position:[0,y0,0],rotation:eulerDegToQuat(-90,0,0)});
 };
 for(const j of shoeJoints(d,c))if(j.on&&shoeWeldFillet(j.type))j.runs.forEach((r,i)=>{const id=bead(`_bead_${j.id}_${i+1}`,`Weld ${j.parts[0]} to ${j.parts[1]} ${i+1}`,r,j.legM,j.plateLegM,j.id===PAD_WELD);if(id)out.push(id);});
 return out;
}
