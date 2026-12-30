import type { FlangeContactStepResult, FlangeContactStudyReport } from "@g3d/core-contracts";
import type { MeshCheckResult } from "../state/flangeTypes";
import { MESH_ERROR_TARGET_PCT, solutionQualityRows, sclLabel } from "./flangeCodeComparison";
import { useFlangeStore } from "../state/useFlangeStore";
import { showForce, showLength, showNumber, showStress, unitName } from "./flangeUnits";
import { PanelSection, QualityTable, StepSwitch, ValueList } from "./flangePanelParts";

export interface FlangeAnalysisPanelProps {
  report: FlangeContactStudyReport;
  step: 1 | 2;
  onChangeStep: (step: 1 | 2) => void;
  meshCheck?: MeshCheckResult | null;
  sharpHubCorner?: boolean;
}

function StressLineTable({ step }: { step: FlangeContactStepResult }) {
  const units = useFlangeStore((s) => s.units);
  const mpa = (v: number) => showNumber(v / 1e6, "MPa", units);
  return (
    <table className="w-full text-left text-[11px]">
      <thead className="text-[10px] text-slate-400">
        <tr>
          <th className="font-normal">Location</th>
          <th className="text-right font-normal">Membrane</th>
          <th className="text-right font-normal">+ bending</th>
          <th className="text-right font-normal">Peak</th>
        </tr>
      </thead>
      <tbody>
        {step.part5SclResults.map((r) => (
          <tr key={r.sclId} className="border-t border-slate-900">
            <td className="py-0.5">{sclLabel(r.sclId)}</td>
            <td className="py-0.5 text-right font-mono">{mpa(r.membraneVonMisesPa)}</td>
            <td className="py-0.5 text-right font-mono">{mpa(Math.max(r.membranePlusBendingStartPa, r.membranePlusBendingEndPa))}</td>
            <td className="py-0.5 text-right font-mono">{mpa(Math.max(r.peakStartPa, r.peakEndPa))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MeshCheck({ check, sharpHubCorner }: { check: MeshCheckResult; sharpHubCorner: boolean }) {
  const units = useFlangeStore((s) => s.units);
  const mpa = (v: number) => showNumber(v / 1e6, "MPa", units);
  const rows = check.lines.map((l) => ({ ...l, changePct: 100 * l.change }));
  const worst = rows.reduce((m, r) => Math.max(m, Math.abs(r.changePct)), 0);
  const corner = rows.find((r) => r.sclId === "SCL_RING_AT_HUB_OD");
  return (
    <PanelSection title={`Mesh check, operating, membrane + bending, ${unitName("MPa", units)}`}>
      <table className="w-full text-left text-[11px]">
        <thead className="text-[10px] text-slate-400">
          <tr>
            <th className="font-normal">Location</th>
            <th className="text-right font-normal">This mesh</th>
            <th className="text-right font-normal">{check.second === "finer" ? "Finer" : "Coarser"}</th>
            <th className="text-right font-normal">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.sclId} className="border-t border-slate-900">
              <td className="py-0.5">{sclLabel(r.sclId)}</td>
              <td className="py-0.5 text-right font-mono">{mpa(r.runPa)}</td>
              <td className="py-0.5 text-right font-mono">{mpa(r.secondPa)}</td>
              <td className={`py-0.5 text-right font-mono ${Math.abs(r.changePct) <= MESH_ERROR_TARGET_PCT ? "text-emerald-300" : "text-amber-300"}`}>
                {r.changePct >= 0 ? "+" : ""}{r.changePct.toFixed(1)} %
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ValueList rows={[
        ["Equations", check.equations.map((n) => n.toLocaleString()).join(" → ")],
        ["Mesh error (ZZ energy)", check.meshErrorPct.map((p) => `${p.toFixed(1)} %`).join(" → ")],
      ]} />
      <p className="text-[11px] text-slate-300">
        {worst <= MESH_ERROR_TARGET_PCT
          ? `No stress changes by more than ${MESH_ERROR_TARGET_PCT} % from the coarser to the finer mesh, so this mesh is fine enough for these lines.`
          : `The largest change is ${worst.toFixed(0)} % from the coarser to the finer mesh. Use smaller elements before relying on the lines marked in amber.`}
        {` The second mesh is ${check.second} ${check.where}.`}
      </p>
      {sharpHubCorner && corner && Math.abs(corner.changePct) > MESH_ERROR_TARGET_PCT && (
        <p className="text-[11px] text-amber-300">
          The hub corner is sharp in this model, so its stress keeps rising as the elements shrink. Model the hub fillet to get a value that settles.
        </p>
      )}
    </PanelSection>
  );
}

export function FlangeAnalysisPanel({ report, step, onChangeStep, meshCheck, sharpHubCorner = false }: FlangeAnalysisPanelProps) {
  const units = useFlangeStore((s) => s.units);
  const kn = (n: number) => showForce(n, units);
  const [bolt, op] = [report.step1BoltSeating, report.step2Operating];
  const active = step === 1 ? bolt : op;
  const full = (n: number) => n / report.sectorFraction;
  const both: [string, (s: FlangeContactStepResult) => string][] = [
    [bolt.blindCover ? "Highest von Mises, flange" : "Highest von Mises", (s) => showStress(s.maxVonMisesPa, units)],
    ...(bolt.blindCover ? [
      ["Highest von Mises, cover", (s) => showStress(s.blindCover?.maxVonMisesPa, units)],
      ["Cover bends out at its middle", (s) => (s.blindCover ? showLength(s.blindCover.centerDeflectionM, units, 3) : "—")],
      ["Cover rotation at the rim", (s) => (s.blindCover ? `${s.blindCover.rimRotationDeg.toFixed(4)}°` : "—")],
    ] as [string, (s: FlangeContactStepResult) => string][] : []),
    ["Largest movement", (s) => showLength(s.maxDisplacementM, units, 3)],
    ["Flange rotation", (s) => `${s.flangeRotationDeg.toFixed(4)}°`],
    ["Total bolt load", (s) => kn(s.full360BoltLoadN)],
    ["Average bolt stress", (s) => showStress(s.averageBoltStressPa, units)],
    ["Load on the gasket", (s) => kn(full(s.gasket.totalGasketReactionN))],
    ["Gasket pressure, lowest", (s) => showStress(s.gasket.minContactPressurePa, units)],
    ["Gasket pressure, mean", (s) => showStress(s.gasket.meanContactPressurePa, units)],
    ["Gasket pressure, highest", (s) => showStress(s.gasket.maxContactPressurePa, units)],
    ["Gasket area lifted off", (s) => `${(s.gasket.liftedAreaFraction * 100).toFixed(1)} %`],
  ];
  return (
    <div className="space-y-3">
      <PanelSection title="Results by load step">
        <table className="w-full text-left text-[11px]">
          <thead className="text-[10px] text-slate-400">
            <tr><th /><th className="text-right font-normal">Bolt-up</th><th className="text-right font-normal">Operating</th></tr>
          </thead>
          <tbody>
            {both.map(([label, value]) => (
              <tr key={label} className="border-t border-slate-900">
                <td className="py-0.5 text-slate-400">{label}</td>
                <td className="py-0.5 text-right font-mono">{value(bolt)}</td>
                <td className="py-0.5 text-right font-mono">{value(op)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PanelSection>
      <PanelSection title="Load step in the 3D view and below">
        <StepSwitch step={step} onChange={onChangeStep} />
      </PanelSection>
      <PanelSection title={`Stress along the check lines, ${unitName("MPa", units)}`}>
        <StressLineTable step={active} />
      </PanelSection>
      {meshCheck && <MeshCheck check={meshCheck} sharpHubCorner={sharpHubCorner} />}
      <PanelSection title="Solution quality">
        <QualityTable rows={solutionQualityRows(active)} />
        <ValueList rows={[["Equations", report.dofCount.toLocaleString()]]} />
      </PanelSection>
      {report.advisories.length > 0 && (
        <PanelSection title="Notes from the solver">
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
            {report.advisories.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </PanelSection>
      )}
    </div>
  );
}
