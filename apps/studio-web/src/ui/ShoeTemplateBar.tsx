import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import type {PvComponentSpec} from "./pvPipingTypes";
import {shoeError} from "./pvShoeBuilder";
import {SHOE_STARTERS} from "./shoeStarters";
import {applyShoeTemplate,exportShoeTemplates,shoeTemplateStore as store,toShoeTemplate,type ShoeTemplate} from "./shoeTemplates";
const button="rounded bg-slate-800 px-2 py-1 disabled:opacity-40";
function download(templates:readonly ShoeTemplate[],name:string){
 const url=URL.createObjectURL(new Blob([exportShoeTemplates(templates)],{type:"application/json"})),a=document.createElement("a");
 a.href=url;a.download=`${name.replace(/[^\w.-]+/g,"-").replace(/^-+|-+$/g,"")||"shoe"}.shoe-templates.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function SavedRow({t,run}:{t:ShoeTemplate;run:(f:()=>string)=>boolean}){
 const [edit,setEdit]=useState<string|null>(null),[ask,setAsk]=useState(false);
 return <div className="flex flex-wrap items-center gap-1 border-t border-slate-700 py-1">
  {edit!==null?<><input aria-label={`New name for ${t.name}`} className="min-w-0 flex-1 rounded bg-slate-950 p-1" value={edit} maxLength={80} onChange={e=>setEdit(e.target.value)}/><button type="button" className={button} onClick={()=>{if(run(()=>{store.rename(t.name,edit);return `Renamed to "${edit.trim()}".`;}))setEdit(null);}}>OK</button><button type="button" className={button} onClick={()=>setEdit(null)}>Cancel</button></>
  :ask?<><span className="flex-1">Delete &quot;{t.name}&quot;?</span><button type="button" className="rounded bg-red-900 px-2 py-1" onClick={()=>run(()=>{store.remove(t.name);return `Deleted "${t.name}".`;})}>Delete template</button><button type="button" className={button} onClick={()=>setAsk(false)}>Keep</button></>
  :<><span className="min-w-0 flex-1 break-words">{t.name}</span><button type="button" className={button} aria-label={`Rename ${t.name}`} onClick={()=>setEdit(t.name)}>Rename</button><button type="button" className={button} aria-label={`Export ${t.name}`} onClick={()=>download([t],t.name)}>Export</button><button type="button" className={button} aria-label={`Delete ${t.name}`} onClick={()=>setAsk(true)}>Delete</button></>}
 </div>;
}
/** Load, save and manage shoe templates. Loading fills the whole shoe form. */
export function ShoeTemplateBar({spec,onLoad}:{spec:PvComponentSpec;onLoad:(s:PvComponentSpec)=>void}){
 const {templates,problem}=useSyncExternalStore(store.subscribe,store.get),[message,setMessage]=useState<{text:string;error?:boolean}|null>(null),[name,setName]=useState(""),file=useRef<HTMLInputElement>(null);
 const [,refresh]=useState(0);useEffect(()=>{const f=()=>refresh(n=>n+1);window.addEventListener("storage",f);return ()=>window.removeEventListener("storage",f);},[]);
 const run=(f:()=>string)=>{try{setMessage({text:f()});return true;}catch(e){setMessage({text:(e as Error).message,error:true});return false;}};
 const load=(key:string)=>{const [group,i]=key.split(":"),t=(group==="mine"?templates:SHOE_STARTERS)[Number(i)];if(!t)return;
  onLoad(applyShoeTemplate(spec,t,[...templates,...SHOE_STARTERS].map(o=>o.name)));setName(group==="mine"?t.name:"");setMessage({text:`Loaded "${t.name}".${t.note?` ${t.note}`:""}`});};
 const error=shoeError(spec),exists=Boolean(name.trim())&&store.has(name);
 return <div className="space-y-1 rounded border border-slate-700 p-1.5">
  <label className="block">Start from a template<select aria-label="Shoe template" className="w-full rounded bg-slate-950 p-1" value="" onChange={e=>load(e.target.value)}>
   <option value="">Choose a template…</option>
   {templates.length>0&&<optgroup label="My templates">{templates.map((t,i)=><option key={t.name} value={`mine:${i}`}>{t.name}</option>)}</optgroup>}
   <optgroup label="Starters (check the assumed sizes)">{SHOE_STARTERS.map((t,i)=><option key={t.name} value={`starter:${i}`}>{t.name}</option>)}</optgroup>
  </select></label>
  <div className="flex items-end gap-1"><label className="min-w-0 flex-1">Save this shoe as<input aria-label="Template name" className="w-full rounded bg-slate-950 p-1" maxLength={80} placeholder={'For example: 12" SS shoe, L=400'} value={name} onChange={e=>setName(e.target.value)}/></label>
   <button type="button" className={button} disabled={!name.trim()||Boolean(error)} title={error??undefined} onClick={()=>run(()=>{store.save(toShoeTemplate(spec,name));return `${exists?"Replaced":"Saved"} "${name.trim()}" in this browser.`;})}>{exists?"Replace template":"Save template"}</button></div>
  {message&&<p role={message.error?"alert":"status"} className={message.error?"text-red-300":"text-emerald-300"}>{message.text}</p>}{problem&&<p role="alert" className="text-amber-300">{problem}</p>}
  <details><summary>Manage templates ({templates.length} saved)</summary>
   <p>Templates are kept in this browser only. Export them to back them up or share them.</p>
   {templates.map(t=><SavedRow key={t.name} t={t} run={run}/>)}
   <div className="flex gap-1 pt-1"><button type="button" className={button} disabled={!templates.length} onClick={()=>download(templates,"my")}>Export all</button><button type="button" className={button} onClick={()=>file.current?.click()}>Import file</button></div>
   <input ref={file} type="file" aria-label="Shoe template file" accept=".json" className="hidden" onChange={async e=>{const f=e.target.files?.[0];e.target.value="";if(!f)return;
    let text="";try{if(f.size>4_000_000)throw Error("The file is too large for shoe templates.");text=await f.text();}catch(x){setMessage({text:(x as Error).message,error:true});return;}
    run(()=>{const r=store.import(text);if(!r.added&&!r.skipped)throw Error(r.refused[0]??"The file has no templates.");return `Added ${r.added}.${r.skipped?` ${r.skipped} already saved.`:""}${r.refused.length?` ${r.refused.length} refused: ${r.refused[0]}`:""}`;});}}/>
  </details></div>;
}
