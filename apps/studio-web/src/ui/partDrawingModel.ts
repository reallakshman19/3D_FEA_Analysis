import type { DisplayUnit } from "@g3d/core-contracts";
import type { PvComponentSpec } from "./pvPipingTypes";
import { displayToMeters, metersToDisplay } from "./units";

export type SizeKey = string; // for example "wall", "station", "web-1:z"

export interface PartSize {
  key: SizeKey;
  label: string; // for example "Pipe wall"
  value: number; // mm, or degrees
  unit: "mm" | "deg";
  readOnly?: string; // the reason, when it cannot be changed
}

export interface PartHandle {
  id: string; // written on the point as data-handle
  label: string; // read aloud: "Pad edge"
  x: number;
  y: number; // mm, in the axes of the view
  across?: SizeKey; // the size that a sideways move changes
  along?: SizeKey; // the size that an up or down move changes
}

export interface Outline {
  kind: "metal" | "pipe" | "weld" | "pad" | "axis" | "lost";
  path: [number, number][][];
  ref?: string;
}

export interface PartView {
  id: string;
  label: string;
}

export interface DrawingNote {
  x: number;
  y: number;
  text: string;
  anchor?: "start" | "middle" | "end";
}

export interface Drawing {
  views(spec: PvComponentSpec): PartView[];
  sizes(spec: PvComponentSpec): PartSize[];
  handles(spec: PvComponentSpec, view: string): PartHandle[];
  outlines(spec: PvComponentSpec, view: string): Outline[];
  valueAt(spec: PvComponentSpec, key: SizeKey, x: number, y: number): number; // the size when its point is at x, y
  withSize(spec: PvComponentSpec, key: SizeKey, value: number): PvComponentSpec; // no limits applied here
  error(spec: PvComponentSpec): string | null; // the existing check of the part
  notes?(spec: PvComponentSpec, view: string): DrawingNote[];
  usedWallNote?(spec: PvComponentSpec, displayUnit: DisplayUnit): string | null;
}

const cleanNum = (v: number): number => Number(v.toFixed(9)) + 0;

/** Step size in mm (or degrees) for drag/arrow edits: 1 mm (0.1 with Shift), 1/16 in (1/160 with Shift), 1 deg (0.1 with Shift). */
export function displayStepFor(unit: "mm" | "deg", displayUnit: DisplayUnit, fine: boolean): number {
  if (unit === "deg") return fine ? 0.1 : 1;
  if (displayUnit === "in") return 25.4 / (fine ? 160 : 16);
  return fine ? 0.1 : 1;
}

/** Formats a stored mm or deg value for a typed field without losing inch precision on 1/160 in increments. */
export function formatSizeValue(value: number, unit: "mm" | "deg", displayUnit: DisplayUnit): string {
  if (!Number.isFinite(value)) return "";
  if (unit === "deg") return String(Number(value.toFixed(4)));
  const shown = metersToDisplay(value * 1e-3, displayUnit);
  const digits = displayUnit === "in" ? 5 : displayUnit === "mm" ? 3 : 5;
  return String(Number(shown.toFixed(digits)));
}

/** Parses a typed string in displayUnit (or deg) back into mm (or deg). Returns NaN on empty or invalid text. */
export function parseTypedSize(text: string, unit: "mm" | "deg", displayUnit: DisplayUnit): number {
  const trimmed = text.trim();
  if (!trimmed) return NaN;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return NaN;
  return unit === "deg" ? num : displayToMeters(num, displayUnit) * 1e3;
}

/** A typed size: taken exactly, or refused with the reason. Nothing is changed in silence. */
export function typeSize(
  d: Drawing,
  spec: PvComponentSpec,
  key: SizeKey,
  value: number,
): { spec: PvComponentSpec; error: null } | { spec: null; error: string } {
  const size = d.sizes(spec).find((s) => s.key === key);
  if (size?.readOnly) return { spec: null, error: size.readOnly };
  if (!Number.isFinite(value)) return { spec: null, error: "Enter a valid number." };
  const next = d.withSize(spec, key, value);
  const err = d.error(next);
  return err ? { spec: null, error: err } : { spec: next, error: null };
}

function stepOneKey(
  d: Drawing,
  cur: PvComponentSpec,
  key: SizeKey,
  rawWanted: number,
  step: number,
): { spec: PvComponentSpec; stoppedBy: string | null } {
  const size = d.sizes(cur).find((s) => s.key === key);
  if (size?.readOnly) return { spec: cur, stoppedBy: size.readOnly };
  if (!size || !Number.isFinite(rawWanted) || !(step > 0)) return { spec: cur, stoppedBy: null };

  const start = size.value;
  const nTarget = Math.round(rawWanted / step);
  const wanted = cleanNum(nTarget * step);
  if (Math.abs(wanted - start) < 1e-12) return { spec: cur, stoppedBy: null };

  const direct = d.withSize(cur, key, wanted);
  const directErr = d.error(direct);
  if (!directErr) return { spec: direct, stoppedBy: null };

  // If the starting spec itself had an error and the target failed too, keep start and report why.
  if (d.error(cur)) return { spec: cur, stoppedBy: directErr };

  const dir = wanted > start ? 1 : -1;
  const k0 = dir > 0 ? Math.floor(start / step + 1e-9) + 1 : Math.ceil(start / step - 1e-9) - 1;
  const count = dir > 0 ? nTarget - k0 + 1 : k0 - nTarget + 1;
  if (count <= 1) return { spec: cur, stoppedBy: directErr };

  const valAt = (i: number) => (i === 0 ? start : cleanNum((k0 + dir * (i - 1)) * step));
  let lo = 0;
  let hi = count;
  let best = cur;
  let lastErr = directErr;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const cand = d.withSize(cur, key, valAt(mid));
    const err = d.error(cand);
    if (!err) {
      lo = mid;
      best = cand;
    } else {
      hi = mid;
      lastErr = err;
    }
  }
  return { spec: best, stoppedBy: lastErr };
}

