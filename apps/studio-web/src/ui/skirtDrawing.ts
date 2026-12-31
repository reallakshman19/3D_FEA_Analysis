import { reducedWall } from "@g3d/core-contracts";
import type { Drawing, DrawingNote, Outline, PartHandle, PartSize } from "./partDrawingModel";
import type { PvComponentSpec } from "./pvPipingTypes";
import { vesselSkirtError } from "./vesselSkirtSpec";

const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const toM = (mm: number) => Math.round(mm * 1e9) / 1e12;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1],
];

function stateOf(spec: PvComponentSpec) {
  const a = spec.innerDiameterM * 500;
  const ts = spec.wallThicknessM * 1000;
  const th = (spec.headWallM ?? 0) * 1000;
  const ri = (spec.skirtInsideRadiusM ?? 0) * 1000;
  const tsk = (spec.skirtWallM ?? 0) * 1000;
  const H = (spec.skirtHeightM ?? 0) * 1000;
  const w = (spec.junctionDepthM ?? 0) * 1000;
  const L = spec.lengthM * 1000;
  const sector = spec.sectorAngleDeg ?? 2;
  const shellOuter = a + ts;
  const skirtOuter = ri + tsk;
  const ringOuter = Math.max(shellOuter, skirtOuter);
  const b = a * 0.5;
  return { a, ts, th, ri, tsk, H, w, L, sector, shellOuter, skirtOuter, ringOuter, b };
}

/** True normal-offset outer 2:1 elliptical head polygon below the junction ring (y = -w downward). */
function trueOffsetHeadPoly(a: number, b: number, w: number, th: number, steps = 32): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const phi = (Math.PI * 0.5 * i) / steps;
    const qr = Math.cos(phi) / Math.max(1e-6, a);
    const qz = Math.sin(phi) / Math.max(1e-6, b);
    const n = Math.hypot(qr, qz) || 1;
    out.push([a * Math.cos(phi) + (th * qr) / n, -w - b * Math.sin(phi) - (th * qz) / n]);
  }
  for (let i = steps; i >= 0; i -= 1) {
    const phi = (Math.PI * 0.5 * i) / steps;
    out.push([a * Math.cos(phi), -w - b * Math.sin(phi)]);
  }
  return out;
}

