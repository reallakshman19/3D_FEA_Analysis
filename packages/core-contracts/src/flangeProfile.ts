import type { FlangeGeometrySpec } from "./flangeAnalysis";

/** A point of the half section, radius and height in m. `via` makes the way to it an arc through that point. */
export interface FlangeProfilePoint {
  r: number;
  z: number;
  via?: [r: number, z: number];
}

/** Bore of the flange itself. The pipe of a slip-on flange sits inside it. */
export const flangeBoreM = (g: FlangeGeometrySpec): number =>
  g.flangeType === "slipOn" ? g.socketBoreDiaM ?? g.pipeOdM : g.boreDiameterBM;

/** Outside diameter of the hub at the ring. */
export const hubOutsideM = (g: FlangeGeometrySpec): number =>
  (g.flangeType === "socketWeld" ? g.socketBoreDiaM ?? g.pipeOdM : flangeBoreM(g)) + 2 * g.hubLargeG1M;

/** Leg of the weld at the pipe end of a slip-on flange: the pipe wall or 6 mm (ASME B31.3 Fig. 328.5.2B), 1 mm clear of the face. */
export const slipOnFrontLegM = (g: FlangeGeometrySpec): number => Math.min(g.hubSmallG0M, 0.006, (g.socketAxialGapM ?? 0) - 0.001);

/** Tangent of the 23 degrees between the flanks of a ring groove and the flange axis (ASME B16.20, API 6A). */
export const RING_FLANK_TAN = Math.tan((23 * Math.PI) / 180);

/** Corners of the ring groove from the bore outwards, or none without a ring joint. */
export function grooveProfile(g: FlangeGeometrySpec): FlangeProfilePoint[] {
  if (g.facing !== "ringTypeJoint" || !g.rtjGroove) return [];
  const { pitchDiameterPM: pitch, grooveWidthFM: width, grooveDepthEM: depth } = g.rtjGroove;
  const [mouth, floor] = [0.5 * width, 0.5 * width - depth * RING_FLANK_TAN];
  return [[-mouth, 0], [-floor, depth], [floor, depth], [mouth, 0]].map(([dr, z]) => ({ r: 0.5 * pitch + dr, z }));
}

/** Section of the octagonal ring in the tightened joint, with the flange face at z = 0. */
export function ringProfile(g: FlangeGeometrySpec): FlangeProfilePoint[] {
  if (g.facing !== "ringTypeJoint" || !g.rtjGroove) return [];
  const { pitchDiameterPM: pitch, ringWidthAM: width, ringHeightHM: height, ringFlatCM: flat, flangeGapM: gap } = g.rtjGroove;
  const side = 0.5 * height - (0.5 * (width - flat)) / RING_FLANK_TAN;
  return ([[flat, -height], [width, -2 * side], [width, 2 * side], [flat, height], [-flat, height], [-width, 2 * side], [-width, -2 * side], [-flat, -height]])
    .map(([dr, z]) => ({ r: 0.5 * (pitch + dr), z: 0.5 * (z - gap) }));
}

/**
 * Closed half section of one flange, starting at the bore on the gasket face (z = 0) and going round
 * the outside. The bolt holes are not in it.
 */
export function flangeProfile(g: FlangeGeometrySpec): FlangeProfilePoint[] {
  const [ri, ra] = [0.5 * flangeBoreM(g), 0.5 * g.outsideDiameterAM];
  const face = Math.max(g.raisedFaceHeightM, 0);
  const back = face + g.ringThicknessTM;
  const end = back + g.hubLengthHM;
  const foot = ri + g.hubLargeG1M;
  const out: FlangeProfilePoint[] = [{ r: ri, z: 0 }, ...grooveProfile(g)];
  if (face > 0) out.push({ r: 0.5 * g.raisedFaceOdM, z: 0 }, { r: 0.5 * g.raisedFaceOdM, z: face });
  out.push({ r: ra, z: face }, { r: ra, z: back });

  if (g.flangeType === "slipOn") {
    out.push({ r: foot, z: back }, { r: foot, z: end }, { r: ri, z: end });
    return out;
  }
  if (g.flangeType === "socketWeld") {
    const socket = 0.5 * (g.socketBoreDiaM ?? g.pipeOdM + 0.0012);
    const floor = end - (g.socketDepthM ?? 0.013);
    const hub = socket + g.hubLargeG1M;
    out.push({ r: hub, z: back }, { r: hub, z: end }, { r: socket, z: end }, { r: socket, z: floor }, { r: ri, z: floor });
    return out;
  }

  const top = ri + g.hubSmallG0M;
  // The fillet touches the back of the ring and the slope of the hub.
  const length = Math.hypot(top - foot, end - back);
  const slope = [(top - foot) / length, (end - back) / length];
  const half = 0.5 * Math.acos(slope[0]);
  const reach = Math.min(g.hubFilletRadiusM / Math.tan(half), 0.5 * length, 0.5 * (ra - foot));
  if (reach > 1e-6) {
    const radius = reach * Math.tan(half);
    const away = radius / Math.sin(half) - radius;
    out.push(
      { r: foot + reach, z: back },
      { r: foot + reach * slope[0], z: back + reach * slope[1], via: [foot + away * Math.cos(half), back + away * Math.sin(half)] },
    );
  } else out.push({ r: foot, z: back });
  out.push({ r: top, z: end }, { r: ri, z: end });
  return out;
}

/** Angles of the bolts, either side of the axes as flanges are normally mounted. */
export const flangeBoltAngles = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => (2 * Math.PI * (i + 0.5)) / count);
