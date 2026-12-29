import {lazy,Suspense,useState} from "react";
const SignedReceipt=lazy(()=>import("./WrcSignedReceiptPanel"));
import type { WrcBenchmarkSummary } from "@g3d/core-contracts";

export interface WrcBenchmarkPanelProps {
  benchmark: WrcBenchmarkSummary;
}

export function WrcBenchmarkPanel({ benchmark }: WrcBenchmarkPanelProps) {
  const [show,S]=useState(false);
  return (
    <div className="space-y-2 text-xs">
      <div className="rounded border border-sky-800/70 bg-sky-950/30 p-2 font-mono text-[10px]">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-sky-200">5-DOF CST+DKT vs WRC 537</span>
          <span className="text-slate-400">{benchmark.shellDofs.toLocaleString()} DOFs · {benchmark.shellSolveTimeMs} ms</span>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-1 text-slate-200">
          <div>Shell FE Max ({benchmark.feGoverningLocation}): <span className="font-bold text-rose-300">{benchmark.feGoverningSiMpa.toFixed(2)} MPa</span></div>
          <div>
            WRC 537 ({benchmark.wrcGoverningLocation ?? "—"}):{" "}
            <span className="font-bold text-amber-300">
              {benchmark.wrcGoverningSiMpa !== null ? `${benchmark.wrcGoverningSiMpa.toFixed(2)} MPa` : "N/A"}
            </span>
          </div>
          <div>
            FE / WRC Ratio:{" "}
            <span className="text-emerald-300">
              {benchmark.feOverWrcRatio !== null ? `${benchmark.feOverWrcRatio.toFixed(3)}×` : "—"}
            </span>
          </div>
          <div>
            GCI Convergence:{" "}
            <span className="text-emerald-300">
              {benchmark.convergenceWord ?? "—"}
              {benchmark.convergenceGciPct !== null && benchmark.convergenceGciPct !== undefined
                ? ` (${benchmark.convergenceGciPct.toFixed(2)}%)`
                : ""}
            </span>
          </div>
        </div>
        <div className="mt-1 text-[9px] text-slate-400">
          Rm={(benchmark.shellRmM * 1000).toFixed(1)} mm · T={(benchmark.shellThickM * 1000).toFixed(1)} mm · γ={benchmark.gamma.toFixed(1)} · β={benchmark.beta.toFixed(3)} · {benchmark.wrcTier}
        </div>
      </div>

      {benchmark.pressureComparison&&<div className="rounded border border-amber-800 p-2 text-[10px] text-amber-200">
        <b>Separate pressure membrane + external load comparison</b>
        <p>Closed-end nominal hoop {benchmark.pressureComparison.hoopMpa.toFixed(2)} MPa. FE point superposition ({benchmark.pressureComparison.feLocation}) {benchmark.pressureComparison.feCombinedSiMpa.toFixed(2)} MPa; stress contour remains external-load-only.</p>
        {benchmark.pressureComparison.wrcLocations.map(x=><div key={x.locationId}>WRC {x.locationId} ({x.governingLocation??"—"}): {x.governingSiMpa===null?"Not assessed":x.governingSiMpa.toFixed(2)+" MPa"}</div>)}
      </div>}
      <div className="max-h-52 overflow-x-auto overflow-y-auto rounded border border-slate-800 bg-slate-950/70">
        <table className="w-full border-collapse font-mono text-[10px]">
          <thead className="sticky top-0 bg-slate-900 text-slate-400">
            <tr>
              <th className="border-b border-slate-800 px-1.5 py-1 text-left">Pt</th>
              <th className="border-b border-slate-800 px-1.5 py-1 text-right">WRC SI</th>
              <th className="border-b border-slate-800 px-1.5 py-1 text-right">FE SI</th>
              <th className="border-b border-slate-800 px-1.5 py-1 text-right">Ratio</th>
              <th className="border-b border-slate-800 px-1.5 py-1 text-right">FE Circ/Long</th>
            </tr>
          </thead>
          <tbody>
            {benchmark.rows.map((r) => {
              const isGov = r.location === benchmark.feGoverningLocation;
              return (
                <tr key={r.location} className={isGov ? "bg-rose-950/35 text-rose-100" : "text-slate-200"}>
                  <td className="border-b border-slate-900 px-1.5 py-1 font-semibold">{r.location}</td>
                  <td className="border-b border-slate-900 px-1.5 py-1 text-right text-amber-300">
                    {r.wrcSiMpa !== undefined ? r.wrcSiMpa.toFixed(2) : "—"}
                  </td>
                  <td className="border-b border-slate-900 px-1.5 py-1 text-right font-semibold text-sky-200">
                    {r.feSiMpa.toFixed(2)}
                  </td>
                  <td className="border-b border-slate-900 px-1.5 py-1 text-right text-emerald-300">
                    {r.ratio !== null && r.ratio !== undefined ? `${r.ratio.toFixed(2)}×` : "—"}
                  </td>
                  <td className="border-b border-slate-900 px-1.5 py-1 text-right text-[9px] text-slate-400">
                    {r.feCircMpa.toFixed(1)} / {r.feLongMpa.toFixed(1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>S(!show)}>{show?"Hide signed station receipt":"Open signed station receipt"}</button>
      {show&&<Suspense fallback={<p>Loading signed station receipt…</p>}><SignedReceipt benchmark={benchmark}/></Suspense>}
      {benchmark.notes.length > 0 && (
        <div className="space-y-1 rounded border border-slate-800 bg-slate-950/50 p-2 text-[10px] text-slate-400">
          {benchmark.notes.map((n, i) => <div key={i}>• {n}</div>)}
        </div>
      )}
    </div>
  );
}
