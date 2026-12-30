import type { FlangeUiActions } from "@g3d/core-contracts";
import { useEffect } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import { BOLT_SIZES_IN, GASKET_PRESET_OPTIONS } from "./flangeDefaults";
import { Field, Group, INPUT, NumberField, PipingLoadFields, SECONDARY } from "./flangeFormParts";
import { BOLT_MATERIALS, FLANGE_MATERIALS, materialLabel } from "./flangeMaterialDb";
import { refreshSizing } from "./flangeSizing";

const TYPED_BORE = "typed";

export function FlangeSizingForm({ actions }: { actions: FlangeUiActions | null }) {
  const s = useFlangeStore();
  const f = s.designForm;
  const patch = s.patchDesignForm;
  const sizing = s.sizing;

  useEffect(() => {
    if (actions && s.presets.length > 0) void refreshSizing(actions);
  }, [actions, s.presets, f]);

  const sizes = Array.from(new Set(s.presets.filter((p) => p.flangeType === "weldNeck" && p.standard !== "api6aType6b").map((p) => p.npsInch)));
  const wallMm = sizing ? Number((sizing.pipeWallM * 1e3).toFixed(2)) : f.wallMm;

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-slate-300">
        Type the duty. The app finds the ring, hub and bolts of the lightest weld neck flange that passes ASME VIII-2 Para. 4.16 and can take the tightening of its bolts.
      </p>
      <button type="button" onClick={() => { s.setSubMode("catalog"); s.setView("section"); }} className={`${SECONDARY} w-full`}>Draw one yourself in 2D instead</button>
      {s.sizingError && (
        <p role="alert" className="rounded border border-rose-700/70 bg-rose-950/60 p-2 text-[11px] text-rose-200">{s.sizingError}</p>
      )}

      <Group title="Loads" open>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Design pressure" unit="MPa" min={0} step={0.25} value={f.pressureMpa} onChange={(pressureMpa) => patch({ pressureMpa })} />
          <NumberField label="Design temperature" unit="°C" step={5} value={f.temperatureC} onChange={(temperatureC) => patch({ temperatureC })} />
        </div>
        <PipingLoadFields loads={f} onChange={patch} />
        <p className="text-[10px] text-slate-400">Para. 4.16 has no rule for shear and torsion. They count in the pipe wall here, and in the gasket friction and the 3D analysis once the flange is opened.</p>
      </Group>

      <Group title="Pipe" open>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Pipe size">
            <select aria-label="Pipe size" value={f.npsInch ?? TYPED_BORE} className={INPUT}
              onChange={(e) => patch({
                npsInch: e.target.value === TYPED_BORE ? null : e.target.value,
                ...(sizing && f.npsInch !== null ? { boreMm: Number(((sizing.pipeOdM - 2 * sizing.pipeWallM) * 1e3).toFixed(1)) } : {}),
              })}>
              {(sizes.length > 0 || f.npsInch === null ? sizes : [f.npsInch]).map((n) => <option key={n} value={n}>NPS {n}</option>)}
              <option value={TYPED_BORE}>Type the bore</option>
            </select>
          </Field>
          {f.npsInch === null
            ? <NumberField label="Bore" unit="mm" min={10} step={5} value={f.boreMm} onChange={(boreMm) => patch({ boreMm })} />
            : <NumberField label="Corrosion allowance" unit="mm" min={0} max={12} step={0.5} value={f.corrosionMm} onChange={(corrosionMm) => patch({ corrosionMm })} />}
          <Field label="Pipe wall">
            <select aria-label="Pipe wall for the design" value={f.wallAuto ? "auto" : "typed"} className={INPUT}
              onChange={(e) => patch({ wallAuto: e.target.value === "auto", wallMm })}>
              <option value="auto">By the pressure</option>
              <option value="typed">Type the wall</option>
            </select>
          </Field>
          <NumberField label="Wall" unit="mm" min={1} step={0.5} disabled={f.wallAuto} value={f.wallAuto ? wallMm : f.wallMm}
            onChange={(typed) => patch({ wallMm: typed })} />
          <NumberField label="Mill tolerance, %" min={0} max={50} step={0.5} value={f.millTolerancePct} onChange={(millTolerancePct) => patch({ millTolerancePct })} />
          {f.npsInch === null && (
            <NumberField label="Corrosion allowance" unit="mm" min={0} max={12} step={0.5} value={f.corrosionMm} onChange={(corrosionMm) => patch({ corrosionMm })} />
          )}
        </div>
      </Group>

      <Group title="Materials and gasket" open>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Flange material">
            <select aria-label="Flange material for the design" value={f.materialId} onChange={(e) => patch({ materialId: e.target.value })} className={INPUT}>
              {FLANGE_MATERIALS.map((m) => <option key={m.id} value={m.id}>{materialLabel(m)}</option>)}
            </select>
          </Field>
          <Field label="Bolt material">
            <select aria-label="Bolt material for the design" value={f.boltMaterialId} onChange={(e) => patch({ boltMaterialId: e.target.value })} className={INPUT}>
              {BOLT_MATERIALS.map((m) => <option key={m.id} value={m.id}>{materialLabel(m)}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Gasket">
          <select aria-label="Gasket for the design" value={f.gasketPresetId} onChange={(e) => patch({ gasketPresetId: e.target.value })} className={INPUT}>
            {GASKET_PRESET_OPTIONS.filter((g) => !g.ring || g.id === f.gasketPresetId).map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-[11px]">
          <input type="checkbox" checked={f.gasketAuto}
            onChange={(e) => patch({
              gasketAuto: e.target.checked,
              ...(sizing ? { gasketIdMm: sizing.gasketIdMm, gasketOdMm: sizing.gasketOdMm } : {}),
            })} />
          Gasket size by the pipe
        </label>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Inside diameter" unit="mm" step={0.5} disabled={f.gasketAuto} value={f.gasketAuto && sizing ? sizing.gasketIdMm : f.gasketIdMm}
            onChange={(gasketIdMm) => patch({ gasketIdMm })} />
          <NumberField label="Outside diameter" unit="mm" step={0.5} disabled={f.gasketAuto} value={f.gasketAuto && sizing ? sizing.gasketOdMm : f.gasketOdMm}
            onChange={(gasketOdMm) => patch({ gasketOdMm })} />
        </div>
      </Group>

      <Group title="Limits" open>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Smallest bolt">
            <select aria-label="Smallest bolt" value={f.minBoltSizeIn} onChange={(e) => patch({ minBoltSizeIn: e.target.value })} className={INPUT}>
              {BOLT_SIZES_IN.map((b) => <option key={b} value={b}>{b} in.</option>)}
            </select>
          </Field>
          <NumberField label="Use at most, % of each limit" min={50} max={100} step={5} value={f.maxUsePct} onChange={(maxUsePct) => patch({ maxUsePct })} />
          <NumberField label="Bolts tightened to, % of yield" min={0} max={80} step={5} value={f.tighteningPctSy} onChange={(tighteningPctSy) => patch({ tighteningPctSy })} />
          <NumberField label="Largest outside diameter (0: any)" unit="mm" min={0} step={10} value={f.maxOutsideMm} onChange={(maxOutsideMm) => patch({ maxOutsideMm })} />
        </div>
        <p className="text-[10px] text-slate-400">
          {f.tighteningPctSy > 0
            ? "Suggested: 50% for tightening, as flanged joints are commonly assembled, and 90% use to leave a margin for tolerances."
            : "Tightening is left out. Bolts are normally tightened well above the code's design load, which can bend a light flange."}
        </p>
      </Group>
    </div>
  );
}
