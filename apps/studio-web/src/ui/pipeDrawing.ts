import { reducedWall, type DisplayUnit } from "@g3d/core-contracts";
import type { Drawing, DrawingNote, Outline, PartHandle, PartSize } from "./partDrawingModel";
import { lookupPipeDimensionsM } from "./pvPipingLibrary";
import type { PvComponentSpec } from "./pvPipingTypes";
import { formatLength } from "./units";

const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const toM = (mm: number) => Math.round(mm * 1e9) / 1e12;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1],
];

function arc(r: number, a0: number, a1: number, steps = 32): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / steps;
    return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
  });
}

/** Validation for plain pipe parts (T-7): matches buildPvSolidNodes without silent clamping. */
export function pipeError(spec: PvComponentSpec): string | null {
  const { innerDiameterM: id, wallThicknessM: wt, lengthM: L } = spec;
  if (![id, wt, L].every(Number.isFinite)) return "All pipe sizes must be finite numbers.";
  if (id < 0.01 || wt < 0.002 || id + 2 * wt > 100 || wt > 10) {
    return "Pipe inside diameter must be at least 10 mm and wall at least 2 mm.";
  }
  if (spec.kind === "pipe_spool") {
    if (L < 0.01 || L > 100) return "Pipe length must be between 10 mm and 100 m.";
    if (spec.sectorAngleDeg !== undefined && (!Number.isFinite(spec.sectorAngleDeg) || spec.sectorAngleDeg < 2 || spec.sectorAngleDeg > 30)) {
      return "Analysis sector must be 2 to 30 degrees.";
    }
  } else if (spec.kind === "concentric_reducer") {
    const sm = lookupPipeDimensionsM(spec.smallNps, spec.smallSchedule);
    if (L < 0.08 || L > 100) return "Reducer length must be at least 80 mm.";
    if (id * 0.96 <= sm.idM + 1e-6) return "Large inside diameter must exceed the small end bore.";
  } else if (spec.kind === "pipe_elbow_90") {
    // Length field is not used by pipe_elbow_90 geometry.
  }
  return null;
}

