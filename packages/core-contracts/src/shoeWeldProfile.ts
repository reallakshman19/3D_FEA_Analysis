import type {Vec3} from "./math3d";
import {shoeLoadVectors,type ShoeLoads} from "./shoeLoads";
import {shoePad,shoePlates,type ShoeCarrier} from "./shoeParts";
import type {ShoeDimensions,ShoeWeldProfile} from "./shoeTypes";
import {PAD_WELD,shoeJoints,shoeWeldFillet,shoeWeldRunLine,type ShoeJoint,type ShoeWeldRun} from "./shoeWelds";
/** Cross-section of one weld: what is stored, with the defaults filled in. */
export interface ShoeWeldSection{legM:number;plateLegM:number;face:"flat"|"convex"|"concave";faceM:number;gapM:number;penetrationM:number;bevelDeg:number;sides:1|2;depthM:number;rootFaceM:number;thicknessM:number}
/** Below this groove angle 3 mm of the bevel depth is not counted (AISC 360 Table J2.1, worst case). */
const FULL_DEPTH_DEG=60,ROOT_LOSS_M=.003,RAD=Math.PI/180;
/** Thickness of the plate that carries the bevel or the fillet: the web or gusset on the pipe, the gusset on a web, the pad on the pipe. */
export function shoeWeldThickness(d:ShoeDimensions,id:string):number{
 if(id===PAD_WELD)return shoePad(d)?.thicknessM??0;
 const plate=/^(web-\d+|gusset-\d+)-base$/.exec(id)?.[1]??/-(gusset-\d+)$/.exec(id)?.[1];
 return shoePlates(d).find(p=>p.id===plate)?.thicknessM??0;
}
export function shoeWeldSection(d:ShoeDimensions,j:Pick<ShoeJoint,"id"|"type"|"legM"|"plateLegM">):ShoeWeldSection{
 const p:ShoeWeldProfile=d.welds?.profile?.[j.id]??{},t=shoeWeldThickness(d,j.id),groove=j.type==="groove",sides=p.sides??2,face=p.face??"flat";
 return {legM:j.legM,plateLegM:j.plateLegM,face,faceM:face==="flat"?0:p.faceM??.001,gapM:p.gapM??(groove?.003:0),penetrationM:p.penetrationM??0,bevelDeg:p.bevelDeg??(groove?45:60),sides,depthM:p.depthM??t/3,rootFaceM:p.rootFaceM??(groove?.002:0),thicknessM:t};
}
/** Angle between the two joined surfaces on the weld's side. It is 90 degrees except along
 * a web away from the top of the pipe, where the pipe falls away outside and rises inside. */
export const shoeRunAngleDeg=(j:Pick<ShoeJoint,"id">,r:ShoeWeldRun):number=>r.along==="x"&&j.id!==PAD_WELD?90+r.side*r.angle/RAD:90;
/** Shortest way from the root to a flat face between two legs. */
export function filletThroat(a:number,b:number,angleDeg:number):number{
 if(!(a>0&&b>0))return 0;const w=angleDeg*RAD;return a*b*Math.sin(w)/Math.sqrt(a*a+b*b-2*a*b*Math.cos(w));
}
/** Throat that may carry load, per weld line. A root gap is taken off both legs, a hollow
 * face off the throat, and a bulging face adds nothing. For grooves it is the total of all sides. */
