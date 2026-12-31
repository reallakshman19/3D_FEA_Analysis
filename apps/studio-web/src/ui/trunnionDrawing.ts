import { reducedWall } from "@g3d/core-contracts";
import type { Drawing, DrawingNote, Outline, PartHandle, PartSize } from "./partDrawingModel";
import { nozzleGeometryError } from "./pvNozzleGeometry";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import type { PvComponentSpec } from "./pvPipingTypes";

const DEG = Math.PI / 180;
const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const toM = (mm: number) => Math.round(mm * 1e9) / 1e12;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1],
];

function circlePts(r: number, steps = 48, cx = 0, cy = 0): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (2 * Math.PI * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as [number, number];
  });
}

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

function rot(z: number, y: number, angRad: number): [number, number] {
  const c = Math.cos(angRad);
  const s = Math.sin(angRad);
  return [z * c + y * s, -z * s + y * c];
}

function rotPoly(pts: readonly [number, number][], angRad: number): [number, number][] {
  return pts.map(([z, y]) => rot(z, y, angRad));
}

/** T-1: new trunnion is hollow, padOdM=0, and starts with a 60 mm x wall wrapped pad. */
export function defaultTrunnionSpec(): PvComponentSpec {
  return {
    ...makeDefaultPvSpec("nozzle_on_shell"),
    name: "Pipe & Hollow Trunnion",
    materialId: "mat_sa516_70",
    innerDiameterM: 0.25451,
    wallThicknessM: 0.00927,
    lengthM: 1.2,
    attachmentKind: "trunnion",
    trunnionConstruction: "HOLLOW",
    attachmentStationM: 0.6,
    attachmentAngleDeg: 0,
    nozzleOdM: 0.1683,
    nozzleWallM: 0.00711,
    nozzleHeightM: 0.2,
    padOdM: 0,
    padUnrolledWidthM: 0.06,
    repadThicknessM: 0.00927,
    designPressurePa: 0,
    corrosionAllowanceM: 0,
  };
}

function stateOf(spec: PvComponentSpec) {
  const ri = spec.innerDiameterM * 500;
  const wt = spec.wallThicknessM * 1000;
  const ro = ri + wt;
  const L = spec.lengthM * 1000;
  const st = (spec.attachmentStationM ?? spec.lengthM * 0.5) * 1000;
  const angleDeg = spec.attachmentAngleDeg ?? 0;
  const aOd = spec.nozzleOdM * 1000;
  const aRo = aOd / 2;
  const awt = spec.nozzleWallM * 1000;
  const aRi = aRo - awt;
  const H = spec.nozzleHeightM * 1000;
  const attKind = spec.attachmentKind ?? "nozzle";
  const isLug = attKind === "lug";
  const isSolid = isLug || (attKind === "trunnion" && spec.trunnionConstruction !== "HOLLOW");
  const lugL = (spec.lugLengthAlongM ?? 0.2) * 1000;
  const lugW = (spec.lugWidthAroundM ?? 0.1) * 1000;
  const padOd = isLug ? 0 : (spec.padOdM ?? 0) * 1000;
  const padW = isLug ? 0 : (spec.padUnrolledWidthM ?? 0) * 1000;
  const padT = isLug ? 0 : (spec.repadThicknessM ?? 0) * 1000;
  const hasWrapPad = padW > 0 && padT > 0;
  const hasRoundPad = !hasWrapPad && padOd > 0 && padT > 0;
  return { ri, wt, ro, L, st, angleDeg, aOd, aRo, awt, aRi, H, attKind, isLug, isSolid, lugL, lugW, padOd, padW, padT, hasWrapPad, hasRoundPad };
}

