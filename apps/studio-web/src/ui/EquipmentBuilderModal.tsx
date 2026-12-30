import {ShoeFields} from "./ShoeFields";
import {shoeError} from "./pvShoeBuilder";
import type { DisplayUnit } from "@g3d/core-contracts";
import { useMemo, useState } from "react";
import { findMaterialPreset, MATERIAL_PRESETS } from "./materialLibrary";
import {nozzleGeometryError} from "./pvNozzleGeometry";
import { NozzleOnShellFields } from "./NozzleOnShellFields";
import {VesselSkirtFields} from "./VesselSkirtFields";
import {vesselSkirtError} from "./vesselSkirtSpec";
import { PvCodeSummaryCard } from "./PvCodeSummaryCard";
import { makeDefaultPvSpec, type PvComponentKind, type PvComponentSpec } from "./pvPipingBuilder";
import {
  lookupPipeDimensionsM,
  paToPressure,
  PIPE_SCHEDULE_TABLE,
  PIPE_SCHEDULES,
  pressureToPa,
  type PipeScheduleName,
  type PressureUnit,
} from "./pvPipingLibrary";
import { displayToMeters, metersToDisplay } from "./units";

export interface EquipmentBuilderModalProps {
  open: boolean;
  displayUnit: DisplayUnit;
  onCancel: () => void;
  onCreate: (spec: PvComponentSpec) => void;
}

const COMPONENT_CATALOG: ReadonlyArray<{ kind: PvComponentKind; label: string; tag: string; desc: string }> = [
  {kind:"pipe_shoe",label:"Pipe Shoe (Web + Gussets)",tag:"Shoe FE",desc:"Carrier pipe with editable webs, gussets, pad and weld lines"},
  { kind: "nozzle_on_shell", label: "Nozzle / Trunnion / Lug on Shell", tag: "WRC 537", desc: "Cylindrical vessel with radial nozzle, hollow/solid trunnion, or lug at station & angle" },
  {kind:"vessel_skirt",label:"Vessel Skirt Junction (2:1 Head)",tag:"Thermal FE",desc:"Physical conformal vessel/ring/normal-offset head/skirt sector"},
  { kind: "pressure_vessel", label: "Pressure Vessel + Head", tag: "ASME VIII", desc: "Cylindrical shell, 2:1 ellipsoidal or hemi bottom head & top nozzle" },
  { kind: "pipe_spool", label: "Pipe Spool (NPS / Sch)", tag: "B31.3", desc: "Seamless pipe run sized by NPS & ASME schedule or custom ID/WT" },
  { kind: "pipe_elbow_90", label: "90° LR Pipe Elbow", tag: "B16.9", desc: "1.5D long-radius 90-degree forged piping elbow" },
  { kind: "weld_flange", label: "Weld-Neck Flange", tag: "B16.5", desc: "Hubbed weld-neck flange with class 150# / 300# / 600# rating" },
  { kind: "concentric_reducer", label: "Concentric Reducer", tag: "B16.9", desc: "Tapered bore transition from large NPS run to small NPS run" },
  { kind: "nozzle_tee", label: "Shell + Nozzle Branch Tee", tag: "UG-37", desc: "Main header shell with radial branch nozzle and reinforcing pad" },
];