/** 2D engineering drawing for straight pipe spool, concentric reducer, and 90° LR elbow (T-7). */
export const pipeDrawing: Drawing = {
  views: (spec) => [
    { id: "main", label: spec.kind === "pipe_elbow_90" ? "Elbow plane" : "Along the pipe" },
  ],

  sizes(spec): PartSize[] {
    const wt = spec.wallThicknessM * 1000;
    const od = spec.innerDiameterM * 1000 + 2 * wt;
    const L = spec.lengthM * 1000;
    const out: PartSize[] = [
      { key: "pipe-od", label: spec.kind === "concentric_reducer" ? "Large outside diameter" : "Pipe outside diameter", value: round6(od), unit: "mm" },
      { key: "pipe-wall", label: spec.kind === "concentric_reducer" ? "Large wall" : "Pipe wall", value: round6(wt), unit: "mm" },
    ];
    if (spec.kind === "pipe_spool" || spec.kind === "concentric_reducer") {
      out.push({ key: "pipe-length", label: "Length", value: round6(L), unit: "mm" });
    }
    if (spec.kind === "pipe_spool" && spec.sectorAngleDeg !== undefined) {
      out.push({ key: "sector", label: "Sector angle", value: round6(spec.sectorAngleDeg), unit: "deg", readOnly: "Analysis slice" });
    }
    if (spec.kind === "concentric_reducer") {
      const sm = lookupPipeDimensionsM(spec.smallNps, spec.smallSchedule);
      out.push(
        { key: "small-od", label: "Small outside diameter", value: round6(sm.odM * 1000), unit: "mm", readOnly: "Set with Small NPS and Schedule" },
        { key: "small-wall", label: "Small wall", value: round6(sm.wtM * 1000), unit: "mm", readOnly: "Set with Small NPS and Schedule" },
      );
    }
    if (spec.kind === "pipe_elbow_90") {
      out.push({ key: "bend-radius", label: "Bend radius", value: round6(1.5 * od), unit: "mm", readOnly: "1.5 x outside diameter" });
    }
    return out;
  },

  handles(spec): PartHandle[] {
    const ri = spec.innerDiameterM * 500;
    const wt = spec.wallThicknessM * 1000;
    const ro = ri + wt;
    const od = 2 * ro;
    const L = spec.lengthM * 1000;
    if (spec.kind === "pipe_elbow_90") {
      const rb = 1.5 * od;
      return [
        { id: "pipe-bore", label: "Elbow inside bore", x: rb - ri, y: 0, across: "pipe-wall" },
        { id: "pipe-od", label: "Elbow outside wall", x: rb + ro, y: 0, across: "pipe-od" },
      ];
    }
    return [
      { id: "pipe-od", label: "Pipe outside line", x: L * 0.2, y: ro, along: "pipe-od" },
      { id: "pipe-bore", label: "Pipe bore", x: L * 0.2, y: -ri, along: "pipe-wall" },
      { id: "pipe-end", label: "Right end", x: L, y: 0, across: "pipe-length" },
    ];
  },

  outlines(spec): Outline[] {
    const ri = spec.innerDiameterM * 500;
    const wt = spec.wallThicknessM * 1000;
    const ro = ri + wt;
    const od = 2 * ro;
    const L = spec.lengthM * 1000;
    const hasLoss = wt > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
    const usedWt = hasLoss ? reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000 : wt;

    if (spec.kind === "pipe_elbow_90") {
      const rb = 1.5 * od;
      const band = (rIn: number, rOut: number) => [...arc(rOut, 0, Math.PI / 2, 36), ...arc(rIn, Math.PI / 2, 0, 36)];
      const out: Outline[] = [
        { kind: "metal", path: [band(rb - ro, rb - ri), band(rb + ri, rb + ro)] },
        { kind: "axis", path: [arc(rb, 0, Math.PI / 2, 36)] },
      ];
      if (hasLoss && ro - usedWt > ri + 1e-6) {
        const dr = wt - usedWt;
        out.push({ kind: "lost", path: [band(rb - ri - dr, rb - ri), band(rb + ri, rb + ri + dr)] });
      }
      return out;
    }

    if (spec.kind === "concentric_reducer") {
      const sm = lookupPipeDimensionsM(spec.smallNps, spec.smallSchedule);
      const r2i = Math.min(ri * 0.96, sm.idM * 500);
      const r2o = r2i + sm.wtM * 1000;
      const tan = Math.min(L * 0.22, 40);
      const topWall: [number, number][] = [[0, ri], [tan, ri], [L - tan, r2i], [L, r2i], [L, r2o], [L - tan, r2o], [tan, ro], [0, ro]];
      const botWall: [number, number][] = topWall.map(([x, y]) => [x, -y]);
      const out: Outline[] = [
        { kind: "metal", path: [topWall, botWall] },
        { kind: "axis", path: [[[-20, 0], [L + 20, 0]]] },
      ];
      if (hasLoss) {
        const mill = spec.millTolerancePct ?? 0;
        const usedLarge = Math.max(0, reducedWall(spec.wallThicknessM, mill, spec.corrosionAllowanceM) * 1000);
        const usedSmall = Math.max(0, reducedWall(sm.wtM, mill, spec.corrosionAllowanceM) * 1000);
        const lostR1 = Math.min(ro, ro - usedLarge);
        const lostR2 = Math.min(r2o, r2o - usedSmall);
        if (lostR1 > ri + 1e-6 || lostR2 > r2i + 1e-6) {
          const topLost: [number, number][] = [
            [0, ri], [tan, ri], [L - tan, r2i], [L, r2i],
            [L, lostR2], [L - tan, lostR2], [tan, lostR1], [0, lostR1],
          ];
          out.push({ kind: "lost", path: [topLost, topLost.map(([x, y]) => [x, -y])] });
        }
      }
      return out;
    }

    const out: Outline[] = [
      { kind: "metal", path: [rect(0, ri, L, ro), rect(0, -ro, L, -ri)] },
      { kind: "axis", path: [[[-20, 0], [L + 20, 0]]] },
    ];
    if (hasLoss && ro - usedWt > ri + 1e-6) {
      const lostTop = ro - usedWt;
      out.push({ kind: "lost", path: [rect(0, ri, L, lostTop), rect(0, -lostTop, L, -ri)] });
    }
    return out;
  },

  notes(spec): DrawingNote[] {
    if (spec.kind === "pipe_elbow_90") {
      const rb = 1.5 * (spec.innerDiameterM * 1000 + 2 * spec.wallThicknessM * 1000);
      return [{ x: rb * 0.45, y: rb * 0.45, text: "R = 1.5 x outside diameter", anchor: "middle" }];
    }
    return [];
  },

  usedWallNote(spec, displayUnit: DisplayUnit): string | null {
    if (spec.kind !== "concentric_reducer") return null;
    if (!(spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0)) return null;
    const sm = lookupPipeDimensionsM(spec.smallNps, spec.smallSchedule);
    const mill = spec.millTolerancePct ?? 0;
    const dec = displayUnit === "mm" ? 2 : 4;
    const largeUsed = Math.max(0, reducedWall(spec.wallThicknessM, mill, spec.corrosionAllowanceM));
    const smallUsed = Math.max(0, reducedWall(sm.wtM, mill, spec.corrosionAllowanceM));
    return ` Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: ${formatLength(largeUsed, displayUnit, dec)} at the large end, ${formatLength(smallUsed, displayUnit, dec)} at the small end.`;
  },

  valueAt(spec, key, x, y) {
    const ri = spec.innerDiameterM * 500;
    const ro = ri + spec.wallThicknessM * 1000;
    if (spec.kind === "pipe_elbow_90") {
      const rb = 3 * ro;
      if (key === "pipe-od") return x / 2;
      if (key === "pipe-wall") return x - (rb - ro);
    }
    if (key === "pipe-od") return 2 * y;
    if (key === "pipe-wall") return y <= 0 ? ro - Math.abs(y) : ro + y;
    if (key === "pipe-length") return x;
    return spec.lengthM * 1000;
  },

  withSize(spec, key, value) {
    const roM = spec.innerDiameterM / 2 + spec.wallThicknessM;
    const m = toM(value);
    if (key === "pipe-od") return { ...spec, innerDiameterM: toM(value - 2 * spec.wallThicknessM * 1000) };
    if (key === "pipe-wall") return { ...spec, wallThicknessM: m, innerDiameterM: Math.round((2 * roM - 2 * m) * 1e12) / 1e12 };
    if (key === "pipe-length") return { ...spec, lengthM: m };
    return spec;
  },

  error: pipeError,
};
