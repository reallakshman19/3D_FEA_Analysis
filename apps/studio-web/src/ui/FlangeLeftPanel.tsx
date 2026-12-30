import type { FlangeUiActions } from "@g3d/core-contracts";
import { useEffect, useState } from "react";
import { useFlangeStore, type SpecialFormState, type SpecialKindChoice } from "../state/useFlangeStore";
import { FlangeCatalogForm } from "./FlangeCatalogForm";
import { FlangeSizingForm } from "./FlangeSizingForm";
import {
  exportSpecialArtifacts,
  fillSpecialFromDatabase,
  runLafeaBenchmarkSuite,
  runSpecialAssemblySolve,
} from "./flangeSpecialRunners";

const SPECIAL_DIMENSIONS: [key: keyof SpecialFormState & string, label: string, kinds: SpecialKindChoice[]][] = [
  ["outerRadiusMm", "Outer radius, mm", ["flatFaceMmc", "blind"]],
  ["boreMm", "Bore, mm", ["flatFaceMmc", "reverse"]],
  ["boltCircleMm", "Bolt circle, mm", ["flatFaceMmc", "blind", "reverse"]],
  ["thicknessMm", "Thickness, mm", ["flatFaceMmc", "blind", "reverse"]],
  ["gasketIdMm", "Gasket inside, mm", ["flatFaceMmc", "blind"]],
  ["gasketOdMm", "Gasket outside, mm", ["flatFaceMmc", "blind"]],
  ["hubSmallG0Mm", "Hub at the pipe g0, mm", ["flatFaceMmc"]],
  ["hubLargeG1Mm", "Hub at the ring g1, mm", ["flatFaceMmc"]],
  ["hubLengthMm", "Hub length, mm", ["flatFaceMmc"]],
  ["boltCount", "Number of bolts", ["flatFaceMmc", "blind", "reverse"]],
];

export interface FlangeLeftPanelProps {
  loadFlangeActions: () => Promise<FlangeUiActions>;
}

const INPUT =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100";
const LABEL = "mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-slate-400";

