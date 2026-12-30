import type {Vec3} from "./math3d";
import type {ShoeDimensions,ShoePlatePlan} from "./shoeTypes";
import {shoeArrangementPlates,shoePlateBounds} from "./shoeArrangement";
/** One shared answer to "which parts does this shoe have?". CAD, meshing, face
 * binding, stress stations and the hand check all read it. The benchmark
 * layouts stay stored as before; "PARTS" shoes carry their own plate list. */
export interface ShoePad{lengthM:number;arcWidthM:number;thicknessM:number}
export const MAX_SHOE_PLATES=16;
const EPS=1e-9,TOUCH=1e-6;

export function shoePlates(d:ShoeDimensions):ShoePlatePlan[]{
 if(d.arrangement==="PARTS"){if(!d.plates?.length)throw Error("Shoe parts list is empty.");return d.plates;}
 if(d.arrangement)return shoeArrangementPlates(d,d.arrangement);
 return evenShoePlates(d,1,2);
}
export function shoePad(d:ShoeDimensions):ShoePad|undefined{
 return (d.arrangement===undefined||d.arrangement==="PARTS"&&d.pad)?{lengthM:d.padLengthM,arcWidthM:d.padArcWidthM,thicknessM:d.padThicknessM}:undefined;
}
/** Webs spread evenly across the gusset span; gussets evenly over the gusset spacing. */
export function evenShoePlates(d:ShoeDimensions,webs:number,gussets:number):ShoePlatePlan[]{
 const at=(i:number,n:number,span:number)=>n===1?0:-span/2+span*i/(n-1);
 return [
  ...Array.from({length:webs},(_,i)=>({kind:"web" as const,xM:0,zM:at(i,webs,d.gussetSpanM),lengthM:d.webLengthM,thicknessM:d.webThicknessM})),
  ...Array.from({length:gussets},(_,i)=>({kind:"gusset" as const,xM:at(i,gussets,d.gussetSpacingM),zM:0,lengthM:d.gussetSpanM,thicknessM:d.gussetThicknessM})),
 ].map((p,i)=>({id:`${p.kind}-${i+1}`,...p}));
}
export function shoePlateCounts(d:ShoeDimensions){const p=shoePlates(d),webs=p.filter(a=>a.kind==="web").length;return {webs,gussets:p.length-webs};}
/** Same shoe as an editable parts list. */
export function toShoeParts(d:ShoeDimensions):ShoeDimensions{
 if(d.arrangement==="PARTS")return d;
 return {...d,arrangement:"PARTS",plates:shoePlates(d).map(p=>({...p})),pad:Boolean(shoePad(d)),
  // Type E keeps its end gussets at the web ends, whatever the stored spacing.
  ...(d.arrangement==="E"?{gussetSpacingM:d.webLengthM}:{})};
}
export function isEvenShoe(d:ShoeDimensions):boolean{
 const p=shoePlates(d),{webs,gussets}=shoePlateCounts(d),even=evenShoePlates(d.arrangement==="E"?{...d,gussetSpacingM:d.webLengthM}:d,webs,gussets);
 const same=(a:number,b:number)=>Math.abs(a-b)<=EPS;
 return p.every((a,i)=>a.kind===even[i].kind&&same(a.xM,even[i].xM)&&same(a.zM,even[i].zM)&&same(a.lengthM,even[i].lengthM)&&same(a.thicknessM,even[i].thicknessM));
}

type Rect={id:string;kind:ShoePlatePlan["kind"];x0:number;x1:number;z0:number;z1:number};
const rect=(p:ShoePlatePlan):Rect=>{const w=p.kind==="web"?p.lengthM:p.thicknessM,h=p.kind==="web"?p.thicknessM:p.lengthM;return {id:p.id,kind:p.kind,x0:p.xM-w/2,x1:p.xM+w/2,z0:p.zM-h/2,z1:p.zM+h/2};};
const touch=(a:Rect,b:Rect)=>a.x0<=b.x1+TOUCH&&b.x0<=a.x1+TOUCH&&a.z0<=b.z1+TOUCH&&b.z0<=a.z1+TOUCH;
export interface ShoeCarrier{outerRadiusM:number;wallM:number;lengthM:number}

