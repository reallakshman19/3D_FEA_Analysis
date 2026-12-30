import {parseShoe,type ShoeDimensions} from "@g3d/core-contracts";
import {findMaterialPreset} from "./materialLibrary";
import {makeDefaultPvSpec} from "./pvPipingBuilder";
import type {PvComponentSpec} from "./pvPipingTypes";
import {matchPipeSize} from "./pvPipingLibrary";
import {shoeError} from "./pvShoeBuilder";
/** A shoe saved for reuse: pipe size, material, plates, pad, welds and design data.
 * `design` is absent when the template says nothing about pressure or wall loss. */
export interface ShoeTemplateDesign{pressurePa:number;corrosionAllowanceM:number;millTolerancePct?:number}
export interface ShoeTemplate{name:string;note?:string;savedAt?:string;materialId:string;outerDiameterM:number;wallThicknessM:number;lengthM:number;schedule?:PvComponentSpec["schedule"];shoe:ShoeDimensions;design?:ShoeTemplateDesign}
export const TEMPLATE_KEY="g3d.shoe-templates",TEMPLATE_SCHEMA="shoe-templates/1",MAX_TEMPLATES=200,MAX_TEMPLATE_BYTES=2_000_000;
const DEFAULT_NAME=makeDefaultPvSpec("pipe_shoe").name;
export const templateNameKey=(s:string)=>s.trim().replace(/\s+/g," ").toLowerCase();

export function toShoeTemplate(s:PvComponentSpec,name:string):ShoeTemplate{
 const error=shoeError(s);if(error)throw Error(error);if(!s.shoe)throw Error("There is no shoe to save.");
 return parseShoeTemplate({name:name.trim().replace(/\s+/g," "),savedAt:new Date().toISOString(),materialId:s.materialId,outerDiameterM:s.innerDiameterM+2*s.wallThicknessM,wallThicknessM:s.wallThicknessM,lengthM:s.lengthM,schedule:s.schedule,shoe:s.shoe,
  design:{pressurePa:s.designPressurePa,corrosionAllowanceM:s.corrosionAllowanceM,...(s.millTolerancePct!==undefined?{millTolerancePct:s.millTolerancePct}:{})}});
}
/** The form with a template loaded. A name the user typed is kept. */
export function applyShoeTemplate(s:PvComponentSpec,t:ShoeTemplate,knownNames:readonly string[]=[]):PvComponentSpec{
 const size=matchPipeSize(t.outerDiameterM,t.wallThicknessM,t.schedule),named=s.name.trim()===""||s.name===DEFAULT_NAME||knownNames.some(n=>templateNameKey(n)===templateNameKey(s.name));
 return {...s,name:named?t.name:s.name,materialId:t.materialId,...(size.nps?{nps:size.nps}:{}),...(size.schedule?{schedule:size.schedule}:{}),innerDiameterM:t.outerDiameterM-2*t.wallThicknessM,wallThicknessM:t.wallThicknessM,lengthM:t.lengthM,shoe:structuredClone(t.shoe),
  ...(t.design?{designPressurePa:t.design.pressurePa,corrosionAllowanceM:t.design.corrosionAllowanceM,millTolerancePct:t.design.millTolerancePct}:{})};
}
/** Reads one template from storage or a file, and refuses anything the shoe form could not have made. */
export function parseShoeTemplate(value:unknown):ShoeTemplate{
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Not a shoe template.");
 const v=value as Record<string,unknown>,number=(x:unknown,what:string,min:number)=>{if(typeof x!=="number"||!Number.isFinite(x)||x<min)throw Error(`${what} is missing or invalid.`);return x;};
 const name=typeof v.name==="string"?v.name.trim():"";if(!name||name.length>80)throw Error("The name must have 1 to 80 characters.");
 if(typeof v.materialId!=="string"||!findMaterialPreset(v.materialId))throw Error(`"${name}" uses a material that is not in this app's list. Choose a listed material first.`);
 const outerDiameterM=number(v.outerDiameterM,"Pipe outside diameter",1e-6),wallThicknessM=number(v.wallThicknessM,"Pipe wall",1e-6),lengthM=number(v.lengthM,"Pipe length",1e-6);
 const shoe=parseShoe(JSON.stringify(v.shoe)),error=shoeError({...makeDefaultPvSpec("pipe_shoe"),innerDiameterM:outerDiameterM-2*wallThicknessM,wallThicknessM,lengthM,shoe});
 if(error)throw Error(`"${name}": ${error}`);
 let design:ShoeTemplateDesign|undefined;
 if(v.design!==undefined){const d=(v.design??{}) as Record<string,unknown>,mill=d.millTolerancePct===undefined?undefined:number(d.millTolerancePct,"Mill tolerance",0);
  if(mill!==undefined&&mill>=100)throw Error("Mill tolerance must be below 100%.");
  design={pressurePa:number(d.pressurePa,"Design pressure",0),corrosionAllowanceM:number(d.corrosionAllowanceM,"Corrosion allowance",0),...(mill!==undefined?{millTolerancePct:mill}:{})};}
 const schedule=matchPipeSize(outerDiameterM,wallThicknessM,v.schedule as PvComponentSpec["schedule"]).schedule;
 return {name,...(typeof v.note==="string"&&v.note?{note:v.note.slice(0,300)}:{}),...(typeof v.savedAt==="string"?{savedAt:v.savedAt.slice(0,40)}:{}),materialId:v.materialId,outerDiameterM,wallThicknessM,lengthM,...(schedule?{schedule}:{}),shoe,...(design?{design}:{})};
}
class NewerTemplates extends Error{}
function entries(text:string):unknown[]{
 let file:unknown;try{file=JSON.parse(text);}catch{throw Error("This is not a shoe template file.");}
 const f=(file??{}) as {schema?:unknown;templates?:unknown};
 if(typeof f.schema!=="string"||!f.schema.startsWith("shoe-templates/"))throw Error("This is not a shoe template file.");
 if(f.schema!==TEMPLATE_SCHEMA)throw new NewerTemplates("These templates come from a newer version of the app.");
 if(!Array.isArray(f.templates))throw Error("This is not a shoe template file.");
 return f.templates;
}
export const exportShoeTemplates=(templates:readonly ShoeTemplate[])=>JSON.stringify({schema:TEMPLATE_SCHEMA,templates},null,1);