export function EquipmentBuilderModal({
  open, displayUnit, onCancel, onCreate,
}: EquipmentBuilderModalProps) {
  const [spec, setSpec] = useState<PvComponentSpec>(() => makeDefaultPvSpec("pressure_vessel"));
  const [pUnit, setPUnit] = useState<PressureUnit>("bar");
  const geometryError=nozzleGeometryError(spec)??shoeError(spec)??vesselSkirtError(spec);
  const selectedMat = useMemo(() => findMaterialPreset(spec.materialId), [spec.materialId]);

  if (!open) return null;

  const toLen = (m: number) => Number(metersToDisplay(m, displayUnit).toFixed(8));
  const fromLen = (val: number) => Math.max(0.001, displayToMeters(val, displayUnit));
  const step = displayUnit === "m" ? 0.01 : displayUnit === "cm" ? 0.5 : displayUnit === "in" ? 0.1 : 1;

  const selectKind = (kind: PvComponentKind) => {
    setSpec(makeDefaultPvSpec(kind));
  };

  const applyPipeSize = (nps: string, schedule: PipeScheduleName) => {
    const dims = lookupPipeDimensionsM(nps, schedule);
    const labelBase =
      spec.kind === "pipe_spool" ? `Pipe Spool NPS ${nps} ${schedule}`
      : spec.kind === "weld_flange" ? `WN Flange NPS ${nps} ${spec.flangeClass}`
      : spec.kind === "pipe_elbow_90" ? `90° LR Elbow NPS ${nps}`
      : spec.kind === "concentric_reducer" ? `Reducer ${nps} × ${spec.smallNps}`
      : spec.kind === "nozzle_tee" ? `Nozzle Tee ${nps} × ${spec.smallNps}`
      : spec.name;
    setSpec((s) => ({
      ...s, nps, schedule, innerDiameterM: dims.idM, wallThicknessM: dims.wtM, name: labelBase,
    }));
  };

  const applySmallNps = (smallNps: string, smallSchedule: PipeScheduleName) => {
    const sm = lookupPipeDimensionsM(smallNps, smallSchedule);
    setSpec((s) => ({
      ...s,
      smallNps,
      smallSchedule,
      nozzleOdM: sm.odM,
      nozzleWallM: sm.wtM,
      name: s.kind === "nozzle_tee" ? `Nozzle Tee ${s.nps} × ${smallNps}`
        : s.kind === "concentric_reducer" ? `Reducer ${s.nps} × ${smallNps}`
        : s.name,
    }));
  };

  const usesNpsSelector = spec.kind !== "pressure_vessel" && spec.kind !== "nozzle_on_shell" && spec.kind!=="pipe_shoe"&&spec.kind!=="vessel_skirt";

  return (
    <div role="dialog" aria-modal="true" aria-label="Pressure Vessel and Piping Component Builder"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Pressure Vessel &amp; Piping Component Builder</h2>
            <p className="text-[11px] text-slate-400">
              Create code-sized process vessels, pipe runs, elbows, reducers, flanges, and nozzle tees instead of raw shapes.
            </p>
          </div>
          <button type="button" onClick={onCancel} className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700">
            Close
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-12 overflow-y-auto">
          {/* Left: Component Catalog Cards */}
          <div className="col-span-5 space-y-2 border-r border-slate-800 bg-slate-950/50 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Equipment Type</div>
            {COMPONENT_CATALOG.map((item) => {
              const active = spec.kind === item.kind;
              return (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => selectKind(item.kind)}
                  className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                    active
                      ? "border-sky-500 bg-sky-950/45 text-white ring-1 ring-sky-500/40"
                      : "border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{item.label}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-sky-300">{item.tag}</span>
                  </div>
                  <p className="mt-1 text-[10px] leading-snug text-slate-400">{item.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Right: Engineering Parameters + Live ASME Check */}
          <div className="col-span-7 flex flex-col justify-between gap-3 p-4 text-xs">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">Component Tag / Name</span>
                  <input
                    type="text" value={spec.name}
                    onChange={(e) => setSpec({ ...spec, name: e.target.value })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">ASME / Pipe Material</span>
                  <select
                    value={spec.materialId}
                    onChange={(e) => setSpec({ ...spec, materialId: e.target.value })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                  >
                    {MATERIAL_PRESETS.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </label>
              </div>

              {usesNpsSelector && (
                <div className="grid grid-cols-2 gap-2.5 rounded-md border border-slate-800 bg-slate-950/60 p-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-sky-300">Main Run NPS (B36.10)</span>
                    <select
                      value={spec.nps}
                      onChange={(e) => applyPipeSize(e.target.value, spec.schedule)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {PIPE_SCHEDULE_TABLE.map((r) => (
                        <option key={r.nps} value={r.nps}>NPS {r.nps} (DN{r.dnMm} · OD {r.odMm} mm)</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-sky-300">Wall Schedule</span>
                    <select
                      value={spec.schedule}
                      onChange={(e) => applyPipeSize(spec.nps, e.target.value as PipeScheduleName)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {PIPE_SCHEDULES.map((sch) => (
                        <option key={sch} value={sch}>{sch}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {(spec.kind === "concentric_reducer" || spec.kind === "nozzle_tee") && (
                <div className="grid grid-cols-2 gap-2.5 rounded-md border border-slate-800 bg-slate-950/60 p-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-amber-300">
                      {spec.kind === "concentric_reducer" ? "Small End NPS" : "Branch Nozzle NPS"}
                    </span>
                    <select
                      value={spec.smallNps}
                      onChange={(e) => applySmallNps(e.target.value, spec.smallSchedule)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {PIPE_SCHEDULE_TABLE.map((r) => (
                        <option key={r.nps} value={r.nps}>NPS {r.nps} (OD {r.odMm} mm)</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-amber-300">Branch / Small Schedule</span>
                    <select
                      value={spec.smallSchedule}
                      onChange={(e) => applySmallNps(spec.smallNps, e.target.value as PipeScheduleName)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {PIPE_SCHEDULES.map((sch) => (
                        <option key={sch} value={sch}>{sch}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {spec.kind!=="pipe_shoe"&&<div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Inside Dia ({displayUnit})</span>
                  <input type="number" step={step} value={toLen(spec.innerDiameterM)}
                    onChange={(e) => setSpec({ ...spec, innerDiameterM: fromLen(Number(e.target.value)) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Wall Thick t ({displayUnit})</span>
                  <input type="number" step={step * 0.2} value={toLen(spec.wallThicknessM)}
                    onChange={(e) => setSpec({ ...spec, wallThicknessM: fromLen(Number(e.target.value)) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                </label>
                {(!spec.hostShape||spec.hostShape==="CYLINDER")&&<label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Run / Shell L ({displayUnit})</span>
                  <input type="number" step={step} value={toLen(spec.lengthM)}
                    onChange={(e) => setSpec({ ...spec, lengthM: fromLen(Number(e.target.value)) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                </label>}
              </div>}

              {spec.kind==="vessel_skirt"&&<VesselSkirtFields spec={spec} displayUnit={displayUnit} onChange={setSpec}/>}
              {spec.kind==="pipe_spool"&&<label className="flex flex-col gap-1 text-[11px]">Physical axisymmetric analysis sector
                <select className="rounded bg-slate-950 p-1" value={spec.sectorAngleDeg??360} onChange={e=>setSpec({...spec,sectorAngleDeg:Number(e.target.value)===360?undefined:Number(e.target.value)})}>
                  {[360,30,15,10,5,2].map(v=><option key={v} value={v}>{v===360?"Full cylinder (360°)":v+"° physical sector"}</option>)}
                </select><span>Sector is a real solid cut with two mirror planes; use Tet10 and explicit symmetry supports for axisymmetric loads.</span></label>}
              {spec.kind === "pressure_vessel" && (
                <div className="grid grid-cols-3 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Bottom Head Profile</span>
                    <select value={spec.headType} onChange={(e) => setSpec({ ...spec, headType: e.target.value as PvComponentSpec["headType"] })}
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100">
                      <option value="ellipsoidal_2_1">2:1 Ellipsoidal</option>
                      <option value="hemispherical">Hemispherical</option>
                      <option value="flat">Flat Plate End</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Top Nozzle OD ({displayUnit})</span>
                    <input type="number" step={step} value={toLen(spec.nozzleOdM)}
                      onChange={(e) => setSpec({ ...spec, nozzleOdM: fromLen(Number(e.target.value)) })}
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Nozzle Neck H ({displayUnit})</span>
                    <input type="number" step={step} value={toLen(spec.nozzleHeightM)}
                      onChange={(e) => setSpec({ ...spec, nozzleHeightM: fromLen(Number(e.target.value)) })}
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                  </label>
                </div>
              )}

              {spec.kind==="pipe_shoe"&&<ShoeFields spec={spec} displayUnit={displayUnit} onChange={setSpec}/>}
              {spec.kind === "nozzle_on_shell" && (
                <NozzleOnShellFields spec={spec} displayUnit={displayUnit} onChange={setSpec} />
              )}

              {spec.kind === "weld_flange" && (
                <label className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5">
                  <span className="text-[11px] text-slate-300">ASME B16.5 Pressure Class</span>
                  <select value={spec.flangeClass}
                    onChange={(e) => setSpec({ ...spec, flangeClass: e.target.value as PvComponentSpec["flangeClass"], name: `WN Flange NPS ${spec.nps} ${e.target.value}` })}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-slate-100">
                    <option value="150#">Class 150#</option>
                    <option value="300#">Class 300#</option>
                    <option value="600#">Class 600#</option>
                  </select>
                </label>
              )}

              {spec.kind!=="pipe_shoe"&&<div className="grid grid-cols-3 gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Design Pressure</span>
                    <select aria-label="Design pressure unit" value={pUnit} onChange={(e) => setPUnit(e.target.value as PressureUnit)} className="bg-transparent font-mono text-sky-300">
                      <option value="bar">bar</option>
                      <option value="psi">psi</option>
                      <option value="MPa">MPa</option>
                      <option value="kPa">kPa</option>
                    </select>
                  </div>
                  <input aria-label="Design pressure" type="number" step={pUnit === "MPa" ? 0.5 : 1}
                    value={Number(paToPressure(spec.designPressurePa, pUnit).toFixed(8))}
                    onChange={(e) => setSpec({ ...spec, designPressurePa: Math.max(0, pressureToPa(Number(e.target.value), pUnit)) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Corrosion Allow. ({displayUnit})</span>
                  <input type="number" step={0.5} value={toLen(spec.corrosionAllowanceM)}
                    onChange={(e) => setSpec({ ...spec, corrosionAllowanceM: Math.max(0, displayToMeters(Number(e.target.value), displayUnit)) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Weld Joint Eff. (E)</span>
                  <select value={spec.jointEfficiency} onChange={(e) => setSpec({ ...spec, jointEfficiency: Number(e.target.value) })}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100">
                    <option value={1.0}>1.00 (Full RT)</option>
                    <option value={0.85}>0.85 (Spot RT)</option>
                    <option value={0.70}>0.70 (No RT)</option>
                  </select>
                </label>
              </div>}

              {spec.kind==="nozzle_on_shell"&&<label className="flex flex-col gap-1 text-[10px]">Source and modelling assumptions<textarea aria-label="Source and modelling assumptions" value={spec.sourceBasis??""} onChange={e=>setSpec({...spec,sourceBasis:e.target.value})} className="rounded bg-slate-950 p-1" placeholder="Source dimensions, any missing values and explicit assumptions"/></label>}
              {spec.kind==="vessel_skirt"?<p>Vessel-skirt geometry; thermal secondary-stress benchmark only, not a vessel pressure-code check.</p>:spec.hostShape&&spec.hostShape!=="CYLINDER"?<p className="rounded border border-amber-800 p-2 text-amber-200">Curved shell: cylindrical UG-27 screen is not applicable. Use spherical WRC empirical and separately qualified physical FEA.</p>:<PvCodeSummaryCard spec={spec} material={selectedMat} displayUnit={displayUnit} pressureUnit={pUnit} />}
            </div>

            {geometryError&&<p role="alert" className="text-rose-300">{geometryError}</p>}
            <footer className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
              <button type="button" onClick={onCancel} className="rounded bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700">
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(geometryError)}
                onClick={() => onCreate(spec)}
                className="rounded bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Create 3D Equipment
              </button>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
