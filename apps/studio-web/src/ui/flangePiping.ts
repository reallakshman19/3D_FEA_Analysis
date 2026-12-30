import type { FlangeLoadSymmetryHint } from "@g3d/core-contracts";
import type { FlangeDesign, FlangeUnits, PipingLoads } from "../state/flangeTypes";
import { show } from "./flangeUnits";

/** The six loads of the piping, for the forms and the report. X and Y lie across the pipe, Z along it. */
export const PIPING_FIELDS: [key: keyof PipingLoads, label: string, unit: "kN" | "kN·m"][] = [
  ["axialForceKn", "Axial force Z", "kN"],
  ["torsionKnm", "Torsion Z", "kN·m"],
  ["shearXKn", "Shear force X", "kN"],
  ["bendingMomentKnm", "Bending moment X", "kN·m"],
  ["shearYKn", "Shear force Y", "kN"],
  ["bendingMomentYKnm", "Bending moment Y", "kN·m"],
];

export const pipingOf = (l: PipingLoads): PipingLoads =>
  Object.fromEntries(PIPING_FIELDS.map(([key]) => [key, l[key]])) as unknown as PipingLoads;

export const NO_PIPING = Object.fromEntries(PIPING_FIELDS.map(([key]) => [key, 0])) as unknown as PipingLoads;
export const hasPiping = (l: PipingLoads): boolean => PIPING_FIELDS.some(([key]) => l[key] !== 0);

export const bendingKnm = (l: PipingLoads): number => Math.hypot(l.bendingMomentKnm, l.bendingMomentYKnm);
export const shearKn = (l: PipingLoads): number => Math.hypot(l.shearXKn, l.shearYKn);

const SHORT: Record<keyof PipingLoads, string> = {
  axialForceKn: "Fz", torsionKnm: "Mz", shearXKn: "Fx", shearYKn: "Fy", bendingMomentKnm: "Mx", bendingMomentYKnm: "My",
};

/** The loads that are not zero, with a comma before each. */
export const pipingText = (l: PipingLoads, units: FlangeUnits): string =>
  PIPING_FIELDS.filter(([key]) => l[key] !== 0).map(([key, , unit]) => `, ${SHORT[key]} ${show(l[key], unit, units)}`).join("");

export type SolverPiping = Pick<FlangeLoadSymmetryHint,
  "axialForceN" | "inPlaneBendingMyNm" | "outOfPlaneBendingMzNm" | "torsionTxNm" | "shearXN" | "shearYN">;

/**
 * The loads for the 3D model. The joint is the same all round, so they are turned until the side that the
 * moment pulls open is where the stress lines are; without a moment, until the shear points there.
 */
export function solverPiping(l: PipingLoads): SolverPiping {
  const moment = bendingKnm(l);
  const shear = shearKn(l);
  // A moment about x pulls on +y, one about y on -x.
  const [dx, dy] = moment > 0
    ? [-l.bendingMomentYKnm / moment, l.bendingMomentKnm / moment]
    : shear > 0 ? [l.shearXKn / shear, l.shearYKn / shear] : [1, 0];
  const along = l.shearXKn * dx + l.shearYKn * dy;
  const across = l.shearYKn * dx - l.shearXKn * dy;
  return {
    axialForceN: l.axialForceKn * 1e3,
    inPlaneBendingMyNm: moment * 1e3,
    outOfPlaneBendingMzNm: 0,
    torsionTxNm: l.torsionKnm * 1e3,
    shearXN: along * 1e3,
    // Rounding must not turn half a flange into a full one.
    shearYN: Math.abs(across) < 1e-9 * shear ? 0 : across * 1e3,
  };
}

export interface PipeWallLoads {
  pressurePa: number;
  axialN: number;
  bendingNm: number;
  shearN: number;
  torsionNm: number;
}

/**
 * Stresses in the pipe at the weld. Those of the piping are combined as in ASME B31.3 Para. 320.2, with the
 * shear force added to the torsion.
 */
export function pipeWallStresses(boreM: number, wallM: number, l: PipeWallLoads) {
  const od = boreM + 2 * wallM;
  const area = Math.PI * wallM * (boreM + wallM);
  const modulus = (Math.PI * (od ** 4 - boreM ** 4)) / (32 * od);
  const hoop = (Math.max(l.pressurePa, 0) * (boreM + wallM)) / (2 * wallM);
  const along = (0.25 * Math.PI * boreM ** 2 * Math.max(l.pressurePa, 0) + Math.max(l.axialN, 0)) / area + Math.abs(l.bendingNm) / modulus;
  const shear = Math.abs(l.torsionNm) / (2 * modulus) + (2 * Math.abs(l.shearN)) / area;
  return { hoop, along, shear, highest: Math.max(hoop, Math.hypot(along, 2 * shear)) };
}

export const pipeWallLoads = (d: FlangeDesign): PipeWallLoads => ({
  pressurePa: d.pressurePa,
  axialN: d.input416.loads.externalAxialForceN,
  bendingNm: d.input416.loads.externalBendingMomentNm,
  shearN: d.piping.shearN,
  torsionNm: d.piping.torsionNm,
});

/** The pipe beside the joint is checked, except at a socket weld. */
export const pipeWallCounts = (d: FlangeDesign): boolean => d.spec.flangeType !== "socketWeld";

/** Wall of the pipe as ordered against what the pressure needs, and its stress against the allowable. */
export function pipeWallCheck(d: FlangeDesign): { wallM: number; neededM: number | null; stressPa: number; limitPa: number | null } | null {
  if (!pipeWallCounts(d) || d.pressurePa < 0) return null;
  return {
    wallM: d.spec.hubSmallG0M + d.corrosionMm * 1e-3,
    neededM: d.neededWallM,
    stressPa: pipeWallStresses(d.spec.boreDiameterBM, d.spec.hubSmallG0M, pipeWallLoads(d)).highest,
    limitPa: d.flangeMaterial.operating.basicAllowablePa,
  };
}
