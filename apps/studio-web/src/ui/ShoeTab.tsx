import { useEffect, useState } from "react";
import {
  defaultShoe,
  isEvenShoe,
  MAX_SHOE_PLATES,
  SHOE_ARRANGEMENTS,
  shoePad,
  shoePlateCounts,
  shoePlates,
  type Generic3dDocument,
  type ShoeCarrier,
  type ShoeDimensions,
  type SolidNode,
} from "@g3d/core-contracts";
import { findTabNode, PartTab } from "./PartTab";
import { makeDefaultPvSpec, readPvSpecFromNode } from "./pvPipingBuilder";
import {
  matchPipeSize,
  PIPE_SCHEDULE_TABLE,
  PIPE_SCHEDULES,
  type PipeScheduleName,
} from "./pvPipingLibrary";
import type { PvComponentSpec } from "./pvPipingTypes";
import { shoeError } from "./pvShoeBuilder";
import { SHOE_ASSUMED_STARTERS_NOTE, shoeDrawing } from "./shoeDrawing";
import {
  addShoePlate,
  chooseShoeLayout,
  growShoePad,
  removeShoePlate,
  setShoeCounts,
  setShoePad,
  type ShoeLayoutChoice,
} from "./shoePartsEdit";
import { pickShoePipe } from "./ShoePipeFields";
import { ShoeTemplateBar } from "./ShoeTemplateBar";
import { ShoeWeldList } from "./ShoeWeldList";
import { metersToDisplay } from "./units";

export interface ShoeTabProps {
  doc: Generic3dDocument;
  selectedNodeIds: string[];
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
  onCreatePvComponent: (spec: PvComponentSpec) => void;
}

const BUTTON = "rounded bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40";

