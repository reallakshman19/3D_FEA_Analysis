import type { FlangeUiActions } from "@g3d/core-contracts";
import type { LoadCase } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { Group, INPUT, NumberField, PipingLoadFields, SECONDARY } from "./flangeFormParts";
import { currentLoads, loadsOf } from "./flangeLoadCasesModel";
import { PanelSection, StatusBadge } from "./flangePanelParts";
import { percent } from "./flangeCodeComparison";
import { acceptedByRating } from "./flangeDefaults";
import { runAllLoadCases } from "./flangeRunners";
import { pipeWallCounts, pipingText } from "./flangePiping";
import { show, unitName } from "./flangeUnits";

export function LoadCaseForm({ actions, busy }: { actions: FlangeUiActions | null; busy: boolean }) {
  const s = useFlangeStore();
  const { loadCases: cases } = s;
  const change = (id: number, patch: Partial<LoadCase>) => s.setLoadCases(cases.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const add = () => {
    const id = Math.max(0, ...cases.map((c) => c.id)) + 1;
    s.setLoadCases([...cases, { id, name: `Case ${id}`, ...currentLoads(s.catalogForm, s.design) }]);
  };
  return (
    <Group title={`Load cases${cases.length ? ` (${cases.length})` : ""}`} open={cases.length > 0}>
      <p className="text-[10px] text-slate-400">
        Conditions such as start-up, normal operation or upset. Every case is checked for the same joint; the results are under Code check.
      </p>
      {cases.map((c) => (
        <div key={c.id} className="space-y-1 rounded border border-slate-800 p-1.5">
          <div className="flex gap-1">
            <input type="text" aria-label={`Name of load case ${c.id}`} value={c.name} onChange={(e) => change(c.id, { name: e.target.value })} className={INPUT} />
            <button type="button" title="Copy these loads into Loads above, for the report and the 3D view" className={SECONDARY}
              onClick={() => s.patchCatalogForm({ pressureAuto: false, ...loadsOf(c) })}>
              Use
            </button>
            <button type="button" aria-label={`Remove ${c.name}`} onClick={() => s.setLoadCases(cases.filter((x) => x.id !== c.id))} className={SECONDARY}>×</button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Pressure" unit="MPa" step={0.25} value={c.pressureMpa} onChange={(pressureMpa) => change(c.id, { pressureMpa })} />
            <NumberField label="Temperature" unit="°C" step={5} value={c.temperatureC} onChange={(temperatureC) => change(c.id, { temperatureC })} />
          </div>
          {!s.catalogForm.matingBlind && <PipingLoadFields loads={c} note={false} onChange={(patch) => change(c.id, patch)} />}
        </div>
      ))}
      <button type="button" onClick={add} disabled={!s.design} className={`${SECONDARY} w-full`}>Add the loads above as a case</button>
      {cases.length > 0 && (
        <button type="button" disabled={busy || !s.design} onClick={() => actions && void runAllLoadCases(actions)} className={`${SECONDARY} w-full`}>
          Run the 3D analysis for every case
        </button>
      )}
    </Group>
  );
}

export function LoadCaseTable() {
  const s = useFlangeStore();
  const { units } = s;
  if (s.loadCaseChecks.length === 0) return null;
  const all = s.loadCaseChecks.flatMap((c) => [c.status, ...(s.loadCase3d[c.key] ? [s.loadCase3d[c.key].status] : [])]);
  const worst = all.includes("fail") ? "fail" : all.includes("open") ? "open" : "pass";
  const some3d = s.loadCaseChecks.some((c) => s.loadCase3d[c.key]);
  return (
    <PanelSection title="Load cases" aside={<StatusBadge status={worst} />}>
      <table className="w-full text-left text-[11px]">
        <thead className="text-[10px] text-slate-400">
          <tr>
            <th className="font-normal">Case</th>
            <th className="pl-2 text-right font-normal">Rating</th>
            <th className="pl-2 text-right font-normal">4.16</th>
            <th className="pl-2 text-right font-normal">Pipe</th>
            {some3d && <th className="pl-2 text-right font-normal">3D</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {s.loadCaseChecks.map((c) => {
            const run = s.loadCase3d[c.key];
            const { pressureMpa: p, temperatureC: t } = c.loads;
            return (
              <tr key={c.id} className="border-t border-slate-900 align-top">
                <td className="py-1 pr-1">
                  {c.name}
                  <span className="block text-[10px] text-slate-500">
                    {show(p, "MPa", units, 2)}, {show(t, "°C", units, 0)}{pipingText(c.loads, units)}
                    {c.governing && <span className="block">4.16: {c.governing}</span>}
                    {c.slipUse !== null && <span className="block">Shear and torsion: {percent(c.slipUse)} of the gasket friction.</span>}
                    {run && <span className="block">3D: {run.governing}. Rotation {run.rotationDeg.toFixed(2)}°, mesh error {run.meshErrorPct.toFixed(1)}%.</span>}
                  </span>
                </td>
                <td className="py-1 pl-2 text-right font-mono">{percent(c.ratingUse)}</td>
                <td className="py-1 pl-2 text-right font-mono">{percent(c.use)}</td>
                <td className="py-1 pl-2 text-right font-mono">{percent(c.pipeUse)}</td>
                {some3d && <td className="py-1 pl-2 text-right font-mono">{run ? percent(run.use) : "—"}</td>}
                <td className="py-1 pl-1 text-right"><StatusBadge status={run && run.status !== "pass" ? run.status : c.status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-400">
        Shares of each limit used. A standard flange with its database sizes passes when it is within its rating and the pipe wall holds. All cases have the same bolt preload and pipe wall.
      </p>
    </PanelSection>
  );
}

export function PressureLimitsCard() {
  const { pressureLimits: limits, design, units } = useFlangeStore();
  if (!limits || !design) return null;
  const standard = design.entry !== null && !design.changed;
  const rows: [string, number | null, string][] = [
    ...(standard ? [["Rating, less the piping loads", limits.ratingPa, "The flange has no rating at this temperature"] as [string, number | null, string]] : []),
    ["VIII-2 Para. 4.16", limits.rulePa, "Fails without any pressure"],
    ...(pipeWallCounts(design) ? [["Pipe wall at the weld", limits.pipeWallPa, "—"] as [string, number | null, string]] : []),
  ];
  // The rating stands in for the calculation of a standard flange.
  const counted = [standard ? limits.ratingPa : limits.rulePa, ...(pipeWallCounts(design) ? [limits.pipeWallPa] : [])];
  const allowed = counted.some((v) => v === null) ? null : Math.min(...(counted as number[]));
  return (
    <PanelSection title={`Largest allowable pressure at ${show(design.input416.loads.designTemperatureC, "°C", units, 0)}`}
      aside={<span className="font-mono text-slate-100">{allowed === null ? "—" : show(allowed / 1e6, "MPa", units, 2)}</span>}>
      <table className="w-full text-[11px]">
        <tbody>
          {rows.map(([label, pa, none]) => (
            <tr key={label} className="border-t border-slate-900">
              <td className="py-0.5 text-slate-400">{label}</td>
              <td className="py-0.5 text-right font-mono">{pa === null ? <span className="text-amber-300">{none}</span> : show(pa / 1e6, "MPa", units, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-400">
        {standard ? `The lower of the rating and the pipe wall. ${acceptedByRating(design.entry!.standard)}` : `The lower of Para. 4.16 and the pipe wall.${design.changed && design.entry ? " With sizes or bolts changed, the flange has lost the rating of the standard." : ""}`}
        {" "}With the piping loads, corrosion, gasket and bolts set here, in {unitName("MPa", units)}. The gasket limits and the rest of the vessel are not in it.
      </p>
    </PanelSection>
  );
}
