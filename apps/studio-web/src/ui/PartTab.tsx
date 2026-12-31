import type { DisplayUnit, Generic3dDocument, SolidNode } from "@g3d/core-contracts";
import { Fragment, useState, type ReactNode } from "react";
import { PartDrawing } from "./PartDrawing";
import type { Drawing } from "./partDrawingModel";
import { readPvSpecFromNode } from "./pvPipingBuilder";
import type { PvComponentSpec } from "./pvPipingTypes";

export type PartWorkspaceView = "drawing" | "3d";

export interface PartDrawingMatch {
  drawing: Drawing;
  readOnlyReason?: string;
}

export interface PartTabProps {
  title: string;
  doc: Generic3dDocument;
  selectedNodeIds: string[];
  displayUnit: DisplayUnit;
  belongs: (node: SolidNode) => boolean;
  defaultSpec: PvComponentSpec;
  drawingFor: (spec: PvComponentSpec) => PartDrawingMatch;
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
  onCreatePvComponent: (spec: PvComponentSpec) => void;
  renderTemplateBar: (ctx: { spec: PvComponentSpec; onLoad: (next: PvComponentSpec) => void }) => ReactNode;
  topNote?: string;
  emptyPrompt?: string;
  renderExtraControls?: (ctx: {
    node: SolidNode;
    spec: PvComponentSpec;
    onCommit: (next: PvComponentSpec) => void;
    selectedHandleId: string | null;
  }) => ReactNode;
  onSelectRef?: (ref: string, ctx: { node: SolidNode; spec: PvComponentSpec }) => void;
}

/** Finds the active body belonging to this tab: selected matching body, or the last matching body in the document. */
export function findTabNode(
  doc: Generic3dDocument,
  selectedNodeIds: readonly string[],
  belongs: (node: SolidNode) => boolean,
): SolidNode | null {
  for (const id of selectedNodeIds) {
    const n = doc.nodes[id];
    if (n && belongs(n)) return n;
  }
  for (let i = doc.rootNodeIds.length - 1; i >= 0; i--) {
    const n = doc.nodes[doc.rootNodeIds[i]];
    if (n && belongs(n)) return n;
  }
  return null;
}

/** Shared tab wrapper: Drawing / 3D switch, start panel with templates, view selector, and live PartDrawing sheet. */
export function PartTab({
  title,
  doc,
  selectedNodeIds,
  displayUnit,
  belongs,
  defaultSpec,
  drawingFor,
  onRebuildPvSpec,
  onCreatePvComponent,
  renderTemplateBar,
  topNote,
  emptyPrompt,
  renderExtraControls,
  onSelectRef,
}: PartTabProps) {
  const [mode, setMode] = useState<PartWorkspaceView>("drawing");
  const [viewId, setViewId] = useState<string>("");
  const [selectedHandleId, setSelectedHandleId] = useState<string | null>(null);

  const node = findTabNode(doc, selectedNodeIds, belongs);
  const spec = node ? readPvSpecFromNode(node) : null;

  const toggle = (
    <div
      role="group"
      aria-label="3D view"
      className="absolute left-1/2 top-3 z-40 flex -translate-x-1/2 overflow-hidden rounded border border-slate-700 bg-slate-950 text-[11px]"
    >
      {(
        [
          ["drawing", "Drawing"],
          ["3d", "3D"],
        ] as [PartWorkspaceView, string][]
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={mode === id}
          onClick={() => setMode(id)}
          className={`px-3 py-1 ${mode === id ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-800"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  if (mode === "3d") {
    return (
      <>
        {toggle}
        {topNote && (
          <p className="pointer-events-none absolute inset-x-3 top-11 z-20 mx-auto max-w-2xl rounded border border-amber-700/60 bg-slate-950/85 px-2.5 py-1 text-center text-[11px] text-amber-200">
            {topNote}
          </p>
        )}
      </>
    );
  }

  if (!node || !spec) {
    return (
      <>
        {toggle}
        <div
          className="absolute inset-0 z-30 flex flex-col gap-3 overflow-auto bg-slate-950 p-4 pt-14 text-xs text-slate-200"
          data-testid="part-tab-empty"
        >
          <div className="mx-auto w-full max-w-xl space-y-3 rounded-lg border border-slate-800 bg-slate-900/70 p-4">
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            {topNote && (
              <p className="rounded border border-amber-700/60 bg-amber-950/40 p-2 text-[11px] text-amber-200">
                {topNote}
              </p>
            )}
            <p className="text-slate-300">
              {emptyPrompt ?? "No matching component is in the model yet. Choose a starter or saved template to create it."}
            </p>
            {renderTemplateBar({ spec: defaultSpec, onLoad: onCreatePvComponent })}
            <button
              type="button"
              onClick={() => onCreatePvComponent(defaultSpec)}
              className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              Create default {title.toLowerCase()}
            </button>
          </div>
        </div>
      </>
    );
  }

  const { drawing, readOnlyReason } = drawingFor(spec);
  const views = drawing.views(spec);
  const activeView = views.some((v) => v.id === viewId) ? viewId : (views[0]?.id ?? "main");
  const commit = (next: PvComponentSpec) => onRebuildPvSpec(node, next);

  return (
    <>
      {toggle}
      <div
        className="absolute inset-0 z-30 flex flex-col gap-2 overflow-auto bg-slate-950 p-3 pt-12 text-xs text-slate-200"
        data-testid="part-tab-drawing"
      >
        {topNote && (
          <p className="rounded border border-amber-700/60 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-200">
            {topNote}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-white">{node.name}</span>
            {views.length > 1 && (
              <div role="group" aria-label="Drawing view" className="flex overflow-hidden rounded border border-slate-700 bg-slate-900 text-[11px]">
                {views.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={activeView === v.id}
                    onClick={() => setViewId(v.id)}
                    className={`px-2.5 py-1 ${activeView === v.id ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-800"}`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {/* Keyed by body: a refused value of one body must not be offered for the next. */}
          <Fragment key={node.id}>{renderExtraControls?.({ node, spec, onCommit: commit, selectedHandleId })}</Fragment>
        </div>

        <details className="rounded border border-slate-800 bg-slate-900/50 px-2 py-1">
          <summary className="cursor-pointer text-[11px] font-medium text-slate-300">Templates</summary>
          <div className="pt-1.5">{renderTemplateBar({ spec, onLoad: commit })}</div>
        </details>

        {readOnlyReason && (
          <p role="status" className="rounded border border-amber-700/60 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-200">
            {readOnlyReason}
          </p>
        )}

        <PartDrawing
          key={node.id}
          drawing={drawing}
          spec={spec}
          view={activeView}
          displayUnit={displayUnit}
          onCommit={commit}
          onSelectRef={onSelectRef ? (ref) => onSelectRef(ref, { node, spec }) : undefined}
          readOnlyReason={readOnlyReason}
          onSelectHandle={setSelectedHandleId}
        />
      </div>
    </>
  );
}
