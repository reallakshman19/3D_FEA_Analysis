import type {
  FlangeStandard,
  FlangeType,
  FlangeUiActions,
  PipeSchedule,
} from "@g3d/core-contracts";
import { useFlangeStore } from "../state/useFlangeStore";
import { FLANGE_MATERIAL_OPTIONS, GASKET_PRESET_OPTIONS } from "./flangeDefaults";
import {
  exportCatalogCcx,
  exportCatalogGmsh,
  runCatalogCodeCheck,
  runCatalogContactSolve,
} from "./flangeRunners";

const INPUT =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100";
const LABEL = "mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-slate-400";

export interface FlangeCatalogFormProps {
  actions: FlangeUiActions | null;
  busy: boolean;
}

export function FlangeCatalogForm({ actions, busy }: FlangeCatalogFormProps) {
  const s = useFlangeStore();
  const f = s.catalogForm;
  const matchingPresets = s.presets.filter(
    (p) => p.standard === f.standard && p.flangeType === f.flangeType,
  );
  const npsOptions = Array.from(new Set(matchingPresets.map((p) => p.npsInch)));
  const classOptions = Array.from(
    new Set(matchingPresets.filter((p) => p.npsInch === f.npsInch).map((p) => p.pressureClass)),
  );

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={LABEL}>Standard</label>
          <select
            aria-label="Flange standard"
            value={f.standard}
            onChange={(e) => {
              const standard = e.target.value as FlangeStandard;
              const first = s.presets.find((p) => p.standard === standard);
              s.patchCatalogForm({
                standard,
                flangeType: first?.flangeType ?? "weldNeck",
                npsInch: first?.npsInch ?? "12",
                pressureClass: first?.pressureClass ?? 300,
              });
            }}
            className={INPUT}
          >
            <option value="asmeB165Ed2020">ASME B16.5-2020</option>
            <option value="asmeB1647SeriesAEd2020">ASME B16.47 Ser. A</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Type</label>
          <select
            aria-label="Flange type"
            value={f.flangeType}
            onChange={(e) => {
              const flangeType = e.target.value as FlangeType;
              const first = s.presets.find(
                (p) => p.standard === f.standard && p.flangeType === flangeType,
              );
              s.patchCatalogForm({
                flangeType,
                npsInch: first?.npsInch ?? f.npsInch,
                pressureClass: first?.pressureClass ?? f.pressureClass,
              });
            }}
            className={INPUT}
          >
            <option value="weldNeck">Weld Neck (WN)</option>
            <option value="socketWeld">Socket Weld (SW)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className={LABEL}>NPS (in)</label>
          <select
            aria-label="NPS size"
            value={f.npsInch}
            onChange={(e) => {
              const npsInch = e.target.value;
              const first = matchingPresets.find((p) => p.npsInch === npsInch);
              s.patchCatalogForm({
                npsInch,
                pressureClass: first?.pressureClass ?? f.pressureClass,
              });
            }}
            className={INPUT}
          >
            {(npsOptions.length > 0 ? npsOptions : [f.npsInch]).map((n) => (
              <option key={n} value={n}>{n}"</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>Class</label>
          <select
            aria-label="Pressure class"
            value={f.pressureClass}
            onChange={(e) => s.patchCatalogForm({ pressureClass: Number(e.target.value) })}
            className={INPUT}
          >
            {(classOptions.length > 0 ? classOptions : [f.pressureClass]).map((c) => (
              <option key={c} value={c}>Cl {c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>Schedule</label>
          <select
            aria-label="Pipe schedule"
            value={f.pipeSchedule}
            onChange={(e) => s.patchCatalogForm({ pipeSchedule: e.target.value as PipeSchedule })}
            className={INPUT}
          >
            <option value="sch40Std">STD / 40</option>
            <option value="sch80Xs">XS / 80</option>
            <option value="sch160">Sch 160</option>
          </select>
        </div>
      </div>

      <div>
        <label className={LABEL}>ASME II-D Material & E(T)</label>
        <select
          aria-label="Flange material"
          value={f.materialId}
          onChange={(e) => s.patchCatalogForm({ materialId: e.target.value })}
          className={INPUT}
        >
          {FLANGE_MATERIAL_OPTIONS.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
      </div>

      <div>
        <label className={LABEL}>Gasket & Unloading Law</label>
        <select
          aria-label="Gasket preset"
          value={f.gasketPresetId}
          onChange={(e) => s.patchCatalogForm({ gasketPresetId: e.target.value })}
          className={INPUT}
        >
          {GASKET_PRESET_OPTIONS.map((g) => (
            <option key={g.id} value={g.id}>{g.label}</option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={LABEL}>Pressure P (MPa)</label>
          <input type="number" step="0.25" value={f.pressureMpa}
            onChange={(e) => s.patchCatalogForm({ pressureMpa: Number(e.target.value) })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Design Temp (C)</label>
          <input type="number" step="5" value={f.temperatureC}
            onChange={(e) => s.patchCatalogForm({ temperatureC: Number(e.target.value) })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Axial F_A (kN)</label>
          <input type="number" step="5" value={f.axialForceKn}
            onChange={(e) => s.patchCatalogForm({ axialForceKn: Number(e.target.value) })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Moment M_E (kN·m)</label>
          <input type="number" step="5" value={f.bendingMomentKnm}
            onChange={(e) => s.patchCatalogForm({ bendingMomentKnm: Number(e.target.value) })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Bolt Target (% Sy)</label>
          <input type="number" min="15" max="80" step="5" value={f.boltPreloadPctSy}
            onChange={(e) => s.patchCatalogForm({ boltPreloadPctSy: Number(e.target.value) })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Corr. Allow. (mm)</label>
          <input type="number" min="0" max="12" step="0.5" value={f.corrosionMm}
            onChange={(e) => s.patchCatalogForm({ corrosionMm: Number(e.target.value) })} className={INPUT} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={LABEL}>Symmetry Sector</label>
          <select aria-label="Symmetry sector" value={f.sectorMode}
            onChange={(e) => s.patchCatalogForm({ sectorMode: e.target.value as typeof f.sectorMode })}
            className={INPUT}>
            <option value="auto">Auto (From Loads)</option>
            <option value="singleBoltHalfSector">Single-Bolt Sector</option>
            <option value="halfModel180">180° Half Model</option>
            <option value="fullModel360">360° Full Model</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Tet10 Density</label>
          <select aria-label="Mesh density" value={f.density}
            onChange={(e) => s.patchCatalogForm({ density: e.target.value as typeof f.density })}
            className={INPUT}>
            <option value="coarse">Coarse (Fast)</option>
            <option value="standard">Standard</option>
            <option value="fine">Fine (Audit)</option>
          </select>
        </div>
      </div>

      <div className="space-y-1.5 pt-1">
        <button type="button" disabled={busy} onClick={() => actions && void runCatalogCodeCheck(actions)}
          className="w-full rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-40">
          Evaluate ASME VIII-2 Para. 4.16
        </button>
        <button type="button" disabled={busy} onClick={() => actions && void runCatalogContactSolve(actions)}
          className="w-full rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-40">
          Mesh & Solve 2-Step Contact FEA
        </button>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" disabled={busy} onClick={() => actions && void exportCatalogCcx(actions, "limitLoadPara523")}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40">
            .INP (5.2.3 Limit)
          </button>
          <button type="button" disabled={busy} onClick={() => actions && void exportCatalogGmsh(actions)}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40">
            Gmsh OCC .py
          </button>
        </div>
      </div>
    </div>
  );
}
