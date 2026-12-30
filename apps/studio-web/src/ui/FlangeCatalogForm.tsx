import type {
  FlangeGeometrySpec,
  FlangeMeshMemoryEstimate,
  FlangeStandard,
  FlangeType,
  FlangeUiActions,
  PipeSchedule,
} from "@g3d/core-contracts";
import { useEffect, useRef, useState } from "react";
import type { CatalogFormState, FlangeDimensionKey } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { BOLT_SIZES_IN, GASKET_PRESET_OPTIONS } from "./flangeDefaults";
import { describeMesh, isChanged, nearestCatalogChoice, SCHEDULE_LABELS, startingLocalSizes, typedMeshSizes } from "./flangeDesign";
import { BOLT_MATERIALS, FLANGE_MATERIALS, materialLabel } from "./flangeMaterialDb";
import { Field, Group, INPUT, NumberField, NumberInput, PipingLoadFields, SECONDARY } from "./flangeFormParts";
import { LoadCaseForm } from "./FlangeLoadCases";
import { pipeWallCheck } from "./flangePiping";
import { show, showLength } from "./flangeUnits";
import { refreshLoadCases } from "./flangeLoadCases";
import {
  exportCatalogCcx,
  exportCatalogGmsh,
  exportCatalogStep,
  exportDataSheet,
  refreshFlangeDesign,
  runCatalogContactSolve,
  runCatalogMesh,
  runCatalogMeshCheck,
} from "./flangeRunners";

/** Dimensions and bolts as the database or the design gives them. */
const GIVEN_SIZES: Partial<CatalogFormState> = { dimensionOverridesMm: {}, boltCountTyped: null, boltSizeTyped: null };

const DIMENSIONS: [key: FlangeDimensionKey, label: string, read: (s: FlangeGeometrySpec) => number][] = [
  ["outsideDiameter", "Outside diameter A", (s) => s.outsideDiameterAM],
  ["bore", "Bore B", (s) => s.boreDiameterBM],
  ["boltCircle", "Bolt circle C", (s) => s.boltCircleCM],
  ["ringThickness", "Thickness t, without raised face", (s) => s.ringThicknessTM],
  ["raisedFaceOd", "Raised face diameter", (s) => s.raisedFaceOdM],
  ["raisedFaceHeight", "Raised face height", (s) => s.raisedFaceHeightM],
  ["hubSmallG0", "Hub at the pipe g0", (s) => s.hubSmallG0M],
  ["hubLargeG1", "Hub at the ring g1", (s) => s.hubLargeG1M],
  ["hubLength", "Hub length h", (s) => s.hubLengthHM],
  ["hubFillet", "Hub fillet radius (assumed)", (s) => s.hubFilletRadiusM],
  ["boltHole", "Bolt hole", (s) => s.boltHoleDiaM],
];

export interface FlangeCatalogFormProps {
  actions: FlangeUiActions | null;
  busy: boolean;
}

function MeshSize({ est, hubFillet }: { est: FlangeMeshMemoryEstimate; hubFillet: boolean }) {
  const n = (v: number) => v.toLocaleString();
  const size = `${n(est.estimatedTet10Count)} elements, ${n(est.estimatedDofCount)} equations, about ${(est.estimatedPeakRamBytes / 1048576).toFixed(0)} MiB.`;
  if (!est.fitsDirectSolver) {
    const over = est.estimatedDofCount > est.directSolverMaxDofs
      ? `more than the ${n(est.directSolverMaxDofs)} equations`
      : `${n(est.estimatedGasketNodeCount)} gasket nodes, more than the ${n(est.directSolverMaxGasketNodes)}`;
    return (
      <p role="status" className="text-[11px] text-amber-300">
        {size} That is {over} the solver takes directly, so the run will probably fail. Use larger sizes, a higher growth or a smaller model.
        {est.resolvedSector === "singleBoltHalfSector" ? "" : " For this model, choose automatic element sizes, or turn the bolt holes off."}
        {hubFillet && est.resolvedSector !== "singleBoltHalfSector" ? " If that is still too large, turn the hub fillet off." : ""}
      </p>
    );
  }
  return (
    <p className={`text-[11px] ${est.fitsBrowserWasmBudget ? "text-slate-400" : "text-amber-300"}`}>
      {size}{est.resolvedSector !== "singleBoltHalfSector" && est.estimatedDofCount > 40_000 ? ` This is ${est.resolvedSector === "halfModel180" ? "half a" : "a full"} flange: expect one to two minutes.` : ""}{est.fitsBrowserWasmBudget ? "" : " The run can take minutes and may need more memory than the browser allows."}
    </p>
  );
}

