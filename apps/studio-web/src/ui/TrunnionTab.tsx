import { useState } from "react";
import type { Generic3dDocument, ShellNozzleAttachmentKind, SolidNode } from "@g3d/core-contracts";
import { PartTab } from "./PartTab";
import { PartTemplateBar, type PartTemplateBarProps } from "./PartTemplateBar";
import { pipeDrawing } from "./pipeDrawing";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import {
  lookupPipeDimensionsM,
  matchPipeSize,
  PIPE_SCHEDULE_TABLE,
  PIPE_SCHEDULES,
  type PipeScheduleName,
} from "./pvPipingLibrary";
import type { PvComponentSpec } from "./pvPipingTypes";
import { defaultTrunnionSpec, trunnionDrawing } from "./trunnionDrawing";
import {
  applyTrunnionTemplate,
  toTrunnionTemplate,
  TRUNNION_STARTERS,
  TRUNNION_TEMPLATE_SCHEMA,
  trunnionTabError,
  trunnionTemplateStore,
  type TrunnionTemplate,
} from "./trunnionTemplates";

export interface TrunnionTabProps {
  doc: Generic3dDocument;
  selectedNodeIds: string[];
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
  onCreatePvComponent: (spec: PvComponentSpec) => void;
}

/** Matches bodies belonging to the Pipe and Trunnion tab (section 4). */
export function isPipeOrTrunnionNode(node: SolidNode): boolean {
  const k = node.metadata?.pvKind;
  if (k === "pipe_spool" || k === "pipe_elbow_90" || k === "concentric_reducer") return true;
  if (k !== "nozzle_on_shell") return false;
  const host = node.metadata?.pvHostShape;
  const att = node.metadata?.pvAttachmentKind;
  return (!host || host === "CYLINDER") && (att === "trunnion" || att === "nozzle" || att === undefined);
}

const copyTrunnionTemplate = (t: TrunnionTemplate, nextName: string): TrunnionTemplate => ({
  ...structuredClone(t),
  name: nextName,
  savedAt: new Date().toISOString(),
});

