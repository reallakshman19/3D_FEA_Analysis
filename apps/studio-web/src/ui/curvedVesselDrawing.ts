import { reducedWall } from "@g3d/core-contracts";
import type { Drawing, Outline, PartHandle, PartSize } from "./partDrawingModel";
import { curvedAttachmentFrame } from "./pvCurvedShellBuilder";
import { nozzleGeometryError } from "./pvNozzleGeometry";
import type { PvComponentSpec } from "./pvPipingTypes";

const DEG = Math.PI / 180;
const round6 = (v: number) => Number(v.toFixed(6)) + 0;
const toM = (mm: number) => Math.round(mm * 1e9) / 1e12;

function capArc(rEq: number, depth: number, y0: number, sign: 1 | -1, t0: number, t1: number, steps = 28): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = t0 + ((t1 - t0) * i) / steps;
    return [rEq * Math.sin(t), y0 + sign * depth * Math.cos(t)] as [number, number];
  });
}

function curvedFrameMm(spec: PvComponentSpec) {
  const f = curvedAttachmentFrame({ ...spec, attachmentAngleDeg: 0 });
  return {
    outerX: f.outer[0] * 1000,
    outerY: f.outer[1] * 1000,
    nr: f.normal[0],
    ny: f.normal[1],
  };
}

function polarFromXY(spec: PvComponentSpec, x: number, y: number): number {
  const targetPhi = Math.atan2(x, y);
  if (targetPhi <= 0) return round6(targetPhi / DEG);
  const phiAt = (deg: number) => {
    const c = curvedFrameMm({ ...spec, polarAngleDeg: deg });
    const h = spec.nozzleHeightM * 500;
    return Math.atan2(c.outerX + h * c.nr, c.outerY + h * c.ny);
  };
  let lo = 0;
  let hi = 85;
  if (targetPhi >= phiAt(hi)) return round6(targetPhi / DEG);
  for (let i = 0; i < 30; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (phiAt(mid) < targetPhi) lo = mid;
    else hi = mid;
  }
  return round6(0.5 * (lo + hi));
}

function curvedState(spec: PvComponentSpec) {
  const ri = spec.innerDiameterM * 500;
  const wt = spec.wallThicknessM * 1000;
  const ro = ri + wt;
  const b = spec.hostShape === "ELLIPSOIDAL_HEAD" ? (spec.headInsideDepthM ?? 0) * 1000 : ri;
  const bOut = b + wt;
  const aRo = spec.nozzleOdM * 500;
  const awt = spec.nozzleWallM * 1000;
  const aRi = aRo - awt;
  const H = spec.nozzleHeightM * 1000;
  const isSolid = spec.attachmentKind === "trunnion" && spec.trunnionConstruction !== "HOLLOW";
  const cut = (spec.sphereSupportCutDepthM ?? 0) * 1000;
  return { ri, wt, ro, b, bOut, aRo, awt, aRi, H, isSolid, cut };
}