export function FlangeCatalogForm({ actions, busy }: FlangeCatalogFormProps) {
  const s = useFlangeStore();
  const f = s.catalogForm;
  const { units } = s;
  const d = s.design;
  const [editDimensions, setEditDimensions] = useState(false);
  const { sized } = f;
  const wall = d && pipeWallCheck(d);
  // A size that does not work leaves no design; the last one keeps the fields in place to correct it.
  const last = useRef(d);
  if (d) last.current = d;
  const shown = d ?? last.current;
  const ready = actions !== null && s.presets.length > 0;

  useEffect(() => {
    if (actions && s.presets.length > 0) void refreshFlangeDesign(actions);
  }, [actions, s.presets, f]);

  useEffect(() => {
    if (actions && useFlangeStore.getState().design) void refreshLoadCases(actions);
  }, [actions, s.loadCases]);

  const ofType = s.presets.filter((p) => p.standard === f.standard && p.flangeType === f.flangeType);
  const sizes = Array.from(new Set(ofType.map((p) => p.npsInch)));
  const classes = ofType.filter((p) => p.npsInch === f.npsInch).map((p) => p.pressureClass);
  const types = Array.from(new Set(s.presets.filter((p) => p.standard === f.standard).map((p) => p.flangeType)));

  // Another flange brings its own dimensions, so typed ones, a typed gasket and local mesh sizes no longer apply.
  const choose = (want: Partial<CatalogFormState>) => {
    const next = nearestCatalogChoice(s.presets, { ...f, ...want });
    const entry = s.presets.find((p) =>
      p.standard === next.standard && p.flangeType === next.flangeType && p.npsInch === next.npsInch && p.pressureClass === next.pressureClass);
    s.patchCatalogForm({
      ...next,
      ...GIVEN_SIZES,
      useCustomGasket: false,
      ...(entry && !f.meshAuto && f.localRefinement ? startingLocalSizes(entry.flangeThicknessMm, s.memoryEstimate?.resolvedSector) : {}),
    });
  };
  const disabled = busy || !d;

  return (
    <div className="space-y-2">
      {sized && (
        <div className="space-y-1.5 rounded border border-violet-700/60 bg-violet-950/40 p-2 text-[11px]">
          <p><span className="font-semibold text-violet-100">{sized.label}</span>, {d?.spec.boltCount ?? sized.geometry.boltCount} × {d?.boltSizeIn ?? sized.boltSizeIn} in. bolts. It is not a standard flange.</p>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => s.setSubMode("design")} className={`${SECONDARY} flex-1`}>Back to the design</button>
            <button type="button" className={`${SECONDARY} flex-1`}
              onClick={() => s.patchCatalogForm({ sized: null, ...GIVEN_SIZES, useCustomGasket: false })}>
              Use a database flange
            </button>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {!sized && (
          <>
          <Field label="Standard">
            <select aria-label="Flange standard" value={f.standard} disabled={!ready}
              onChange={(e) => choose({ standard: e.target.value as FlangeStandard })} className={INPUT}>
              <option value="asmeB165Ed2020">B16.5 (NPS 1/2–24)</option>
              <option value="asmeB1647SeriesAEd2020">B16.47 A (NPS 26–60)</option>
            </select>
          </Field>
          <Field label="Type">
            <select aria-label="Flange type" value={f.flangeType} disabled={!ready}
              onChange={(e) => choose({ flangeType: e.target.value as FlangeType })} className={INPUT}>
              {(types.length > 0 ? types : [f.flangeType]).map((t) => (
                <option key={t} value={t}>{t === "socketWeld" ? "Socket weld" : "Weld neck"}</option>
              ))}
            </select>
          </Field>
          <Field label="Size (NPS)">
            <select aria-label="NPS size" value={f.npsInch} disabled={!ready} onChange={(e) => choose({ npsInch: e.target.value })} className={INPUT}>
              {(sizes.length > 0 ? sizes : [f.npsInch]).map((n) => <option key={n} value={n}>{n}"</option>)}
            </select>
          </Field>
          <Field label="Pressure class">
            <select aria-label="Pressure class" value={f.pressureClass} disabled={!ready}
              onChange={(e) => choose({ pressureClass: Number(e.target.value) })} className={INPUT}>
              {(classes.length > 0 ? classes : [f.pressureClass]).map((c) => <option key={c} value={c}>Class {c}</option>)}
            </select>
          </Field>
          </>
        )}
        <Field label="Flange material">
          <select aria-label="Flange material" value={f.materialId} onChange={(e) => s.patchCatalogForm({ materialId: e.target.value })} className={INPUT}>
            {FLANGE_MATERIALS.map((m) => <option key={m.id} value={m.id}>{materialLabel(m)}</option>)}
          </select>
        </Field>
        <NumberField label="Design temperature" unit="°C" value={f.temperatureC} step={5} onChange={(temperatureC) => s.patchCatalogForm({ temperatureC })} />
      </div>
      {!sized && <p className="text-[10px] text-slate-400">Everything below is filled in from the database. Change only what differs for your joint.</p>}

      {s.designError && (
        <p role="alert" className="rounded border border-rose-700/70 bg-rose-950/60 p-2 text-[11px] text-rose-200">{s.designError}</p>
      )}
      {d && d.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 rounded border border-amber-800/60 bg-amber-950/30 py-1.5 pl-5 pr-2 text-[11px] text-amber-200">
          {d.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      <Group title="Loads" open>
        {!sized && (
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={f.pressureAuto}
              onChange={(e) => s.patchCatalogForm({
                pressureAuto: e.target.checked,
                pressureMpa: d ? Number((d.pressurePa / 1e6).toFixed(3)) : f.pressureMpa,
              })} />
            Design pressure = flange rating
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Pressure" unit="MPa" step={0.25} disabled={f.pressureAuto}
            value={f.pressureAuto && d ? Number((d.pressurePa / 1e6).toFixed(3)) : f.pressureMpa}
            onChange={(pressureMpa) => s.patchCatalogForm({ pressureMpa })} />
          <NumberField label="Bolt preload, % of yield" min={15} max={80} step={5} value={f.boltPreloadPctSy}
            onChange={(boltPreloadPctSy) => s.patchCatalogForm({ boltPreloadPctSy })} />
        </div>
        <PipingLoadFields loads={f} onChange={s.patchCatalogForm} />
        {(f.shearXKn !== 0 || f.shearYKn !== 0 || f.torsionKnm !== 0) && (
          <p className="text-[10px] text-amber-200">Para. 4.16 has no rule for shear and torsion. They are checked against the friction on the gasket and in the pipe wall, and are in the 3D analysis.</p>
        )}
      </Group>

      <LoadCaseForm actions={actions} busy={busy} />

      <Group title={`Dimensions and bolts${d ? ` (${isChanged(f) ? "changed" : sized ? "as designed" : "from the database"})` : ""}`}>
        {!sized && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Pipe wall">
              <select aria-label="Pipe wall" value={f.pipeWall} className={INPUT}
                onChange={(e) => s.patchCatalogForm({
                  pipeWall: e.target.value as typeof f.pipeWall,
                  ...(d ? { pipeWallMm: Number((d.spec.hubSmallG0M * 1e3 + f.corrosionMm).toFixed(2)) } : {}),
                })}>
                <option value="auto">Auto{f.pipeWall === "auto" && d ? ` (${d.pipeWallLabel})` : ""}</option>
                {(Object.keys(SCHEDULE_LABELS) as PipeSchedule[]).map((k) => <option key={k} value={k}>{SCHEDULE_LABELS[k]}</option>)}
                <option value="typed">Other</option>
              </select>
            </Field>
            {f.pipeWall === "typed" && (
              <NumberField label="Wall" unit="mm" min={1} step={0.5} value={f.pipeWallMm} onChange={(pipeWallMm) => s.patchCatalogForm({ pipeWallMm })} />
            )}
            <NumberField label="Corrosion allowance" unit="mm" min={0} max={12} step={0.5} value={f.corrosionMm} onChange={(corrosionMm) => s.patchCatalogForm({ corrosionMm })} />
            {f.flangeType === "weldNeck" && (
              <NumberField label="Mill tolerance, %" min={0} max={50} step={0.5} value={f.millTolerancePct} onChange={(millTolerancePct) => s.patchCatalogForm({ millTolerancePct })} />
            )}
          </div>
        )}
        {wall && wall.neededM !== null && (
          <p className={`text-[11px] ${wall.wallM < wall.neededM - 1e-9 ? "text-rose-300" : "text-slate-400"}`}>
            Pipe wall {showLength(wall.wallM, units, 2)}; the pressure needs {showLength(wall.neededM, units, 2)} with corrosion and mill tolerance.
          </p>
        )}
        {shown && (
          <>
            <table className="w-full text-[11px]">
              <tbody>
                {DIMENSIONS.map(([key, label, read]) => (
                  <tr key={key} className="border-t border-slate-900">
                    <td className={`py-0.5 ${f.dimensionOverridesMm[key] === undefined ? "text-slate-400" : "text-amber-200"}`}>{label}</td>
                    <td className="w-24 py-0.5 text-right font-mono">
                      {editDimensions ? (
                        <NumberInput unit="mm" step={0.1} label={label} className={`${INPUT} text-right`}
                          value={f.dimensionOverridesMm[key] ?? Number((read(shown.spec) * 1e3).toFixed(2))}
                          onChange={(mm) => s.patchCatalogForm({ dimensionOverridesMm: { ...f.dimensionOverridesMm, [key]: mm } })} />
                      ) : showLength(read(shown.spec), units)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-slate-900">
                  <td className={`py-0.5 ${f.boltCountTyped === null ? "text-slate-400" : "text-amber-200"}`}>Number of bolts</td>
                  <td className="py-0.5 text-right font-mono">
                    {editDimensions
                      ? <NumberInput label="Number of bolts" min={4} max={120} step={4} className={`${INPUT} text-right`} value={f.boltCountTyped ?? shown.spec.boltCount}
                          onChange={(boltCountTyped) => s.patchCatalogForm({ boltCountTyped })} />
                      : shown.spec.boltCount}
                  </td>
                </tr>
                <tr className="border-t border-slate-900">
                  <td className={`py-0.5 ${f.boltSizeTyped === null ? "text-slate-400" : "text-amber-200"}`}>Bolt size</td>
                  <td className="py-0.5 text-right font-mono">
                    {editDimensions ? (
                      <select aria-label="Bolt size" value={f.boltSizeTyped ?? shown.boltSizeIn} onChange={(e) => s.patchCatalogForm({ boltSizeTyped: e.target.value })} className={INPUT}>
                        {BOLT_SIZES_IN.map((b) => <option key={b} value={b}>{b} in.</option>)}
                      </select>
                    ) : `${shown.boltSizeIn} in.`}
                  </td>
                </tr>
              </tbody>
            </table>
            <button type="button" onClick={() => setEditDimensions((v) => !v)} className={`${SECONDARY} w-full`}>
              {editDimensions ? "Done" : "Change dimensions and bolts"}
            </button>
            {shown.entry && <p className="text-[10px] text-slate-500">Source: {shown.entry.source}. Check against your own copy of the standard.</p>}
          </>
        )}
        {isChanged(f) && (
          <button type="button" onClick={() => s.patchCatalogForm(GIVEN_SIZES)} className={`${SECONDARY} w-full`}>
            {sized ? "Back to the designed values" : "Back to database values"}
          </button>
        )}
      </Group>

      <Group title="Gasket and bolts">
        <Field label="Gasket">
          <select aria-label="Gasket preset" value={f.gasketPresetId} onChange={(e) => s.patchCatalogForm({ gasketPresetId: e.target.value })} className={INPUT}>
            {GASKET_PRESET_OPTIONS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </Field>
        {!sized && (
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={!f.useCustomGasket}
              onChange={(e) => s.patchCatalogForm({
                useCustomGasket: !e.target.checked,
                ...(d ? { customGasketIdMm: Number((d.gasket.gasketIdM * 1e3).toFixed(1)), customGasketOdMm: Number((d.gasket.gasketOdM * 1e3).toFixed(1)) } : {}),
              })} />
            Standard gasket size (B16.20)
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Inside diameter" unit="mm" step={0.5} disabled={!f.useCustomGasket}
            value={!f.useCustomGasket && d ? Number((d.gasket.gasketIdM * 1e3).toFixed(1)) : f.customGasketIdMm}
            onChange={(customGasketIdMm) => s.patchCatalogForm({ customGasketIdMm })} />
          <NumberField label="Outside diameter" unit="mm" step={0.5} disabled={!f.useCustomGasket}
            value={!f.useCustomGasket && d ? Number((d.gasket.gasketOdM * 1e3).toFixed(1)) : f.customGasketOdMm}
            onChange={(customGasketOdMm) => s.patchCatalogForm({ customGasketOdMm })} />
        </div>
        <Field label="Bolt material">
          <select aria-label="Bolt material" value={f.boltMaterialId} onChange={(e) => s.patchCatalogForm({ boltMaterialId: e.target.value })} className={INPUT}>
            {BOLT_MATERIALS.map((m) => <option key={m.id} value={m.id}>{materialLabel(m)}</option>)}
          </select>
        </Field>
        {d && s.viii2Report?.pcc1AssemblyPreload && (
          <p className="text-[11px] text-slate-400">
            Target {show(d.targetBoltStressPa / 1e6, "MPa", units, 0)}, {show(s.viii2Report.pcc1AssemblyPreload.perBoltPreloadN / 1e3, "kN", units)} per bolt,
            about {show(s.viii2Report.pcc1AssemblyPreload.targetTorqueNm, "N·m", units, 0)} at nut factor 0.17.
          </p>
        )}
        <details>
          <summary className="cursor-pointer text-[11px] text-slate-300">Limits for tightness and crushing</summary>
          <div className="space-y-2 pt-2">
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Smallest to seat" unit="MPa" min={0} step={5} value={f.gasketSeatingMinMpa} onChange={(gasketSeatingMinMpa) => s.patchCatalogForm({ gasketSeatingMinMpa })} />
              <NumberField label="Smallest in service" unit="MPa" min={0} step={5} value={f.gasketServiceMinMpa} onChange={(gasketServiceMinMpa) => s.patchCatalogForm({ gasketServiceMinMpa })} />
              <NumberField label="Friction coefficient" min={0} max={1} step={0.01} value={f.gasketFriction} onChange={(gasketFriction) => s.patchCatalogForm({ gasketFriction })} />
              <NumberField label="Largest (0: none)" unit="MPa" min={0} step={5} value={f.gasketMaxMpa} onChange={(gasketMaxMpa) => s.patchCatalogForm({ gasketMaxMpa })} />
              <NumberField label="Bolt load lost later, %" min={0} max={80} step={5} value={f.relaxationPct} onChange={(relaxationPct) => s.patchCatalogForm({ relaxationPct })} />
            </div>
            <label className="flex items-center gap-2 text-[11px]">
              <input type="checkbox" checked={f.gasketLimitsConfirmed} onChange={(e) => s.patchCatalogForm({ gasketLimitsConfirmed: e.target.checked })} />
              These are the limits of my gasket&apos;s maker
            </label>
            <p className="text-[10px] text-amber-300">
              The starting values are example figures quoted from ASME PCC-1, Appendix O. The friction coefficient is a low value for graphite. They are not for your gasket: type the values of its maker.
            </p>
          </div>
        </details>
      </Group>

      <Group title="Mesh" open>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Model">
            <select aria-label="Symmetry sector" value={f.sectorMode} onChange={(e) => s.patchCatalogForm({ sectorMode: e.target.value as typeof f.sectorMode })} className={INPUT}>
              <option value="auto">Auto, from the loads</option>
              <option value="singleBoltHalfSector">Half a bolt pitch</option>
              <option value="halfModel180">Half flange</option>
              <option value="fullModel360">Full flange</option>
            </select>
          </Field>
          <Field label="Element sizes">
            <select aria-label="Element sizes" value={f.meshAuto ? "auto" : "typed"}
              onChange={(e) => s.patchCatalogForm(e.target.value === "auto" || !d ? { meshAuto: true } : { meshAuto: false, ...typedMeshSizes(d.meshCfg) })}
              className={INPUT}>
              <option value="auto">Automatic</option>
              <option value="typed">Set by hand</option>
            </select>
          </Field>
        </div>
        {f.meshAuto && d && <p className="text-[11px] text-slate-400">{describeMesh(d.meshCfg, units)}</p>}
        {!f.meshAuto && (
          <div className="space-y-2">
            <Field label="Density">
              <select aria-label="Mesh density" value={f.density} onChange={(e) => s.patchCatalogForm({ density: e.target.value as typeof f.density })} className={INPUT}>
                <option value="coarse">Coarse</option>
                <option value="standard">Standard</option>
                <option value="fine">Fine</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-[11px]">
              <input type="checkbox" checked={f.meshBoltHoles} onChange={(e) => s.patchCatalogForm({ meshBoltHoles: e.target.checked })} />
              Model the bolt holes
            </label>
            <label className="flex items-center gap-2 text-[11px]">
              <input type="checkbox" checked={f.localRefinement}
                onChange={(e) => s.patchCatalogForm({
                  localRefinement: e.target.checked,
                  ...(e.target.checked && d ? startingLocalSizes(d.entry?.flangeThicknessMm ?? d.spec.ringThicknessTM * 1e3, s.memoryEstimate?.resolvedSector) : {}),
                })} />
              Smaller elements where stress changes fast
            </label>
          </div>
        )}
        {!f.meshAuto && f.localRefinement && (
          <div className="space-y-2 border-l border-slate-700 pl-2">
            <p className="text-[10px] text-slate-400">Size of the first element at each place. 0 turns a place off; the smallest is {showLength(0.0005, units)}.</p>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Hub-to-ring corner" unit="mm" min={0} step={0.5} value={f.hubCornerMm} onChange={(hubCornerMm) => s.patchCatalogForm({ hubCornerMm })} />
              <NumberField label="Gasket edges" unit="mm" min={0} step={0.5} value={f.gasketEdgeMm} onChange={(gasketEdgeMm) => s.patchCatalogForm({ gasketEdgeMm })} />
              <NumberField label="Bolt seat edges" unit="mm" min={0} step={0.5} value={f.boltSeatMm} onChange={(boltSeatMm) => s.patchCatalogForm({ boltSeatMm })} />
              <NumberField label="Growth per element" min={1.1} max={3} step={0.1} value={f.growthRatio} onChange={(growthRatio) => s.patchCatalogForm({ growthRatio })} />
            </div>
            {f.flangeType === "weldNeck" && (
              <>
                <label className="flex items-center gap-2 text-[11px]">
                  <input type="checkbox" checked={f.meshHubFillet} onChange={(e) => s.patchCatalogForm({ meshHubFillet: e.target.checked })} />
                  Model the hub fillet instead of a sharp corner
                </label>
                {f.meshHubFillet && d && (
                  <>
                    <NumberField label="Hub fillet radius" unit="mm" min={0.5} step={0.5}
                      value={f.dimensionOverridesMm.hubFillet ?? Number((d.spec.hubFilletRadiusM * 1e3).toFixed(2))}
                      onChange={(hubFillet) => s.patchCatalogForm({ dimensionOverridesMm: { ...f.dimensionOverridesMm, hubFillet } })} />
                    {f.dimensionOverridesMm.hubFillet === undefined && (
                      <p className="text-[10px] text-amber-300">This radius is an assumption (a quarter of g1, 2 to 5 mm). Type the radius from your flange drawing.</p>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
        {s.memoryEstimate && <MeshSize est={s.memoryEstimate} hubFillet={!!d?.meshCfg.localRefinement?.meshHubFillet} />}
      </Group>

      <div className="space-y-1.5 pt-1">
        <button type="button" disabled={disabled} onClick={() => actions && void runCatalogMesh(actions)}
          className="w-full rounded bg-sky-700 px-3 py-1.5 font-medium text-white hover:bg-sky-600 disabled:opacity-40">
          Generate mesh
        </button>
        <button type="button" disabled={disabled} onClick={() => actions && void runCatalogContactSolve(actions)}
          className="w-full rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-40">
          Run 3D analysis
        </button>
        <button type="button" disabled={disabled} onClick={() => actions && void runCatalogMeshCheck(actions)}
          title="Solves the joint again on a second mesh and shows how much each stress changes" className={`w-full ${SECONDARY}`}>
          Check the mesh
        </button>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" disabled={disabled} onClick={() => actions && void exportCatalogStep(actions)}
            title="One flange with its bolt holes, for CAD" className={SECONDARY}>
            CAD solid (.step)
          </button>
          <button type="button" disabled={disabled} onClick={() => actions && void exportDataSheet(actions)}
            title="Every dimension, rating, allowable stress and rule taken from a standard, with a column for the value in your own copy" className={SECONDARY}>
            Values to check (.csv)
          </button>
          <button type="button" disabled={disabled} onClick={() => actions && void exportCatalogCcx(actions, "limitLoadPara523")} className={SECONDARY}>
            CalculiX deck (.inp)
          </button>
          <button type="button" disabled={disabled} onClick={() => actions && void exportCatalogGmsh(actions)} className={SECONDARY}>
            Gmsh script (.py)
          </button>
        </div>
      </div>
    </div>
  );
}
