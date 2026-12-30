import type { FlangeContactStudyReport, FlangeUiActions, FlangeViii2416Report } from "@g3d/core-contracts";
import { useMemo, useState } from "react";
import {
  buildCodeComparison,
  buildRuleVersusFea,
  comparisonToCsv,
  percent,
  MESH_ERROR_TARGET_PCT,
  type CheckStatus,
  type ComparisonGroup,
  type ComparisonRow,
} from "./flangeCodeComparison";
import { acceptedByRating, downloadTextFile } from "./flangeDefaults";
import { FlangeReportCard } from "./FlangeReportCard";
import type { FlangeDesign, FlangeUnits } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { LoadCaseTable, PressureLimitsCard } from "./FlangeLoadCases";
import { currentTestGroups } from "./flangePressureTest";
import { show, showNumber, unitName } from "./flangeUnits";
import { EmptyNotice, PanelSection, StaleNotice, StatusBadge } from "./flangePanelParts";

export interface FlangeCodePanelProps {
  actions: FlangeUiActions | null;
  design: FlangeDesign;
  report: FlangeViii2416Report;
  contact: FlangeContactStudyReport | null;
  contactStale: boolean;
}

const number = (value: number | null, unit: ComparisonRow["unit"], units: FlangeUnits): string =>
  showNumber(value, unit, units, unit === "mm²" || unit === "kN" ? 0 : unit === "deg" ? 3 : unit === "MPa" ? 1 : 2);

const worst = (group: ComparisonGroup): CheckStatus =>
  group.rows.some((r) => r.status === "fail") ? "fail" : group.rows.some((r) => r.status === "open") ? "open" : "pass";

