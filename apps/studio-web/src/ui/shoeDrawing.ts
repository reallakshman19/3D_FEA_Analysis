import {
  defaultShoe,
  isEvenShoe,
  reducedWall,
  shoeJoints,
  shoePad,
  shoePlateCounts,
  shoePlates,
  shoeRect,
  type ShoeCarrier,
  type ShoeDimensions,
  type ShoePlatePlan,
} from "@g3d/core-contracts";
import type { Drawing, DrawingNote, Outline, PartHandle, PartSize, SizeKey } from "./partDrawingModel";
import type { PvComponentSpec } from "./pvPipingTypes";
import { shoeError } from "./pvShoeBuilder";
import { editShoePlate, setShoeSize } from "./shoePartsEdit";
import { setShoePipe } from "./ShoePipeFields";

export const SHOE_ASSUMED_STARTERS_NOTE =
  "Starter heights, plate spacing and weld sizes are assumed. Check them for your pipe and load.";

const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1],
];

function arcPts(r: number, a0: number, a1: number, steps = 32): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / steps;
    return [r * Math.sin(a), r * Math.cos(a)] as [number, number];
  });
}

const annulusHalf = (rIn: number, rOut: number, a0: number, a1: number): [number, number][] => [
  ...arcPts(rOut, a0, a1, 36),
  ...arcPts(rIn, a1, a0, 36),
];

function plateKey(key: SizeKey): { id: string; field: "x" | "z" | "length" | "thickness" } | null {
  const m = /^((?:web|gusset)-\d+):(x|z|length|thickness)$/.exec(key);
  return m ? { id: m[1], field: m[2] as "x" | "z" | "length" | "thickness" } : null;
}

function safePlates(d: ShoeDimensions): ShoePlatePlan[] {
  try { return shoePlates(d); } catch { return []; }
}

function stateOf(spec: PvComponentSpec) {
  const d = spec.shoe ?? defaultShoe();
  const ri = spec.innerDiameterM * 500;
  const wt = spec.wallThicknessM * 1000;
  const ro = ri + wt;
  const L = spec.lengthM * 1000;
  const pad = shoePad(d);
  const tp = pad ? d.padThicknessM * 1000 : 0;
  const plates = safePlates(d);
  const even = isEvenShoe(d);
  const { webs, gussets } = shoePlateCounts(d);
  const parts = d.arrangement === "PARTS";
  return { d, ri, wt, ro, L, pad, tp, plates, even, webs, gussets, parts };
}

