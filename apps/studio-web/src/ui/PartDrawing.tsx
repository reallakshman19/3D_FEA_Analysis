import { reducedWall, type DisplayUnit } from "@g3d/core-contracts";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  beginPartDrag,
  displayStepFor,
  ensureMinPixelSpan,
  formatSizeValue,
  frameForDrawing,
  parseTypedSize,
  stepHandleAxis,
  typeSize,
  updatePartDrag,
  type DragSession,
  type Drawing,
  type Outline,
  type PartHandle,
  type PartSize,
  type SizeKey,
} from "./partDrawingModel";
import type { PvComponentSpec } from "./pvPipingTypes";
import { formatLength } from "./units";

export interface PartDrawingProps {
  drawing: Drawing;
  spec: PvComponentSpec;
  view: string;
  displayUnit: DisplayUnit;
  onCommit: (next: PvComponentSpec) => void;
  onSelectRef?: (ref: string) => void;
  readOnlyReason?: string;
  nominalWallM?: number;
  onSelectHandle?: (handleId: string | null) => void;
}

const n = (v: number) => v.toFixed(2);
const UNIT_TEXT = (unit: "mm" | "deg", displayUnit: DisplayUnit) => (unit === "deg" ? "deg" : displayUnit);

function outlineStyle(kind: Outline["kind"]): { fill: string; stroke: string; strokeWidth: number; dash?: string } {
  switch (kind) {
    case "metal": return { fill: "url(#part-cut-hatch)", stroke: "#e2e8f0", strokeWidth: 1.6 };
    case "pipe": return { fill: "#1e293b", stroke: "#94a3b8", strokeWidth: 1.5 };
    case "pad": return { fill: "rgba(180,83,9,0.35)", stroke: "#fbbf24", strokeWidth: 1.6 };
    case "weld": return { fill: "none", stroke: "#fcd34d", strokeWidth: 3.5 };
    case "axis": return { fill: "none", stroke: "#64748b", strokeWidth: 1.2, dash: "12 3 2 3" };
    case "lost": return { fill: "rgba(244,63,94,0.16)", stroke: "#fb7185", strokeWidth: 1.2, dash: "5 4" };
  }
}

function SizeEditor({
  size,
  displayUnit,
  disabled,
  onConfirm,
}: {
  size: PartSize;
  displayUnit: DisplayUnit;
  disabled?: boolean;
  onConfirm: (nextVal: number) => string | null;
}) {
  const shown = formatSizeValue(size.value, size.unit, displayUnit);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    setDraftText(null);
    setRefused(null);
  }, [size.key, size.value, displayUnit]);

  const confirm = () => {
    if (draftText === null) return;
    if (draftText.trim() === shown) {
      setDraftText(null);
      setRefused(null);
      return;
    }
    const val = parseTypedSize(draftText, size.unit, displayUnit);
    const err = onConfirm(val);
    if (err) {
      setRefused(err);
    } else {
      setDraftText(null);
      setRefused(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <label className="flex items-center gap-1.5 text-slate-200">
        <span>{size.label} ({UNIT_TEXT(size.unit, displayUnit)})</span>
        <input
          type="text"
          inputMode="decimal"
          aria-label={size.label}
          disabled={disabled || Boolean(size.readOnly)}
          value={draftText ?? shown}
          onChange={(e) => {
            setDraftText(e.target.value);
            if (refused) setRefused(null);
          }}
          onBlur={confirm}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              confirm();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setDraftText(null);
              setRefused(null);
            }
          }}
          className="w-24 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono text-slate-100 disabled:opacity-50"
        />
      </label>
      {size.readOnly && <span className="text-slate-400">{size.readOnly}</span>}
      {refused && <span role="alert" className="text-red-400">{refused}</span>}
    </div>
  );
}

