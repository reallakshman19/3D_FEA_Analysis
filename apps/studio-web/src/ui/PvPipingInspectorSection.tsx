import {VesselSkirtFields} from "./VesselSkirtFields";
import {ShoeMismatchNotice} from "./ShoeMismatchNotice";
import type { DisplayUnit, Generic3dDocument, MaterialSpec, SolidNode } from "@g3d/core-contracts";
import { lazy, Suspense, useState } from "react";
import { NozzleOnShellFields } from "./NozzleOnShellFields";
import { PvCodeSummaryCard } from "./PvCodeSummaryCard";
import { readPvSpecFromNode, type PvComponentSpec } from "./pvPipingBuilder";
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

const ShoeFields=lazy(()=>import("./ShoeFields").then(m=>({default:m.ShoeFields})));

export interface PvPipingInspectorSectionProps {
  doc: Generic3dDocument;
  node: SolidNode;
  material: MaterialSpec | undefined;
  displayUnit: DisplayUnit;
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
}

export function PvPipingInspectorSection({
  doc, node, material, displayUnit, onRebuildPvSpec,
}: PvPipingInspectorSectionProps) {
  const spec = readPvSpecFromNode(node);
  const [pUnit, setPUnit] = useState<PressureUnit>("bar");
  if (!spec) return null;

  const toLen = (m: number) => Number(metersToDisplay(m, displayUnit).toFixed(2));
  const fromLen = (v: number) => Math.max(0.001, displayToMeters(v, displayUnit));
  const step = displayUnit === "m" ? 0.01 : displayUnit === "cm" ? 0.5 : displayUnit === "in" ? 0.1 : 1;
  const commit = (next: PvComponentSpec) => onRebuildPvSpec(node, next);

  const changeMainPipe = (nps: string, schedule: PipeScheduleName) => {
    const dims = lookupPipeDimensionsM(nps, schedule);
    commit({ ...spec, nps, schedule, innerDiameterM: dims.idM, wallThicknessM: dims.wtM });
  };

  return (
    <section className="space-y-2.5 rounded-md border border-sky-900/60 bg-sky-950/15 p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
          PV &amp; Piping Input
        </span>
        <span className="rounded bg-sky-900/50 px-1.5 py-0.5 font-mono text-[9px] uppercase text-sky-200">
          {spec.kind.replace(/_/g, " ")}
        </span>
      </div>

      {spec.kind !== "pressure_vessel" && spec.kind !== "closed_vessel" && spec.kind !== "nozzle_on_shell" && spec.kind!=="pipe_shoe"&&spec.kind!=="vessel_skirt" && (
        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span className="text-slate-400">Nominal Pipe (NPS)</span>
            <select
              value={spec.nps}
              onChange={(e) => changeMainPipe(e.target.value, spec.schedule)}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100"
            >
              {PIPE_SCHEDULE_TABLE.map((r) => (
                <option key={r.nps} value={r.nps}>NPS {r.nps}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span className="text-slate-400">Schedule</span>
            <select
              value={spec.schedule}
              onChange={(e) => changeMainPipe(spec.nps, e.target.value as PipeScheduleName)}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100"
            >
              {PIPE_SCHEDULES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>
      )}

      {spec.kind!=="pipe_shoe"&&spec.kind!=="closed_vessel"&&<div className="grid grid-cols-3 gap-1.5 text-[10px]">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">ID ({displayUnit})</span>
          <input type="number" step={step} value={toLen(spec.innerDiameterM)}
            onChange={(e) => Number(e.target.value) > 0 && commit({ ...spec, innerDiameterM: fromLen(Number(e.target.value)) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Wall ({displayUnit})</span>
          <input type="number" step={step * 0.2} value={toLen(spec.wallThicknessM)}
            onChange={(e) => Number(e.target.value) > 0 && commit({ ...spec, wallThicknessM: fromLen(Number(e.target.value)) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Length ({displayUnit})</span>
          <input type="number" step={step} value={toLen(spec.lengthM)}
            onChange={(e) => Number(e.target.value) > 0 && commit({ ...spec, lengthM: fromLen(Number(e.target.value)) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
      </div>}

      {spec.kind === "pressure_vessel" && (
        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-400">Head Type</span>
            <select value={spec.headType}
              onChange={(e) => commit({ ...spec, headType: e.target.value as PvComponentSpec["headType"] })}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100">
              <option value="ellipsoidal_2_1">2:1 Ellipsoidal</option>
              <option value="hemispherical">Hemispherical</option>
              <option value="flat">Flat Plate End</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-400">Nozzle OD ({displayUnit})</span>
            <input type="number" step={step} value={toLen(spec.nozzleOdM)}
              onChange={(e) => Number(e.target.value) > 0 && commit({ ...spec, nozzleOdM: fromLen(Number(e.target.value)) })}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
          </label>
        </div>
      )}

      {spec.kind==="vessel_skirt"&&<VesselSkirtFields spec={spec} displayUnit={displayUnit} onChange={commit}/>}
      {spec.kind==="pipe_shoe"&&<ShoeMismatchNotice doc={doc} node={node} onRebuild={()=>commit(spec)}/>}
      {spec.kind==="pipe_shoe"&&<Suspense fallback={<p>Loading shoe form…</p>}><ShoeFields key={node.id} spec={spec} displayUnit={displayUnit} onChange={commit}/></Suspense>}
      {spec.kind === "nozzle_on_shell" && (
        <NozzleOnShellFields spec={spec} displayUnit={displayUnit} onChange={commit} />
      )}

      {spec.kind!=="pipe_shoe"&&spec.kind!=="closed_vessel"&&<div className="grid grid-cols-3 gap-1.5 text-[10px]">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>P<sub>des</sub></span>
            <select value={pUnit} onChange={(e) => setPUnit(e.target.value as PressureUnit)} className="bg-transparent font-mono text-sky-300">
              <option value="bar">bar</option>
              <option value="psi">psi</option>
              <option value="MPa">MPa</option>
              <option value="kPa">kPa</option>
            </select>
          </div>
          <input type="number" step={pUnit === "MPa" ? 0.5 : 1}
            value={Number(paToPressure(spec.designPressurePa, pUnit).toFixed(2))}
            onChange={(e) => commit({ ...spec, designPressurePa: Math.max(0, pressureToPa(Number(e.target.value), pUnit)) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </div>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">CA ({displayUnit})</span>
          <input type="number" step={0.5} value={toLen(spec.corrosionAllowanceM)}
            onChange={(e) => commit({ ...spec, corrosionAllowanceM: Math.max(0, displayToMeters(Number(e.target.value), displayUnit)) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Joint E</span>
          <select value={spec.jointEfficiency}
            onChange={(e) => commit({ ...spec, jointEfficiency: Number(e.target.value) })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100">
            <option value={1.0}>1.00</option>
            <option value={0.85}>0.85</option>
            <option value={0.70}>0.70</option>
          </select>
        </label>
      </div>}

      {spec.kind==="vessel_skirt"?<p>Thermal junction geometry; no pressure-code acceptance implied.</p>:<PvCodeSummaryCard spec={spec} material={material} displayUnit={displayUnit} pressureUnit={pUnit} />}
    </section>
  );
}
