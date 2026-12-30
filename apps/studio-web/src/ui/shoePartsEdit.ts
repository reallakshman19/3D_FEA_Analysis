import {evenShoePlates,isEvenShoe,shoePad,shoePartsError,shoePlateBounds,shoePlateCounts,shoePlates,toShoeParts,type ShoeArrangement,type ShoeCarrier,type ShoeDimensions,type ShoePlatePlan,type ShoeWeldProfile,type ShoeWelds,type ShoeWeldType,shoeWeldFillet} from "@g3d/core-contracts";
/** Every edit returns a new shoe; benchmark layouts turn into a parts list only
 * when the edit can no longer be described by the benchmark layout. */
export type ShoeLayoutChoice="padded"|ShoeArrangement|"PARTS"|"two-webs";
export function chooseShoeLayout(d:ShoeDimensions,choice:ShoeLayoutChoice):ShoeDimensions{
 if(choice==="PARTS")return toShoeParts(d);
 const {arrangement:_a,plates:_p,pad:_d,...rest}=d;
 if(choice==="two-webs")return {...rest,arrangement:"PARTS",pad:Boolean(shoePad(d)),plates:evenShoePlates(rest,2,1),welds:{}};
 return choice==="padded"?rest:{...rest,arrangement:choice};
}
export function setShoeCounts(d:ShoeDimensions,webs:number,gussets:number):ShoeDimensions{
 const p=toShoeParts(d);return {...p,plates:evenShoePlates(p,webs,gussets),...(p.welds?{welds:{...(p.welds.beads?{beads:true}:{}),...(p.welds.allowablePa?{allowablePa:p.welds.allowablePa}:{})}}:{})};
}
/** An evenly spaced parts list follows its shared sizes; benchmark layouts do so already. */
export function setShoeSize(d:ShoeDimensions,key:keyof ShoeDimensions,value:number):ShoeDimensions{
 const next={...d,[key]:value};if(d.arrangement!=="PARTS"||!isEvenShoe(d))return next;
 const n=shoePlateCounts(d);return {...next,plates:evenShoePlates(next,n.webs,n.gussets)};
}
export function setShoePad(d:ShoeDimensions,on:boolean):ShoeDimensions{return Boolean(shoePad(d))===on?d:{...toShoeParts(d),pad:on};}
/** Pad grown, never shrunk, so that every plate sits on it with `marginM` to spare. */
export function growShoePad(d:ShoeDimensions,c:ShoeCarrier,marginM=.025):ShoeDimensions{
 const b=shoePlateBounds(shoePlates(d)),up=(v:number)=>Math.ceil(v*1000-1e-6)/1000,x=Math.max(-b.xMin,b.xMax),z=Math.max(-b.zMin,b.zMax),top=c.outerRadiusM+d.padThicknessM;
 return {...d,padLengthM:Math.max(d.padLengthM,up(2*(x+marginM))),padArcWidthM:Math.max(d.padArcWidthM,up(2*(c.outerRadiusM*Math.asin(Math.min(1,z/top))+marginM)))};
}
export function editShoePlate(d:ShoeDimensions,id:string,change:Partial<ShoePlatePlan>):ShoeDimensions{const p=toShoeParts(d);return {...p,plates:p.plates!.map(a=>a.id===id?{...a,...change}:a)};}
export function removeShoePlate(d:ShoeDimensions,id:string):ShoeDimensions{const p=toShoeParts(d);return {...p,plates:p.plates!.filter(a=>a.id!==id)};}
/** Adds a plate at the first free position, or returns null when there is none. */
export function addShoePlate(d:ShoeDimensions,kind:ShoePlatePlan["kind"],c:ShoeCarrier):ShoeDimensions|null{
 const p=toShoeParts(d),n=1+Math.max(0,...p.plates!.map(a=>Number(a.id.split("-")[1]))),web=kind==="web",span=web?p.gussetSpanM:p.webLengthM;
 for(const f of [0,.5,-.5,.25,-.25,.375,-.375,.125,-.125]){
  const plate:ShoePlatePlan={id:`${kind}-${n}`,kind,xM:web?0:f*span,zM:web?f*span:0,lengthM:web?p.webLengthM:p.gussetSpanM,thicknessM:web?p.webThicknessM:p.gussetThicknessM};
  const next={...p,plates:[...p.plates!,plate]};if(!shoePartsError(next,c))return next;
 }
 return null;
}
export interface ShoeWeldEdit{on?:boolean;type?:ShoeWeldType;legM?:number|null;lengthM?:number|null;profile?:{[K in keyof ShoeWeldProfile]?:ShoeWeldProfile[K]|null}}
/** Only overrides are stored: a value set back to its default is dropped. */
export function setShoeWeld(d:ShoeDimensions,id:string,edit:ShoeWeldEdit):ShoeDimensions{
 const w=d.welds??{},off=new Set(w.off);
 if(edit.on!==undefined){if(edit.on)off.delete(id);else off.add(id);}
 const put=<T,>(all:Record<string,T>|undefined,v:T|null|undefined)=>{const next={...all};if(v===null)delete next[id];else if(v!==undefined)next[id]=v;return Object.keys(next).length?next:undefined;};
 const legM=put(w.legM,edit.legM),lengthM=put(w.lengthM,edit.lengthM),type=put(w.type,edit.type==="fillet"?null:edit.type);
 // Another kind of weld has another cross-section, so the old details do not carry over.
 const was=w.type?.[id]??"fillet",now=type?.[id]??"fillet",kept=was===now||shoeWeldFillet(was)&&shoeWeldFillet(now)?w.profile?.[id]:undefined;
 const own=Object.fromEntries(Object.entries({...kept,...edit.profile}).filter(([,v])=>v!==null&&v!==undefined)),profile=put(w.profile,Object.keys(own).length?own as ShoeWeldProfile:null);
 const welds:ShoeWelds={...(off.size?{off:[...off]}:{}),...(legM?{legM}:{}),...(lengthM?{lengthM}:{}),...(type?{type}:{}),...(profile?{profile}:{}),...(w.allowablePa?{allowablePa:w.allowablePa}:{}),...(w.beads?{beads:true}:{})};
 return {...d,welds};
}
/** Gives other welds the type, legs and cross-section of this one. Lengths stay their own. */
export function copyShoeWeldProfile(d:ShoeDimensions,from:string,to:readonly string[]):ShoeDimensions{
 const w=d.welds??{},none={plateLegM:null,face:null,faceM:null,gapM:null,penetrationM:null,bevelDeg:null,sides:null,depthM:null,rootFaceM:null};
 return to.reduce((s,id)=>setShoeWeld(s,id,{type:w.type?.[from]??"fillet",legM:w.legM?.[from]??null,profile:{...none,...w.profile?.[from]}}),d);
}
export function setShoeWeldLimit(d:ShoeDimensions,pa:number|undefined):ShoeDimensions{const {allowablePa:_a,...rest}=d.welds??{};return {...d,welds:pa===undefined?rest:{...rest,allowablePa:pa}};}
export function setShoeBeads(d:ShoeDimensions,on:boolean):ShoeDimensions{const {beads:_b,...rest}=d.welds??{};return {...d,welds:on?{...rest,beads:true}:rest};}
