import {
  bucklingMethodLabel,
  type FeaResultPayload,
  type FeaStudySpec,
  type Generic3dDocument,
  type ModalResultPayload,
  type SolidNode,
  type ThermalResultPayload,
  type VolumeMeshPayload,
} from "@g3d/core-contracts";
import { useState } from "react";
import { resolveAllowableStressPa,studyTargetMaterial } from "./materialLibrary";

export interface FeatureBrowserProps {
  workspace: "model" | "simulate";
  doc: Generic3dDocument;
  selectedNodeIds: string[];
  study: FeaStudySpec;
  activeMesh: VolumeMeshPayload | null;
  activeResult: FeaResultPayload | null;
  activeModal: ModalResultPayload | null;
  activeThermal: ThermalResultPayload | null;
  onSelectNode: (nodeId: string, additive: boolean) => void;
  onToggleVisibility: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onRemoveConstraint: (id: string) => void;
  onRemoveLoad: (id: string) => void;
  onRemoveThermalBc: (id: string) => void;
  onSelectModeIndex?: (idx: number) => void;
  activeModeIndex?: number;
  modalPlaying?:boolean;
  onToggleModalPlayback?:()=>void;
}

function resolveNodeBadge(node: SolidNode): string {
  const pv = node.metadata?.pvKind;
  if (pv === "pressure_vessel") return "VESSEL";
  if (pv === "pipe_spool") return "PIPE";
  if (pv === "weld_flange") return "FLANGE";
  if (pv === "concentric_reducer") return "REDUCER";
  if (pv === "pipe_elbow_90") return "ELBOW 90°";
  if (pv === "nozzle_tee") return "TEE";
  if (pv === "nozzle_on_shell") return "SHELL+NOZ";
  return node.type === "primitive" ? node.op.kind : node.type === "boolean" ? node.booleanOp : node.type;
}