function ShoeExtraControls({
  doc,
  node,
  spec,
  onCommit,
  selectedHandleId,
}: {
  doc: Generic3dDocument;
  node: SolidNode;
  spec: PvComponentSpec;
  onCommit: (next: PvComponentSpec) => void;
  selectedHandleId: string | null;
}) {
  const displayUnit = doc.displayUnit;
  const d = spec.shoe ?? defaultShoe();
  const carrier: ShoeCarrier = {
    outerRadiusM: spec.innerDiameterM / 2 + spec.wallThicknessM,
    wallM: spec.wallThicknessM,
    lengthM: spec.lengthM,
  };
  const plates = shoePlates(d);
  const pad = Boolean(shoePad(d));
  const even = isEvenShoe(d);
  const { webs, gussets } = shoePlateCounts(d);
  const { nps, schedule } = matchPipeSize(2 * carrier.outerRadiusM, carrier.wallM, spec.schedule);

  // The refused shoe belongs to the body as it was. After any other edit, offering it would undo that edit.
  const [refusal, setRefused] = useState<{ node: SolidNode; next: PvComponentSpec; error: string } | null>(null);
  const refused = refusal?.node === node ? refusal : null;
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedPlateId, setSelectedPlateId] = useState<string>(() => plates[plates.length - 1]?.id ?? "");
  const [confirmCounts, setConfirmCounts] = useState<{ webs: number; gussets: number } | null>(null);

  useEffect(() => {
    if (!selectedHandleId) return;
    const plate = plates.find((p) => selectedHandleId.startsWith(`${p.id}:`));
    if (plate) setSelectedPlateId(plate.id);
  }, [selectedHandleId, plates]);

  const activePlateId = plates.some((p) => p.id === selectedPlateId)
    ? selectedPlateId
    : (plates[plates.length - 1]?.id ?? "");

  const tryCommit = (next: PvComponentSpec) => {
    setNotice(null);
    setConfirmCounts(null);
    const err = shoeError(next);
    if (err) {
      setRefused({ node, next, error: err });
      return;
    }
    setRefused(null);
    onCommit(next);
  };

  const commitShoe = (shoe: ShoeDimensions) => tryCommit({ ...spec, shoe });

  const requestCount = (nextWebs: number, nextGussets: number) => {
    if (!Number.isInteger(nextWebs) || !Number.isInteger(nextGussets)) return;
    if (nextWebs < 0 || nextWebs > 8 || nextGussets < 0 || nextGussets > 8) return;
    if (nextWebs + nextGussets <= 0 || nextWebs + nextGussets > MAX_SHOE_PLATES) return;
    if (nextWebs === webs && nextGussets === gussets) return;
    if (!even) {
      setConfirmCounts({ webs: nextWebs, gussets: nextGussets });
      return;
    }
    commitShoe(setShoeCounts(d, nextWebs, nextGussets));
  };

  const addPlate = (kind: "web" | "gusset") => {
    setConfirmCounts(null);
    const next = addShoePlate(d, kind, carrier);
    if (!next) {
      setNotice("There is no free place for another plate.");
      return;
    }
    const added = shoePlates(next).find((p) => !plates.some((q) => q.id === p.id));
    if (added) setSelectedPlateId(added.id);
    commitShoe(next);
  };

  const stored = shoeError(spec);
  const broken = stored ? spec : refused?.next;
  const grown = (() => {
    if (!broken?.shoe || !shoePad(broken.shoe)) return null;
    const c: ShoeCarrier = {
      outerRadiusM: broken.innerDiameterM / 2 + broken.wallThicknessM,
      wallM: broken.wallThicknessM,
      lengthM: broken.lengthM,
    };
    const next = { ...broken, shoe: growShoePad(broken.shoe, c) };
    return shoeError(next) ? null : next;
  })();
  const show = (m: number) => Number(metersToDisplay(m, displayUnit).toFixed(displayUnit === "mm" ? 0 : 3));

  return (
    <div className="flex flex-col items-end gap-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Pipe size</span>
          <select
            aria-label="Pipe size"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={nps ?? ""}
            onChange={(e) => e.target.value && tryCommit(pickShoePipe(spec, e.target.value, schedule))}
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
            onChange={(e) => nps && e.target.value && tryCommit(pickShoePipe(spec, nps, e.target.value as PipeScheduleName))}
          >
            {!schedule && <option value="">Custom wall</option>}
            {PIPE_SCHEDULES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1">
          <span>Arrangement</span>
          <select
            aria-label="Shoe arrangement"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={d.arrangement ?? "padded"}
            onChange={(e) => commitShoe(chooseShoeLayout(d, e.target.value as ShoeLayoutChoice))}
          >
            <option value="padded">Padded E (existing)</option>
            {Object.entries(SHOE_ARRANGEMENTS).map(([k, v]) => (
              <option key={k} value={k}>
                Unpadded {k}: {v}
              </option>
            ))}
            <option value="two-webs">2 webs + 1 gusset (editable parts)</option>
            <option value="PARTS">
              {d.arrangement === "PARTS"
                ? `Custom parts: ${webs} web${webs === 1 ? "" : "s"}, ${gussets} gusset${gussets === 1 ? "" : "s"}${pad ? ", pad" : ""}`
                : "Custom parts (start from this layout)"}
            </option>
          </select>
        </label>

        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={pad}
            onChange={(e) => commitShoe(setShoePad(d, e.target.checked))}
          />
          <span>Reinforcing pad</span>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Webs</span>
          <input
            type="number"
            aria-label="Number of webs"
            min={0}
            max={8}
            step={1}
            value={webs}
            onChange={(e) => requestCount(Number(e.target.value), gussets)}
            className="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-right font-mono"
          />
        </label>

        <label className="flex items-center gap-1">
          <span>Gussets</span>
          <input
            type="number"
            aria-label="Number of gussets"
            min={0}
            max={8}
            step={1}
            value={gussets}
            onChange={(e) => requestCount(webs, Number(e.target.value))}
            className="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-right font-mono"
          />
        </label>

        <button
          type="button"
          className={BUTTON}
          disabled={plates.length >= MAX_SHOE_PLATES}
          onClick={() => addPlate("web")}
        >
          Add web
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={plates.length >= MAX_SHOE_PLATES}
          onClick={() => addPlate("gusset")}
        >
          Add gusset
        </button>

        <label className="flex items-center gap-1">
          <select
            aria-label="Plate to remove"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5"
            value={activePlateId}
            onChange={(e) => setSelectedPlateId(e.target.value)}
          >
            {plates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={BUTTON}
            disabled={plates.length < 2 || !activePlateId}
            onClick={() => activePlateId && commitShoe(removeShoePlate(d, activePlateId))}
          >
            Remove
          </button>
        </label>
      </div>

      {confirmCounts && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded border border-amber-700 bg-amber-950/60 px-2 py-1 text-amber-200">
          <span>
            Plates were placed one by one. Replace them with {confirmCounts.webs} web
            {confirmCounts.webs === 1 ? "" : "s"} and {confirmCounts.gussets} gusset
            {confirmCounts.gussets === 1 ? "" : "s"} spaced evenly?
          </span>
          <button
            type="button"
            className="rounded bg-amber-700 px-2 py-0.5 text-white hover:bg-amber-600"
            onClick={() => commitShoe(setShoeCounts(d, confirmCounts.webs, confirmCounts.gussets))}
          >
            Replace plates
          </button>
          <button type="button" className={BUTTON} onClick={() => setConfirmCounts(null)}>
            Cancel
          </button>
        </div>
      )}

      {(notice || stored || refused) && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-red-300">
          <span>{notice ?? stored ?? refused!.error}</span>
          {grown && (
            <button
              type="button"
              className="rounded bg-sky-700 px-2 py-0.5 text-white hover:bg-sky-600"
              onClick={() => {
                setRefused(null);
                onCommit(grown);
              }}
            >
              Make the pad {show(grown.shoe!.padLengthM)} × {show(grown.shoe!.padArcWidthM)} {displayUnit} so it fits
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Lazy-loaded Pipe Shoe 2D drawing & template workspace tab. */
export function ShoeTab({ doc, selectedNodeIds, onRebuildPvSpec, onCreatePvComponent }: ShoeTabProps) {
  const [weldPanelOpen, setWeldPanelOpen] = useState(false);
  const [selectedJointId, setSelectedJointId] = useState<string | null>(null);
  const [weldError, setWeldError] = useState<string | null>(null);

  return (
    <>
      <PartTab
        title="Pipe Shoe"
        doc={doc}
        selectedNodeIds={selectedNodeIds}
        displayUnit={doc.displayUnit}
        belongs={(n) => n.metadata?.pvKind === "pipe_shoe"}
        defaultSpec={makeDefaultPvSpec("pipe_shoe")}
        drawingFor={() => ({ drawing: shoeDrawing })}
        onRebuildPvSpec={onRebuildPvSpec}
        onCreatePvComponent={onCreatePvComponent}
        topNote={SHOE_ASSUMED_STARTERS_NOTE}
        renderTemplateBar={({ spec, onLoad }) => <ShoeTemplateBar spec={spec} onLoad={onLoad} />}
        onSelectRef={(ref) => {
          setSelectedJointId(ref);
          setWeldPanelOpen(true);
          setWeldError(null);
        }}
        renderExtraControls={({ node, spec, onCommit, selectedHandleId }) => (
          <div className="flex flex-wrap items-start gap-2">
            <ShoeExtraControls
              doc={doc}
              node={node}
              spec={spec}
              onCommit={onCommit}
              selectedHandleId={selectedHandleId}
            />
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                setWeldError(null);
                setWeldPanelOpen((v) => !v);
              }}
            >
              {weldPanelOpen ? "Close welds" : "Welds"}
            </button>
          </div>
        )}
      />

      {weldPanelOpen && (() => {
        const node = findTabNode(doc, selectedNodeIds, (n) => n.metadata?.pvKind === "pipe_shoe");
        const baseSpec = node ? readPvSpecFromNode(node) : null;
        if (!node || !baseSpec?.shoe) return null;
        const carrier: ShoeCarrier = {
          outerRadiusM: baseSpec.innerDiameterM / 2 + baseSpec.wallThicknessM,
          wallM: baseSpec.wallThicknessM,
          lengthM: baseSpec.lengthM,
        };
        return (
          <div
            role="region"
            aria-label="Shoe weld editor"
            className="absolute right-3 top-14 z-40 max-h-[82%] w-[360px] space-y-2 overflow-auto rounded-lg border border-slate-700 bg-slate-900 p-3 text-xs text-slate-200 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="font-semibold text-white">Weld editor</span>
              <button
                type="button"
                aria-label="Close weld editor"
                className={BUTTON}
                onClick={() => setWeldPanelOpen(false)}
              >
                Close
              </button>
            </div>
            {weldError && (
              <p role="alert" className="text-red-300">
                {weldError}
              </p>
            )}
            <ShoeWeldList
              shoe={baseSpec.shoe}
              carrier={carrier}
              displayUnit={doc.displayUnit}
              selectedJointId={selectedJointId}
              onSelectJoint={setSelectedJointId}
              defaultOpen
              onChange={(nextShoe) => {
                const nextSpec = { ...baseSpec, shoe: nextShoe };
                const err = shoeError(nextSpec);
                if (err) {
                  setWeldError(err);
                  return;
                }
                setWeldError(null);
                onRebuildPvSpec(node, nextSpec);
              }}
            />
          </div>
        );
      })()}
    </>
  );
}
