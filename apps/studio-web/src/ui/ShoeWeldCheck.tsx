import {Fragment,useState} from "react";
import {checkShoeWelds,type ShoeCarrier,type ShoeDimensions,type ShoeLoads,type ShoeWeldCheckRow} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {SHOE_WELD_TYPES} from "./ShoeWeldList";
/** Stress on the throat of every weld under the loads in the panel, against the user's own limit. */
export default function ShoeWeldCheck({shoe,carrier,loads}:{shoe:ShoeDimensions;carrier:ShoeCarrier;loads:ShoeLoads|null}){
 const [limit,setLimit]=useState<number|undefined>(shoe.welds?.allowablePa===undefined?undefined:shoe.welds.allowablePa/1e6),allowed=limit!==undefined&&limit>0?limit:undefined;
 let rows:ShoeWeldCheckRow[]=[],error="";
 if(loads)try{rows=checkShoeWelds(shoe,carrier,loads);}catch(e){error=String(e);}
 const worst=Math.max(...rows.map(r=>r.stressPa??0))/1e6,inner=rows.some(r=>/-gusset-/.test(r.id)),open=rows.filter(r=>r.stressPa===null&&!/-gusset-/.test(r.id)),over=allowed!==undefined&&worst>allowed;
 const save=()=>{const blob=new Blob([JSON.stringify({schema:"shoe-weld-check/1",authority:"elastic weld line method; not a code check",shoe,carrier,loads,allowableMpa:allowed??null,rows},null,2)],{type:"application/json"}),u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download="shoe-weld-check.json";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 return <section aria-label="Shoe weld check" className="space-y-1 rounded border border-amber-800 p-2"><b className="block">Weld strength on the throat</b>
  <NumberField label="Allowable stress on the throat (MPa)" value={limit} onChange={setLimit}/>
  {!loads?<p className="text-amber-300">Fill in every shoe load first.</p>:error?<p role="alert">{error}</p>:<>
   {allowed===undefined?<p className="text-amber-300">Enter an allowable stress to get a use factor.</p>:open.length?<p className="text-rose-300">Not every weld could be checked. See the reasons below.</p>
    :<p className={over?"text-rose-300":"text-emerald-300"}>{over?"Too high":"Within your limit"}: the largest throat stress is {worst.toFixed(1)} MPa, {(100*worst/allowed).toFixed(0)}% of {allowed} MPa.{inner&&" The web-to-gusset welds are not part of this result."}</p>}
   <table className="w-full"><thead><tr className="text-left"><th>Weld</th><th>Throat mm</th><th>Length mm</th><th>MPa</th><th>Used</th></tr></thead><tbody>{rows.map(r=><Fragment key={r.id}><tr className="border-t border-slate-700 align-top"><td>{r.parts[0]} to {r.parts[1]}<br/><span className="text-slate-400">{SHOE_WELD_TYPES[r.type]}</span></td><td>{(1000*r.throatM).toFixed(1)}</td><td>{(1000*r.lengthM).toFixed(0)}</td><td>{r.stressPa===null?"—":(r.stressPa/1e6).toFixed(1)}</td><td>{r.stressPa===null||allowed===undefined?"—":`${(r.stressPa/1e4/allowed).toFixed(0)}%`}</td></tr>{(r.reason||r.notes.length>0)&&<tr><td colSpan={5}>{r.reason&&<p>{r.reason}</p>}{r.notes.map(n=><p key={n} className="text-amber-300">{n}</p>)}</td></tr>}</Fragment>)}</tbody></table>
   <button type="button" className="w-full rounded bg-slate-800 p-1" onClick={save}>Export weld check (.JSON)</button></>}
  <p>Uses the loads above. The plate welds share them as one group, and the pad weld carries all of them as a second group. Tension, bending, shear and twist are added as vectors on the throat, and contact pressure between the parts is not relied on. Pipe pressure, fatigue and the plate or pipe metal beside the weld are not included.</p></section>;
}