export function FeatureBrowser({
  workspace, doc, selectedNodeIds, study, activeMesh, activeResult, activeModal, activeThermal,
  onSelectNode, onToggleVisibility, onDeleteNode, onRemoveConstraint, onRemoveLoad, onRemoveThermalBc,
  onSelectModeIndex, activeModeIndex = 0,modalPlaying,onToggleModalPlayback,
}: FeatureBrowserProps) {
  const selectedSet = new Set(selectedNodeIds);
  const [showOperands, setShowOperands] = useState(false);

  if (workspace === "model") {
    const operandIds = new Set<string>();
    for (const n of Object.values(doc.nodes)) {
      if (n.type === "boolean") for (const opId of n.operandIds) operandIds.add(opId);
    }
    const visibleIds = showOperands ? doc.rootNodeIds : doc.rootNodeIds.filter((id) => !operandIds.has(id));

    return (
      <div className="flex flex-1 flex-col overflow-hidden text-xs">
        <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <span>Equipment &amp; Bodies</span>
          <span className="font-mono text-[10px] text-slate-500">{visibleIds.length} active</span>
        </div>

        <ul className="flex-1 space-y-1 overflow-y-auto p-2">
          {visibleIds.map((id) => {
            const node = doc.nodes[id];
            if (!node) return null;
            const isSel = selectedSet.has(id);
            const badge = resolveNodeBadge(node);
            const isPv = Boolean(node.metadata?.pvKind);
            return (
              <li key={id} className={`group flex items-center gap-1 rounded px-1.5 py-1 ${isSel ? "bg-sky-600/25 ring-1 ring-sky-500/60" : "hover:bg-slate-800/70"}`}>
                <button
                  type="button"
                  onClick={() => onToggleVisibility(id)}
                  title={node.visible ? "Hide body" : "Show body"}
                  className={`w-5 text-center font-mono text-[11px] ${node.visible ? "text-slate-300" : "text-slate-600"}`}
                >
                  {node.visible ? "●" : "○"}
                </button>
                <button
                  type="button"
                  onClick={(e) => onSelectNode(id, e.ctrlKey || e.metaKey || e.shiftKey)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                >
                  <span className={`truncate font-medium ${node.visible ? "text-slate-100" : "text-slate-500 line-through"}`}>
                    {node.name}
                  </span>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                    isPv ? "bg-sky-900/60 text-sky-300" : "bg-slate-800 text-slate-400"
                  }`}>
                    {badge}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteNode(id)}
                  title="Delete node"
                  className="hidden rounded px-1 text-slate-500 hover:bg-slate-700 hover:text-rose-300 group-hover:inline-block"
                >
                  ×
                </button>
              </li>
            );
          })}
          {doc.rootNodeIds.length === 0 && (
            <li className="p-2 text-slate-500">
              Use <span className="text-sky-400">+ PV / Piping</span> or <span className="text-sky-400">Load Scenario...</span> in the top ribbon.
            </li>
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-slate-800 px-3 py-1.5 font-mono text-[10px] text-slate-500">
          <span>Ctrl+Click: Boolean</span>
          {operandIds.size > 0 && (
            <label className="flex cursor-pointer items-center gap-1 text-slate-400">
              <input type="checkbox" checked={showOperands} onChange={(e) => setShowOperands(e.target.checked)} />
              Sub-ops ({operandIds.size})
            </label>
          )}
        </div>
      </div>
    );
  }

  // Simulate Study Tree
  const thermalBcs = study.thermalSettings?.boundaries ?? [];
  const mat = studyTargetMaterial(doc,study);
  const sAllow = resolveAllowableStressPa(mat);
  const codeUtilizationPct = activeResult ? (activeResult.maxVonMisesPa / Math.max(sAllow, 1e5)) * 100 : null;

  return (
    <div className="flex flex-1 flex-col space-y-3 overflow-y-auto p-2.5 text-xs">
      <div className="border-b border-slate-800 pb-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Study Tree</div>
        <div className="mt-0.5 font-mono text-[11px] text-slate-300">{study.name}</div>
      </div>

      <section className="space-y-1">
        <div className="font-semibold text-slate-300">Restraints ({study.constraints.length})</div>
        {study.constraints.length === 0 && <div className="font-mono text-[10px] text-amber-300/80">None assigned — select a face &amp; add support</div>}
        {study.constraints.map((c) => (
          <div key={c.id} className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1 font-mono text-[10px] text-emerald-200">
            <span className="truncate">{c.kind} · {c.targets.length>1 ? `${c.targets.length} faces` : `Face #${c.targets[0]?.entityId ?? "?"}`}</span>
            <button type="button" onClick={() => onRemoveConstraint(c.id)} className="text-slate-500 hover:text-rose-400">×</button>
          </div>
        ))}
      </section>

      <section className="space-y-1">
        <div className="font-semibold text-slate-300">Mechanical Loads ({study.loads.length})</div>
        {study.loads.length === 0 && <div className="font-mono text-[10px] text-slate-500">None assigned</div>}
        {study.loads.map((l) => (
          <div key={l.id} className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1 font-mono text-[10px] text-amber-200">
            <span className="truncate">
              {l.kind === "gravity"
                ? "Gravity (-9.81 m/s²)"
                : l.kind === "pressure"
                  ? `P = ${(l.pressurePa / 1e5).toFixed(1)} bar · ${l.targets.length > 1 ? `${l.targets.length} faces` : `F#${l.targets[0]?.entityId ?? "?"}`}`
                  : l.kind === "wrench"
                    ? `F=[${l.forceN.join(",")}]N · M=[${l.momentNm.join(",")}]Nm`
                    : `F=[${l.vectorN.join(",")}]N · ${l.targets.length > 1 ? `${l.targets.length} faces` : `F#${l.targets[0]?.entityId ?? "?"}`}`}
            </span>
            <button type="button" onClick={() => onRemoveLoad(l.id)} className="text-slate-500 hover:text-rose-400">×</button>
          </div>
        ))}
      </section>

      {(study.analysisType === "thermal_steady" || study.analysisType === "coupled_thermal_static") && (
        <section className="space-y-1">
          <div className="font-semibold text-slate-300">Thermal BCs ({thermalBcs.length}) · T<sub>ref</sub>={study.thermalSettings?.referenceTempC ?? 20}°C</div>
          {thermalBcs.length === 0 && <div className="font-mono text-[10px] text-slate-500">None assigned</div>}
          {thermalBcs.map((b) => (
            <div key={b.id} className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1 font-mono text-[10px] text-rose-200">
              <span className="truncate">
                {b.kind === "fixed_temp" ? `T=${b.temperatureC}°C` : b.kind === "convection" ? `h=${b.hWm2K} (${b.ambientTempC}°C)` : `q=${b.fluxWm2} W/m²`}
              </span>
              <button type="button" onClick={() => onRemoveThermalBc(b.id)} className="text-slate-500 hover:text-rose-400">×</button>
            </div>
          ))}
        </section>
      )}

      {activeMesh && (
        <section className="space-y-0.5 rounded border border-slate-800 bg-slate-950/70 p-2 font-mono text-[10px] text-slate-400">
          <div className="font-semibold text-slate-200">
            Mesh Audit ({activeMesh.shellMeta?.isShellMesh ? "TRI3 SHELL" : activeMesh.elementType.toUpperCase()})
          </div>
          <div>Elems: {activeMesh.qualityStats.elementCount.toLocaleString()} · Nodes: {activeMesh.qualityStats.nodeCount.toLocaleString()}</div>
          <div>Min {activeMesh.shellMeta?.isShellMesh?"shape":"corner Jac"}: {activeMesh.qualityStats.minScaledJacobian.toFixed(3)} · Inv: {activeMesh.qualityStats.invertedElementCount}</div>
          {activeMesh.qualityStats.tet10JacobianAudit&&<div>Quadratic determinant: {activeMesh.qualityStats.tet10JacobianAudit.certified} certified · {activeMesh.qualityStats.tet10JacobianAudit.invalid} invalid · {activeMesh.qualityStats.tet10JacobianAudit.unresolved} unresolved · {activeMesh.qualityStats.tet10JacobianAudit.healedElementPasses??0} healing passes</div>}
          {activeMesh.qualityStats.tet10JacobianAudit?.boundaryMaxMoveM!==undefined&&<div>Boundary midside movement: {(activeMesh.qualityStats.tet10JacobianAudit.boundaryMaxMoveM*1000).toFixed(3)} mm max; {activeMesh.qualityStats.tet10JacobianAudit.boundaryMovedNodes??0} moved</div>}
          {activeMesh.qualityStats.boundaryGeometryMotionAudit&&(()=>{const a=activeMesh.qualityStats.boundaryGeometryMotionAudit;return <div className={a.status==="geometry_drift"?"text-amber-300":"text-slate-300"}>Whole exterior healing motion: {a.status}; {a.faces.filter(f=>a.thresholdM!==null&&f.maxMoveM>a.thresholdM).length}/{a.faces.length} surfaces beyond 5% wall. Worst surface {a.faces[0]?.surfaceTag??"?"}: {(1000*(a.faces[0]?.maxMoveM??0)).toFixed(3)} mm.</div>})()}
          {activeMesh.qualityStats.branchCapGeometryAudit&&(()=>{const c=activeMesh.qualityStats.branchCapGeometryAudit;return <div className={c.status==="within_tolerance"?"text-cyan-300":"text-amber-300"}>Physical cap: {c.status}; area {c.areaErrorPct?.toFixed(2)??"?"}% (before healing {c.preHealingAreaErrorPct?.toFixed(2)??"?"}%); radius error {c.maxRadiusErrorM===null?"?":(1000*c.maxRadiusErrorM).toFixed(3)} mm</div>})()}
          {activeMesh.meshZoneAudit?.map(z=>{const fresh=study.meshSettings.refinementZones?.some(v=>JSON.stringify(v)===z.zoneKey);return <div key={z.zoneId} className={z.status==="resolved"?"text-cyan-300":"text-amber-300"}>Zone {z.name}: {z.elements} elements · target {(z.requestedSizeM*1000).toFixed(2)} mm · p90 {z.edgeP90M===null?"—":(z.edgeP90M*1000).toFixed(2)+" mm"} · {fresh?z.status:"stale — remesh"}</div>})}
        </section>
      )}

      {activeModal && (
        <section className="space-y-1">
          <div className="font-semibold text-sky-300">{activeModal.buckling?"Buckling Modes":"Natural Modes"} ({activeModal.modes.length})</div>
          <div>{activeModal.buckling?(activeModal.formulation==="shell_cst_dkt"?"Shell":"3D solid")+" · "+bucklingMethodLabel(activeModal.buckling):activeModal.formulation==="shell_cst_dkt"?"CST+DKT shell · consistent mass":"3D solid"} · {(activeModal.equationDofCount??activeModal.dofCount).toLocaleString()} equations{!activeModal.buckling&&<> · {activeModal.totalMassKg.toFixed(4)} kg</>} · {activeModal.converged?"converged":"not converged"}</div>
          <button type="button" className="rounded border border-sky-800 px-2 py-1 text-sky-200" onClick={onToggleModalPlayback}>{modalPlaying?"Pause mode animation":"Play mode animation"}</button>
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {activeModal.modes.map((m, idx) => (
              <button key={m.modeIndex} type="button" onClick={() => onSelectModeIndex?.(idx)}
                className={`flex w-full items-center justify-between rounded px-2 py-1 font-mono text-[10px] ${
                  activeModeIndex === idx ? "bg-sky-600/30 text-sky-100 ring-1 ring-sky-500" : "bg-slate-950/70 text-slate-300 hover:bg-slate-800"
                }`}>
                <span>Mode {m.modeIndex}</span>
                <span>{activeModal.buckling?`${activeModal.buckling.pressuresMpa[idx].toFixed(4)} MPa · n=${activeModal.buckling.lobes[idx]}`:`${m.frequencyHz.toFixed(2)} Hz`}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {activeThermal && (
        <section className="space-y-0.5 rounded border border-rose-900/60 bg-rose-950/30 p-2 font-mono text-[10px] text-rose-200">
          <div className="font-semibold">Thermal Summary {activeThermal.formulation==="shell_in_plane"?"· in-plane shell":activeThermal.formulation==="solid"?"· 3D solid":""}</div>
          <div>T: {activeThermal.minTemp.toFixed(1)} .. {activeThermal.maxTemp.toFixed(1)} °C</div>
          <div>Max Flux: {activeThermal.maxFluxWm2.toFixed(1)} W/m²</div>
          <div>Bal Err: {(activeThermal.energyBalanceRelError * 100).toExponential(1)}%</div>
        </section>
      )}

      {activeResult && (
        <section className={`space-y-0.5 rounded border p-2 font-mono text-[10px] ${
          (codeUtilizationPct ?? 0) <= 100 ? "border-emerald-900/60 bg-emerald-950/30 text-emerald-200" : "border-rose-800 bg-rose-950/40 text-rose-200"
        }`}>
          <div className="flex items-center justify-between font-semibold">
            <span>Elastic screening (not ASME acceptance)</span>
            <span>{(codeUtilizationPct ?? 0) <= 100 ? "≤ S (screen)" : "> S (screen)"}</span>
          </div>
          <div className="text-slate-300">
            Solver: {activeResult.solverUsed === "rust_general_shell_cst_dkt"
              ? "5-DOF Shell (CST+DKT)"
              : activeResult.solverUsed === "rust_shell_cst_dkt"
                ? "WRC Polar Shell (5-DOF)"
                : activeResult.solverUsed}
          </div>
          <div>Max VM: {(activeResult.maxVonMisesPa / 1e6).toFixed(2)} MPa</div>
          {activeResult.wrcBenchmark && (
            <>
              <div className="text-sky-300">
                Shell FE SI ({activeResult.wrcBenchmark.feGoverningLocation}): {activeResult.wrcBenchmark.feGoverningSiMpa.toFixed(2)} MPa
              </div>
              {activeResult.wrcBenchmark.wrcGoverningSiMpa !== null && (
                <div className="text-amber-300">
                  WRC 537 ({activeResult.wrcBenchmark.wrcGoverningLocation}): {activeResult.wrcBenchmark.wrcGoverningSiMpa.toFixed(2)} MPa
                  {activeResult.wrcBenchmark.feOverWrcRatio ? ` (${activeResult.wrcBenchmark.feOverWrcRatio.toFixed(2)}×)` : ""}
                </div>
              )}
            </>
          )}
          <div>Max Disp: {(activeResult.maxDisplacementM * 1000).toFixed(3)} mm</div>
          <div>Min SF (Yield): {activeResult.minSafetyFactor.toFixed(2)}×</div>
          <div>S_allow Util: {codeUtilizationPct?.toFixed(1)}% (S={(sAllow / 1e6).toFixed(0)} MPa)</div>
        </section>
      )}
    </div>
  );
}
