import { useState } from "react";
import type { Generic3dDocument, ShellNozzleAttachmentKind, SolidNode } from "@g3d/core-contracts";
import {
  closedVesselStepNote,
  vesselFromSpec,
  type HeadKind,
} from "./closedVessel";
import { PartTab } from "./PartTab";
import { PartTemplateBar, type PartTemplateBarProps } from "./PartTemplateBar";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import type { PvComponentSpec } from "./pvPipingTypes";
import { skirtDrawing } from "./skirtDrawing";
import { trunnionDrawing } from "./trunnionDrawing";
import { closedVesselDrawing, curvedHostDrawing, legacyVesselDrawing } from "./vesselDrawing";
import { sectorAngleChoices } from "./vesselSkirtSpec";
import {
  applyVesselTemplate,
  toVesselTemplate,
  VESSEL_STARTERS,
  VESSEL_TEMPLATE_SCHEMA,
  vesselTabError,
  vesselTemplateStore,
  type VesselTemplate,
} from "./vesselTemplates";

export const VESSEL_TOP_NOTE =
  "Vessel stress is checked for closed vessels without nozzles (2:1, hemispherical and flat head) and for the skirt example. Other vessel stress is not checked.";

export const LEGACY_VESSEL_REASON =
  "This older part is drawn with straight head pieces. Make a new vessel from its sizes?";

export interface VesselTabProps {
  doc: Generic3dDocument;
  selectedNodeIds: string[];
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
  onCreatePvComponent: (spec: PvComponentSpec) => void;
}

/** Matches bodies belonging to the Pressure Vessel tab (section 4). */
export function isVesselTabNode(node: SolidNode): boolean {
  return isVesselTabKind(node.metadata?.pvKind);
}

function isVesselTabKind(k: unknown): boolean {
  return (
    k === "closed_vessel" ||
    k === "nozzle_on_shell" ||
    k === "vessel_skirt" ||
    k === "pressure_vessel" ||
    k === "nozzle_tee"
  );
}

/** Loads a template. A part that this tab cannot draw is added as a new body, so it never replaces the vessel on the sheet. */
export function loadVesselTemplate(
  next: PvComponentSpec,
  onLoad: (next: PvComponentSpec) => void,
  onCreate: (next: PvComponentSpec) => void,
): string | void {
  if (isVesselTabKind(next.kind)) return onLoad(next);
  onCreate(next);
  return "It was added as a new body. This tab does not draw it, so look under 3D.";
}

/** A closed vessel with the sizes of an older vessel part, open at the bottom and without its nozzle (V-9). */
export function closedVesselFromOlder(spec: PvComponentSpec): PvComponentSpec {
  const topKind = spec.kind === "pressure_vessel" ? toClosedHead(spec.headType) : "2to1";
  const vessel = {
    insideDiameterM: spec.innerDiameterM,
    shellWallM: spec.wallThicknessM,
    shellLengthM: spec.lengthM,
    top: { kind: topKind, wallM: spec.wallThicknessM },
    bottom: { kind: "open" as const, wallM: spec.wallThicknessM },
  };
  return {
    ...makeDefaultPvSpec("closed_vessel"),
    materialId: spec.materialId,
    name: "Closed vessel",
    innerDiameterM: vessel.insideDiameterM,
    wallThicknessM: vessel.shellWallM,
    lengthM: vessel.shellLengthM,
    vessel,
    designPressurePa: spec.designPressurePa,
    corrosionAllowanceM: spec.corrosionAllowanceM,
    millTolerancePct: spec.millTolerancePct,
  };
}

const copyVesselTemplate = (t: VesselTemplate, nextName: string): VesselTemplate => ({
  ...structuredClone(t),
  name: nextName,
  savedAt: new Date().toISOString(),
});

function toClosedHead(t: PvComponentSpec["headType"]): HeadKind {
  if (t === "hemispherical") return "hemispherical";
  if (t === "flat") return "flat";
  return "2to1";
}