/** 2D engineering drawing for a welded vessel/skirt junction slice (V-6). */
export const skirtDrawing: Drawing = {
  views: () => [{ id: "section", label: "Junction section" }],

  sizes(spec): PartSize[] {
    const { a, ts, th, ri, tsk, H, w, L, sector } = stateOf(spec);
    return [
      { key: "inside-diameter", label: "Vessel inside diameter", value: round6(2 * a), unit: "mm" },
      { key: "shell-wall", label: "Shell wall", value: round6(ts), unit: "mm" },
      { key: "shell-length", label: "Upper shell length", value: round6(L), unit: "mm" },
      { key: "head-wall", label: "Head normal wall", value: round6(th), unit: "mm" },
      { key: "skirt-radius", label: "Skirt inside radius", value: round6(ri), unit: "mm" },
      { key: "skirt-wall", label: "Skirt wall", value: round6(tsk), unit: "mm" },
      { key: "skirt-height", label: "Skirt height", value: round6(H), unit: "mm" },
      { key: "junction-depth", label: "Junction ring depth", value: round6(w), unit: "mm" },
      { key: "sector", label: "Axisymmetric slice", value: round6(sector), unit: "deg" },
    ];
  },

  handles(spec): PartHandle[] {
    const { a, ts, th, ri, H, w, L, shellOuter, skirtOuter, ringOuter, b } = stateOf(spec);
    return [
      { id: "shell-bore", label: "Vessel inside bore", x: a, y: L * 0.5, across: "inside-diameter" },
      { id: "shell-wall", label: "Shell outside wall", x: shellOuter, y: L * 0.5, across: "shell-wall" },
      { id: "shell-top", label: "Upper shell end", x: a + ts * 0.5, y: L, along: "shell-length" },
      { id: "head-crown", label: "Head outside crown", x: 0, y: -w - b - th, along: "head-wall" },
      { id: "junction-bottom", label: "Junction ring bottom", x: ringOuter, y: -w, along: "junction-depth" },
      { id: "skirt-inside", label: "Skirt inside wall", x: ri, y: -w - H * 0.5, across: "skirt-radius" },
      { id: "skirt-wall", label: "Skirt outside wall", x: skirtOuter, y: -w - H * 0.5, across: "skirt-wall" },
      { id: "skirt-bottom", label: "Skirt bottom", x: (ri + skirtOuter) * 0.5, y: -w - H, along: "skirt-height" },
    ];
  },

  outlines(spec): Outline[] {
    const { a, ts, th, ri, H, w, L, shellOuter, skirtOuter, ringOuter, b } = stateOf(spec);
    const metalPolys: [number, number][][] = [
      rect(a, 0, shellOuter, L),
      rect(a, -w, ringOuter, 0),
      rect(ri, -w - H, skirtOuter, -w),
      trueOffsetHeadPoly(a, b, w, th),
    ];
    const hasLoss = ts > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
    const usedTs = hasLoss ? Math.max(0, reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000) : ts;
    const out: Outline[] = [
      { kind: "metal", path: metalPolys },
      {
        kind: "axis",
        path: [
          [[0, -w - Math.max(H, b + th) - 25], [0, L + 25]],
          [[0, 0], [ringOuter + 25, 0]],
        ],
      },
    ];
    if (hasLoss && shellOuter - usedTs > a + 1e-6) {
      out.push({ kind: "lost", path: [rect(a, 0, shellOuter - usedTs, L)] });
    }
    return out;
  },

  notes(spec): DrawingNote[] {
    const { ringOuter, skirtOuter, w, H, sector } = stateOf(spec);
    return [
      {
        x: Math.max(ringOuter, skirtOuter) + 25,
        y: -w - Math.min(H * 0.25, 220),
        text: `Slice of ${round6(sector)} degrees (2 to 30 degrees)`,
        anchor: "end",
      },
    ];
  },

  valueAt(spec, key, x, y) {
    const { a, ri, w, b } = stateOf(spec);
    switch (key) {
      case "inside-diameter": return 2 * x;
      case "shell-wall": return x - a;
      case "shell-length": return y;
      case "head-wall": return -y - w - b;
      case "skirt-radius": return x;
      case "skirt-wall": return x - ri;
      case "skirt-height": return -y - w;
      case "junction-depth": return -y;
      default: return spec.sectorAngleDeg ?? 2;
    }
  },

  withSize(spec, key, value) {
    const m = toM(value);
    const aM = spec.innerDiameterM * 0.5;
    const riM = spec.skirtInsideRadiusM ?? 0;
    switch (key) {
      case "inside-diameter": return { ...spec, innerDiameterM: m };
      case "shell-wall": return { ...spec, wallThicknessM: m };
      case "shell-length": return { ...spec, lengthM: m };
      case "head-wall": return { ...spec, headWallM: m };
      case "skirt-radius": return { ...spec, skirtInsideRadiusM: m };
      case "skirt-wall": return { ...spec, skirtWallM: m };
      case "skirt-height": return { ...spec, skirtHeightM: m };
      case "junction-depth": return { ...spec, junctionDepthM: m };
      case "sector": return { ...spec, sectorAngleDeg: round6(value) };
      default: return { ...spec, innerDiameterM: 2 * aM, skirtInsideRadiusM: riM };
    }
  },

  error(spec) {
    const err = vesselSkirtError(spec);
    if (err) return err.replace(/^Error:\s*/, "");
    if ([spec.innerDiameterM, spec.lengthM, spec.skirtInsideRadiusM ?? 0, spec.skirtHeightM ?? 0].some((v) => v > 100) ||
        [spec.wallThicknessM, spec.headWallM ?? 0, spec.skirtWallM ?? 0, spec.junctionDepthM ?? 0].some((v) => v > 10)) {
      return "Size exceeds the 100 m modeling range.";
    }
    return null;
  },
};
