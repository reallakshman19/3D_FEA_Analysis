import { reducedWall } from "@g3d/core-contracts";
import {
  closedVesselError,
  headInsideDepthM,
  vesselFromSpec,
  type HeadKind,
} from "./closedVessel";
import type { Drawing, DrawingNote, Outline, PartHandle, PartSize } from "./partDrawingModel";
import type { PvComponentSpec } from "./pvPipingTypes";

export { curvedHostDrawing } from "./curvedVesselDrawing";

const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const toM = (mm: number) => Math.round(mm * 1e9) / 1e12;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1],
];

function headLabel(kind: HeadKind): string {
  if (kind === "2to1") return "a / 2 (2:1 elliptical head)";
  if (kind === "hemispherical") return "a (hemispherical head)";
  return "0 (flat head)";
}

function capCurve(rEq: number, depth: number, y0: number, sign: 1 | -1, t0: number, t1: number, steps = 28): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = t0 + ((t1 - t0) * i) / steps;
    return [rEq * Math.sin(t), y0 + sign * depth * Math.cos(t)] as [number, number];
  });
}

function closedOutlines(spec: PvComponentSpec): Outline[] {
  const v = vesselFromSpec(spec);
  const a = v.insideDiameterM * 500;
  const ts = v.shellWallM * 1000;
  const ro = a + ts;
  const L = v.shellLengthM * 1000;
  const topW = v.top.wallM * 1000;
  const botW = v.bottom.wallM * 1000;
  const dTopIn = headInsideDepthM(v.top.kind, a);
  const dBotIn = headInsideDepthM(v.bottom.kind, a);
  const rTopOut = a + topW;
  const dTopOut = dTopIn + topW;
  const rBotOut = a + botW;
  const dBotOut = dBotIn + botW;

  const poly: [number, number][] = [];
  if (v.top.kind === "2to1" || v.top.kind === "hemispherical") {
    poly.push(...capCurve(rTopOut, dTopOut, L, 1, 0, Math.PI * 0.5));
    if (Math.abs(rTopOut - ro) > 1e-6) poly.push([ro, L]);
  } else if (v.top.kind === "flat") {
    poly.push([0, L + topW], [ro, L + topW]);
  } else {
    poly.push([ro, L]);
  }
  poly.push([ro, 0]);
  if (v.bottom.kind === "2to1" || v.bottom.kind === "hemispherical") {
    if (Math.abs(rBotOut - ro) > 1e-6) poly.push([rBotOut, 0]);
    poly.push(...capCurve(rBotOut, dBotOut, 0, -1, Math.PI * 0.5, 0));
  } else if (v.bottom.kind === "flat") {
    poly.push([ro, -botW], [0, -botW]);
  }

  if (v.bottom.kind === "2to1" || v.bottom.kind === "hemispherical") {
    poly.push(...capCurve(a, dBotIn, 0, -1, 0, Math.PI * 0.5));
  } else if (v.bottom.kind === "flat") {
    poly.push([0, 0], [a, 0]);
  } else {
    poly.push([a, 0]);
  }
  poly.push([a, L]);
  if (v.top.kind === "2to1" || v.top.kind === "hemispherical") {
    poly.push(...capCurve(a, dTopIn, L, 1, Math.PI * 0.5, 0));
  } else if (v.top.kind === "flat") {
    poly.push([0, L]);
  }

  const yMin = v.bottom.kind === "open" ? 0 : -(v.bottom.kind === "flat" ? botW : dBotOut);
  const yMax = L + (v.top.kind === "open" ? 0 : v.top.kind === "flat" ? topW : dTopOut);
  const out: Outline[] = [
    { kind: "metal", path: [poly] },
    { kind: "axis", path: [[[0, yMin - 20], [0, yMax + 20]], [[0, 0], [ro + 20, 0]]] },
  ];

  const hasLoss = ts > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
  if (hasLoss) {
    const mill = spec.millTolerancePct ?? 0;
    const deltaShell = ts - Math.max(0, reducedWall(v.shellWallM, mill, spec.corrosionAllowanceM) * 1000);
    if (deltaShell > 1e-6) {
      const rBand = Math.min(ro, a + deltaShell);
      out.push({ kind: "lost", path: [[[a, 0], [rBand, 0], [rBand, L], [a, L]]] });
    }
    for (const [endSign, head, y0, dIn] of [
      [1, v.top, L, dTopIn],
      [-1, v.bottom, 0, dBotIn],
    ] as const) {
      if (head.kind === "open") continue;
      const hw = head.wallM * 1000;
      const dh = Math.min(hw, hw - Math.max(0, reducedWall(head.wallM, mill, spec.corrosionAllowanceM) * 1000));
      if (dh <= 1e-6) continue;
      if (head.kind === "flat") {
        const yLost = y0 + endSign * dh;
        out.push({ kind: "lost", path: [rect(0, Math.min(y0, yLost), a, Math.max(y0, yLost))] });
      } else {
        out.push({
          kind: "lost",
          path: [[...capCurve(a, dIn, y0, endSign, 0, Math.PI * 0.5), ...capCurve(a + dh, dIn + dh, y0, endSign, Math.PI * 0.5, 0)]],
        });
      }
    }
  }
  return out;
}

