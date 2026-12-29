import type {VolumeMeshPayload} from "@g3d/core-contracts";
export function EngineeringQualificationPanel({mesh}:{mesh:VolumeMeshPayload}){
 const r=mesh.engineeringReceipt,q=mesh.meshQualification,c=q?.convergence;
 return <details className="rounded border border-slate-700 p-2 text-[10px] space-y-1" data-testid="engineering-qualification">
  <summary className="text-sky-300 font-semibold">Engineering evidence / mesh audit</summary>
  <p>{r?.inputSha256&&r.meshSha256?"Input and mesh digests captured":"Input/mesh identity NOT VERIFIED"}; WASM identity {r?.wasmSha256?"recorded":"NOT VERIFIED"}.</p>
  {r&&<p className="break-all font-mono">Input {r.inputSha256??"—"}<br/>Mesh {r.meshSha256??"—"}<br/>Kernel WASM {r.wasmSha256??"—"}<br/>{r.wasmSha256==="6a5a1bc60c81e85d37342adacec370aeaa2bbf723844e6bfdbe7d37381259bce"?"Legacy snapshot · original source not current": "Kernel hash recorded · engineering status unverified"}</p>}
  {q&&<>
   <p>Topology screen: {q.topology.status}; {q.topology.connectedComponents??"—"} components, {q.topology.unusedNodes??"—"} unused nodes, {q.topology.orientationConflicts??"—"} orientation conflicts, {q.topology.nonManifoldIncidences??"—"} nonmanifold incidences.</p>
   {q.topology.reasons.map((s,i)=><p className="text-amber-300" key={i}>{s}</p>)}
   <p>Named face bindings: {q.regions.filter(x=>x.status==="bound").length}/{q.regions.length} revision-witnessed; legacy bindings are not operation-history proof.</p>
   <div className="max-h-32 overflow-y-auto">{q.regions.map((v,i)=><p key={i}>{v.actionId} · face {v.faceId} · {v.status} ({v.nodeCount} nodes)</p>)}</div>
   <p className="font-semibold">Mesh convergence: {c?.status??"NOT RUN"}{c&&` (${c.levels.length}/3 levels)`}</p>
   <p>{c?.reason??"Run comparable refinement levels from the same study inputs. No convergence claim."}</p>
   {c&&<div className="max-h-40 overflow-y-auto">{c.metrics.map(x=><p key={x.id}>{x.id}: {x.values.map(v=>v===null?"—":v.toPrecision(5)).join(" → ")} {x.unit}; last {x.lastChangePct?.toFixed(2)??"—"}%; {x.status}</p>)}</div>}
  </>}
  <p>Use .INP export for resolved load-wrench receipt; per-support reactions remain aggregate-only unless independently recovered.</p>
 </details>;
}