/** 2D engineering drawing for a cylindrical pipe with trunnion or branch nozzle (section 7.2). */
export const trunnionDrawing: Drawing = {
  views: () => [
    { id: "along", label: "Along the pipe" },
    { id: "across", label: "Across the pipe" },
  ],

  sizes(spec): PartSize[] {
    const { wt, ro, L, st, angleDeg, aOd, awt, H, isLug, isSolid, lugL, lugW, padOd, padW, padT, hasWrapPad, hasRoundPad } = stateOf(spec);
    const attName = isLug ? "Lug" : spec.attachmentKind === "nozzle" ? "Branch" : "Trunnion";
    const out: PartSize[] = [
      { key: "pipe-od", label: "Pipe outside diameter", value: round6(2 * ro), unit: "mm" },
      { key: "pipe-wall", label: "Pipe wall", value: round6(wt), unit: "mm" },
      { key: "pipe-length", label: "Pipe length", value: round6(L), unit: "mm" },
      { key: "station", label: `${attName} position`, value: round6(st), unit: "mm" },
      { key: "angle", label: `${attName} turn`, value: round6(angleDeg), unit: "deg" },
    ];
    if (isLug) {
      out.push(
        { key: "lug-length", label: "Lug length along", value: round6(lugL), unit: "mm" },
        { key: "lug-width", label: "Lug width around", value: round6(lugW), unit: "mm" },
      );
    } else {
      out.push({ key: "att-od", label: `${attName} outside diameter`, value: round6(aOd), unit: "mm" });
      if (!isSolid) out.push({ key: "att-wall", label: `${attName} wall`, value: round6(awt), unit: "mm" });
    }
    out.push({ key: "att-height", label: `${attName} height`, value: round6(H), unit: "mm" });
    if (hasWrapPad) {
      out.push(
        { key: "pad-width", label: "Pad width beyond trunnion", value: round6(padW), unit: "mm" },
        { key: "pad-thickness", label: "Pad thickness", value: round6(padT), unit: "mm" },
      );
    } else if (hasRoundPad) {
      out.push(
        { key: "pad-od", label: "Pad outside diameter", value: round6(padOd), unit: "mm" },
        { key: "pad-thickness", label: "Pad thickness", value: round6(padT), unit: "mm" },
      );
    }
    return out;
  },

  handles(spec, view): PartHandle[] {
    const { ri, ro, L, st, angleDeg, aRo, aRi, H, isLug, isSolid, lugL, lugW, padOd, padW, padT, hasWrapPad, hasRoundPad } = stateOf(spec);
    if (view === "along") {
      const boreX = st > L * 0.3 ? L * 0.15 : L * 0.85;
      const out: PartHandle[] = [
        { id: "pipe-bore", label: "Pipe bore", x: boreX, y: -ri, along: "pipe-wall" },
        { id: "pipe-end", label: "Pipe right end", x: L, y: 0, across: "pipe-length" },
        { id: "trunnion-axis", label: "Attachment axis", x: st, y: ro + H * 0.5, across: "station" },
        { id: "att-end", label: "Attachment end", x: st, y: ro + H, along: "att-height" },
      ];
      if (isLug) {
        out.push({ id: "lug-length", label: "Lug length edge", x: st + lugL * 0.5, y: ro + H * 0.65, across: "lug-length" });
      } else {
        out.push({ id: "att-od", label: "Attachment outside line", x: st + aRo, y: ro + H * 0.75, across: "att-od" });
        if (!isSolid) {
          out.push({ id: "att-wall", label: "Attachment inside line", x: st + aRi, y: ro + H * 0.35, across: "att-wall" });
        }
      }
      if (hasWrapPad) {
        out.push(
          { id: "pad-edge", label: "Pad edge", x: st + aRo + padW, y: ro + padT * 0.5, across: "pad-width" },
          { id: "pad-top", label: "Pad top", x: st + aRo + padW * 0.5, y: ro + padT, along: "pad-thickness" },
        );
      } else if (hasRoundPad) {
        const pRo = padOd * 0.5;
        out.push(
          { id: "pad-edge", label: "Pad edge", x: st + pRo, y: ro + padT * 0.5, across: "pad-od" },
          { id: "pad-top", label: "Pad top", x: st + aRo + (pRo - aRo) * 0.5, y: ro + padT, along: "pad-thickness" },
        );
      }
      return out;
    }
    if (view === "across") {
      const rTip = ro + H;
      const theta = angleDeg * DEG;
      const out: PartHandle[] = [
        { id: "trunnion-turn", label: "Attachment turn", x: rTip * Math.sin(theta), y: rTip * Math.cos(theta), across: "angle", along: "angle" },
      ];
      if (isLug) {
        const [wx, wy] = rot(lugW * 0.5, ro + H * 0.5, theta);
        out.push(
          Math.abs(Math.cos(theta)) >= Math.abs(Math.sin(theta))
            ? { id: "lug-width", label: "Lug width edge", x: wx, y: wy, across: "lug-width" }
            : { id: "lug-width", label: "Lug width edge", x: wx, y: wy, along: "lug-width" },
        );
      }
      return out;
    }
    return [];
  },

  outlines(spec, view): Outline[] {
    const { ri, wt, ro, L, st, angleDeg, aRo, aRi, H, attKind, isLug, isSolid, lugL, lugW, padOd, padW, padT, hasWrapPad, hasRoundPad } = stateOf(spec);
    const hasLoss = wt > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
    const usedWt = hasLoss ? reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000 : wt;
    const extras = spec.additionalAttachments ?? [];

    if (view === "along") {
      const topY = ro + H;
      const openBranch = attKind === "nozzle";
      const out: Outline[] = [];
      if (openBranch && aRi > 0) {
        const yBore = Math.sqrt(Math.max(0, ri * ri - aRo * aRo));
        const pipeCut: [number, number][][] = [
          rect(0, -ro, L, -ri),
          [[0, ri], [st - aRi, ri], [st - aRo, yBore], [st - aRo, ro], [0, ro]],
          [[st + aRi, ri], [L, ri], [L, ro], [st + aRo, ro], [st + aRo, yBore]],
        ];
        if (hasRoundPad) {
          out.push({ kind: "pad", path: [rect(st - padOd * 0.5, ro, st - aRo, ro + padT), rect(st + aRo, ro, st + padOd * 0.5, ro + padT)] });
        }
        out.push({ kind: "metal", path: [...pipeCut, rect(st - aRo, ro, st - aRi, topY), rect(st + aRi, ro, st + aRo, topY)] });
      } else {
        const metalPolys: [number, number][][] = [rect(0, -ro, L, -ri), rect(0, ri, L, ro)];
        if (isLug) {
          metalPolys.push(rect(st - lugL * 0.5, ro, st + lugL * 0.5, topY));
        } else if (isSolid) {
          metalPolys.push(rect(st - aRo, ro, st + aRo, topY));
        } else {
          metalPolys.push(rect(st - aRo, ro, st - aRi, topY), rect(st + aRi, ro, st + aRo, topY));
        }
        if (hasWrapPad) {
          out.push({ kind: "pad", path: [rect(st - aRo - padW, ro, st - aRo, ro + padT), rect(st + aRo, ro, st + aRo + padW, ro + padT)] });
        } else if (hasRoundPad) {
          out.push({ kind: "pad", path: [rect(st - padOd * 0.5, ro, st - aRo, ro + padT), rect(st + aRo, ro, st + padOd * 0.5, ro + padT)] });
        }
        out.push({ kind: "metal", path: metalPolys });
      }
      // Additional attachments (T-4: read-only)
      for (const a of extras) {
        const ax = a.stationM * 1000;
        const aro = a.kind === "lug" ? a.lugLengthM * 500 : a.odM * 500;
        const ari = Math.max(0, aro - a.wallM * 1000);
        const aTop = ro + a.heightM * 1000;
        const rel = Math.cos((a.angleDeg - angleDeg) * DEG);
        if (Math.abs(rel) >= 0.45) {
          const sign = rel >= 0 ? 1 : -1;
          const y0 = sign * ro;
          const y1 = sign * aTop;
          const exMetal = a.kind === "lug" || (a.kind === "trunnion" && a.construction !== "HOLLOW")
            ? [rect(ax - aro, Math.min(y0, y1), ax + aro, Math.max(y0, y1))]
            : [rect(ax - aro, Math.min(y0, y1), ax - ari, Math.max(y0, y1)), rect(ax + ari, Math.min(y0, y1), ax + aro, Math.max(y0, y1))];
          out.push({ kind: "metal", path: exMetal });
        } else {
          out.push({ kind: "pipe", path: [a.kind === "lug" ? rect(ax - a.lugLengthM * 500, ro * rel - a.lugWidthM * 500, ax + a.lugLengthM * 500, ro * rel + a.lugWidthM * 500) : circlePts(aro, 24, ax, ro * rel)] });
        }
      }
      if (hasLoss && ro - usedWt > ri + 1e-6) {
        const lostTop = ro - usedWt;
        out.push({ kind: "lost", path: [rect(0, ri, L, lostTop), rect(0, -lostTop, L, -ri)] });
      }
      out.push({ kind: "axis", path: [[[-20, 0], [L + 20, 0]], [[st, -ro - 15], [st, topY + 25]]] });
      return out;
    }

    if (view === "across") {
      const ang = angleDeg * DEG;
      const out: Outline[] = [{ kind: "metal", path: [annulusHalf(ri, ro, 0, Math.PI), annulusHalf(ri, ro, -Math.PI, 0)] }];
      if (hasLoss && ro - usedWt > ri + 1e-6) {
        out.push({ kind: "lost", path: [annulusHalf(ri, ro - usedWt, 0, Math.PI), annulusHalf(ri, ro - usedWt, -Math.PI, 0)] });
      }
      const addAttachmentPolys = (aro: number, ari: number, hMm: number, solid: boolean, rotDeg: number, wrapMm: number, roundOdMm: number, pTMm: number) => {
        const rad = rotDeg * DEG;
        const yBase = Math.sqrt(Math.max(0, ro * ro - aro * aro));
        const topY = ro + hMm;
        const halfWrapAng = ro + pTMm > 0 ? Math.min(Math.PI * 0.48, Math.asin(Math.min(0.98, aro / (ro + pTMm))) + wrapMm / (ro + pTMm)) : 0;
        const halfRoundAng = roundOdMm > 0 && ro + pTMm > 0 ? Math.min(Math.PI * 0.48, (roundOdMm * 0.5) / ro) : 0;
        const pHalf = wrapMm > 0 && pTMm > 0 ? halfWrapAng : halfRoundAng;
        if (pHalf > 0 && pTMm > 0) {
          out.push({ kind: "pad", path: [rotPoly(annulusHalf(ro, ro + pTMm, -pHalf, pHalf), rad)] });
        }
        const polys = solid
          ? [rotPoly([[-aro, yBase], [-aro, topY], [aro, topY], [aro, yBase]], rad)]
          : [rotPoly([[-aro, yBase], [-aro, topY], [-ari, topY], [-ari, yBase]], rad), rotPoly([[ari, yBase], [ari, topY], [aro, topY], [aro, yBase]], rad)];
        out.push({ kind: "metal", path: polys });
      };
      addAttachmentPolys(isLug ? lugW * 0.5 : aRo, aRi, H, isSolid, angleDeg, padW, padOd, padT);
      for (const a of extras) {
        addAttachmentPolys(a.kind === "lug" ? a.lugWidthM * 500 : a.odM * 500, Math.max(0, a.odM * 500 - a.wallM * 1000), a.heightM * 1000, a.kind === "lug" || (a.kind === "trunnion" && a.construction !== "HOLLOW"), a.angleDeg, 0, 0, 0);
      }
      const rTip = ro + H + 25;
      const sx = Math.sin(ang);
      const cy = Math.cos(ang);
      const axisPaths: [number, number][][] = [
        [[-ro - 25, 0], [ro + 25, 0]],
        [[0, -ro - 25], [0, sx === 0 && cy > 0 ? Math.max(ro + 25, rTip) : ro + 25]],
      ];
      if (Math.abs(sx) > 1e-9 || cy < 0) {
        axisPaths.push([[-(ro + 20) * sx, -(ro + 20) * cy], [rTip * sx, rTip * cy]]);
      }
      out.push({ kind: "axis", path: axisPaths });
      return out;
    }
    return [];
  },

  notes(spec, view): DrawingNote[] {
    const { ro, st, angleDeg, aRo, lugL, lugW, isLug, H } = stateOf(spec);
    if (view === "along") {
      const rx = isLug ? lugL * 0.5 : aRo;
      return [
        { x: st - rx - 12, y: ro + 22, text: "A", anchor: "end" },
        { x: st + rx + 12, y: ro + 22, text: "B", anchor: "start" },
        { x: st, y: ro + H + 18, text: angleDeg ? `Section at ${round6(angleDeg)} deg` : "Along the pipe", anchor: "middle" },
      ];
    }
    const ang = angleDeg * DEG;
    const labelR = ro + H * 0.45;
    const rz = isLug ? lugW * 0.5 : aRo;
    const [cz, cy] = rot(rz + 14, labelR, ang);
    const [dz, dy] = rot(-rz - 14, labelR, ang);
    return [
      { x: cz, y: cy, text: "C", anchor: "start" },
      { x: dz, y: dy, text: "D", anchor: "end" },
    ];
  },

  valueAt(spec, key, x, y) {
    const { ro, st, aRo, L, angleDeg, padOd, padW, padT, H } = stateOf(spec);
    if (key === "pipe-wall") return y <= 0 ? ro - Math.abs(y) : ro + y;
    if (key === "pipe-length") return x;
    if (key === "station") return x;
    if (key === "angle") return round6(Math.atan2(x, y) / DEG);
    if (key === "att-od") return 2 * (x - st);
    if (key === "att-wall") return aRo - (x - st);
    if (key === "att-height") return y - ro;
    if (key === "lug-length") return 2 * (x - st);
    if (key === "lug-width") {
      const rad = angleDeg * DEG;
      return 2 * (x * Math.cos(rad) - y * Math.sin(rad));
    }
    if (key === "pad-width") return x - st - aRo;
    if (key === "pad-od") return 2 * (x - st);
    if (key === "pad-thickness") return y - ro;
    return [L, padOd, padW, padT, H][0];
  },

  withSize(spec, key, value) {
    const roM = spec.innerDiameterM / 2 + spec.wallThicknessM;
    const m = toM(value);
    switch (key) {
      case "pipe-od": return { ...spec, innerDiameterM: toM(value - 2 * spec.wallThicknessM * 1000) };
      case "pipe-wall": return { ...spec, wallThicknessM: m, innerDiameterM: Math.round((2 * roM - 2 * m) * 1e12) / 1e12 };
      case "pipe-length": {
        const stM = spec.attachmentStationM ?? spec.lengthM * 0.5;
        const centered = Math.abs(stM - spec.lengthM * 0.5) <= 1e-6;
        return { ...spec, lengthM: m, ...(centered ? { attachmentStationM: m * 0.5 } : {}) };
      }
      case "station": return { ...spec, attachmentStationM: m };
      case "angle": return { ...spec, attachmentAngleDeg: round6(value) };
      case "att-od": return { ...spec, nozzleOdM: m };
      case "att-wall": return { ...spec, nozzleWallM: m };
      case "att-height": return { ...spec, nozzleHeightM: m };
      case "lug-length": return { ...spec, lugLengthAlongM: m };
      case "lug-width": return { ...spec, lugWidthAroundM: m };
      case "pad-width": return { ...spec, padUnrolledWidthM: m, padOdM: 0 };
      case "pad-od": return { ...spec, padOdM: m, padUnrolledWidthM: 0 };
      case "pad-thickness": return { ...spec, repadThicknessM: m };
      default: return spec;
    }
  },

  error(spec) {
    const err = nozzleGeometryError(spec);
    if (err) return err;
    const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;
    const oversized =
      [odM, spec.lengthM, spec.nozzleOdM, spec.nozzleHeightM, spec.padOdM ?? 0, spec.padUnrolledWidthM ?? 0, spec.lugLengthAlongM ?? 0, spec.lugWidthAroundM ?? 0].some((v) => v > 100) ||
      [spec.wallThicknessM, spec.nozzleWallM, spec.repadThicknessM].some((v) => v > 10) ||
      Math.abs(spec.attachmentAngleDeg ?? 0) > 3600;
    return oversized ? "Size exceeds the 100 m modeling range." : null;
  },
};