export interface ShoeTemplateSnapshot{templates:ShoeTemplate[];/** Why some or all stored templates cannot be shown. */problem?:string}
type Store=Pick<Storage,"getItem"|"setItem">;
/** The user's templates, kept in this browser. Every change starts from what is stored
 * now, so two open tabs do not undo each other. Entries this version cannot read stay
 * in storage untouched. */
export function createShoeTemplateStore(storage:()=>Store){
 let raw:string|null|undefined,shot:ShoeTemplateSnapshot={templates:[]};const listeners=new Set<()=>void>();
 const read=()=>{
  let text:string|null;try{text=storage().getItem(TEMPLATE_KEY);}catch{return shot.problem?shot:shot={templates:[],problem:"This browser blocks storage, so templates cannot be kept. Export them to a file instead."};}
  if(text===raw)return shot;raw=text;if(!text)return shot={templates:[]};
  try{const templates:ShoeTemplate[]=[];let bad=0;for(const e of entries(text))try{templates.push(parseShoeTemplate(e));}catch{bad++;}
   shot={templates,...(bad?{problem:`${bad} saved template${bad===1?"":"s"} cannot be read by this version. ${bad===1?"It is":"They are"} kept, but not shown.`}:{})};
  }catch(e){shot={templates:[],problem:e instanceof NewerTemplates?`${e.message} They are kept, but not shown.`:"The saved templates are damaged and cannot be read. If you save a new one, the damaged data is set aside, not deleted."};}
  return shot;
 };
 const change=(edit:(list:ShoeTemplate[])=>ShoeTemplate[])=>{
  let text:string|null;try{text=storage().getItem(TEMPLATE_KEY);}catch{throw Error("This browser blocks storage. Export the template to a file instead.");}
  const kept:unknown[]=[],list:ShoeTemplate[]=[];let stored:unknown[]=[];
  if(text)try{stored=entries(text);}catch(e){if(e instanceof NewerTemplates)throw e;try{storage().setItem(`${TEMPLATE_KEY}.damaged`,text);}catch{throw Error("The browser could not set the damaged templates aside, so nothing was changed.");}}
  for(const e of stored)try{list.push(parseShoeTemplate(e));}catch{kept.push(e);}
  const next=edit(list);if(next.length>MAX_TEMPLATES)throw Error(`At most ${MAX_TEMPLATES} templates can be kept. Delete some first.`);
  try{storage().setItem(TEMPLATE_KEY,JSON.stringify({schema:TEMPLATE_SCHEMA,templates:[...next,...kept]}));}catch{throw Error("The browser could not store the template. Its storage may be full.");}
  listeners.forEach(f=>f());
 };
 const at=(list:readonly ShoeTemplate[],name:string)=>list.findIndex(t=>templateNameKey(t.name)===templateNameKey(name));
 const sorted=(list:ShoeTemplate[])=>[...list].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
 return {
  get:read,
  subscribe(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f);};},
  has:(name:string)=>at(read().templates,name)>=0,
  /** Adds a template, or replaces the one with the same name. */
  save(t:ShoeTemplate){change(list=>sorted([...list.filter(o=>templateNameKey(o.name)!==templateNameKey(t.name)),t]));},
  rename(from:string,to:string){change(list=>{const i=at(list,from),j=at(list,to);if(i<0)throw Error(`"${from}" is no longer saved.`);if(j>=0&&j!==i)throw Error(`"${to.trim()}" already exists.`);return sorted(list.map((t,k)=>k===i?parseShoeTemplate({...t,name:to}):t));});},
  remove(name:string){change(list=>list.filter(t=>templateNameKey(t.name)!==templateNameKey(name)));},
  /** Adds the templates of a file. Nothing already saved is replaced. */
  import(text:string){
   if(text.length>MAX_TEMPLATE_BYTES)throw Error("The file is too large for shoe templates.");
   const good:ShoeTemplate[]=[],refused:string[]=[];for(const e of entries(text))try{good.push(parseShoeTemplate(e));}catch(x){refused.push((x as Error).message);}
   const same=(a:ShoeTemplate,b:ShoeTemplate)=>JSON.stringify({...a,savedAt:0})===JSON.stringify({...b,savedAt:0});let added=0,skipped=0;
   if(good.length)change(list=>{const out=[...list];added=skipped=0;
    for(const t of good){const i=at(out,t.name);if(i>=0&&same(out[i],t)){skipped++;continue;}let name=t.name;for(let n=2;at(out,name)>=0;n++)name=`${t.name.slice(0,72)} (${n})`;out.push({...t,name});added++;}
    return sorted(out);});
   return {added,skipped,refused};
  },
 };
}
export const shoeTemplateStore=createShoeTemplateStore(()=>window.localStorage);