export function shoeWeldThroat(d:ShoeDimensions,j:Pick<ShoeJoint,"id"|"type"|"legM"|"plateLegM">,angleDeg=90):number{
 const s=shoeWeldSection(d,j);
 if(j.type==="groove")return s.thicknessM;
 if(j.type==="partial")return s.sides*Math.max(0,Math.min(s.depthM,s.thicknessM/s.sides)-(s.bevelDeg<FULL_DEPTH_DEG?ROOT_LOSS_M:0));
 // Metal above the pad edge has nothing to hold on to.
 const above=s.plateLegM-s.gapM,flat=filletThroat(j.id===PAD_WELD?Math.min(above,s.thicknessM):above,s.legM-s.gapM,angleDeg);
 return flat>0?Math.max(0,flat-(s.face==="concave"?s.faceM:0)+s.penetrationM):0;
}
export const shoeJointThroat=(d:ShoeDimensions,j:ShoeJoint)=>Math.min(...j.runs.map(r=>shoeWeldThroat(d,j,shoeRunAngleDeg(j,r))));
/** Equal legs, rounded up to 0.1 mm, that give at least this throat everywhere, or null when none can. */
export function shoeLegForThroat(d:ShoeDimensions,j:ShoeJoint,throatM:number):number|null{
 if(!shoeWeldFillet(j.type)||!(throatM>0))return null;
 for(let n=1;n<=1000;n++){const leg=n/1e4;if(shoeJointThroat(d,{...j,legM:leg,plateLegM:leg})>=throatM-1e-9)return leg;}
 return null;
}
/** Things a reviewer would ask about this weld, in plain language. */
export function shoeWeldNotes(d:ShoeDimensions,j:ShoeJoint,c:ShoeCarrier):string[]{
 const s=shoeWeldSection(d,j),out:string[]=[],mm=(v:number)=>String(Math.round(v*1e4)/10),throat=shoeJointThroat(d,j);
 if(!(throat>0))out.push("This profile leaves no throat to carry load.");
 if(shoeWeldFillet(j.type)){
  const angles=j.runs.map(r=>shoeRunAngleDeg(j,r)),lo=Math.min(...angles),hi=Math.max(...angles),pad=shoePad(d),base=j.id===PAD_WELD?c.wallM:j.id.endsWith("-base")?pad?.thicknessM??c.wallM:shoePlates(d).find(p=>p.id===j.parts[0])?.thicknessM??s.thicknessM;
  // AISC 360 Table J2.4, by the thinner part joined.
  const thin=1000*Math.min(s.thicknessM,base),least=thin<=6?3:thin<=13?5:thin<=19?6:8,leg=1000*Math.min(s.legM,s.plateLegM);
  if(leg<least-1e-6)out.push(`The usual minimum leg for ${mm(thin/1000)} mm material is ${least} mm (AISC 360 Table J2.4).`);
  if(lo<60)out.push(`The plates meet at only ${Math.floor(lo)}° on one side. Below 60° the root may not fuse fully, so treat this throat with care.`);
  if(hi>135)out.push(`The plates open to ${Math.ceil(hi)}°, which is too wide for a fillet weld.`);
  if(s.gapM>.005)out.push("A root gap above 5 mm is too wide for a fillet weld.");
  if(j.id===PAD_WELD&&s.plateLegM-s.gapM>s.thicknessM+1e-9)out.push(`Only ${mm(s.thicknessM)} mm of the leg on the pad counts, because the pad is no thicker.`);
  if(s.penetrationM>0)out.push("The extra penetration counts only if a weld procedure test proves it.");
 }else if(j.type==="partial"){
  if(s.depthM*s.sides>s.thicknessM+1e-9)out.push(`The bevels are deeper than the ${mm(s.thicknessM)} mm plate.`);
  if(s.bevelDeg<FULL_DEPTH_DEG)out.push("Below 60° groove angle, 3 mm of each bevel depth is not counted.");
  if(s.bevelDeg<45)out.push("A groove angle below 45° needs a weld procedure test.");
 }
 return out;
}

type Line={id:string;points:Vec3[];throatM:number};
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],scale=(a:Vec3,k:number):Vec3=>[a[0]*k,a[1]*k,a[2]*k];
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],size=(a:Vec3)=>Math.hypot(a[0],a[1],a[2]);
const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
/** Elastic vector method in space. The joined part is rigid and every bit of throat pulls
 * back in proportion to how far it moves, whatever the direction. Returns the stress vector
 * at a point, or null when the lines cannot resist the moment. */
