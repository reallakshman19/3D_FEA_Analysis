import type { FlangeUiActions } from "@g3d/core-contracts";
import { useEffect, useState } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import { FlangeAnalysisPanel } from "./FlangeAnalysisPanel";
import { FlangeCodePanel } from "./FlangeCodePanel";
import { FlangeMeshPanel } from "./FlangeMeshPanel";
import { FlangeSizingPanel } from "./FlangeSizingPanel";
import { showForce, showStress } from "./flangeUnits";
import { meshConfigOf, solveKey } from "./flangeDesign";
import { EmptyNotice, PanelSection, StaleNotice, StepSwitch, ValueList } from "./flangePanelParts";

export interface FlangeRightPanelProps {
  loadFlangeActions: () => Promise<FlangeUiActions>;
}

const TABS = [["code", "Code check"], ["mesh", "Mesh"], ["analysis", "Analysis"]] as const;
type Tab = (typeof TABS)[number][0];

function StaReceipt({ actions }: { actions: FlangeUiActions | null }) {
  const s = useFlangeStore();
  const [text, setText] = useState("");
  return (
    <details className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
      <summary className="cursor-pointer font-semibold text-slate-300">CalculiX collapse check (.sta)</summary>
      <div className="space-y-1.5 pt-2">
        <textarea aria-label="CalculiX sta text" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Run the exported deck in CalculiX and paste the .sta file here"
          className="w-full rounded border border-slate-700 bg-slate-950 p-1.5 font-mono text-[10px]" />
        <button type="button" disabled={!actions || text.trim() === ""}
          onClick={() => actions && void actions.parseCalculixSta(text, 1.5).then((r) => s.setStaReceipt(r))}
          className="w-full rounded border border-slate-700 bg-slate-800 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40">
          Check load factor (needs 1.5)
        </button>
        {s.staReceipt && (
          <div className="font-mono text-[10px] text-slate-300">
            {s.staReceipt.status}: load factor {s.staReceipt.achievedLoadFactor.toFixed(3)} of {s.staReceipt.requiredLoadFactor}
          </div>
        )}
      </div>
    </details>
  );
}

function CatalogResults({ actions, switchStep }: { actions: FlangeUiActions | null; switchStep: (step: 1 | 2) => void }) {
  const s = useFlangeStore();
  const [tab, setTab] = useState<Tab>("code");
  // Show the result that has just been produced.
  useEffect(() => {
    if (s.contactReport) setTab("analysis");
  }, [s.contactReport, s.meshCheck]);
  useEffect(() => {
    if (s.mesh && !useFlangeStore.getState().contactReport) setTab("mesh");
  }, [s.mesh]);
  const stale = s.contactReport !== null && (!s.design || s.solveKey !== solveKey(s.design));

  return (
    <>
      <div role="tablist" className="grid grid-cols-3 gap-1 rounded border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`rounded py-1 font-medium ${tab === id ? "bg-violet-600 text-white" : "text-slate-400 hover:text-slate-200"}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === "code" && (s.design && s.viii2Report
        ? <FlangeCodePanel actions={actions} design={s.design} report={s.viii2Report} contact={s.contactReport} contactStale={stale} />
        : <EmptyNotice>The check runs as soon as a flange is chosen on the left.</EmptyNotice>)}
      {tab === "mesh" && <FlangeMeshPanel />}
      {tab === "analysis" && (s.contactReport
        ? (
          <>
            {stale && <StaleNotice what="analysis" />}
            <FlangeAnalysisPanel report={s.contactReport} step={s.activeSteps.catalog} onChangeStep={switchStep}
              meshCheck={s.meshCheck?.key === s.solveKey ? s.meshCheck : null}
              sharpHubCorner={s.design?.spec.flangeType === "weldNeck" && !!s.meshKey && !meshConfigOf(s.meshKey).localRefinement?.meshHubFillet} />
          </>
        )
        : <EmptyNotice>No analysis yet. Press Run 3D analysis on the left.</EmptyNotice>)}
    </>
  );
}

function SpecialResults({ switchStep }: { switchStep: (step: 1 | 2) => void }) {
  const s = useFlangeStore();
  if (!s.specialReport) return <EmptyNotice>Solve a special assembly on the left to see its results.</EmptyNotice>;
  const active = s.activeSteps.special === 1 ? s.specialReport.step1BoltSeating : s.specialReport.step2Operating;
  // The solver reports contact reactions for the meshed sector; bolt loads are for the full flange.
  const sector = s.specialMeshA?.beamToSolidCoupling.sectorFraction ?? 1;
  return (
    <>
      <StepSwitch step={s.activeSteps.special} onChange={switchStep} />
      <PanelSection title="Special assembly">
        <ValueList rows={[
          ["Body A von Mises", showStress(active.bodyAMaxVonMisesPa, s.units, 2)],
          ["Body B von Mises", showStress(active.bodyBMaxVonMisesPa, s.units, 2)],
          ["Body A rotation", `${active.bodyARotationDeg.toFixed(4)}°`],
          ["Total bolt load", showForce(active.full360BoltLoadN, s.units)],
          ["Bolt load change in service", showForce(s.specialReport.boltLoadDeltaN, s.units)],
          ["Gasket pressure, mean", showStress(active.gasket.meanContactPressurePa, s.units, 2)],
          ["Outer contact area closed", `${(active.outerMmc.contactAreaFraction * 100).toFixed(1)} %`],
          ["Outer contact load", showForce(active.outerMmc.totalMmcReactionN / sector, s.units)],
          ["Contact converged", active.converged ? "yes" : "no"],
        ]} />
      </PanelSection>
      <EmptyNotice>Para. 4.16 does not cover these flanges. Judge them with the exported CalculiX Part 5 deck.</EmptyNotice>
    </>
  );
}