/** Interactive 2D engineering drawing sheet with scale-locked drag, keyboard step edits, and clickable dimension labels. */
export function PartDrawing({
  drawing,
  spec,
  view,
  displayUnit,
  onCommit,
  onSelectRef,
  readOnlyReason,
  nominalWallM,
  onSelectHandle,
}: PartDrawingProps) {
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [selectedHandleId, setSelectedHandleId] = useState<string | null>(null);
  const [selectedSizeKey, setSelectedSizeKey] = useState<SizeKey | null>(null);
  const [arrowError, setArrowError] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);
  const dragRef = useRef<DragSession | null>(null);

  const shownSpec = drag ? drag.spec : spec;
  const sizes = useMemo(() => drawing.sizes(shownSpec), [drawing, shownSpec]);
  const handles = useMemo(() => drawing.handles(shownSpec, view), [drawing, shownSpec, view]);
  const outlines = useMemo(() => drawing.outlines(shownSpec, view), [drawing, shownSpec, view]);
  const notes = useMemo(() => drawing.notes?.(shownSpec, view) ?? [], [drawing, shownSpec, view]);

  const computedFrame = useMemo(() => frameForDrawing(outlines, handles), [outlines, handles]);
  const frame = drag ? drag.frame : computedFrame;

  const selectedHandle = handles.find((h) => h.id === selectedHandleId) ?? null;
  const activeKeys = useMemo(() => {
    const keys: SizeKey[] = [];
    if (selectedSizeKey) keys.push(selectedSizeKey);
    if (selectedHandle?.across && !keys.includes(selectedHandle.across)) keys.push(selectedHandle.across);
    if (selectedHandle?.along && !keys.includes(selectedHandle.along)) keys.push(selectedHandle.along);
    return keys;
  }, [selectedSizeKey, selectedHandle]);
  const activeSizes = activeKeys.map((k) => sizes.find((s) => s.key === k)).filter((s): s is PartSize => Boolean(s));

  const setDragSession = (next: DragSession | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  useEffect(() => {
    if (!drag) return;
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        draggingRef.current = false;
        setDragSession(null);
      }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [drag]);

  const pointerModelPoint = (e: PointerEvent, activeFrame: typeof frame) => {
    const inv = svgRef.current?.getScreenCTM()?.inverse();
    if (!inv) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(inv);
    return { x: activeFrame.mx(pt.x), y: activeFrame.my(pt.y) };
  };

  const selectHandle = (h: PartHandle) => {
    setSelectedHandleId(h.id);
    setSelectedSizeKey(h.across ?? h.along ?? null);
    setArrowError(null);
    onSelectHandle?.(h.id);
  };

  const selectSizeLabel = (key: SizeKey) => {
    setSelectedSizeKey(key);
    const matching = handles.find((h) => h.across === key || h.along === key);
    setSelectedHandleId(matching?.id ?? null);
    setArrowError(null);
    onSelectHandle?.(matching?.id ?? null);
  };

  const onHandleDown = (e: PointerEvent<SVGCircleElement>, h: PartHandle) => {
    if (readOnlyReason || e.button !== 0) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    draggingRef.current = true;
    selectHandle(h);
    setDragSession(beginPartDrag(spec, h, computedFrame));
  };

  const onSvgMove = (e: PointerEvent<SVGSVGElement>) => {
    const cur = dragRef.current;
    if (!draggingRef.current || !cur) return;
    const pt = pointerModelPoint(e, cur.frame);
    if (!pt) return;
    const key = cur.handle.across ?? cur.handle.along;
    const unit = sizes.find((s) => s.key === key)?.unit ?? "mm";
    const step = displayStepFor(unit, displayUnit, e.shiftKey);
    setDragSession(updatePartDrag(drawing, cur, pt, step));
  };

  const onSvgUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const committed = dragRef.current?.spec;
    setDragSession(null);
    if (committed && JSON.stringify(committed) !== JSON.stringify(spec)) onCommit(committed);
  };

  const onHandleKeyDown = (e: KeyboardEvent<SVGCircleElement>, h: PartHandle) => {
    if (e.key === "Escape") {
      if (draggingRef.current) {
        draggingRef.current = false;
        setDragSession(null);
      }
      return;
    }
    if (readOnlyReason) return;
    const acrossDir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const alongDir = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    const axis = acrossDir !== 0 && h.across ? "across" : alongDir !== 0 && h.along ? "along" : null;
    if (!axis) return;
    const dir = (axis === "across" ? acrossDir : alongDir) as -1 | 1;
    const key = axis === "across" ? h.across! : h.along!;
    const unit = sizes.find((s) => s.key === key)?.unit ?? "mm";
    e.preventDefault();
    e.stopPropagation();
    const res = stepHandleAxis(drawing, spec, h, axis, dir, displayStepFor(unit, displayUnit, e.shiftKey));
    if (res.error) {
      setArrowError(res.error);
    } else {
      setArrowError(null);
      if (JSON.stringify(res.spec) !== JSON.stringify(spec)) onCommit(res.spec);
    }
  };

  const wallM = nominalWallM ?? shownSpec.wallThicknessM;
  const hasWallLoss =
    wallM > 0 && (shownSpec.corrosionAllowanceM > 0 || (shownSpec.millTolerancePct ?? 0) > 0);
  const usedWallM = hasWallLoss
    ? Math.max(0, reducedWall(wallM, shownSpec.millTolerancePct ?? 0, shownSpec.corrosionAllowanceM))
    : wallM;
  const canTickReducedWall =
    shownSpec.kind === "pipe_shoe" ||
    (shownSpec.kind === "nozzle_on_shell" &&
      (!shownSpec.hostShape || shownSpec.hostShape === "CYLINDER") &&
      shownSpec.attachmentKind === "trunnion" &&
      shownSpec.trunnionConstruction === "HOLLOW");
  const customWallNote = drawing.usedWallNote?.(shownSpec, displayUnit) ?? null;
  const usedLenText = formatLength(usedWallM, displayUnit, displayUnit === "mm" ? 2 : 4);
  const wallNote = !hasWallLoss
    ? ""
    : customWallNote ??
      (canTickReducedWall
        ? ` Drawn full. The dashed band is corrosion and mill tolerance. The analysis uses the full wall, unless you tick the reduced wall under Simulate. Then it uses ${usedLenText}.`
        : ` Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: ${usedLenText}.`);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1.5">
        {sizes.map((s) => {
          const active = activeKeys.includes(s.key);
          const shown = formatSizeValue(s.value, s.unit, displayUnit);
          return (
            <button
              key={s.key}
              type="button"
              data-size-label={s.key}
              onClick={() => selectSizeLabel(s.key)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                active ? "bg-sky-800/70 text-sky-100 ring-1 ring-sky-500" : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              {s.label}: <span className="font-mono">{shown}</span> {UNIT_TEXT(s.unit, displayUnit)}
            </button>
          );
        })}
      </div>

      {activeSizes.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 rounded border border-slate-800 bg-slate-950/90 px-2.5 py-1.5">
          {activeSizes.map((s) => (
            <SizeEditor
              key={s.key}
              size={s}
              displayUnit={displayUnit}
              disabled={Boolean(readOnlyReason)}
              onConfirm={(valMmOrDeg) => {
                const res = typeSize(drawing, spec, s.key, valMmOrDeg);
                if (res.error !== null) return res.error;
                onCommit(res.spec);
                return null;
              }}
            />
          ))}
        </div>
      )}

      {(drag?.stoppedBy || arrowError) && (
        <p role="status" className="rounded border border-amber-700/70 bg-amber-950/60 px-2.5 py-1 text-[11px] text-amber-200">
          {drag?.stoppedBy ?? arrowError}
        </p>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${frame.width} ${frame.height}`}
        className="min-h-[280px] w-full flex-1 touch-none select-none rounded border border-slate-800 bg-slate-950"
        role="group"
        aria-label={`2D drawing, ${view}`}
        onPointerMove={onSvgMove}
        onPointerUp={onSvgUp}
        onPointerCancel={() => {
          draggingRef.current = false;
          setDragSession(null);
        }}
      >
        <defs>
          <pattern id="part-cut-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line y2="8" stroke="#475569" strokeWidth="1" />
          </pattern>
        </defs>

        {outlines.map((o, oi) => {
          const st = outlineStyle(o.kind);
          const closed = o.kind !== "axis" && o.kind !== "weld";
          const clickable = Boolean(o.ref && onSelectRef);
          return (
            <g
              key={`${o.kind}-${oi}`}
              data-outline-kind={o.kind}
              data-outline-ref={o.ref}
              onClick={clickable ? () => onSelectRef!(o.ref!) : undefined}
              className={clickable ? "cursor-pointer" : undefined}
            >
              {o.path.map((seg, si) => {
                const rawPts: [number, number][] = seg.map(([x, y]) => [frame.sx(x), frame.sy(y)]);
                const pts = closed && (o.kind === "metal" || o.kind === "pipe" || o.kind === "pad")
                  ? ensureMinPixelSpan(rawPts, 2)
                  : rawPts;
                const d =
                  pts.map(([px, py], pi) => `${pi === 0 ? "M" : "L"}${n(px)},${n(py)}`).join(" ") +
                  (closed && pts.length >= 3 ? " Z" : "");
                return (
                  <g key={si}>
                    {clickable && (
                      <path
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                        pointerEvents="stroke"
                      />
                    )}
                    <path
                      d={d}
                      fill={st.fill}
                      stroke={st.stroke}
                      strokeWidth={st.strokeWidth}
                      strokeDasharray={st.dash}
                      strokeLinecap={o.kind === "weld" ? "round" : undefined}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {notes.map((note, idx) => (
          <text
            key={idx}
            x={n(frame.sx(note.x))}
            y={n(frame.sy(note.y))}
            textAnchor={note.anchor ?? "middle"}
            className="fill-slate-300 text-[13px]"
          >
            {note.text}
          </text>
        ))}

        {!readOnlyReason &&
          handles.map((h) => {
            const active = h.id === selectedHandle?.id;
            return (
              <circle
                key={h.id}
                cx={n(frame.sx(h.x))}
                cy={n(frame.sy(h.y))}
                r="7"
                tabIndex={0}
                role="button"
                aria-label={`${h.label}, drag or use the arrow keys`}
                data-handle={h.id}
                strokeWidth="1.5"
                className={`cursor-move stroke-white outline-none focus-visible:stroke-[4] ${
                  active ? "fill-sky-400" : "fill-sky-700 hover:fill-sky-500"
                }`}
                onFocus={() => selectHandle(h)}
                onPointerDown={(e) => onHandleDown(e, h)}
                onKeyDown={(e) => onHandleKeyDown(e, h)}
              />
            );
          })}
      </svg>

      <p className="text-[10px] text-slate-400">
        Drag a blue point, or click a size and type it. Steps are {displayUnit === "in" ? "1/16 in." : "1 mm"}, a tenth of that with Shift.
        {wallNote}
      </p>
    </div>
  );
}