/** 2D engineering drawing for pipe shoes across Plan, Across pipe, and Along pipe views. */
export const shoeDrawing: Drawing = {
  views: () => [
    { id: "plan", label: "Plan" },
    { id: "across", label: "Across the pipe" },
    { id: "along", label: "Along the pipe" },
  ],

  sizes(spec): PartSize[] {
    const { d, wt, ro, L, pad, plates, even, webs, gussets, parts } = stateOf(spec);
    const out: PartSize[] = [
      { key: "pipe-od", label: "Pipe outside diameter", value: round6(2 * ro), unit: "mm" },
      { key: "pipe-wall", label: "Pipe wall", value: round6(wt), unit: "mm" },
      { key: "pipe-length", label: "Pipe length", value: round6(L), unit: "mm" },
    ];
    if (even) {
      out.push(
        { key: "web-length", label: "Web length", value: round6(d.webLengthM * 1000), unit: "mm" },
        { key: "web-thickness", label: "Web thickness", value: round6(d.webThicknessM * 1000), unit: "mm" },
      );
      if (gussets > 0 || webs > 1) {
        out.push({ key: "gusset-span", label: "Gusset span", value: round6(d.gussetSpanM * 1000), unit: "mm" });
      }
      if (gussets > 0) {
        out.push({ key: "gusset-thickness", label: "Gusset thickness", value: round6(d.gussetThicknessM * 1000), unit: "mm" });
      }
      if ((!d.arrangement || parts) && gussets > 1) {
        out.push({ key: "gusset-spacing", label: "Gusset spacing", value: round6(d.gussetSpacingM * 1000), unit: "mm" });
      }
    }
    for (const p of plates) {
      out.push(
        { key: `${p.id}:x`, label: `${p.id} x`, value: round6(p.xM * 1000), unit: "mm" },
        { key: `${p.id}:z`, label: `${p.id} z`, value: round6(p.zM * 1000), unit: "mm" },
      );
      if (!even) {
        out.push(
          { key: `${p.id}:length`, label: `${p.id} ${p.kind === "web" ? "length" : "span"}`, value: round6(p.lengthM * 1000), unit: "mm" },
          { key: `${p.id}:thickness`, label: `${p.id} thickness`, value: round6(p.thicknessM * 1000), unit: "mm" },
        );
      }
    }
    out.push({ key: "shoe-height", label: "Shoe height", value: round6(d.heightM * 1000), unit: "mm" });
    if (pad) {
      out.push(
        { key: "pad-length", label: "Pad length", value: round6(d.padLengthM * 1000), unit: "mm" },
        { key: "pad-arc", label: "Pad arc width", value: round6(d.padArcWidthM * 1000), unit: "mm" },
        { key: "pad-thickness", label: "Pad thickness", value: round6(d.padThicknessM * 1000), unit: "mm" },
      );
    }
    out.push({ key: "weld-leg", label: "Weld leg", value: round6(d.weldLegM * 1000), unit: "mm" });
    return out;
  },

  handles(spec, view): PartHandle[] {
    const { d, ro, L, pad, tp, plates, even } = stateOf(spec);
    if (view === "plan") {
      const out: PartHandle[] = [];
      for (const p of plates) {
        out.push({
          id: `${p.id}:mid`,
          label: `${p.id} centre`,
          x: p.xM * 1000,
          y: p.zM * 1000,
          across: `${p.id}:x`,
          along: `${p.id}:z`,
        });
        out.push(
          p.kind === "web"
            ? { id: `${p.id}:end`, label: `${p.id} end`, x: (p.xM + p.lengthM / 2) * 1000, y: p.zM * 1000, across: even ? "web-length" : `${p.id}:length` }
            : { id: `${p.id}:end`, label: `${p.id} end`, x: p.xM * 1000, y: (p.zM + p.lengthM / 2) * 1000, along: even ? "gusset-span" : `${p.id}:length` },
        );
      }
      if (pad && ro > 0) {
        const halfTheta = Math.min(Math.PI / 2, (d.padArcWidthM * 1000) / (2 * ro));
        out.push({
          id: "pad-end",
          label: "Pad end",
          x: d.padLengthM * 500,
          y: (ro + tp) * Math.sin(halfTheta) * 0.65,
          across: "pad-length",
        });
      }
      return out;
    }
    if (view === "across") {
      const out: PartHandle[] = [{ id: "shoe-height", label: "Shoe base line", x: 0, y: ro + d.heightM * 1000, along: "shoe-height" }];
      if (pad && ro > 0) {
        const halfTheta = Math.min(Math.PI / 2, (d.padArcWidthM * 1000) / (2 * ro));
        const padR = ro + tp;
        out.push(
          { id: "pad-edge", label: "Pad edge", x: padR * Math.sin(halfTheta), y: padR * Math.cos(halfTheta), across: "pad-arc" },
          { id: "pad-top", label: "Pad top", x: 0, y: padR, along: "pad-thickness" },
        );
      }
      return out;
    }
    return view === "along" ? [{ id: "pipe-end", label: "Pipe end", x: L / 2, y: 0, across: "pipe-length" }] : [];
  },

  outlines(spec, view): Outline[] {
    const { d, ri, wt, ro, L, pad, tp, plates } = stateOf(spec);
    const carrier: ShoeCarrier = { outerRadiusM: spec.innerDiameterM / 2 + spec.wallThicknessM, wallM: spec.wallThicknessM, lengthM: spec.lengthM };
    const topY = ro + d.heightM * 1000;
    const baseR = ro + tp;
    const hasLoss = wt > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
    const usedWt = hasLoss ? reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000 : wt;

    const welds = (): Outline[] => {
      if (!d.welds) return [];
      try {
        return shoeJoints(d, carrier).filter((j) => j.on).map((j) => ({
          kind: "weld" as const,
          ref: j.id,
          path: j.lines.map((line) =>
            line.map(([x, y, z]): [number, number] => {
              const [xm, ym, zm] = [x * 1000 - L / 2, y * 1000, z * 1000];
              return view === "plan" ? [xm, zm] : view === "across" ? [zm, ym] : [xm, ym];
            }),
          ),
        }));
      } catch {
        return [];
      }
    };

    if (view === "plan") {
      const out: Outline[] = [
        { kind: "pipe", path: [rect(-L / 2, -ro, L / 2, ro)] },
        { kind: "axis", path: [[[-L / 2 - 20, 0], [L / 2 + 20, 0]], [[0, -ro - 15], [0, ro + 15]]] },
      ];
      if (pad && ro > 0) {
        const halfChord = baseR * Math.sin(Math.min(Math.PI / 2, (d.padArcWidthM * 1000) / (2 * ro)));
        out.push({ kind: "pad", path: [rect(-d.padLengthM * 500, -halfChord, d.padLengthM * 500, halfChord)] });
      }
      if (plates.length) {
        out.push({ kind: "metal", path: plates.map((p) => { const r = shoeRect(p); return rect(r.x0 * 1000, r.z0 * 1000, r.x1 * 1000, r.z1 * 1000); }) });
      }
      return [...out, ...welds()];
    }

    if (view === "across") {
      const out: Outline[] = [{ kind: "metal", path: [annulusHalf(ri, ro, 0, Math.PI), annulusHalf(ri, ro, -Math.PI, 0)] }];
      if (hasLoss && ro - usedWt > ri + 1e-6) {
        out.push({ kind: "lost", path: [annulusHalf(ri, ro - usedWt, 0, Math.PI), annulusHalf(ri, ro - usedWt, -Math.PI, 0)] });
      }
      const halfTheta = pad && ro > 0 ? Math.min(Math.PI / 2 - 1e-4, (d.padArcWidthM * 1000) / (2 * ro)) : 0;
      if (pad && ro > 0) out.push({ kind: "pad", path: [annulusHalf(ro, baseR, -halfTheta, halfTheta)] });
      const platePolys = plates.map((p) => {
        const r = shoeRect(p);
        const [z0, z1] = [r.z0 * 1000, r.z1 * 1000];
        const pts: [number, number][] = [[z0, topY], [z1, topY]];
        const samples = p.kind === "gusset" ? 12 : 4;
        const padEdgeZ = pad ? baseR * Math.sin(halfTheta) : 0;
        for (let i = 0; i <= samples; i++) {
          const z = z1 - ((z1 - z0) * i) / samples;
          const rad = pad && Math.abs(z) <= padEdgeZ + 1e-6 ? baseR : ro;
          pts.push([z, Math.sqrt(Math.max(0, rad * rad - z * z))]);
        }
        return pts;
      });
      if (platePolys.length) out.push({ kind: "metal", path: platePolys });
      out.push({ kind: "axis", path: [[[-ro - 25, 0], [ro + 25, 0]], [[0, -ro - 20], [0, topY + 25]]] });
      return [...out, ...welds()];
    }

    if (view === "along") {
      const out: Outline[] = [{ kind: "metal", path: [rect(-L / 2, ri, L / 2, ro), rect(-L / 2, -ro, L / 2, -ri)] }];
      if (hasLoss && ro - usedWt > ri + 1e-6) {
        const lostTop = ro - usedWt;
        out.push({ kind: "lost", path: [rect(-L / 2, ri, L / 2, lostTop), rect(-L / 2, -lostTop, L / 2, -ri)] });
      }
      if (pad) out.push({ kind: "pad", path: [rect(-d.padLengthM * 500, ro, d.padLengthM * 500, baseR)] });
      if (plates.length) {
        out.push({
          kind: "metal",
          path: plates.map((p) => {
            const r = shoeRect(p);
            const zFar = Math.max(Math.abs(r.z0), Math.abs(r.z1)) * 1000;
            const yBot = Math.sqrt(Math.max(0, baseR * baseR - zFar * zFar));
            return rect(r.x0 * 1000, yBot, r.x1 * 1000, topY);
          }),
        });
      }
      out.push({ kind: "axis", path: [[[-L / 2 - 20, 0], [L / 2 + 20, 0]], [[0, -ro - 20], [0, topY + 25]]] });
      return [...out, ...welds()];
    }
    return [];
  },

  notes(spec, view): DrawingNote[] {
    const { d, ro } = stateOf(spec);
    return view === "plan"
      ? [{ x: 0, y: ro + 22, text: "Support side (plan view)", anchor: "middle" }]
      : [{ x: 0, y: ro + d.heightM * 1000 + 18, text: "Support side", anchor: "middle" }];
  },

  valueAt(spec, key, x, y) {
    const { d, ro, pad, tp, plates } = stateOf(spec);
    if (key === "pipe-length" || key === "pad-length") return 2 * x;
    if (key === "pad-thickness" || key === "shoe-height") return y - ro;
    if (key === "pad-arc") {
      const padR = ro + tp;
      if (!(padR > 0) || !(ro > 0)) return 0;
      const ratio = x / padR;
      return ratio <= 0 ? 0 : ratio >= 1 ? Math.PI * ro + 5 : 2 * ro * Math.asin(ratio);
    }
    if (key === "web-length") {
      const web = plates.find((p) => p.kind === "web");
      return 2 * Math.abs(x - (web ? web.xM * 1000 : 0));
    }
    if (key === "gusset-span") {
      const gus = plates.find((p) => p.kind === "gusset");
      return 2 * Math.abs(y - (gus ? gus.zM * 1000 : 0));
    }
    const pk = plateKey(key);
    if (pk) {
      const p = plates.find((q) => q.id === pk.id);
      if (pk.field === "x") return x;
      if (pk.field === "z") return y;
      if (pk.field === "length" && p) {
        return p.kind === "web" ? 2 * Math.abs(x - p.xM * 1000) : 2 * Math.abs(y - p.zM * 1000);
      }
    }
    return pad ? d.padLengthM * 1000 : 0;
  },

  withSize(spec, key, value) {
    const d = spec.shoe ?? defaultShoe();
    const m = Math.round(value * 1e9) / 1e12;
    switch (key) {
      case "pipe-od": return setShoePipe(spec, { odM: m });
      case "pipe-wall": return setShoePipe(spec, { wtM: m });
      case "pipe-length": return { ...spec, lengthM: m };
      case "web-length": return { ...spec, shoe: setShoeSize(d, "webLengthM", m) };
      case "web-thickness": return { ...spec, shoe: setShoeSize(d, "webThicknessM", m) };
      case "gusset-span": return { ...spec, shoe: setShoeSize(d, "gussetSpanM", m) };
      case "gusset-thickness": return { ...spec, shoe: setShoeSize(d, "gussetThicknessM", m) };
      case "gusset-spacing": return { ...spec, shoe: setShoeSize(d, "gussetSpacingM", m) };
      case "shoe-height": return { ...spec, shoe: setShoeSize(d, "heightM", m) };
      case "pad-length": return { ...spec, shoe: setShoeSize(d, "padLengthM", m) };
      case "pad-arc": return { ...spec, shoe: setShoeSize(d, "padArcWidthM", m) };
      case "pad-thickness": return { ...spec, shoe: setShoeSize(d, "padThicknessM", m) };
      case "weld-leg": return { ...spec, shoe: setShoeSize(d, "weldLegM", m) };
      default: {
        const pk = plateKey(key);
        if (!pk) return spec;
        const fieldMap = { x: "xM", z: "zM", length: "lengthM", thickness: "thicknessM" } as const;
        return { ...spec, shoe: editShoePlate(d, pk.id, { [fieldMap[pk.field]]: m }) };
      }
    }
  },

  error(spec) {
    const err = shoeError(spec);
    if (err) return err;
    const d = spec.shoe;
    const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;
    const oversized =
      odM > 100 ||
      spec.lengthM > 100 ||
      (d !== undefined &&
        [d.heightM, d.webLengthM, d.gussetSpanM, d.gussetSpacingM, d.padLengthM, d.padArcWidthM].some((v) => v > 100) ||
        [d?.weldLegM ?? 0, d?.webThicknessM ?? 0, d?.gussetThicknessM ?? 0, d?.padThicknessM ?? 0].some((v) => v > 10));
    return oversized ? "Size exceeds the 100 m modeling range." : null;
  },
};