function VesselExtraControls({
  spec,
  onCommit,
  onCreate,
}: {
  spec: PvComponentSpec;
  onCommit: (next: PvComponentSpec) => void;
  onCreate: (next: PvComponentSpec) => void;
}) {
  const [refused, setRefused] = useState<string | null>(null);

  const tryCommit = (next: PvComponentSpec, send = onCommit) => {
    const err = vesselTabError(next);
    if (err) {
      setRefused(err);
      return;
    }
    setRefused(null);
    send(next);
  };

  if (spec.kind === "closed_vessel") {
    const v = vesselFromSpec(spec);
    const stepWarn = closedVesselStepNote(v);
    const setHead = (which: "top" | "bottom", kind: HeadKind) => {
      const curWall = which === "top" ? v.top.wallM : v.bottom.wallM;
      const wallM = kind === "open" ? curWall : curWall >= 0.002 ? curWall : v.shellWallM;
      const vessel = { ...v, [which]: { kind, wallM } };
      tryCommit({
        ...spec,
        innerDiameterM: vessel.insideDiameterM,
        wallThicknessM: vessel.shellWallM,
        lengthM: vessel.shellLengthM,
        vessel,
      });
    };

    return (
      <div className="flex flex-col items-end gap-1 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span>Top head</span>
            <select
              aria-label="Top head"
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
              value={v.top.kind}
              onChange={(e) => setHead("top", e.target.value as HeadKind)}
            >
              <option value="2to1">2:1 elliptical</option>
              <option value="hemispherical">Hemispherical</option>
              <option value="flat">Flat</option>
              <option value="open">Open end</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span>Bottom head</span>
            <select
              aria-label="Bottom head"
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
              value={v.bottom.kind}
              onChange={(e) => setHead("bottom", e.target.value as HeadKind)}
            >
              <option value="open">Open end</option>
              <option value="2to1">2:1 elliptical</option>
              <option value="hemispherical">Hemispherical</option>
              <option value="flat">Flat</option>
            </select>
          </label>
        </div>
        {stepWarn && <p role="status" className="text-amber-300">{stepWarn}</p>}
        {refused && <p role="alert" className="text-red-300">{refused}</p>}
      </div>
    );
  }

  if (spec.kind === "pressure_vessel" || spec.kind === "nozzle_tee") {
    return (
      <div className="flex flex-col items-end gap-1 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => tryCommit(closedVesselFromOlder(spec), onCreate)}
            className="rounded bg-sky-700 px-2.5 py-1 font-medium text-white hover:bg-sky-600"
          >
            Make a new vessel from its sizes
          </button>
          <span className="text-slate-400">The nozzle is left out. The older part stays in the model.</span>
        </div>
        {refused && <p role="alert" className="text-red-300">{refused}</p>}
      </div>
    );
  }

  if (spec.kind === "vessel_skirt") {
    return (
      <div className="flex flex-col items-end gap-1 text-[11px]">
        <label className="flex items-center gap-1">
          <span>Slice angle</span>
          <select
            aria-label="Slice angle"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={spec.sectorAngleDeg ?? 2}
            onChange={(e) => tryCommit({ ...spec, sectorAngleDeg: Number(e.target.value) })}
          >
            {sectorAngleChoices(spec.sectorAngleDeg).map((v) => (
              <option key={v} value={v}>
                {v}° physical sector
              </option>
            ))}
          </select>
        </label>
        {refused && <p role="alert" className="text-red-300">{refused}</p>}
      </div>
    );
  }

  const host = spec.hostShape ?? "CYLINDER";
  const attKind: ShellNozzleAttachmentKind = spec.attachmentKind ?? "nozzle";
  const curved = host !== "CYLINDER";
  const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;
  const roundPadOn = !curved && attKind !== "lug" && (spec.padOdM ?? 0) > 0 && spec.repadThicknessM > 0;

  return (
    <div className="flex flex-col items-end gap-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Host shell</span>
          <select
            aria-label="Host shell"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={host}
            onChange={(e) => {
              const nextHost = e.target.value as NonNullable<PvComponentSpec["hostShape"]>;
              tryCommit({
                ...spec,
                hostShape: nextHost,
                ...(nextHost === "ELLIPSOIDAL_HEAD"
                  ? {
                      headInsideDepthM: spec.headInsideDepthM && spec.headInsideDepthM > 0 ? spec.headInsideDepthM : spec.innerDiameterM / 4,
                      headEquivalentRadiusM: spec.headEquivalentRadiusM && spec.headEquivalentRadiusM > 0 ? spec.headEquivalentRadiusM : 0.9 * spec.innerDiameterM,
                    }
                  : {}),
              });
            }}
          >
            <option value="CYLINDER">Cylinder</option>
            <option value="ELLIPSOIDAL_HEAD">2:1 ellipsoidal head</option>
            <option value="HEMISPHERE">Hemispherical head</option>
            <option value="SPHERE">Sphere</option>
          </select>
        </label>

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
                ...(e.target.value === "lug" ? { padOdM: 0, padUnrolledWidthM: 0, repadThicknessM: 0 } : {}),
              })
            }
          >
            <option value="nozzle">Nozzle (hollow)</option>
            <option value="trunnion">Trunnion</option>
            <option value="lug">Lug (rectangular)</option>
          </select>
        </label>

        {attKind === "trunnion" && (
          <label className="flex items-center gap-1">
            <span>Construction</span>
            <select
              aria-label="Trunnion construction"
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
              value={spec.trunnionConstruction ?? "SOLID"}
              onChange={(e) => tryCommit({ ...spec, trunnionConstruction: e.target.value as "HOLLOW" | "SOLID" })}
            >
              <option value="SOLID">Solid</option>
              <option value="HOLLOW">Hollow</option>
            </select>
          </label>
        )}

        {!curved && attKind !== "lug" && (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={roundPadOn}
              onChange={(e) =>
                tryCommit(
                  e.target.checked
                    ? {
                        ...spec,
                        padUnrolledWidthM: 0,
                        padOdM: Math.round(Math.min(odM * 0.92, Math.max(spec.nozzleOdM + 0.08, spec.nozzleOdM * 1.5)) * 1e4) / 1e4,
                        repadThicknessM: spec.wallThicknessM,
                      }
                    : { ...spec, padOdM: 0, padUnrolledWidthM: 0, repadThicknessM: 0 },
                )
              }
            />
            <span>Round pad</span>
          </label>
        )}
      </div>

      {host === "ELLIPSOIDAL_HEAD" && (
        <p role="status" className="text-slate-300">
          Equivalent radius is separate from the head depth and used only for the WRC hand formula.
        </p>
      )}
      {(spec.padOdM ?? 0) > 0 && attKind === "trunnion" && (
        <p role="status" className="text-amber-300">Round pad: stress at the pad edge is not read</p>
      )}
      {(spec.additionalAttachments?.length ?? 0) > 0 && (
        <p role="status" className="text-amber-300">
          The first attachment can be changed. The others are read-only in this version.
        </p>
      )}
      {refused && <p role="alert" className="text-red-300">{refused}</p>}
    </div>
  );
}

