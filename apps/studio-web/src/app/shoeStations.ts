import {PAD_WELD,shoePad,shoePlates,shoeWeldLeg,type ShoeMeshProfile,type ShoeWeldStation} from "@g3d/core-contracts";
type Pair=[number,number];
type Box={x0:number;x1:number;s0:number;s1:number;leg:number};
/** Where weld toes sit in a given model. Arcs are measured on the surface that
 * carries the weld: the pipe midsurface in the shell (and, as before, for plates
 * welded straight to the pipe); the pad's or pipe's real outer surface in a solid
 * with a pad. The wall that scales the 0.4/1.0 reading distances is pipe plus pad
 * for plate toes on a pad, and the pipe wall alone at the pad's own edge. */
export interface ShoeStationFrame{plateR:number;plateWall:number;padR:number;pad?:{x0:number;x1:number;half:number;leg:number}}
export function shoeStationFrame(p:ShoeMeshProfile,solid:boolean):ShoeStationFrame{
 const d=p.dimensions,t=p.hostThicknessM,R=p.innerRadiusM+t/2,ro=p.innerRadiusM+t,pad=d.arrangement?shoePad(d):undefined;
 if(!pad)return {plateR:R,plateWall:t,padR:R};
 const real=solid?ro:R;
 return {plateR:solid?ro+pad.thicknessM:R,plateWall:t+pad.thicknessM,padR:real,pad:{x0:(p.lengthM-pad.lengthM)/2,x1:(p.lengthM+pad.lengthM)/2,half:pad.arcWidthM/(2*ro),leg:shoeWeldLeg(d,PAD_WELD)}};
}
/** A pad-edge station carries the index after the last plate. */
export const isPadStation=(p:ShoeMeshProfile,s:ShoeWeldStation)=>s.plateIndex===shoePlates(p.dimensions).length;
export const stationWall=(p:ShoeMeshProfile,f:ShoeStationFrame,s:ShoeWeldStation)=>isPadStation(p,s)?{R:f.padR,wall:p.hostThicknessM}:{R:f.plateR,wall:f.plateWall};
/** Reading point at `f` walls beyond the toe, as [x, angle]. */
export function stationPoint(p:ShoeMeshProfile,frame:ShoeStationFrame,s:ShoeWeldStation,f:number):Pair{
 const {R,wall}=stationWall(p,frame,s);
 return [s.toeXM+(s.component==="axial"?s.sign*f*wall:0),(s.toeArcM+(s.component==="hoop"?s.sign*f*wall:0))/R];
}
/** `xs`/`ss` are candidate mesh positions, `ss` as arcs on the pipe midsurface. */
export function shoeStations(p:ShoeMeshProfile,xs:number[],ss:number[],requested?:ShoeWeldStation[],solid=false):ShoeWeldStation[]{
 const d=p.dimensions,mid0=p.innerRadiusM+p.hostThicknessM/2,xc=p.lengthM/2;
 if(!d.arrangement)return [];
 const frame=shoeStationFrame(p,solid),{plateR:R,plateWall:t,pad}=frame,plates=shoePlates(d),arc=(z:number)=>R*Math.asin(z/R);
 const boxes:Box[]=plates.map(a=>({leg:shoeWeldLeg(d,`${a.id}-base`),...(a.kind==="web"?{x0:xc+a.xM-a.lengthM/2,x1:xc+a.xM+a.lengthM/2,s0:arc(a.zM)-a.thicknessM/2,s1:arc(a.zM)+a.thicknessM/2}:{x0:xc+a.xM-a.thicknessM/2,x1:xc+a.xM+a.thicknessM/2,s0:arc(a.zM-a.lengthM/2),s1:arc(a.zM+a.lengthM/2)})}));
 const eps=2e-6,mid=(a:number,b:number)=>(a+b)/2,between=(v:number,b:Box,a:number,z:number)=>v>a+b.leg+t&&v<z-b.leg-t;
 const outside=(b:Box,x:number,s:number,gap:number)=>x<b.x0-b.leg-gap||x>b.x1+b.leg+gap||s<b.s0-b.leg-gap||s>b.s1+b.leg+gap;
 const onPad=(x:number,s:number)=>!pad||x>pad.x0&&x<pad.x1&&Math.abs(s/R)<pad.half;
 const valid=(r:ShoeWeldStation)=>{
  const b=boxes[r.plateIndex],a=plates[r.plateIndex];if(!b||!a||!Number.isFinite(r.toeXM)||!Number.isFinite(r.toeArcM)||![-1,1].includes(r.sign))return false;
  const axial=r.component==="axial",endX=a.kind==="web",expectedEdge=(axial===endX)?"end":"side";
  if(r.edge!==expectedEdge)return false;
  const toe=axial?(r.sign<0?b.x0-b.leg:b.x1+b.leg):(r.sign<0?b.s0-b.leg:b.s1+b.leg),actual=axial?r.toeXM:r.toeArcM;
  if(Math.abs(actual-toe)>eps)return false;
  const at=axial?r.toeArcM:r.toeXM,lo=axial?b.s0:b.x0,hi=axial?b.s1:b.x1;
  if(r.edge==="end"?Math.abs(at-mid(lo,hi))>eps:!between(at,b,lo,hi))return false;
  return [.4,1].map((f):Pair=>[r.toeXM+(axial?r.sign*f*t:0),r.toeArcM+(axial?0:r.sign*f*t)]).every(([x,s])=>x>0&&x<p.lengthM&&Math.abs(s)<Math.PI*R&&onPad(x,s)&&boxes.every((b,i)=>outside(b,x,s,i===r.plateIndex?0:t)));
 };
 if(requested){if(requested.length>1000||requested.some(r=>!valid(r)))throw Error("Source shoe station is outside the verified weld-toe domain or crosses another toe.");return requested;}
 const rows:ShoeWeldStation[]=[],name=(who:string,edge:string,component:string,sign:number,x:number,s:number)=>`${who}-${edge}-${component}-${sign}-${(x*1000).toFixed(3)}-${(s*1000).toFixed(3)}`;
 const add=(plateIndex:number,edge:"side"|"end",component:"axial"|"hoop",sign:-1|1,x:number,s:number)=>{
  const r={id:name(`P${plateIndex+1}`,edge,component,sign,x,s),plateIndex,edge,component,sign,toeXM:x,toeArcM:s};
  if(valid(r))rows.push(r);
 };
 const arcs=R===mid0?ss:ss.map(v=>v*R/mid0);
 boxes.forEach((b,i)=>{const a=plates[i];for(const sign of [-1,1] as const){
  const x=sign<0?b.x0-b.leg:b.x1+b.leg,s=sign<0?b.s0-b.leg:b.s1+b.leg;
  if(a.kind==="web"){add(i,"end","axial",sign,x,mid(b.s0,b.s1));for(const u of xs.filter(v=>between(v,b,b.x0,b.x1)))add(i,"side","hoop",sign,u,s);}
  else{add(i,"end","hoop",sign,mid(b.x0,b.x1),s);for(const v of arcs.filter(v=>between(v,b,b.s0,b.s1)))add(i,"side","axial",sign,x,v);}
 }});
 if(pad){
  // Pad edge: always read at mid-length and mid-width, then at mesh positions clear of the corners.
  const q=frame.padR,h=p.hostThicknessM,edge=pad.half*q,keep=pad.leg+h;
  const along=[xc,...xs.filter(v=>Math.abs(v-xc)>1e-6&&v>pad.x0+keep&&v<pad.x1-keep)],around=[0,...ss.map(v=>v*q/mid0).filter(v=>Math.abs(v)>1e-6&&Math.abs(v)<edge-keep)];
  const put=(edgeName:"side"|"end",component:"axial"|"hoop",sign:-1|1,x:number,s:number)=>rows.push({id:name("PAD",edgeName,component,sign,x,s),plateIndex:plates.length,edge:edgeName,component,sign,toeXM:x,toeArcM:s});
  for(const sign of [-1,1] as const){
   const x=sign<0?pad.x0-pad.leg:pad.x1+pad.leg,s=sign*(edge+pad.leg);
   if(x+sign*h>0&&x+sign*h<p.lengthM)for(const v of around)put("end","axial",sign,x,v);
   if(Math.abs(s)+h<Math.PI*q)for(const u of along)put("side","hoop",sign,u,s);
  }
 }
 return rows;
}