/** A dragged point: goes as far as the part allows, and says what stopped it. */
export function dragTo(
  d: Drawing,
  spec: PvComponentSpec,
  handle: PartHandle,
  to: { x?: number; y?: number },
  step: number,
): { spec: PvComponentSpec; stoppedBy: string | null } {
  let cur = spec;
  let stoppedBy: string | null = null;
  const x = to.x ?? handle.x;
  const y = to.y ?? handle.y;

  if (handle.across && handle.across === handle.along && (to.x !== undefined || to.y !== undefined)) {
    return stepOneKey(d, cur, handle.across, d.valueAt(cur, handle.across, x, y), step);
  }
  if (to.x !== undefined && handle.across) {
    const res = stepOneKey(d, cur, handle.across, d.valueAt(cur, handle.across, to.x, y), step);
    cur = res.spec;
    if (res.stoppedBy) stoppedBy = res.stoppedBy;
  }
  if (to.y !== undefined && handle.along) {
    const res = stepOneKey(d, cur, handle.along, d.valueAt(cur, handle.along, x, to.y), step);
    cur = res.spec;
    if (res.stoppedBy) stoppedBy = res.stoppedBy;
  }
  return { spec: cur, stoppedBy };
}

/** Steps one handle along one arrow direction (across = +/-1, along = +/-1) preserving non-grid fractional offsets. */
export function stepHandleAxis(
  d: Drawing,
  spec: PvComponentSpec,
  handle: PartHandle,
  axis: "across" | "along",
  dir: -1 | 1,
  step: number,
): { spec: PvComponentSpec; error: string | null } {
  const key = axis === "across" ? handle.across : handle.along;
  if (!key) return { spec, error: null };
  const size = d.sizes(spec).find((s) => s.key === key);
  if (!size) return { spec, error: null };
  if (size.readOnly) return { spec, error: size.readOnly };
  const nextVal = cleanNum(size.value + dir * step);
  const res = typeSize(d, spec, key, nextVal);
  return res.spec ? { spec: res.spec, error: null } : { spec, error: res.error };
}

export interface DrawingFrame {
  width: number;
  height: number;
  scale: number;
  sx: (xMm: number) => number;
  sy: (yMm: number) => number;
  mx: (px: number) => number;
  my: (py: number) => number;
}

/** Maps model coordinates (mm, y-up) to SVG viewport pixels (y-down) with margins. */
export function frameForDrawing(
  outlines: readonly Outline[],
  handles: readonly PartHandle[],
  width = 900,
  height = 640,
): DrawingFrame {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const cover = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const o of outlines) for (const seg of o.path) for (const [x, y] of seg) cover(x, y);
  for (const h of handles) cover(h.x, h.y);
  if (!Number.isFinite(minX)) {
    minX = -100;
    maxX = 100;
    minY = -100;
    maxY = 100;
  }
  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const padX = 130;
  const padY = 95;
  const scale = Math.min((width - 2 * padX) / spanX, (height - 2 * padY) / spanY);
  const cxModel = (minX + maxX) * 0.5;
  const cyModel = (minY + maxY) * 0.5;
  const cxSvg = width * 0.5;
  const cySvg = height * 0.5;
  return {
    width,
    height,
    scale,
    sx: (x) => cxSvg + (x - cxModel) * scale,
    sy: (y) => cySvg - (y - cyModel) * scale,
    mx: (px) => cxModel + (px - cxSvg) / scale,
    my: (py) => cyModel + (cySvg - py) / scale,
  };
}

/** Ensures a closed polygon in screen pixels is at least `minPx` wide and tall when nonzero (D-10). */
export function ensureMinPixelSpan(pts: readonly [number, number][], minPx = 2): [number, number][] {
  if (pts.length < 3) return pts.map(([x, y]) => [x, y]);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const kx = w > 1e-6 && w < minPx ? minPx / w : 1;
  const ky = h > 1e-6 && h < minPx ? minPx / h : 1;
  if (kx === 1 && ky === 1) return pts.map(([x, y]) => [x, y]);
  return pts.map(([x, y]) => [cx + (x - cx) * kx, cy + (y - cy) * ky]);
}

export interface DragSession {
  baseSpec: PvComponentSpec;
  spec: PvComponentSpec;
  handle: PartHandle;
  frame: DrawingFrame;
  stoppedBy: string | null;
}

/** Starts a local-state drag session from the current committed spec and locked frame. */
export function beginPartDrag(spec: PvComponentSpec, handle: PartHandle, frame: DrawingFrame): DragSession {
  return { baseSpec: spec, spec, handle, frame, stoppedBy: null };
}

/** Advances a drag session by always solving from `baseSpec` so prior limits do not stick. */
export function updatePartDrag(
  d: Drawing,
  session: DragSession,
  to: { x?: number; y?: number },
  step: number,
): DragSession {
  const { spec, stoppedBy } = dragTo(d, session.baseSpec, session.handle, to, step);
  return { ...session, spec, stoppedBy };
}
