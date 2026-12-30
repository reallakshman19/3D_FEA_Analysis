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

export type ShoeRect={id:string;kind:ShoePlatePlan["kind"];x0:number;x1:number;z0:number;z1:number};
export const shoeRect=(p:ShoePlatePlan):ShoeRect=>{const w=p.kind==="web"?p.lengthM:p.thicknessM,h=p.kind==="web"?p.thicknessM:p.lengthM;return {id:p.id,kind:p.kind,x0:p.xM-w/2,x1:p.xM+w/2,z0:p.zM-h/2,z1:p.zM+h/2};};
export const shoeRectsTouch=(a:ShoeRect,b:ShoeRect)=>a.x0<=b.x1+TOUCH&&b.x0<=a.x1+TOUCH&&a.z0<=b.z1+TOUCH&&b.z0<=a.z1+TOUCH;
export interface ShoeCarrier{outerRadiusM:number;wallM:number;lengthM:number}

/** Plain-language reason why an authored parts list is not a valid shoe. */
export function shoePartsError(d:ShoeDimensions,c:ShoeCarrier):string|null{
 const plates=d.plates??[];
 if(!plates.length)return "Add at least one web or gusset.";
 if(plates.length>MAX_SHOE_PLATES)return `A shoe can have at most ${MAX_SHOE_PLATES} plates.`;
 if(!(c.outerRadiusM>0&&c.wallM>0&&c.lengthM>0&&d.heightM>0&&d.weldLegM>=0))return "Invalid shoe or carrier dimensions.";
 const thin=plates.find(p=>!(p.lengthM>0&&p.thicknessM>0&&p.lengthM>p.thicknessM));
 if(thin)return `${thin.id}: length must be larger than thickness, and both positive.`;
 const rects=plates.map(shoeRect);
 for(let i=0;i<rects.length;i++)for(let j=0;j<i;j++)if(rects[i].kind===rects[j].kind&&shoeRectsTouch(rects[i],rects[j]))return `${rects[j].id} and ${rects[i].id} overlap or touch. Move one of them.`;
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
 return plates.filter(p=>p.kind==="web").flatMap(w=>plates.filter(p=>p.kind==="gusset"&&shoeRectsTouch(shoeRect(w),shoeRect(p))
  &&!(Math.abs(p.xM-w.xM)<=w.lengthM/2+EPS&&Math.abs(w.zM-p.zM)<=p.lengthM/2+EPS)).map(g=>`${w.id} and ${g.id}`));
}

/** Checks a stored parts list and weld settings when a file is read. */
export function parseShoeParts(x:ShoeDimensions):void{
 const own=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
 if(x.arrangement==="PARTS"){
  if(!Array.isArray(x.plates)||!x.plates.length||x.plates.length>MAX_SHOE_PLATES||typeof x.pad!=="boolean")throw Error("Invalid shoe parts list");
  const ids=new Set<string>();
  for(const p of x.plates as unknown[]){if(!own(p)||typeof p.id!=="string"||!/^(web|gusset)-\d{1,4}$/.test(p.id)||ids.has(p.id)||p.kind!==p.id.split("-")[0]||!["xM","zM","lengthM","thicknessM"].every(k=>Number.isFinite(p[k])))throw Error("Invalid or duplicate shoe plate");ids.add(p.id);}
 }else if(x.plates!==undefined||x.pad!==undefined)throw Error("Unexpected parts list on a benchmark shoe layout");
 if(x.welds===undefined)return;
 const w=x.welds as unknown,each=(v:unknown,ok:(a:unknown)=>boolean)=>v===undefined||own(v)&&Object.values(v).every(ok),positive=(a:unknown)=>typeof a==="number"&&Number.isFinite(a)&&a>0;
 const profile=(v:unknown)=>own(v)&&Object.entries(v).every(([k,a])=>k==="face"?a==="convex"||a==="concave":k==="sides"?a===1||a===2:k==="bevelDeg"?positive(a)&&(a as number)<90:k==="plateLegM"||k==="depthM"?positive(a):["faceM","gapM","penetrationM","rootFaceM"].includes(k)&&(a===0||positive(a)));
 if(!own(w)||w.off!==undefined&&!(Array.isArray(w.off)&&w.off.every(i=>typeof i==="string"))||!each(w.legM,positive)||!each(w.lengthM,positive)||!each(w.type,a=>a==="fillet"||a==="one-side"||a==="groove"||a==="partial")||!each(w.profile,profile)||w.allowablePa!==undefined&&!positive(w.allowablePa)||w.beads!==undefined&&typeof w.beads!=="boolean")throw Error("Invalid shoe weld settings");
}
