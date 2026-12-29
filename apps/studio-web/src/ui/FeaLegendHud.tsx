import {selectShellStressSurface,type ShellStressSurface} from "@g3d/core-contracts";
import type { FeaResultPayload,VolumeMeshPayload } from "@g3d/core-contracts";
import {feaSkinRange,formatFeaScalar,type FeaAnimationMode,type FeaScalarFieldKind} from "@g3d/viewport-gpu";
import { useMemo,useState } from "react";

export interface FeaDisplayControls {
  field: FeaScalarFieldKind;
  shellSurface?:ShellStressSurface;
  deformScale: number;
  isoBands: number;
  showYieldExceedance: boolean;
  showMeshWireframe: boolean;
  showHotspots: boolean;
}

export interface FeaLegendHudProps {
  result: FeaResultPayload | null;
  mesh:VolumeMeshPayload|null;
  controls: FeaDisplayControls;
  animationMode: FeaAnimationMode;
  strengthAvailable?: boolean;
  onChange: (next: FeaDisplayControls) => void;
  onChangeAnimation: (mode: FeaAnimationMode) => void;
}

export function FeaLegendHud({
  result, mesh, controls, animationMode, onChange, onChangeAnimation, strengthAvailable=true,
}: FeaLegendHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  const range=useMemo(()=>result&&mesh?feaSkinRange(mesh,selectShellStressSurface(result,controls.shellSurface),controls.field):null,[result,mesh,controls.field,controls.shellSurface]);
  if (!result||!range) return null;
  const isInverted = controls.field === "safety_factor";
  const {min:minVal,max:maxVal}=range;

  const gradient = isInverted
    ? "linear-gradient(to top, #7a0403, #f05b12, #a2fc3c, #28bbec, #30123b)"
    : "linear-gradient(to top, #30123b, #28bbec, #a2fc3c, #f05b12, #7a0403)";

  return (
    <aside className="absolute right-3 top-3 z-20 flex w-64 flex-col gap-2 rounded-lg border border-slate-700/80 bg-slate-950/92 p-2.5 text-xs text-slate-200 shadow-xl backdrop-blur">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-white">Post-Processing</div>
          <div className="truncate font-mono text-[10px] text-slate-400">{result.solverUsed} · {result.solveTimeMs} ms</div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-slate-700"
        >
          {collapsed ? "Expand" : "Hide"}
        </button>
      </div>

      {!collapsed && (
        <>
          <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
            <button type="button" onClick={() => onChange({ ...controls, field: "von_mises" })}
              className={`rounded py-1 ${controls.field === "von_mises" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300"}`}>
              Von Mises
            </button>
            <button type="button" onClick={() => onChange({ ...controls, field: "tresca" })}
              className={`rounded py-1 ${controls.field === "tresca" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300"}`}>
              ASME Tresca
            </button>
          </div>

          {result.shellStressLayers&&<label>Shell stress surface<select aria-label="Shell stress surface" className="w-full rounded bg-slate-900" value={controls.shellSurface??"envelope"} onChange={e=>onChange({...controls,shellSurface:e.target.value as ShellStressSurface})}><option value="envelope">Envelope (governing)</option><option value="top">TOP · positive shell normal</option><option value="mid">MID · membrane tensor</option><option value="bottom">BOTTOM · negative shell normal</option></select></label>}
          <select
            value={controls.field}
            onChange={(e) => onChange({ ...controls, field: e.target.value as FeaScalarFieldKind })}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
          >
            <option value="von_mises">Von Mises Stress (MPa)</option>
            <option value="tresca">Tresca Stress Intensity (MPa)</option>
            <option value="max_principal">Max Principal σ1 (MPa)</option>
            <option value="displacement">Total Displacement (mm)</option>
            <option value="safety_factor" disabled={!strengthAvailable}>Nominal yield ratio {strengthAvailable?"":"(HELD)"}</option>
            <option value="stress_error">Stress Discontinuity Error (MPa)</option>
            <option value="element_quality">Element Quality (Jacobian)</option>
          </select>

          <div className="flex items-stretch gap-2.5 py-0.5">
            <div className="h-24 w-4 shrink-0 rounded-sm ring-1 ring-slate-700" style={{ background: gradient }} />
            <div className="flex flex-1 flex-col justify-between font-mono text-[11px]">
              <span className="text-rose-300">Skin max: {formatFeaScalar(controls.field, maxVal)}</span>
              <span className="text-slate-400">Mid: {formatFeaScalar(controls.field, (minVal + maxVal) * 0.5)}</span>
              <span className="text-sky-300">Skin min: {formatFeaScalar(controls.field, minVal)}</span>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <div className="flex justify-between font-mono text-[11px] text-slate-300">
              <span>Deform Scale</span>
              <span>{controls.deformScale.toFixed(0)}×</span>
            </div>
            <input
              type="range" min={0} max={200} step={1} value={controls.deformScale}
              onChange={(e) => onChange({ ...controls, deformScale: Number(e.target.value) })}
              className="accent-sky-500"
            />
          </label>

          <div className="flex items-center gap-1 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => onChangeAnimation(animationMode === "static_ramp" ? "off" : "static_ramp")}
              className={`flex-1 rounded px-2 py-1 ${animationMode === "static_ramp" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
            >
              {animationMode === "static_ramp" ? "Pause Ramp" : "Play Ramp"}
            </button>
            <button
              type="button"
              onClick={() => onChangeAnimation(animationMode === "modal_harmonic" ? "off" : "modal_harmonic")}
              className={`flex-1 rounded px-2 py-1 ${animationMode === "modal_harmonic" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
            >
              {animationMode === "modal_harmonic" ? "Pause Sine" : "Harmonic"}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <label className="flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" checked={controls.isoBands > 0} onChange={(e) => onChange({ ...controls, isoBands: e.target.checked ? 10 : 0 })} />
              Iso-bands
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" disabled={!strengthAvailable} checked={strengthAvailable&&controls.showYieldExceedance} onChange={(e) => onChange({ ...controls, showYieldExceedance: e.target.checked })} />
              Nominal Yield Flag
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" checked={controls.showMeshWireframe} onChange={(e) => onChange({ ...controls, showMeshWireframe: e.target.checked })} />
              Wireframe
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" checked={controls.showHotspots} onChange={(e) => onChange({ ...controls, showHotspots: e.target.checked })} />
              Min/Max
            </label>
          </div>

          <div className="border-t border-slate-800 pt-1.5 font-mono text-[10px] text-slate-400">
            <div>DOFs: {result.dofCount.toLocaleString()}</div>
            <div>Reactions (N): [{result.reactionForceN.map((v) => v.toFixed(1)).join(", ")}]</div>
            {result.equilibriumAudit && (
              <div>Eq Err: F={(result.equilibriumAudit.forceBalanceRelError * 100).toExponential(1)}%</div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
