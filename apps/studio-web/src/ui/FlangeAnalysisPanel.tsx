import type { FlangeContactStepResult, FlangeContactStudyReport } from "@g3d/core-contracts";
import { solutionQualityRows, sclLabel } from "./flangeCodeComparison";
import { formatMpa } from "./flangeDefaults";
import { PanelSection, QualityTable, StepSwitch, ValueList } from "./flangePanelParts";

export interface FlangeAnalysisPanelProps {
  report: FlangeContactStudyReport;
  step: 1 | 2;
  onChangeStep: (step: 1 | 2) => void;
}

const kn = (n: number) => `${(n / 1e3).toFixed(1)} kN`;

function StressLineTable({ step }: { step: FlangeContactStepResult }) {
  const mpa = (v: number) => (v / 1e6).toFixed(1);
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

export function FlangeAnalysisPanel({ report, step, onChangeStep }: FlangeAnalysisPanelProps) {
  const [bolt, op] = [report.step1BoltSeating, report.step2Operating];
  const active = step === 1 ? bolt : op;
  const full = (n: number) => n / report.sectorFraction;
  const both: [string, (s: FlangeContactStepResult) => string][] = [
    ["Highest von Mises", (s) => formatMpa(s.maxVonMisesPa, 1)],
    ["Largest movement", (s) => `${(s.maxDisplacementM * 1e3).toFixed(3)} mm`],
    ["Flange rotation", (s) => `${s.flangeRotationDeg.toFixed(4)}°`],
    ["Total bolt load", (s) => kn(s.full360BoltLoadN)],
    ["Average bolt stress", (s) => formatMpa(s.averageBoltStressPa, 1)],
    ["Load on the gasket", (s) => kn(full(s.gasket.totalGasketReactionN))],
    ["Gasket pressure, lowest", (s) => formatMpa(s.gasket.minContactPressurePa, 1)],
    ["Gasket pressure, mean", (s) => formatMpa(s.gasket.meanContactPressurePa, 1)],
    ["Gasket pressure, highest", (s) => formatMpa(s.gasket.maxContactPressurePa, 1)],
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
      <PanelSection title="Stress along the check lines, MPa">
        <StressLineTable step={active} />
      </PanelSection>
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