/** Results of the kernel tests in `flange_benchmarks.rs`, which take too long to run here. */
const OTHER_BENCHMARKS: [flange: string, quantity: string, difference: string][] = [
  ["ORNL C-1, measured", "Rotation from the bolts", "+10%"],
  ["ORNL C-1, measured", "Rotation from pressure", "+48%"],
  ["ORNL C-2, measured", "Rotation from the bolts", "−7%"],
  ["ORNL C-2, measured", "Rotation from pressure", "+27%"],
  ["60 in. Class 300, separate CalculiX model", "Bolt load under pressure", "+0.2%"],
  ["60 in. Class 300, separate CalculiX model", "Rotation", "within 8%"],
];

function OtherBenchmarks() {
  return (
    <PanelSection title="Other flanges the 3D model was compared with">
      <table className="w-full text-[11px]">
        <tbody>
          {OTHER_BENCHMARKS.map(([flange, quantity, difference]) => (
            <tr key={flange + quantity} className="border-t border-slate-900">
              <td className="py-0.5 pr-1">{flange}</td>
              <td className="py-0.5 pr-1 text-slate-400">{quantity}</td>
              <td className="py-0.5 text-right font-mono">{difference}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-400">
        Measurements from ORNL/Sub-2913-3, read off its figures. Its soft iron gasket yielded in the test, which the model does not show; that may explain part of the
        difference under pressure. The 60 in. flange is from ORNL-5035.
      </p>
    </PanelSection>
  );
}

function LafeaResults({ switchStep }: { switchStep: (step: 1 | 2) => void }) {
  const s = useFlangeStore();
  const bench = s.lafeaBenchmark;
  if (!bench) return <EmptyNotice>Run the benchmark on the left to compare with LAFEA-Empirical-WRC.</EmptyNotice>;
  return (
    <>
      <PanelSection title={`LAFEA-Empirical-WRC, ${bench.flangeLabel}`}>
        <table className="w-full text-left font-mono text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1 pr-1">Metric</th>
              <th className="py-1 pr-1">3D</th>
              <th className="py-1 pr-1" title="Published CalculiX value">CalculiX</th>
              <th className="py-1 pr-1" title="3D against the published CalculiX value">Diff</th>
              <th className="py-1 pr-1" title="Published LAFEA value">App</th>
              <th className="py-1">4.16</th>
            </tr>
          </thead>
          <tbody>
            {bench.rows.map((row) => (
              <tr key={`${row.loadStep}-${row.metricLabel}`} className="border-b border-slate-900">
                <td className="py-0.5 pr-1">
                  <span className="text-slate-400">{row.loadStep === "BOLT_UP" ? "B" : "Op"}: </span>
                  {row.metricLabel.split(" (")[0]}
                </td>
                <td className="py-0.5 pr-1 text-emerald-300">{row.rustWasm3dValue.toFixed(3)}</td>
                <td className="py-0.5 pr-1">{row.lafeaCalculixValue.toFixed(3)}</td>
                <td className="py-0.5 pr-1">{row.pctDiffVsCalculix.toFixed(1)}%</td>
                <td className="py-0.5 pr-1">{row.lafeaAppValue.toFixed(3)}</td>
                <td className="py-0.5 text-sky-300">{row.asmeViii2416Value !== null ? row.asmeViii2416Value.toFixed(2) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {bench.modelingNotes.map((note) => <p key={note} className="text-[10px] text-slate-400">{note}</p>)}
      </PanelSection>
      <OtherBenchmarks />
      <FlangeAnalysisPanel report={bench.contactReport} step={s.activeSteps.lafea} onChangeStep={switchStep} />
    </>
  );
}

export function FlangeRightPanel({ loadFlangeActions }: FlangeRightPanelProps) {
  const s = useFlangeStore();
  const [actions, setActions] = useState<FlangeUiActions | null>(null);

  useEffect(() => {
    let alive = true;
    void loadFlangeActions().then((a) => {
      if (alive) setActions(a);
    });
    return () => {
      alive = false;
    };
  }, [loadFlangeActions]);

  const switchStep = (step: 1 | 2) => {
    if (!actions) return;
    if (s.subMode === "special") {
      if (!s.specialReport || !s.specialMeshA) return;
      const result = step === 1 ? s.specialReport.step1BoltSeating : s.specialReport.step2Operating;
      s.setActiveStep(step, actions.buildSpecialViewportArtifacts(s.specialMeshA, s.specialMeshB, result, 221e6));
      return;
    }
    const mesh = s.subMode === "lafea" ? s.lafeaBenchmark?.mesh : s.mesh;
    const report = s.subMode === "lafea" ? s.lafeaBenchmark?.contactReport : s.contactReport;
    if (!mesh || !report) return;
    const result = step === 1 ? report.step1BoltSeating : report.step2Operating;
    s.setActiveStep(step, actions.buildViewportArtifacts(mesh, result, s.design?.flangeMaterial.yieldOperatingPa ?? 221e6));
  };

  return (
    <div className="flex h-full flex-col space-y-3 overflow-y-auto p-3 text-xs text-slate-200">
      <h2 className="font-semibold text-white">Flange results</h2>
      {s.subMode === "catalog" && <CatalogResults actions={actions} switchStep={switchStep} />}
      {s.subMode === "design" && <FlangeSizingPanel />}
      {s.subMode === "special" && <SpecialResults switchStep={switchStep} />}
      {s.subMode === "lafea" && <LafeaResults switchStep={switchStep} />}
      {(s.subMode === "catalog" || s.subMode === "special") && <StaReceipt actions={actions} />}
    </div>
  );
}