/** 2D half-section engineering drawing (r >= 0, y = 0 lower shell end) for `closed_vessel` (section 7.3). */
export const closedVesselDrawing: Drawing = {
  views: () => [{ id: "section", label: "Half section" }],

  sizes(spec): PartSize[] {
    const v = vesselFromSpec(spec);
    const a = v.insideDiameterM * 500;
    const out: PartSize[] = [
      { key: "inside-diameter", label: "Inside diameter", value: round6(v.insideDiameterM * 1000), unit: "mm" },
      { key: "shell-wall", label: "Shell wall", value: round6(v.shellWallM * 1000), unit: "mm" },
      { key: "shell-length", label: "Shell length", value: round6(v.shellLengthM * 1000), unit: "mm" },
    ];
    if (v.top.kind !== "open") {
      out.push(
        { key: "top-wall", label: "Top head wall", value: round6(v.top.wallM * 1000), unit: "mm" },
        { key: "top-depth", label: "Top head depth", value: round6(headInsideDepthM(v.top.kind, a)), unit: "mm", readOnly: headLabel(v.top.kind) },
      );
    }
    if (v.bottom.kind !== "open") {
      out.push(
        { key: "bottom-wall", label: "Bottom head wall", value: round6(v.bottom.wallM * 1000), unit: "mm" },
        { key: "bottom-depth", label: "Bottom head depth", value: round6(headInsideDepthM(v.bottom.kind, a)), unit: "mm", readOnly: headLabel(v.bottom.kind) },
      );
    }
    return out;
  },

  handles(spec): PartHandle[] {
    const v = vesselFromSpec(spec);
    const a = v.insideDiameterM * 500;
    const ts = v.shellWallM * 1000;
    const L = v.shellLengthM * 1000;
    const handles: PartHandle[] = [
      { id: "shell-bore", label: "Shell inside bore", x: a, y: L * 0.5, across: "inside-diameter" },
      { id: "shell-wall", label: "Shell outside line", x: a + ts, y: L * 0.5, across: "shell-wall" },
      { id: "shell-length", label: "Upper joint line", x: a + ts * 0.5, y: L, along: "shell-length" },
    ];
    if (v.top.kind !== "open") {
      handles.push({ id: "top-head-wall", label: "Top head outside at axis", x: 0, y: L + headInsideDepthM(v.top.kind, a) + v.top.wallM * 1000, along: "top-wall" });
    }
    if (v.bottom.kind !== "open") {
      handles.push({ id: "bottom-head-wall", label: "Bottom head outside at axis", x: 0, y: -(headInsideDepthM(v.bottom.kind, a) + v.bottom.wallM * 1000), along: "bottom-wall" });
    }
    return handles;
  },

  outlines: closedOutlines,

  notes(spec): DrawingNote[] {
    const v = vesselFromSpec(spec);
    return v.bottom.kind === "open" ? [{ x: v.insideDiameterM * 250, y: -14, text: "y = 0 (open end)", anchor: "middle" }] : [];
  },

  valueAt(spec, key, x, y) {
    const v = vesselFromSpec(spec);
    const a = v.insideDiameterM * 500;
    const L = v.shellLengthM * 1000;
    if (key === "inside-diameter") return 2 * x;
    if (key === "shell-wall") return x - a;
    if (key === "shell-length") return y;
    if (key === "top-wall") return y - (L + headInsideDepthM(v.top.kind, a));
    if (key === "bottom-wall") return -y - headInsideDepthM(v.bottom.kind, a);
    return 0;
  },

  withSize(spec, key, value) {
    const v = vesselFromSpec(spec);
    const m = toM(value);
    const nextVessel =
      key === "inside-diameter" ? { ...v, insideDiameterM: m }
      : key === "shell-wall" ? { ...v, shellWallM: m }
      : key === "shell-length" ? { ...v, shellLengthM: m }
      : key === "top-wall" ? { ...v, top: { ...v.top, wallM: m } }
      : key === "bottom-wall" ? { ...v, bottom: { ...v.bottom, wallM: m } }
      : v;
    return {
      ...spec,
      innerDiameterM: nextVessel.insideDiameterM,
      wallThicknessM: nextVessel.shellWallM,
      lengthM: nextVessel.shellLengthM,
      vessel: nextVessel,
    };
  },

  error: (spec) => closedVesselError(vesselFromSpec(spec)),
};