/** Plain-language reason why an authored parts list is not a valid shoe. */
export function shoePartsError(d:ShoeDimensions,c:ShoeCarrier):string|null{
 const plates=d.plates??[];
 if(!plates.length)return "Add at least one web or gusset.";
 if(plates.length>MAX_SHOE_PLATES)return `A shoe can have at most ${MAX_SHOE_PLATES} plates.`;
 if(!(c.outerRadiusM>0&&c.wallM>0&&c.lengthM>0&&d.heightM>0&&d.weldLegM>=0))return "Invalid shoe or carrier dimensions.";
 const thin=plates.find(p=>!(p.lengthM>0&&p.thicknessM>0&&p.lengthM>p.thicknessM));
 if(thin)return `${thin.id}: length must be larger than thickness, and both positive.`;
 const rects=plates.map(rect);
 for(let i=0;i<rects.length;i++)for(let j=0;j<i;j++)if(rects[i].kind===rects[j].kind&&touch(rects[i],rects[j]))return `${rects[j].id} and ${rects[i].id} overlap or touch. Move one of them.`;
 const b=shoePlateBounds(plates),c2=c.lengthM/2,z=Math.max(-b.zMin,b.zMax),x=Math.max(-b.xMin,b.xMax);
 if(x>=c2)return "The plates are longer than the pipe.";
 if(z>=.9*(c.outerRadiusM-c.wallM/2))return "The plates are too wide for this pipe diameter.";
 const pad=shoePad(d);if(!pad)return null;
 if(!(pad.lengthM>0&&pad.arcWidthM>0&&pad.thicknessM>0))return "Pad length, arc width and thickness must be positive.";
 const half=pad.arcWidthM/(2*c.outerRadiusM);
 if(half>=Math.PI/2)return "The pad may cover less than half of the pipe.";
 if(pad.lengthM>=c.lengthM)return "The pad is longer than the pipe.";
 if(d.heightM<=pad.thicknessM)return "The shoe height must be larger than the pad thickness.";
 if(x>pad.lengthM/2-TOUCH||z>(c.outerRadiusM+pad.thicknessM)*Math.sin(half)-TOUCH)return "The plates must sit fully on the pad. Make the pad larger or the plates smaller.";
 return null;
}
/** Midsurface shells join plates only where centrelines meet. A pair that touches
 * as solids but not as centrelines would silently lose its connection. */
export function shoeShellGaps(plates:readonly ShoePlatePlan[]):string[]{
 return plates.filter(p=>p.kind==="web").flatMap(w=>plates.filter(p=>p.kind==="gusset"&&touch(rect(w),rect(p))
  &&!(Math.abs(p.xM-w.xM)<=w.lengthM/2+EPS&&Math.abs(w.zM-p.zM)<=p.lengthM/2+EPS)).map(g=>`${w.id} and ${g.id}`));
}

/** A fillet weld derived from where two parts meet. Lines are in shoe coordinates:
 * x along the pipe from its start, y up, z across. Drawing and length take-off only. */