function TrunnionExtraControls({
  spec,
  onCommit,
}: {
  spec: PvComponentSpec;
  onCommit: (next: PvComponentSpec) => void;
}) {
  const [refused, setRefused] = useState<string | null>(null);
  const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;
  const { nps, schedule } = matchPipeSize(odM, spec.wallThicknessM, spec.schedule);
  const isNoz = spec.kind === "nozzle_on_shell";
  const attKind: ShellNozzleAttachmentKind = spec.attachmentKind ?? "nozzle";
  const isHollowTrunnion = attKind === "trunnion" && spec.trunnionConstruction === "HOLLOW";
  const padOn = (spec.padUnrolledWidthM ?? 0) > 0 || ((spec.padOdM ?? 0) > 0 && spec.repadThicknessM > 0);

  const tryCommit = (next: PvComponentSpec) => {
    const err = trunnionTabError(next);
    if (err) {
      setRefused(err);
      return;
    }
    setRefused(null);
    onCommit(next);
  };

  const applyPipe = (nextNps: string, nextSch: PipeScheduleName) => {
    const dims = lookupPipeDimensionsM(nextNps, nextSch);
    tryCommit({ ...spec, nps: nextNps, schedule: nextSch, innerDiameterM: dims.idM, wallThicknessM: dims.wtM });
  };

  const togglePad = (on: boolean) => {
    if (!on) {
      tryCommit({ ...spec, padOdM: 0, padUnrolledWidthM: 0, repadThicknessM: 0 });
      return;
    }
    if (isHollowTrunnion) {
      tryCommit({ ...spec, padOdM: 0, padUnrolledWidthM: 0.06, repadThicknessM: spec.wallThicknessM });
    } else {
      const roundOd = Math.min(odM * 0.92, Math.max(spec.nozzleOdM + 0.08, spec.nozzleOdM * 1.5));
      tryCommit({ ...spec, padOdM: Math.round(roundOd * 1e4) / 1e4, padUnrolledWidthM: 0, repadThicknessM: spec.wallThicknessM });
    }
  };

  return (
    <div className="flex flex-col items-end gap-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Pipe size</span>
          <select
            aria-label="Pipe size"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={nps ?? ""}
            onChange={(e) => e.target.value && applyPipe(e.target.value, schedule ?? "STD")}
          >
            {!nps && <option value="">Custom diameter</option>}
            {PIPE_SCHEDULE_TABLE.map((r) => (
              <option key={r.nps} value={r.nps}>
                NPS {r.nps} ({r.odMm} mm)
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1">
          <span>Schedule</span>
          <select
            aria-label="Pipe schedule"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 disabled:opacity-40"
            disabled={!nps}
            value={schedule ?? ""}
            onChange={(e) => nps && e.target.value && applyPipe(nps, e.target.value as PipeScheduleName)}
          >
            {!schedule && <option value="">Custom wall</option>}
            {PIPE_SCHEDULES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        {isNoz && (
          <>
            <label className="flex items-center gap-1">
              <span>Attachment</span>
              <select
                aria-label="Attachment type"
                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
                value={attKind}
                onChange={(e) =>
                  tryCommit({
                    ...spec,
                    attachmentKind: e.target.value as ShellNozzleAttachmentKind,
                    ...(e.target.value === "nozzle" ? { padUnrolledWidthM: 0 } : {}),
                  })
                }
              >
                <option value="trunnion">Trunnion</option>
                <option value="nozzle">Branch (nozzle)</option>
              </select>
            </label>

            {attKind === "trunnion" && (
              <label className="flex items-center gap-1">
                <span>Construction</span>
                <select
                  aria-label="Trunnion construction"
                  className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
                  value={spec.trunnionConstruction ?? "HOLLOW"}
                  onChange={(e) =>
                    tryCommit({ ...spec, trunnionConstruction: e.target.value as "HOLLOW" | "SOLID" })
                  }
                >
                  <option value="HOLLOW">Hollow</option>
                  <option value="SOLID">Solid</option>
                </select>
              </label>
            )}

            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={padOn}
                onChange={(e) => togglePad(e.target.checked)}
              />
              <span>Reinforcing pad</span>
            </label>
          </>
        )}

        {spec.kind === "concentric_reducer" && (
          <>
            <label className="flex items-center gap-1">
              <span>Small NPS</span>
              <select
                aria-label="Small end NPS"
                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
                value={spec.smallNps}
                onChange={(e) => tryCommit({ ...spec, smallNps: e.target.value })}
              >
                {PIPE_SCHEDULE_TABLE.map((r) => (
                  <option key={r.nps} value={r.nps}>
                    NPS {r.nps}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1">
              <span>Small sch.</span>
              <select
                aria-label="Small end schedule"
                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
                value={spec.smallSchedule}
                onChange={(e) => tryCommit({ ...spec, smallSchedule: e.target.value as PipeScheduleName })}
              >
                {PIPE_SCHEDULES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {refused && (
        <p role="alert" className="text-red-300">
          {refused}
        </p>
      )}
    </div>
  );
}

/** Lazy-loaded Pipe and Trunnion 2D drawing & template workspace tab. */
export function TrunnionTab({ doc, selectedNodeIds, onRebuildPvSpec, onCreatePvComponent }: TrunnionTabProps) {
  const TypedBar = PartTemplateBar as (props: PartTemplateBarProps<TrunnionTemplate>) => ReturnType<typeof PartTemplateBar>;

  return (
    <PartTab
      title="Pipe and Trunnion"
      doc={doc}
      selectedNodeIds={selectedNodeIds}
      displayUnit={doc.displayUnit}
      belongs={isPipeOrTrunnionNode}
      defaultSpec={defaultTrunnionSpec()}
      drawingFor={(spec) => ({
        drawing: spec.kind === "nozzle_on_shell" ? trunnionDrawing : pipeDrawing,
      })}
      onRebuildPvSpec={onRebuildPvSpec}
      onCreatePvComponent={onCreatePvComponent}
      renderTemplateBar={({ spec, onLoad }) => (
        <div className="space-y-2">
          <TypedBar
            spec={spec}
            onLoad={onLoad}
            store={trunnionTemplateStore}
            starters={TRUNNION_STARTERS}
            schema={TRUNNION_TEMPLATE_SCHEMA}
            fileSuffix=".trunnion-templates.json"
            word="trunnion"
            selectLabel="Trunnion or pipe template"
            fileLabel="Trunnion template file"
            saveLabel="Save this part as"
            placeholder={'For example: 10" hollow trunnion, pad 9.27 x 60'}
            startersLabel="Starters (20 reference models)"
            error={trunnionTabError(spec)}
            toTemplate={toTrunnionTemplate}
            applyTemplate={applyTrunnionTemplate}
            copyTemplate={copyTrunnionTemplate}
          />
          {!doc.rootNodeIds.some((id) => doc.nodes[id] && isPipeOrTrunnionNode(doc.nodes[id])) && (
            <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
              <button type="button" className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700" onClick={() => onCreatePvComponent({ ...defaultTrunnionSpec(), attachmentKind: "nozzle", trunnionConstruction: "SOLID", padUnrolledWidthM: 0, repadThicknessM: 0 })}>
                Create branch nozzle
              </button>
              <button type="button" className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700" onClick={() => onCreatePvComponent(makeDefaultPvSpec("pipe_spool"))}>
                Create straight pipe
              </button>
              <button type="button" className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700" onClick={() => onCreatePvComponent(makeDefaultPvSpec("concentric_reducer"))}>
                Create reducer
              </button>
              <button type="button" className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700" onClick={() => onCreatePvComponent(makeDefaultPvSpec("pipe_elbow_90"))}>
                Create 90° elbow
              </button>
            </div>
          )}
        </div>
      )}
      renderExtraControls={({ spec, onCommit }) => (
        <div className="flex flex-col items-end gap-1">
          <TrunnionExtraControls spec={spec} onCommit={onCommit} />
          {spec.kind === "nozzle_on_shell" && (spec.padOdM ?? 0) > 0 && (
            <p role="status" className="text-[11px] text-amber-300">
              Round pad: stress at the pad edge is not read
            </p>
          )}
          {spec.kind === "nozzle_on_shell" && (spec.additionalAttachments?.length ?? 0) > 0 && (
            <p role="status" className="text-[11px] text-amber-300">
              The first attachment can be changed. The others are read-only in this version.
            </p>
          )}
        </div>
      )}
    />
  );
}