/** Read-only 2D drawing for deprecated `pressure_vessel` and `nozzle_tee` bodies (V-9). */
export const legacyVesselDrawing: Drawing = {
  views: () => [{ id: "section", label: "Legacy section (read-only)" }],
  sizes(spec): PartSize[] {
    const ro = "Legacy body — click the button above to create a new closed vessel.";
    return [
      { key: "inside-diameter", label: "Inside diameter", value: round6(spec.innerDiameterM * 1000), unit: "mm", readOnly: ro },
      { key: "shell-wall", label: "Wall", value: round6(spec.wallThicknessM * 1000), unit: "mm", readOnly: ro },
      { key: "shell-length", label: "Length", value: round6(spec.lengthM * 1000), unit: "mm", readOnly: ro },
    ];
  },
  handles: () => [],
  outlines(spec): Outline[] {
    const ri = Math.max(40, spec.innerDiameterM * 500);
    const wt = Math.max(2, spec.wallThicknessM * 1000);
    const ro = ri + wt;
    const L = Math.max(80, spec.lengthM * 1000);
    if (spec.kind === "nozzle_tee") {
      const aRo = Math.min(ro * 0.92, spec.nozzleOdM * 500);
      const aRi = Math.max(8, aRo - spec.nozzleWallM * 1000);
      const H = Math.max(50, spec.nozzleHeightM * 1000);
      return [
        { kind: "metal", path: [rect(0, ri, L, ro), rect(0, -ro, L, -ri), rect(L * 0.5 - aRo, ro, L * 0.5 - aRi, ro + H), rect(L * 0.5 + aRi, ro, L * 0.5 + aRo, ro + H)] },
        { kind: "axis", path: [[[-20, 0], [L + 20, 0]], [[L * 0.5, -ro - 15], [L * 0.5, ro + H + 20]]] },
      ];
    }
    const aspect = spec.headType === "hemispherical" ? 1 : spec.headType === "flat" ? 0 : 0.5;
    const bIn = aspect * ri;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 6; i += 1) {
      const th = (i / 6) * (Math.PI * 0.5);
      pts.push([ro * Math.sin(th), -(bIn + (aspect > 0 ? wt : 0)) * Math.cos(th)]);
    }
    pts.push([ro, L], [ri, L]);
    for (let i = 6; i >= 0; i -= 1) {
      const th = (i / 6) * (Math.PI * 0.5);
      pts.push([ri * Math.sin(th), -bIn * Math.cos(th)]);
    }
    const out: Outline[] = [
      { kind: "metal", path: [pts] },
      { kind: "axis", path: [[[0, -bIn - wt - 20], [0, L + 25]]] },
    ];
    if (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0) {
      const dw = wt - Math.max(0, reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000);
      if (dw > 1e-6) out.push({ kind: "lost", path: [rect(ri, 0, Math.min(ro, ri + dw), L)] });
    }
    return out;
  },
  valueAt: () => 0,
  withSize: (spec) => spec,
  error: () => null,
};
