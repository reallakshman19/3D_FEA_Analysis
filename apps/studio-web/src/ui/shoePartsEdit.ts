import {evenShoePlates,isEvenShoe,shoePad,shoePartsError,shoePlateCounts,toShoeParts,type ShoeArrangement,type ShoeCarrier,type ShoeDimensions,type ShoePlatePlan} from "@g3d/core-contracts";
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
 const p=toShoeParts(d);return {...p,plates:evenShoePlates(p,webs,gussets),...(p.welds?{welds:{}}:{})};
}
/** An evenly spaced parts list follows its shared sizes; benchmark layouts do so already. */
export function setShoeSize(d:ShoeDimensions,key:keyof ShoeDimensions,value:number):ShoeDimensions{
 const next={...d,[key]:value};if(d.arrangement!=="PARTS"||!isEvenShoe(d))return next;
 const n=shoePlateCounts(d);return {...next,plates:evenShoePlates(next,n.webs,n.gussets)};
}
export function setShoePad(d:ShoeDimensions,on:boolean):ShoeDimensions{return Boolean(shoePad(d))===on?d:{...toShoeParts(d),pad:on};}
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
export function setShoeWeld(d:ShoeDimensions,id:string,change:{on?:boolean;legM?:number|null}):ShoeDimensions{
 const w=d.welds??{},off=new Set(w.off),legs={...w.legM};
 if(change.on!==undefined){if(change.on)off.delete(id);else off.add(id);}
 if(change.legM===null)delete legs[id];else if(change.legM!==undefined)legs[id]=change.legM;
 return {...d,welds:{...(off.size?{off:[...off]}:{}),...(Object.keys(legs).length?{legM:legs}:{})}};
}
