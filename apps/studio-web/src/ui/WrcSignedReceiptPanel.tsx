import type {WrcBenchmarkSummary,WrcSignedReferencePoint} from "@g3d/core-contracts";
const value=(x:number|undefined)=>x===undefined?"Held":x.toFixed(5);
function StationTable({points}:{points:WrcSignedReferencePoint[]}){
 return <table className="w-full font-mono text-[10px]"><thead><tr><th>Point</th><th>Circ</th><th>Long</th><th>Shear</th><th>SI</th></tr></thead><tbody>{points.map(p=><tr key={p.location}><td>{p.location}</td><td>{value(p.circumferentialMpa)}</td><td>{value(p.longitudinalMpa)}</td><td>{value(p.shearMpa)}</td><td>{value(p.stressIntensityMpa)}</td></tr>)}</tbody></table>;
}
export default function WrcSignedReceiptPanel({benchmark:b}:{benchmark:WrcBenchmarkSummary}){
 const w=b.signedWitness;if(!w)return <p>Signed solved-settings receipt unavailable for this earlier result; re-solve.</p>;
 const save=()=>{const blob=new Blob([JSON.stringify({schema:w.schema,authority:"Signed polar point comparison only; not coupled pressure FEA or code approval",benchmark:b},null,2)],{type:"application/json"}),u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download="wrc-signed-stations.json";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 return <section className="space-y-2 text-[10px]"><p>Solved near-rigid polar attachment · {w.externalLocation}. External FE and WRC baseline use Kn=Kb=1 and zero pressure; analytical typed SCFs and pressure are shown separately. Values signed in MPa.</p><button type="button" className="w-full rounded bg-slate-800 p-1" onClick={save}>Export signed WRC stations (.JSON)</button>
 <b>External FE / WRC baseline (circ / long / shear / SI)</b>
 <table className="w-full font-mono"><thead><tr><th>Pt</th><th>FE (MPa)</th><th>WRC (MPa)</th></tr></thead><tbody>{b.rows.map(r=><tr key={r.location}><td>{r.location}</td><td>{[r.feCircMpa,r.feLongMpa,r.feShearMpa,r.feSiMpa].map(value).join(" / ")}</td><td>{[r.wrcCircMpa,r.wrcLongMpa,r.wrcShearMpa,r.wrcSiMpa].map(value).join(" / ")}</td></tr>)}</tbody></table>
 {w.analyticalLocations.map(x=><details key={x.locationId}><summary>Analytical {x.locationId} · {x.tier} (typed pressure / SCF)</summary>{x.ok?<StationTable points={x.rows}/>:<p>Held: applicability or source reference.</p>}{x.notes.map((n,i)=><p key={i}>{n}</p>)}</details>)}
 {w.pressureSuperpositionPoints.length>0&&<details><summary>FE point + closed-end pressure membrane (not coupled FE)</summary><StationTable points={w.pressureSuperpositionPoints}/></details>}
 <p>Typed design pressure {((w.settings.designPressurePa??0)/1e6).toFixed(4)} MPa · Kn {w.settings.Kn??1} · Kb {w.settings.Kb??1}. Polar source station {(w.polarSourceStationM*1000).toFixed(2)} mm from CAD +X end. Signed load vector and geometry are included in download.</p></section>;
}