export function weldLineStress(lines:readonly Line[],force:Vec3,moment:Vec3,at:Vec3):((p:Vec3)=>Vec3)|null{
 // Simpson's rule is exact for the squares below on straight pieces.
 const spots=lines.flatMap(l=>l.points.slice(1).flatMap((b,i)=>{const a=l.points[i],w=l.throatM*size(sub(b,a))/6;return [[a,w],[scale(add(a,b),.5),4*w],[b,w]] as Array<[Vec3,number]>;}));
 const area=spots.reduce((s,[,w])=>s+w,0);if(!(area>0))return null;
 const centre=scale(spots.reduce((s,[p,w])=>add(s,scale(p,w)),[0,0,0] as Vec3),1/area),J=[[0,0,0],[0,0,0],[0,0,0]];
 for(const [p,w] of spots){const r=sub(p,centre),rr=dot(r,r);for(let i=0;i<3;i++)for(let k=0;k<3;k++)J[i][k]+=w*((i===k?rr:0)-r[i]*r[k]);}
 const M=add(moment,cross(sub(at,centre),force)),trace=J[0][0]+J[1][1]+J[2][2],[x,y,z]=J.map((r,i)=>r.map((v,k)=>v+(i===k?1e-12*trace:0)) as Vec3),det=dot(x,cross(y,z));
 const turn:Vec3=[dot(M,cross(y,z))/det,dot(M,cross(z,x))/det,dot(M,cross(x,y))/det],back=J.map(r=>dot(r as Vec3,turn)) as Vec3;
 // A single straight line cannot stop the part from turning about itself.
 if(!(size(sub(back,M))<=1e-6*(size(M)+size(force)*1e-6)+1e-12))return null;
 return p=>add(scale(force,1/area),cross(turn,sub(p,centre)));
}
function moved(r:ShoeWeldRun,by:number):ShoeWeldRun{return r.along==="x"?{...r,angle:Math.asin(Math.sin(r.angle)+by/r.r)}:{...r,x:r.x+by};}
/** The lines that stand for one weld. A groove weld gets lines across its thickness that have the area, stiffness and outer edge of the real section. */
function weldLines(d:ShoeDimensions,j:ShoeJoint):Line[]{
 if(shoeWeldFillet(j.type))return j.runs.map((r,i)=>({id:j.id,points:j.lines[i],throatM:shoeWeldThroat(d,j,shoeRunAngleDeg(j,r))}));
 const s=shoeWeldSection(d,j),t=s.thicknessM,all=shoeWeldThroat(d,j),each=all/s.sides,out=(t-each)/2;
 const across:Array<[number,number]>=j.type==="groove"?[[-t/2,t/6],[0,4*t/6],[t/2,t/6]]:s.sides===2?[[-out,each],[out,each]]:[[out,each]];
 return j.runs.flatMap(r=>across.map(([by,throatM])=>({id:j.id,points:shoeWeldRunLine(moved(r,by)),throatM})));
}
export interface ShoeWeldCheckRow{id:string;parts:[string,string];type:ShoeJoint["type"];throatM:number;lengthM:number;/** Largest stress on the throat, Pa. */stressPa:number|null;reason?:string;notes:string[]}
/** Stress on the throat of each weld under the shoe loads. The plate welds act as one group,
 * and the pad weld as another; each group carries the whole load. */
export function checkShoeWelds(d:ShoeDimensions,c:ShoeCarrier,loads:ShoeLoads):ShoeWeldCheckRow[]{
 const joints=shoeJoints(d,c).filter(j=>j.on),plates=shoePlates(d),length=plates.reduce((s,p)=>s+p.lengthM,0),mean=(k:"xM"|"zM")=>plates.reduce((s,p)=>s+p.lengthM*p[k],0)/length;
 const at:Vec3=[c.lengthM/2+mean("xM"),c.outerRadiusM+loads.heightM,mean("zM")],{force,moment}=shoeLoadVectors(loads,[1,0,0],[0,1,0],[0,0,1]);
 const group=(mine:ShoeJoint[])=>{const lines=mine.flatMap(j=>weldLines(d,j)).filter(l=>l.throatM>0);return {lines,stress:weldLineStress(lines,force,moment,at)};};
 const base=group(joints.filter(j=>j.id.endsWith("-base"))),pad=group(joints.filter(j=>j.id===PAD_WELD));
 return joints.map(j=>{
  const row={id:j.id,parts:j.parts,type:j.type,throatM:shoeJointThroat(d,j),lengthM:j.lengthM,notes:shoeWeldNotes(d,j,c)},g=j.id===PAD_WELD?pad:j.id.endsWith("-base")?base:null;
  if(!g)return {...row,stressPa:null,reason:"The share of load in this weld is not known from the loads alone. Use the FE stresses."};
  const mine=g.lines.filter(l=>l.id===j.id);
  if(!mine.length)return {...row,stressPa:null,reason:"This weld has no throat, so it carries nothing."};
  if(!g.stress)return {...row,stressPa:null,reason:"The welds form one straight line and cannot stop the shoe from tilting under these loads."};
  return {...row,stressPa:Math.max(...mine.flatMap(l=>l.points.map(p=>size(g.stress!(p)))))};
 });
}