function GroupTable({ group }: { group: ComparisonGroup }) {
  const units = useFlangeStore((s) => s.units);
  return (
    <PanelSection title={group.title} aside={<StatusBadge status={worst(group)} />}>
      {group.note && <p className="text-[10px] text-amber-200">{group.note}</p>}
      <table className="w-full text-left text-[11px]">
        <thead className="text-[10px] text-slate-400">
          <tr>
            <th className="font-normal">Check</th>
            <th className="text-right font-normal">Calculated</th>
            <th className="text-right font-normal">Limit</th>
            <th className="text-right font-normal">Used</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {group.rows.map((r) => (
            <tr key={r.label} className="border-t border-slate-900 align-top">
              <td className="py-1 pr-1">
                {r.label}
                <span className="block text-[10px] text-slate-500">{r.basis}</span>
              </td>
              <td className="whitespace-nowrap py-1 text-right font-mono">{number(r.calculated, r.unit, units)} {unitName(r.unit, units)}</td>
              <td className="whitespace-nowrap py-1 pl-1 text-right font-mono text-slate-300">
                {r.limitKind === "min" ? "≥ " : ""}{number(r.limit, r.unit, units)}
              </td>
              <td className="py-1 pl-1 text-right font-mono">{percent(r.utilization)}</td>
              <td className="py-1 pl-1 text-right"><StatusBadge status={r.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </PanelSection>
  );
}

export function FlangeCodePanel({ actions, design, report, contact, contactStale }: FlangeCodePanelProps) {
  const units = useFlangeStore((s) => s.units);
  const [condition, setCondition] = useState<"operating" | "seating">("operating");
  // Results of other inputs are not compared with the limits of these.
  const fea = contactStale ? null : contact;
  const { pressureTest, pressureTest3d, pressureTestError } = useFlangeStore();
  const main = useMemo(() => buildCodeComparison(design, report, fea, units), [design, report, fea, units]);
  const testGroups = useMemo(() => currentTestGroups(pressureTest, pressureTest3d, units), [pressureTest, pressureTest3d, units]);
  const groups = [...main, ...testGroups];
  const versus = fea ? buildRuleVersusFea(report, fea, condition) : [];
  const ratingGroup = groups.find((g) => g.id === "rating");
  const gasketGroup = groups.find((g) => g.id === "gasket");
  const wallGroup = groups.find((g) => g.id === "pipeWall");
  const rating = ratingGroup ? worst(ratingGroup) : null;
  const meshErrorPct = fea
    ? Math.max(fea.step1BoltSeating.zzErrorAudit.globalEnergyErrorPercent, fea.step2Operating.zzErrorAudit.globalEnergyErrorPercent)
    : 0;
  const ruleVerdict: CheckStatus =
    report.overallVerdict.status === "indeterminate" ? "open" : report.overallVerdict.status;
  const governing = groups
    .filter((g) => g.id === "operating" || g.id === "seating")
    .flatMap((g) => g.rows.map((r) => ({ ...r, group: g.id })))
    .reduce<(ComparisonRow & { group: string }) | null>((a, b) => ((b.utilization ?? 0) > (a?.utilization ?? 0) ? b : a), null);

  return (
    <div className="space-y-3">
      <PanelSection title={`${design.label}, ${design.flangeMaterial.label}`}>
        <table className="w-full text-[11px]">
          <tbody>
            {rating && <tr><td className="py-0.5">Pressure-temperature rating</td><td className="text-right"><StatusBadge status={rating} /></td></tr>}
            <tr>
              <td className="py-0.5">
                VIII-2 Para. 4.16
                {governing && governing.utilization !== null && (
                  <span className="block text-[10px] text-slate-400">
                    Governed by {governing.label}, {governing.group === "seating" ? "gasket seating" : "operating"}: {percent(governing.utilization)}
                  </span>
                )}
              </td>
              <td className="text-right align-top"><StatusBadge status={ruleVerdict} /></td>
            </tr>
            {wallGroup && <tr><td className="py-0.5">Pipe wall at the weld</td><td className="text-right"><StatusBadge status={worst(wallGroup)} /></td></tr>}
            <tr>
              <td className="py-0.5">
                3D FEA against Part 5 limits
                {meshErrorPct > MESH_ERROR_TARGET_PCT && (
                  <span className="block text-[10px] text-amber-200">
                    Mesh error {meshErrorPct.toFixed(1)}%, above the {MESH_ERROR_TARGET_PCT}% target. Treat as a first estimate.
                  </span>
                )}
              </td>
              <td className="text-right">
                {fea
                  ? <StatusBadge status={main.filter((g) => g.id.startsWith("fea")).map(worst).reduce((a, b) => (a === "fail" || b === "fail" ? "fail" : a === "open" || b === "open" ? "open" : "pass"))} />
                  : <span className="text-[10px] text-slate-400">not run</span>}
              </td>
            </tr>
            {(testGroups.length > 0 || pressureTestError) && (
              <tr>
                <td className="py-0.5">
                  Pressure test
                  <span className="block text-[10px] text-slate-400">
                    {pressureTest ? `At ${show(pressureTest.pressurePa / 1e6, "MPa", units, 2)}${testGroups.length > 1 ? ", with its 3D analysis" : ", without a 3D analysis"}` : "Inputs are missing"}
                  </span>
                </td>
                <td className="text-right align-top"><StatusBadge status={pressureTest ? worst({ ...testGroups[0], rows: testGroups.flatMap((g) => g.rows) }) : "open"} /></td>
              </tr>
            )}
            {gasketGroup && (
              <tr>
                <td className="py-0.5">Gasket tightness and crushing (not a code rule)</td>
                <td className="text-right"><StatusBadge status={worst(gasketGroup)} /></td>
              </tr>
            )}
          </tbody>
        </table>
        {ruleVerdict === "fail" && rating === "pass" && (
          <p className="text-[10px] text-slate-400">
            {design.entry && acceptedByRating(design.entry.standard)} External loads and changed dimensions still need the calculation.
          </p>
        )}
        <button type="button" onClick={() => downloadTextFile(`${design.fileName}_code_check.csv`, comparisonToCsv(groups, units))}
          className="w-full rounded border border-slate-700 bg-slate-800 py-1 text-[11px] hover:bg-slate-700">
          Save comparison as CSV
        </button>
      </PanelSection>

      <PressureLimitsCard />
      <LoadCaseTable />

      <FlangeReportCard actions={actions} has3dResults={fea !== null} />

      {report.overallVerdict.status === "indeterminate" && (
        <PanelSection title="Missing for the 4.16 check">
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-200">
            {report.overallVerdict.missing_or_blocking_inputs.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </PanelSection>
      )}

      {contact && contactStale && <StaleNotice what="analysis, so the 3D results are left out of the comparison" />}

      {versus.length > 0 && (
        <PanelSection
          title="Code formula against 3D FEA"
          aside={
            <select aria-label="Condition compared" value={condition} onChange={(e) => setCondition(e.target.value as typeof condition)}
              className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[10px]">
              <option value="operating">Operating</option>
              <option value="seating">Gasket seating</option>
            </select>
          }
        >
          <table className="w-full text-left text-[11px]">
            <thead className="text-[10px] text-slate-400">
              <tr>
                <th /><th className="text-right font-normal">4.16</th><th className="text-right font-normal">3D FEA</th>
                <th className="text-right font-normal">Ratio</th><th className="text-right font-normal">Limit</th>
              </tr>
            </thead>
            <tbody>
              {versus.map((r) => (
                <tr key={r.label} className="border-t border-slate-900">
                  <td className="py-0.5">{r.label}, {unitName(r.unit, units)}</td>
                  <td className="py-0.5 text-right font-mono">{number(r.rule, r.unit, units)}</td>
                  <td className="py-0.5 text-right font-mono">{number(r.fea, r.unit, units)}</td>
                  <td className="py-0.5 text-right font-mono">{r.rule > 0 ? (r.fea / r.rule).toFixed(2) : "—"}</td>
                  <td className="py-0.5 text-right font-mono text-slate-300">{number(r.limit, r.unit, units)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[10px] text-slate-400">
            4.16 uses the design bolt load. The 3D model uses the bolt preload you set, so its stresses and rotation follow that load. The limits apply to the 4.16 column.
          </p>
        </PanelSection>
      )}

      {groups.map((g) => <GroupTable key={g.id} group={g} />)}
      {!contact && <EmptyNotice>Run the 3D analysis to add its stresses, rotation and gasket load to this comparison.</EmptyNotice>}
      <p className="text-[10px] text-slate-500">
        Stresses in the 3D rows are linearized von Mises values. All stress lines cross a structural discontinuity, so bending is judged with the secondary stresses.
        Allowables: {design.flangeMaterial.operating.sourceCitation}. Not checked against a controlled ASME copy.
      </p>
    </div>
  );
}