/** 2D drawing for `nozzle_on_shell` on SPHERE, HEMISPHERE, or ELLIPSOIDAL_HEAD (V-2, V-3). */
export const curvedHostDrawing: Drawing = {
  views: () => [
    { id: "section", label: "Head section" },
    { id: "top", label: "Around the crown" },
  ],

  sizes(spec): PartSize[] {
    const { wt, ro, b, aRo, awt, H, isSolid, cut } = curvedState(spec);
    const attName = spec.attachmentKind === "trunnion" ? "Trunnion" : "Nozzle";
    const out: PartSize[] = [
      { key: "shell-od", label: "Host outside diameter", value: round6(2 * ro), unit: "mm" },
      { key: "shell-wall", label: "Host wall", value: round6(wt), unit: "mm" },
      { key: "polar-angle", label: "Polar angle from crown", value: round6(spec.polarAngleDeg ?? 0), unit: "deg" },
      { key: "angle", label: `${attName} turn (azimuth)`, value: round6(spec.attachmentAngleDeg ?? 0), unit: "deg" },
      { key: "att-od", label: `${attName} outside diameter`, value: round6(2 * aRo), unit: "mm" },
    ];
    if (!isSolid) out.push({ key: "att-wall", label: `${attName} wall`, value: round6(awt), unit: "mm" });
    out.push({ key: "att-height", label: `${attName} height`, value: round6(H), unit: "mm" });
    if (spec.hostShape === "ELLIPSOIDAL_HEAD") {
      out.push(
        { key: "head-depth", label: "Head inside depth", value: round6(b), unit: "mm" },
        { key: "head-eq-radius", label: "Equivalent radius (hand formula only)", value: round6((spec.headEquivalentRadiusM ?? 0) * 1000), unit: "mm" },
      );
    }
    if (spec.hostShape === "SPHERE" && cut > 0) {
      out.push({ key: "support-cut", label: "Sphere support cut depth", value: round6(cut), unit: "mm" });
    }
    return out;
  },

  handles(spec, view): PartHandle[] {
    const { ri, ro, b, aRo, aRi, H, isSolid, cut } = curvedState(spec);
    if (view === "top") {
      const az = (spec.attachmentAngleDeg ?? 0) * DEG;
      const rRing = Math.max(ro * 0.45, Math.abs(ri * Math.sin((spec.polarAngleDeg ?? 0) * DEG)) + aRo + 25);
      return [{ id: "trunnion-turn", label: "Attachment turn (azimuth)", x: rRing * Math.sin(az), y: rRing * Math.cos(az), across: "angle", along: "angle" }];
    }
    const f = curvedFrameMm(spec);
    const px = (s: number) => f.outerX + s * f.nr;
    const py = (s: number) => f.outerY + s * f.ny;
    const handles: PartHandle[] = [
      { id: "shell-bore", label: "Host bore", x: -ri, y: 0, across: "shell-wall" },
      { id: "shell-od", label: "Host outside wall", x: ro, y: 0, across: "shell-od" },
      { id: "polar-angle", label: "Polar angle from crown", x: px(H * 0.5), y: py(H * 0.5), across: "polar-angle", along: "polar-angle" },
      { id: "att-od", label: "Attachment outside wall", x: px(H * 0.75) + aRo * f.ny, y: py(H * 0.75) - aRo * f.nr, across: "att-od" },
      { id: "att-end", label: "Attachment end", x: px(H), y: py(H), along: "att-height" },
    ];
    if (!isSolid) {
      handles.push({ id: "att-wall", label: "Attachment inside wall", x: px(H * 0.35) + aRi * f.ny, y: py(H * 0.35) - aRi * f.nr, across: "att-wall" });
    }
    if (spec.hostShape === "ELLIPSOIDAL_HEAD") {
      handles.push({ id: "head-depth", label: "Head inside depth", x: 0, y: b, along: "head-depth" });
    }
    if (spec.hostShape === "SPHERE" && cut > 0) {
      handles.push({ id: "support-cut", label: "Support cut depth", x: 0, y: -ro + cut, along: "support-cut" });
    }
    return handles;
  },

  outlines(spec, view): Outline[] {
    const { ri, wt, ro, b, bOut, aRo, aRi, H, isSolid, cut } = curvedState(spec);
    if (view === "top") {
      const az = (spec.attachmentAngleDeg ?? 0) * DEG;
      const polar = (spec.polarAngleDeg ?? 0) * DEG;
      const rc = ri * Math.sin(polar);
      const cx = rc * Math.sin(az);
      const cy = rc * Math.cos(az);
      const rTip = Math.max(ro + 25, rc + aRo + 35);
      return [
        { kind: "pipe", path: [capArc(ro, ro, 0, 1, 0, Math.PI * 2, 48)] },
        { kind: "metal", path: [capArc(aRo, aRo, cy, 1, 0, Math.PI * 2, 32).map(([x, y]) => [x + cx, y])] },
        { kind: "axis", path: [[[-ro - 20, 0], [ro + 20, 0]], [[0, -ro - 20], [0, ro + 20]], [[0, 0], [rTip * Math.sin(az), rTip * Math.cos(az)]]] },
      ];
    }
    const f = curvedFrameMm(spec);
    const fullSphere = spec.hostShape === "SPHERE";
    const yCut = fullSphere && cut > 0 ? -ro + cut : -ro - 1;
    const sphereHalf = (side: -1 | 1): [number, number][] => {
      const aOut = fullSphere && cut > 0 ? Math.acos(Math.max(-1, Math.min(1, yCut / ro))) : Math.PI;
      const aIn = fullSphere && cut > 0 ? Math.acos(Math.max(-1, Math.min(1, yCut / ri))) : Math.PI;
      return [...capArc(ro, ro, 0, 1, 0, side * aOut, 32), ...capArc(ri, ri, 0, 1, side * aIn, 0, 32)];
    };
    const clippedShell: [number, number][][] = fullSphere
      ? [sphereHalf(1), sphereHalf(-1)]
      : [[...capArc(ro, bOut, 0, 1, -Math.PI * 0.5, Math.PI * 0.5, 36), ...capArc(ri, b, 0, 1, Math.PI * 0.5, -Math.PI * 0.5, 36)]];
    const [tx, ty] = [f.ny, -f.nr];
    const s0 = -wt * 0.5;
    const attPolys: [number, number][][] = isSolid
      ? [[
          [f.outerX + s0 * f.nr - aRo * tx, f.outerY + s0 * f.ny - aRo * ty],
          [f.outerX + H * f.nr - aRo * tx, f.outerY + H * f.ny - aRo * ty],
          [f.outerX + H * f.nr + aRo * tx, f.outerY + H * f.ny + aRo * ty],
          [f.outerX + s0 * f.nr + aRo * tx, f.outerY + s0 * f.ny + aRo * ty],
        ]]
      : [
          [
            [f.outerX + s0 * f.nr - aRo * tx, f.outerY + s0 * f.ny - aRo * ty],
            [f.outerX + H * f.nr - aRo * tx, f.outerY + H * f.ny - aRo * ty],
            [f.outerX + H * f.nr - aRi * tx, f.outerY + H * f.ny - aRi * ty],
            [f.outerX + s0 * f.nr - aRi * tx, f.outerY + s0 * f.ny - aRi * ty],
          ],
          [
            [f.outerX + s0 * f.nr + aRi * tx, f.outerY + s0 * f.ny + aRi * ty],
            [f.outerX + H * f.nr + aRi * tx, f.outerY + H * f.ny + aRi * ty],
            [f.outerX + H * f.nr + aRo * tx, f.outerY + H * f.ny + aRo * ty],
            [f.outerX + s0 * f.nr + aRo * tx, f.outerY + s0 * f.ny + aRo * ty],
          ],
        ];
    const out: Outline[] = [{ kind: "metal", path: [...clippedShell, ...attPolys] }];
    const hasLoss = wt > 0 && (spec.corrosionAllowanceM > 0 || (spec.millTolerancePct ?? 0) > 0);
    if (hasLoss) {
      const dw = wt - Math.max(0, reducedWall(spec.wallThicknessM, spec.millTolerancePct ?? 0, spec.corrosionAllowanceM) * 1000);
      if (dw > 1e-6) {
        const lostPolys = fullSphere
          ? [1, -1].map((side) => {
              const aIn = cut > 0 ? Math.acos(Math.max(-1, Math.min(1, yCut / ri))) : Math.PI;
              return [...capArc(ri + dw, ri + dw, 0, 1, 0, side * aIn, 28), ...capArc(ri, ri, 0, 1, side * aIn, 0, 28)];
            })
          : [[...capArc(ri + dw, b + dw, 0, 1, -Math.PI * 0.5, Math.PI * 0.5, 28), ...capArc(ri, b, 0, 1, Math.PI * 0.5, -Math.PI * 0.5, 28)]];
        out.push({ kind: "lost", path: lostPolys });
      }
    }
    out.push({ kind: "axis", path: [[[-ro - 20, 0], [ro + 20, 0]], [[0, fullSphere ? -ro - 20 : -20], [0, bOut + 25]], [[0, 0], [f.outerX + (H + 25) * f.nr, f.outerY + (H + 25) * f.ny]]] });
    return out;
  },

  valueAt(spec, key, x, y) {
    const { ro } = curvedState(spec);
    const f = curvedFrameMm(spec);
    const H = spec.nozzleHeightM * 1000;
    const aRo = spec.nozzleOdM * 500;
    switch (key) {
      case "shell-od": return 2 * x;
      case "shell-wall": return ro - Math.abs(x);
      case "head-depth": return y;
      case "support-cut": return y + ro;
      case "polar-angle": return polarFromXY(spec, x, y);
      case "angle": return round6(Math.atan2(x, y) / DEG);
      case "att-od": return 2 * (x - (f.outerX + H * 0.75 * f.nr)) / f.ny;
      case "att-wall": return aRo - (x - (f.outerX + H * 0.35 * f.nr)) / f.ny;
      case "att-height": return (y - f.outerY) / f.ny;
      default: return 0;
    }
  },

  withSize(spec, key, value) {
    const roM = spec.innerDiameterM * 0.5 + spec.wallThicknessM;
    const m = toM(value);
    switch (key) {
      case "shell-od": return { ...spec, innerDiameterM: toM(value - 2 * spec.wallThicknessM * 1000) };
      case "shell-wall": return { ...spec, wallThicknessM: m, innerDiameterM: Math.round((2 * roM - 2 * m) * 1e12) / 1e12 };
      case "head-depth": return { ...spec, headInsideDepthM: m };
      case "head-eq-radius": return { ...spec, headEquivalentRadiusM: m };
      case "support-cut": return { ...spec, sphereSupportCutDepthM: m };
      case "polar-angle": return { ...spec, polarAngleDeg: round6(value) };
      case "angle": return { ...spec, attachmentAngleDeg: round6(value) };
      case "att-od": return { ...spec, nozzleOdM: m };
      case "att-wall": return { ...spec, nozzleWallM: m };
      case "att-height": return { ...spec, nozzleHeightM: m };
      default: return spec;
    }
  },

  error(spec) {
    const err = nozzleGeometryError(spec);
    if (err) return err;
    const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;
    if (
      [odM, spec.nozzleOdM, spec.nozzleHeightM, spec.headInsideDepthM ?? 0, spec.headEquivalentRadiusM ?? 0].some((v) => v > 100) ||
      [spec.wallThicknessM, spec.nozzleWallM].some((v) => v > 10) ||
      Math.abs(spec.attachmentAngleDeg ?? 0) > 3600
    ) {
      return "Size exceeds the 100 m modeling range.";
    }
    return null;
  },
};