export function FlangeLeftPanel({ loadFlangeActions }: FlangeLeftPanelProps) {
  const s = useFlangeStore();
  const [actions, setActions] = useState<FlangeUiActions | null>(null);

  useEffect(() => {
    let alive = true;
    void loadFlangeActions().then(async (a) => {
      if (!alive) return;
      setActions(a);
      if (useFlangeStore.getState().presets.length === 0) {
        try {
          const list = await a.listCatalogFlanges();
          if (alive) useFlangeStore.getState().setPresets(list);
        } catch (err) {
          if (alive) {
            useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
          }
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [loadFlangeActions]);

  const busy = s.busyLabel !== null || actions === null;
  const weldNecks = s.presets.filter((p) => p.flangeType === "weldNeck" && p.standard === "asmeB165Ed2020");

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3 text-xs text-slate-200">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold text-white">Flange Analysis (Rust/WASM)</span>
        <span className="rounded bg-violet-950 px-1.5 py-0.5 text-[10px] text-violet-200">
          ASME VIII-2 / Tet10
        </span>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => s.setSubMode("catalog")}
          className={`rounded py-1 font-medium ${s.subMode === "catalog" ? "bg-violet-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          Catalog / VIII-2
        </button>
        <button
          type="button"
          onClick={() => s.setSubMode("design")}
          className={`rounded py-1 font-medium ${s.subMode === "design" ? "bg-violet-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          Design a flange
        </button>
        <button
          type="button"
          onClick={() => s.setSubMode("special")}
          className={`rounded py-1 font-medium ${s.subMode === "special" ? "bg-violet-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          Special (Mod 4)
        </button>
        <button
          type="button"
          onClick={() => s.setSubMode("lafea")}
          className={`rounded py-1 font-medium ${s.subMode === "lafea" ? "bg-amber-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          LAFEA Bench
        </button>
      </div>

      {s.errorText && (
        <div className="mb-2 rounded border border-rose-700/70 bg-rose-950/60 p-2 text-[11px] text-rose-200">
          {s.errorText}
        </div>
      )}
      {s.busyLabel && (
        <div className="mb-2 rounded border border-sky-700/60 bg-sky-950/60 p-2 text-[11px] text-sky-200">
          {s.busyLabel}
        </div>
      )}

      {s.subMode === "catalog" && <FlangeCatalogForm actions={actions} busy={busy} />}

      {s.subMode === "design" && <FlangeSizingForm actions={actions} />}

      {s.subMode === "special" && (
        <div className="space-y-2.5">
          <div>
            <label className={LABEL}>Special Flange Family (Module 4)</label>
            <select
              aria-label="Special flange family"
              value={s.specialForm.kind}
              onChange={(e) => s.patchSpecialForm({ kind: e.target.value as SpecialKindChoice })}
              className={INPUT}
            >
              <option value="flatFaceMmc">Flat-Face Outer MMC (App. Y)</option>
              <option value="reverse">ASME Reverse Flange (Internal BC)</option>
              <option value="blind">Solid Blind Cover (Polar Core)</option>
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="special-from-db">Take dimensions from a B16.5 flange</label>
            <select id="special-from-db" value="" disabled={busy} className={INPUT}
              onChange={(e) => {
                const entry = weldNecks[Number(e.target.value)];
                if (actions && entry) void fillSpecialFromDatabase(actions, entry);
              }}>
              <option value="" disabled>{s.specialForm.sourceFlange ?? "Choose size and class"}</option>
              {weldNecks.map((p, i) => <option key={`${p.npsInch}-${p.pressureClass}`} value={i}>NPS {p.npsInch} Class {p.pressureClass}</option>)}
            </select>
          </div>
          <details className="rounded border border-slate-800 bg-slate-950/40 px-2 py-1.5">
            <summary className="cursor-pointer text-[11px] font-semibold">
              Dimensions ({s.specialForm.sourceFlange ?? "typed"}, {s.specialForm.boltCount} × {s.specialForm.boltSizeIn} in. bolts)
            </summary>
            <div className="grid grid-cols-2 gap-2 pt-2">
              {SPECIAL_DIMENSIONS.filter(([, , kinds]) => kinds.includes(s.specialForm.kind)).map(([key, label]) => (
                <label key={key} className="block">
                  <span className={LABEL}>{label}</span>
                  <input type="number" value={s.specialForm[key] as number} step={key === "boltCount" ? 4 : 1} className={INPUT}
                    onChange={(e) => s.patchSpecialForm({ [key]: Number(e.target.value), sourceFlange: null })} />
                </label>
              ))}
            </div>
          </details>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL}>Pressure (MPa)</label>
              <input type="number" step="0.25" value={s.specialForm.pressureMpa}
                onChange={(e) => s.patchSpecialForm({ pressureMpa: Number(e.target.value) })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>Preload (kN)</label>
              <input type="number" step="25" value={s.specialForm.boltPreloadKn}
                onChange={(e) => s.patchSpecialForm({ boltPreloadKn: Number(e.target.value) })} className={INPUT} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={s.specialForm.twoBodyMating}
              onChange={(e) => s.patchSpecialForm({ twoBodyMating: e.target.checked })} />
            2-Body Mating Assembly (Body A + Blind Cover B)
          </label>
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={s.specialForm.thermalEnabled}
              onChange={(e) => s.patchSpecialForm({ thermalEnabled: e.target.checked })} />
            Differential Thermal Expansion (316L / Bolt lag)
          </label>
          {s.specialForm.thermalEnabled && (
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className={LABEL}>T_A (C)</label>
                <input type="number" value={s.specialForm.bodyATempC}
                  onChange={(e) => s.patchSpecialForm({ bodyATempC: Number(e.target.value) })} className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>T_B (C)</label>
                <input type="number" value={s.specialForm.bodyBTempC}
                  onChange={(e) => s.patchSpecialForm({ bodyBTempC: Number(e.target.value) })} className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>T_Bolt (C)</label>
                <input type="number" value={s.specialForm.boltTempC}
                  onChange={(e) => s.patchSpecialForm({ boltTempC: Number(e.target.value) })} className={INPUT} />
              </div>
            </div>
          )}
          <button type="button" disabled={busy} onClick={() => actions && void runSpecialAssemblySolve(actions)}
            className="w-full rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-40">
            Solve Special Assembly & Outer MMC
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" disabled={busy || !s.specialSpecA}
              onClick={() => actions && void exportSpecialArtifacts(actions, "ccx")}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40">
              Special .INP
            </button>
            <button type="button" disabled={busy || !s.specialSpecA}
              onClick={() => actions && void exportSpecialArtifacts(actions, "occ")}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40">
              Special OCC .py
            </button>
          </div>
        </div>
      )}

      {s.subMode === "lafea" && (
        <div className="space-y-2.5">
          <div className="rounded border border-amber-800/60 bg-amber-950/30 p-2 text-[11px] text-amber-100">
            <div className="font-semibold">LAFEA-Empirical-WRC Reference</div>
            <p className="mt-1 text-slate-300">
              Benchmarks Rust/WASM 3D Tet10 Schur contact &amp; VIII-2 4.16 against
              reallakshman19/LAFEA-Empirical-WRC (WN-RF-NPS18-CL300 Sch STD, P=1 MPa,
              W=436.4 kN, E=200 GPa).
            </p>
          </div>
          <div>
            <label className={LABEL}>Benchmark Mesh Density</label>
            <select aria-label="LAFEA benchmark density" value={s.lafeaDensity}
              onChange={(e) => s.setLafeaDensity(e.target.value as "coarse" | "standard")}
              className={INPUT}>
              <option value="coarse">Coarse (~1,500 DOFs, &lt;0.3s)</option>
              <option value="standard">Standard (~4,000 DOFs, higher fidelity)</option>
            </select>
          </div>
          <button type="button" disabled={busy} onClick={() => actions && void runLafeaBenchmarkSuite(actions)}
            className="w-full rounded bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500 disabled:opacity-40">
            Run Live LAFEA Benchmark
          </button>
        </div>
      )}
    </div>
  );
}
