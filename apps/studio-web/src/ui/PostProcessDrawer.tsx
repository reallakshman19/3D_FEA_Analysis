import {nominalYieldPa,studyTargetMaterial} from "./materialLibrary";
import {ShellSectionPanel} from "./ShellSectionPanel";
import type {
  FeaResultPayload,
  FeaStudySpec,
  Generic3dDocument,
  ModalResultPayload,
  StressLinearizationPayload,
  ThermalResultPayload,
  Vec3,
  VolumeMeshPayload,
  VolumetricSlicePayload,
} from "@g3d/core-contracts";
import type { PinnedFeaProbe } from "@g3d/viewport-gpu";
import { useEffect, useState } from "react";
import { PinnedProbesPanel } from "./PinnedProbesPanel";
import { StressLinearizationPanel } from "./StressLinearizationPanel";
import { VolumetricSlicePanel, type SlicePlaneState } from "./VolumetricSlicePanel";
import { WrcBenchmarkPanel } from "./WrcBenchmarkPanel";

export interface PostProcessDrawerProps {
  doc: Generic3dDocument;
  study: FeaStudySpec;
  mesh: VolumeMeshPayload | null;
  staticResult: FeaResultPayload | null;
  modalResult: ModalResultPayload | null;
  thermalResult: ThermalResultPayload | null;
  deformScale: number;
  sliceState: SlicePlaneState;
  activeSlice: VolumetricSlicePayload | null;
  sliceBusy: boolean;
  onSliceChange: (next: SlicePlaneState) => void;
  linearization: StressLinearizationPayload | null;
  linBusy: boolean;
  linError: string | null;
  onRunLinearization: (a: Vec3, b: Vec3, samples: number) => void;
  pinnedProbes: readonly PinnedFeaProbe[];
  pinModeEnabled: boolean;
  onTogglePinMode: (enabled: boolean) => void;
  onRenamePin: (id: string, label: string) => void;
  onRemovePin: (id: string) => void;
  onClearPins: () => void;
}

export function PostProcessDrawer(props: PostProcessDrawerProps) {
  const hasWrc = Boolean(props.staticResult?.wrcBenchmark);
  const isShellMesh = Boolean(props.mesh && props.mesh.elementConn.length === 0);
  const [tab, setTab] = useState<"wrc" | "slice" | "asme" | "probes" | "report">(hasWrc ? "wrc" : "slice");

  useEffect(() => {
    if (hasWrc) setTab("wrc");
  }, [hasWrc, props.staticResult?.studyId]);

  const tabList = (hasWrc ? ["wrc", "slice", "asme", "probes", "report"] : ["slice", "asme", "probes", "report"]) as Array<
    "wrc" | "slice" | "asme" | "probes" | "report"
  >;

  return (
    <div className="border-t border-slate-800 bg-slate-900/90 px-3 py-2.5 text-xs">
      <div className="mb-2 flex items-center gap-1 rounded bg-slate-950 p-0.5 font-mono text-[10px]">
        {tabList.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`flex-1 rounded py-1 uppercase ${
              tab === t ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "wrc" && props.staticResult?.wrcBenchmark && (
        <WrcBenchmarkPanel benchmark={props.staticResult.wrcBenchmark} />
      )}

      {tab === "slice" && (
        isShellMesh ? (
          <div className="rounded border border-slate-800 bg-slate-950/75 p-2 text-[11px] text-slate-400">
            Volumetric cross-section slicing requires a 3D Solid Tet4/Tet10 mesh. Switch Study to Linear Static (3D Solid) to slice through thickness.
          </div>
        ) : (
          <VolumetricSlicePanel
            mesh={props.mesh}
            displayUnit={props.doc.displayUnit}
            state={props.sliceState}
            activeSlice={props.activeSlice}
            busy={props.sliceBusy}
            onChange={props.onSliceChange}
          />
        )
      )}

      {tab === "asme" && (
        isShellMesh ? (
          props.mesh&&props.staticResult?.shellStressLayers?<ShellSectionPanel mesh={props.mesh} result={props.staticResult} pins={props.pinnedProbes} pinMode={props.pinModeEnabled} onToggle={props.onTogglePinMode}/>:<div className="rounded border border-slate-800 bg-slate-950/75 p-2 text-[11px] text-slate-400">Shell layer tensors unavailable for this solver. WRC polar reports signed Table 5 points.</div>
        ) : (
          <StressLinearizationPanel
            mesh={props.mesh}
            displayUnit={props.doc.displayUnit}
            pinnedProbes={props.pinnedProbes}
            linearization={props.linearization}
            busy={props.linBusy}
            errorText={props.linError}
            onRunLinearization={props.onRunLinearization}
          />
        )
      )}

      {tab === "probes" && (
        <PinnedProbesPanel
          pins={props.pinnedProbes}
          pinModeEnabled={props.pinModeEnabled}
          deformScale={props.deformScale}
          studyName={props.study.name} strengthAvailable={nominalYieldPa(studyTargetMaterial(props.doc,props.study))!==null}
          onTogglePinMode={props.onTogglePinMode}
          onRenamePin={props.onRenamePin}
          onRemovePin={props.onRemovePin}
          onClearPins={props.onClearPins}
        />
      )}

      {tab === "report" && (
        <div className="space-y-2 text-xs">
          {props.staticResult?.equilibriumAudit && (
            <div className="space-y-0.5 rounded border border-slate-800 bg-slate-950/75 p-2 font-mono text-[10px] text-slate-300">
              <div className="font-semibold text-emerald-300">Equilibrium Audit</div>
              <div>Force Err: {(props.staticResult.equilibriumAudit.forceBalanceRelError * 100).toExponential(2)}%</div>
              <div>Moment Err: {(props.staticResult.equilibriumAudit.momentBalanceRelError * 100).toExponential(2)}%</div>
              <div>Max Jump: {(props.staticResult.equilibriumAudit.maxStressDiscontinuityPa / 1e6).toFixed(2)} MPa</div>
              {props.staticResult.equilibriumAudit.supportReactions?<div>Support reaction ownership: {props.staticResult.equilibriumAudit.supportReactions.status}<p>{props.staticResult.equilibriumAudit.supportReactions.reason}</p>{props.staticResult.equilibriumAudit.supportReactions.rows.map((r,i)=><p key={i}>Resolved BC {r.constraint_indices.map(x=>x+1).join("+")||"unassigned"} · {r.node_count} nodes · F {r.force_n.map(x=>x.toPrecision(4)).join(", ")} N · M {r.moment_origin_nm.map(x=>x.toPrecision(4)).join(", ")} N·m (world origin)</p>)}</div>:<p>Support reaction ownership NOT VERIFIED (current WASM provides aggregate reactions only).</p>}
            </div>
          )}
          <button
            type="button"
            disabled={!props.mesh}
            onClick={() =>
              void import("./engineeringReport").then(({downloadEngineeringReportHtml})=>downloadEngineeringReportHtml({
                doc: props.doc,
                study: props.study,
                mesh: props.mesh,
                staticResult: props.staticResult,
                modalResult: props.modalResult,
                thermalResult: props.thermalResult,
                linearization: props.linearization,
                pinnedProbes: props.pinnedProbes,
              }))
            }
            className="w-full rounded bg-emerald-600 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            Download Engineering Report (.HTML)
          </button>
        </div>
      )}
    </div>
  );
}
