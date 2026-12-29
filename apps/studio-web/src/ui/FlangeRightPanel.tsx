import type { FlangeUiActions } from "@g3d/core-contracts";
import { useEffect, useState } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import { formatMpa } from "./flangeDefaults";

export interface FlangeRightPanelProps {
  loadFlangeActions: () => Promise<FlangeUiActions>;
}

const SAMPLE_STA = ` 1 1 1 0 1.0000 0.5000 0.5000\n 1 2 1 0 1.0000 1.0000 1.0000\n 2 1 1 0 1.0000 0.5000 0.5000\n 2 2 1 0 1.0000 1.0000 1.0000`;

export function FlangeRightPanel({ loadFlangeActions }: FlangeRightPanelProps) {
  const s = useFlangeStore();
  const [actions, setActions] = useState<FlangeUiActions | null>(null);
  const [staInput, setStaInput] = useState(SAMPLE_STA);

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
    if (s.contactReport && s.mesh) {
      const stepRes =
        step === 1 ? s.contactReport.step1BoltSeating : s.contactReport.step2Operating;
      s.setActiveStep(step, actions.buildViewportArtifacts(s.mesh, stepRes, 221e6));
    } else if (s.specialReport && s.specialMeshA) {
      const stepRes =
        step === 1 ? s.specialReport.step1BoltSeating : s.specialReport.step2Operating;
      s.setActiveStep(
        step,
        actions.buildSpecialViewportArtifacts(s.specialMeshA, s.specialMeshB, stepRes, 221e6),
      );
    }
  };

  const activeStepRes =
    s.contactReport !== null
      ? s.activeStep === 1
        ? s.contactReport.step1BoltSeating
        : s.contactReport.step2Operating
      : null;
  const activeSpecialStep =
    s.specialReport !== null
      ? s.activeStep === 1
        ? s.specialReport.step1BoltSeating
        : s.specialReport.step2Operating
      : null;
  // The solver reports contact reactions for the meshed sector; bolt loads are for the full flange.
  const mmcSectorFraction = s.specialMeshA?.beamToSolidCoupling.sectorFraction ?? 1;

  return (
    <div className="flex h-full flex-col space-y-3 overflow-y-auto p-3 text-xs text-slate-200">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-white">Flange Engineering Results</span>
        {(s.contactReport || s.specialReport) && (
          <div className="flex overflow-hidden rounded border border-slate-700 bg-slate-950 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => switchStep(1)}
              className={`rounded px-2 py-0.5 ${s.activeStep === 1 ? "bg-sky-600 text-white" : "text-slate-400"}`}
            >
              Step 1 Bolt-Up
            </button>
            <button
              type="button"
              onClick={() => switchStep(2)}
              className={`rounded px-2 py-0.5 ${s.activeStep === 2 ? "bg-emerald-600 text-white" : "text-slate-400"}`}
            >
              Step 2 Operating
            </button>
          </div>
        )}
      </div>

      {!s.viii2Report && !s.specialReport && !s.lafeaBenchmark && (
        <div className="rounded border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-400">
          Select a catalog flange, special assembly, or LAFEA benchmark on the left panel to
          compute ASME VIII-2 Para. 4.16 checks and 3D Tet10 Schur contact FEA.
        </div>
      )}

      {s.viii2Report && (
        <section className="space-y-2 rounded border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sky-300">ASME VIII-2 Para. 4.16</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                s.viii2Report.overallVerdict.status === "pass"
                  ? "bg-emerald-950 text-emerald-300"
                  : s.viii2Report.overallVerdict.status === "fail"
                    ? "bg-rose-950 text-rose-300"
                    : "bg-amber-950 text-amber-300"
              }`}
            >
              {s.viii2Report.overallVerdict.status.toUpperCase()}
              {"utilization_ratio" in s.viii2Report.overallVerdict
                ? ` (${(s.viii2Report.overallVerdict.utilization_ratio * 100).toFixed(1)}%)`
                : ""}
            </span>
          </div>

          {s.viii2Report.overallVerdict.status === "indeterminate" && (
            <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-amber-200">
              {s.viii2Report.overallVerdict.missing_or_blocking_inputs.map((m, idx) => (
                <li key={idx}>{m}</li>
              ))}
            </ul>
          )}

          <div className="text-[10px] text-slate-400">
            B16.5 P-T Rating:{" "}
            <span className="text-slate-200">{s.viii2Report.b165PtRatingCheck.status}</span>
            {s.viii2Report.pcc1AssemblyPreload && (
              <>
                {" "}
                · PCC-1 Torque:{" "}
                <span className="font-mono text-slate-200">
                  {s.viii2Report.pcc1AssemblyPreload.targetTorqueNm.toFixed(0)} N·m
                </span>
              </>
            )}
          </div>

          {s.viii2Report.shapeFactors && (
            <div className="text-[10px] text-slate-400">
              K={s.viii2Report.shapeFactors.kRatio.toFixed(3)} · F=
              {s.viii2Report.shapeFactors.factorF.toFixed(3)} · V=
              {s.viii2Report.shapeFactors.factorV.toFixed(3)} · f=
              {s.viii2Report.shapeFactors.factorFHub.toFixed(3)}
            </div>
          )}

          {s.viii2Report.operating && (
            <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
              <div>S_H op: {formatMpa(s.viii2Report.operating.hubStressShPa)}</div>
              <div>S_R op: {formatMpa(s.viii2Report.operating.radialStressSrPa)}</div>
              <div>S_T op: {formatMpa(s.viii2Report.operating.tangentialStressStPa)}</div>
              <div>Rigidity J: {s.viii2Report.operating.rigidityIndexJ.toFixed(3)}</div>
            </div>
          )}

          {s.viii2Report.part5Advisory?.part5VerificationRecommended && (
            <div className="rounded border border-amber-800/60 bg-amber-950/30 p-1.5 text-[10px] text-amber-200">
              Part 5 Advisory: {s.viii2Report.part5Advisory.triggers.join(" | ")}
            </div>
          )}
        </section>
      )}

      {activeStepRes && (
        <section className="space-y-2 rounded border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-emerald-300">
              3D Contact FEA ({activeStepRes.stepName})
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {activeStepRes.solverBackend}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
            <div>Eq. Res: {activeStepRes.equilibriumResidual.toExponential(2)}</div>
            <div>Max VM: {formatMpa(activeStepRes.maxVonMisesPa)}</div>
            <div>Rotation: {activeStepRes.flangeRotationDeg.toFixed(5)} deg</div>
            <div>Bolt Prying: {activeStepRes.boltPryingRatio.toFixed(3)}x</div>
            <div>
              Gasket Mean: {formatMpa(activeStepRes.gasket.meanContactPressurePa)}
            </div>
            <div>
              Lift-Off: {(activeStepRes.gasket.liftedAreaFraction * 100).toFixed(1)}%
            </div>
            <div>
              ZZ Error: {activeStepRes.zzErrorAudit.globalEnergyErrorPercent.toFixed(2)}%{" "}
              {activeStepRes.zzErrorAudit.meets5pctSignoffTarget ? "(OK)" : "(>5%)"}
            </div>
            <div>Disp Max: {(activeStepRes.maxDisplacementM * 1e3).toFixed(4)} mm</div>
          </div>

          {activeStepRes.part5SclResults.length > 0 && (
            <div className="overflow-x-auto pt-1">
              <table className="w-full text-left font-mono text-[10px]">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-0.5 pr-1">SCL</th>
                    <th className="py-0.5 pr-1">Pm</th>
                    <th className="py-0.5 pr-1">SR/ST/SH end</th>
                  </tr>
                </thead>
                <tbody>
                  {activeStepRes.part5SclResults.map((r) => (
                    <tr key={r.sclId} className="border-b border-slate-900">
                      <td className="py-0.5 pr-1">{r.sclId.replace("SCL_", "")}</td>
                      <td className="py-0.5 pr-1">{(r.membraneVonMisesPa / 1e6).toFixed(1)}</td>
                      <td className="py-0.5 pr-1">
                        {r.cylMbEndRrTtZzPa.map((v) => (v / 1e6).toFixed(1)).join(" / ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeSpecialStep && s.specialReport && (
        <section className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="font-semibold text-emerald-300">
            Special Assembly ({activeSpecialStep.stepName})
          </div>
          <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
            <div>Body A VM: {formatMpa(activeSpecialStep.bodyAMaxVonMisesPa)}</div>
            <div>Body B VM: {formatMpa(activeSpecialStep.bodyBMaxVonMisesPa)}</div>
            <div>Body A Rot: {activeSpecialStep.bodyARotationDeg.toFixed(4)} deg</div>
            <div>MMC Active: {(activeSpecialStep.outerMmc.contactAreaFraction * 100).toFixed(1)}%</div>
            <div>MMC Load: {(activeSpecialStep.outerMmc.totalMmcReactionN / mmcSectorFraction / 1e3).toFixed(1)} kN</div>
            <div>Thermal dBolt: {(s.specialReport.boltLoadDeltaN / 1e3).toFixed(1)} kN</div>
          </div>
        </section>
      )}

      {s.lafeaBenchmark && (
        <section className="space-y-2 rounded border border-amber-800/60 bg-amber-950/20 p-2.5">
          <div className="font-semibold text-amber-200">
            LAFEA-Empirical-WRC ({s.lafeaBenchmark.flangeLabel})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[10px]">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-1 pr-1">Metric</th>
                  <th className="py-1 pr-1">3D</th>
                  <th className="py-1 pr-1" title="Reference without hub fillet and bolt holes, like the 3D mesh">Matched</th>
                  <th className="py-1 pr-1" title="3D against Matched">Diff</th>
                  <th className="py-1 pr-1" title="Published CalculiX value">CCX</th>
                  <th className="py-1 pr-1" title="Published LAFEA value">App</th>
                  <th className="py-1">4.16</th>
                </tr>
              </thead>
              <tbody>
                {s.lafeaBenchmark.rows.map((row, idx) => (
                  <tr key={idx} className="border-b border-slate-900">
                    <td className="py-0.5 pr-1">
                      <span className="text-slate-400">{row.loadStep === "BOLT_UP" ? "B" : "Op"}: </span>
                      {row.metricLabel.split(" (")[0]}
                    </td>
                    <td className="py-0.5 pr-1 text-emerald-300">{row.rustWasm3dValue.toFixed(3)}</td>
                    <td className="py-0.5 pr-1">{row.matchedReferenceValue.toFixed(3)}</td>
                    <td className="py-0.5 pr-1">{row.pctDiffVsMatched.toFixed(1)}%</td>
                    <td className="py-0.5 pr-1">{row.lafeaCalculixValue.toFixed(3)}</td>
                    <td className="py-0.5 pr-1">{row.lafeaAppValue.toFixed(3)}</td>
                    <td className="py-0.5 text-sky-300">
                      {row.asmeViii2416Value !== null ? row.asmeViii2416Value.toFixed(2) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.lafeaBenchmark.modelingNotes.map((note) => (
            <p key={note} className="text-[10px] text-slate-400">{note}</p>
          ))}
        </section>
      )}

      <section className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2.5">
        <div className="font-semibold text-slate-300">CalculiX .sta Collapse Receipt</div>
        <textarea
          aria-label="CalculiX sta text"
          rows={3}
          value={staInput}
          onChange={(e) => setStaInput(e.target.value)}
          className="w-full rounded border border-slate-700 bg-slate-950 p-1.5 font-mono text-[10px]"
        />
        <button
          type="button"
          disabled={!actions}
          onClick={() =>
            actions &&
            void actions.parseCalculixSta(staInput, 1.5).then((r) => s.setStaReceipt(r))
          }
          className="w-full rounded border border-slate-700 bg-slate-800 py-1 text-[11px] hover:bg-slate-700"
        >
          Verify .sta Collapse Factor (&gt;= 1.5)
        </button>
        {s.staReceipt && (
          <div className="font-mono text-[10px] text-slate-300">
            Status: {s.staReceipt.status} · Achieved lambda:{" "}
            {s.staReceipt.achievedLoadFactor.toFixed(3)} (req {s.staReceipt.requiredLoadFactor})
          </div>
        )}
      </section>
    </div>
  );
}