/** Lazy-loaded Pressure Vessel 2D drawing & template workspace tab (section 7.3). */
export function VesselTab({ doc, selectedNodeIds, onRebuildPvSpec, onCreatePvComponent }: VesselTabProps) {
  const TypedBar = PartTemplateBar as (props: PartTemplateBarProps<VesselTemplate>) => ReturnType<typeof PartTemplateBar>;
  const hasVesselBody = doc.rootNodeIds.some((id) => doc.nodes[id] && isVesselTabNode(doc.nodes[id]));

  return (
    <PartTab
      title="Pressure Vessel"
      topNote={VESSEL_TOP_NOTE}
      doc={doc}
      selectedNodeIds={selectedNodeIds}
      displayUnit={doc.displayUnit}
      belongs={isVesselTabNode}
      defaultSpec={makeDefaultPvSpec("closed_vessel")}
      drawingFor={(spec) => {
        if (spec.kind === "closed_vessel") return { drawing: closedVesselDrawing };
        if (spec.kind === "vessel_skirt") return { drawing: skirtDrawing };
        if (spec.kind === "pressure_vessel" || spec.kind === "nozzle_tee") {
          return { drawing: legacyVesselDrawing, readOnlyReason: LEGACY_VESSEL_REASON };
        }
        return {
          drawing: spec.hostShape && spec.hostShape !== "CYLINDER" ? curvedHostDrawing : trunnionDrawing,
        };
      }}
      onRebuildPvSpec={onRebuildPvSpec}
      onCreatePvComponent={onCreatePvComponent}
      renderTemplateBar={({ spec, onLoad }) => (
        <div className="space-y-2">
          <TypedBar
            spec={spec}
            onLoad={(next) => loadVesselTemplate(next, onLoad, onCreatePvComponent)}
            store={vesselTemplateStore}
            starters={VESSEL_STARTERS}
            schema={VESSEL_TEMPLATE_SCHEMA}
            fileSuffix=".vessel-templates.json"
            word="vessel"
            selectLabel="Vessel template"
            fileLabel="Vessel template file"
            saveLabel="Save this vessel as"
            placeholder="For example: 500 ID 2:1 closed vessel"
            startersLabel="Starters (closed vessels and attachments)"
            error={vesselTabError(spec)}
            toTemplate={toVesselTemplate}
            applyTemplate={applyVesselTemplate}
            copyTemplate={copyVesselTemplate}
          />
          {!hasVesselBody && (
            <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
              <button
                type="button"
                className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700"
                onClick={() => onCreatePvComponent(applyVesselTemplate(makeDefaultPvSpec("closed_vessel"), VESSEL_STARTERS[3]))}
              >
                Create nozzle on 2:1 head
              </button>
              <button
                type="button"
                className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700"
                onClick={() => onCreatePvComponent(applyVesselTemplate(makeDefaultPvSpec("closed_vessel"), VESSEL_STARTERS[9]))}
              >
                Create lug on cylinder
              </button>
              <button
                type="button"
                className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700"
                onClick={() => onCreatePvComponent(makeDefaultPvSpec("vessel_skirt"))}
              >
                Create skirt junction
              </button>
            </div>
          )}
        </div>
      )}
      renderExtraControls={({ spec, onCommit }) => <VesselExtraControls spec={spec} onCommit={onCommit} onCreate={onCreatePvComponent} />}
    />
  );
}