export interface ShoeJoint{id:string;parts:[string,string];lines:Vec3[][];lengthM:number;legM:number;on:boolean}
export function shoeJoints(d:ShoeDimensions,c:ShoeCarrier):ShoeJoint[]{
 const pad=shoePad(d),R=c.outerRadiusM+(pad?.thicknessM??0),xc=c.lengthM/2,top=c.outerRadiusM+d.heightM,rects=shoePlates(d).map(rect),out:ShoeJoint[]=[];
 const add=(id:string,parts:[string,string],pieces:Array<{line:Vec3[];lengthM:number}>)=>{if(pieces.length)out.push({id,parts,lines:pieces.map(p=>p.line),lengthM:pieces.reduce((s,p)=>s+p.lengthM,0),legM:d.welds?.legM?.[id]??d.weldLegM,on:!d.welds?.off?.includes(id)});};
 const arc=(x:number,r:number,a:number,b:number)=>{const n=Math.max(2,Math.ceil(Math.abs(b-a)/.05));return {line:Array.from({length:n+1},(_,i):Vec3=>{const t=a+(b-a)*i/n;return [x,r*Math.cos(t),r*Math.sin(t)];}),lengthM:r*Math.abs(b-a)};};
 const straight=(a:Vec3,b:Vec3)=>({line:[a,b],lengthM:Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])});
 const y=(z:number)=>Math.sqrt(R*R-z*z);
 const open=(lo:number,hi:number,cuts:Array<[number,number]>)=>{let left:Array<[number,number]>=[[lo,hi]];for(const [a,b] of cuts)left=left.flatMap(([l,h]):Array<[number,number]>=>b<=l||a>=h?[[l,h]]:[[l,a],[b,h]]);return left.filter(([l,h])=>h-l>TOUCH);};
 for(const p of rects){
  const others=rects.filter(o=>o!==p);
  add(`${p.id}-base`,[p.id,pad?"pad":"pipe"],[
   ...[p.z0,p.z1].flatMap(z=>open(p.x0,p.x1,others.filter(o=>z>=o.z0-TOUCH&&z<=o.z1+TOUCH).map(o=>[o.x0,o.x1])).map(([a,b])=>straight([xc+a,y(z),z],[xc+b,y(z),z]))),
   ...[p.x0,p.x1].flatMap(x=>open(p.z0,p.z1,others.filter(o=>x>=o.x0-TOUCH&&x<=o.x1+TOUCH).map(o=>[o.z0,o.z1])).map(([a,b])=>arc(xc+x,R,Math.asin(a/R),Math.asin(b/R)))),
  ]);
 }
 for(const w of rects)for(const g of rects){
  if(w.kind!=="web"||g.kind!=="gusset"||!touch(w,g))continue;
  const xs=[...(w.x0<g.x0-TOUCH?[g.x0]:[]),...(w.x1>g.x1+TOUCH?[g.x1]:[])],zs=[...(g.z0<w.z0-TOUCH?[w.z0]:[]),...(g.z1>w.z1+TOUCH?[w.z1]:[])];
  add(`${w.id}-${g.id}`,[w.id,g.id],xs.flatMap(x=>zs.map(z=>straight([xc+x,y(z),z],[xc+x,top,z]))));
 }
 if(pad){const r=c.outerRadiusM,a=pad.arcWidthM/(2*r),x0=xc-pad.lengthM/2,x1=xc+pad.lengthM/2;
  add("pad-pipe",["pad","pipe"],[...[x0,x1].map(x=>arc(x,r,-a,a)),...[-a,a].map(t=>straight([x0,r*Math.cos(t),r*Math.sin(t)],[x1,r*Math.cos(t),r*Math.sin(t)]))]);
 }
 return out;
}
/** Checks a stored parts list and weld settings when a file is read. */
export function parseShoeParts(x:ShoeDimensions):void{
 const own=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
 if(x.arrangement==="PARTS"){
  if(!Array.isArray(x.plates)||!x.plates.length||x.plates.length>MAX_SHOE_PLATES||typeof x.pad!=="boolean")throw Error("Invalid shoe parts list");
  const ids=new Set<string>();
  for(const p of x.plates as unknown[]){if(!own(p)||typeof p.id!=="string"||!/^(web|gusset)-\d{1,4}$/.test(p.id)||ids.has(p.id)||p.kind!==p.id.split("-")[0]||!["xM","zM","lengthM","thicknessM"].every(k=>Number.isFinite(p[k])))throw Error("Invalid or duplicate shoe plate");ids.add(p.id);}
 }else if(x.plates!==undefined||x.pad!==undefined)throw Error("Unexpected parts list on a benchmark shoe layout");
 if(x.welds!==undefined&&(!own(x.welds)||x.welds.off!==undefined&&!(Array.isArray(x.welds.off)&&x.welds.off.every(i=>typeof i==="string"))||x.welds.legM!==undefined&&!(own(x.welds.legM)&&Object.values(x.welds.legM).every(v=>typeof v==="number"&&Number.isFinite(v)&&v>0))))throw Error("Invalid shoe weld settings");
}
