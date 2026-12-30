import type {Vec3} from "./math3d";
import {shoePad,shoePlates,shoeRect,shoeRectsTouch,type ShoeCarrier,type ShoeRect} from "./shoeParts";
import type {ShoeDimensions,ShoeWeldType} from "./shoeTypes";
/** One straight or curved stretch of weld, in shoe coordinates: x along the pipe
 * from its start, y up, z across. Drawn lines, length take-off and solid beads
 * all come from these runs. `side` and `sx`/`sz` point from the part to the bead. */
export type ShoeWeldRun=
 |{along:"x";x0:number;x1:number;r:number;angle:number;side:-1|0|1}
 |{along:"arc";x:number;r:number;a0:number;a1:number;side:-1|0|1}
 |{along:"y";x:number;z:number;y0:number;y1:number;sx:-1|0|1;sz:-1|0|1};
export interface ShoeJoint{id:string;parts:[string,string];type:ShoeWeldType;runs:ShoeWeldRun[];lines:Vec3[][];fullLengthM:number;lengthM:number;/** Leg on the second part; it sets the weld toe. */legM:number;/** Leg on the first part. */plateLegM:number;on:boolean}
export const PAD_WELD="pad-pipe";
const TOUCH=1e-6;
export const shoeWeldType=(d:ShoeDimensions,id:string):ShoeWeldType=>id===PAD_WELD?"fillet":d.welds?.type?.[id]??"fillet";
export const shoeWeldFillet=(t:ShoeWeldType)=>t==="fillet"||t==="one-side";
/** Distance from the part's face to the weld toe. A groove weld has no leg. */
export const shoeWeldLeg=(d:ShoeDimensions,id:string)=>!shoeWeldFillet(shoeWeldType(d,id))?0:d.welds?.legM?.[id]??d.weldLegM;
const runLength=(r:ShoeWeldRun)=>r.along==="x"?r.x1-r.x0:r.along==="y"?r.y1-r.y0:r.r*(r.a1-r.a0);
/** Shortens a run about its middle. */
function shorten(r:ShoeWeldRun,f:number):ShoeWeldRun{
 const cut=(a:number,b:number):[number,number]=>{const m=(a+b)/2,h=(b-a)*f/2;return [m-h,m+h];};
 if(r.along==="x"){const [x0,x1]=cut(r.x0,r.x1);return {...r,x0,x1};}
 if(r.along==="y"){const [y0,y1]=cut(r.y0,r.y1);return {...r,y0,y1};}
 const [a0,a1]=cut(r.a0,r.a1);return {...r,a0,a1};
}
export function shoeWeldRunLine(r:ShoeWeldRun):Vec3[]{
 if(r.along==="x"){const y=r.r*Math.cos(r.angle),z=r.r*Math.sin(r.angle);return [[r.x0,y,z],[r.x1,y,z]];}
 if(r.along==="y")return [[r.x,r.y0,r.z],[r.x,r.y1,r.z]];
 const n=Math.max(2,Math.ceil((r.a1-r.a0)/.05));
 return Array.from({length:n+1},(_,i):Vec3=>{const t=r.a0+(r.a1-r.a0)*i/n;return [r.x,r.r*Math.cos(t),r.r*Math.sin(t)];});
}
/** Every weld of a shoe, found from where its parts meet. */
export function shoeJoints(d:ShoeDimensions,c:ShoeCarrier):ShoeJoint[]{
 const pad=shoePad(d),R=c.outerRadiusM+(pad?.thicknessM??0),xc=c.lengthM/2,top=c.outerRadiusM+d.heightM,rects=shoePlates(d).map(shoeRect),out:ShoeJoint[]=[];
 const add=(id:string,parts:[string,string],runs:ShoeWeldRun[])=>{
  if(!runs.length)return;
  const fullLengthM=runs.reduce((s,r)=>s+runLength(r),0),lengthM=Math.min(fullLengthM,d.welds?.lengthM?.[id]??fullLengthM),used=lengthM<fullLengthM?runs.map(r=>shorten(r,lengthM/fullLengthM)):runs,leg=shoeWeldLeg(d,id);
  out.push({id,parts,type:shoeWeldType(d,id),runs:used,lines:used.map(shoeWeldRunLine),fullLengthM,lengthM,legM:leg,plateLegM:leg&&(d.welds?.profile?.[id]?.plateLegM??leg),on:!d.welds?.off?.includes(id)});
 };
 const angle=(z:number)=>Math.asin(z/R),y=(z:number)=>Math.sqrt(R*R-z*z);
 const open=(lo:number,hi:number,cuts:Array<[number,number]>)=>{let left:Array<[number,number]>=[[lo,hi]];for(const [a,b] of cuts)left=left.flatMap(([l,h]):Array<[number,number]>=>b<=l||a>=h?[[l,h]]:[[l,a],[b,h]]);return left.filter(([l,h])=>h-l>TOUCH);};
 // One-sided welds sit on the face that looks away from the middle of the shoe.
 const outer=(at:number):-1|1=>at<-TOUCH?-1:1;
 for(const p of rects){
  const others=rects.filter(o=>o!==p),id=`${p.id}-base`,type=shoeWeldType(d,id),web=p.kind==="web",zm=(p.z0+p.z1)/2,xm=(p.x0+p.x1)/2;
  const alongX=(z:number,side:-1|0|1)=>open(p.x0,p.x1,others.filter(o=>z>=o.z0-TOUCH&&z<=o.z1+TOUCH).map(o=>[o.x0,o.x1])).map(([a,b]):ShoeWeldRun=>({along:"x",x0:xc+a,x1:xc+b,r:R,angle:angle(z),side}));
  const around=(x:number,side:-1|0|1)=>open(p.z0,p.z1,others.filter(o=>x>=o.x0-TOUCH&&x<=o.x1+TOUCH).map(o=>[o.z0,o.z1])).map(([a,b]):ShoeWeldRun=>({along:"arc",x:xc+x,r:R,a0:angle(a),a1:angle(b),side}));
  const zFace=(s:-1|1)=>alongX(s<0?p.z0:p.z1,s),xFace=(s:-1|1)=>around(s<0?p.x0:p.x1,s);
  add(id,[p.id,pad?"pad":"pipe"],!shoeWeldFillet(type)?(web?alongX(zm,0):around(xm,0)):type==="one-side"?(web?zFace(outer(zm)):xFace(outer(xm))):[...zFace(-1),...zFace(1),...xFace(-1),...xFace(1)]);
 }
 for(const w of rects)for(const g of rects){
  if(w.kind!=="web"||g.kind!=="gusset"||!shoeRectsTouch(w,g))continue;
  const id=`${w.id}-${g.id}`,type=shoeWeldType(d,id),up=(x:number,z:number,sx:-1|0|1,sz:-1|1):ShoeWeldRun=>({along:"y",x:xc+x,z,y0:y(z),y1:top,sx,sz});
  const xs:Array<-1|1>=[...(w.x0<g.x0-TOUCH?[-1 as const]:[]),...(w.x1>g.x1+TOUCH?[1 as const]:[])],zs:Array<-1|1>=[...(g.z0<w.z0-TOUCH?[-1 as const]:[]),...(g.z1>w.z1+TOUCH?[1 as const]:[])];
  const face=(s:-1|1,r:ShoeRect,axis:"x"|"z")=>axis==="x"?(s<0?r.x0:r.x1):(s<0?r.z0:r.z1),one=outer((g.x0+g.x1)/2),kept=type==="one-side"?[xs.includes(one)?one:xs[0]].filter(s=>s!==undefined):xs;
  add(id,[w.id,g.id],!shoeWeldFillet(type)?zs.map(s=>up((g.x0+g.x1)/2,face(s,w,"z"),0,s)):kept.flatMap(s=>zs.map(q=>up(face(s,g,"x"),face(q,w,"z"),s,q))));
 }
 if(pad){const r=c.outerRadiusM,a=pad.arcWidthM/(2*r),x0=xc-pad.lengthM/2,x1=xc+pad.lengthM/2;
  add(PAD_WELD,["pad","pipe"],[{along:"arc",x:x0,r,a0:-a,a1:a,side:-1},{along:"arc",x:x1,r,a0:-a,a1:a,side:1},{along:"x",x0,x1,r,angle:-a,side:-1},{along:"x",x0,x1,r,angle:a,side:1}]);
 }
 return out;
}
/** Why solid weld beads cannot be built, in plain language. */
export function shoeBeadError(d:ShoeDimensions,c:ShoeCarrier):string|null{
 if(!d.welds?.beads)return null;
 const pad=shoePad(d),base=c.outerRadiusM+(pad?.thicknessM??0),fillets=shoeJoints(d,c).filter(j=>j.on&&shoeWeldFillet(j.type));
 for(const j of fillets){
  const plateLeg=j.plateLegM;if(!(Math.min(j.legM,plateLeg)>=.001))return `${j.id}: solid weld beads need a leg of at least 1 mm.`;
  if(j.id===PAD_WELD){if(plateLeg>=pad!.thicknessM)return "The pad weld leg must be smaller than the pad thickness.";if(pad!.lengthM/2+j.legM>=c.lengthM/2)return "The pad weld runs past the end of the pipe.";continue;}
  if(Math.max(j.legM,plateLeg)*3>=d.heightM-(pad?.thicknessM??0))return `${j.id}: the weld leg is too large for the shoe height.`;
  if(!pad||!j.id.endsWith("-base"))continue;
  const half=pad.arcWidthM/(2*c.outerRadiusM),outside=j.runs.some(r=>r.along==="x"?Math.abs(r.angle)+j.legM/base>=half:r.along==="arc"&&Math.abs(r.x-c.lengthM/2)+j.legM>=pad.lengthM/2);
  if(outside)return `${j.id}: the weld bead runs off the pad. Make the pad larger or the leg smaller.`;
 }
 return null;
}
