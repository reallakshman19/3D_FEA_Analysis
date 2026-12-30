import type { FlangeUiActions, FlangeViii2416Report } from "@g3d/core-contracts";
import type { FlangeDesign, PressureLimits } from "../state/flangeTypes";
import { pipeWallCounts, pipeWallLoads, pipeWallStresses } from "./flangePiping";

/** Highest use of a Para. 4.16 limit; Infinity for a check that cannot pass, null while inputs are missing. */
export function ruleUse(report: FlangeViii2416Report): { use: number; ruleId: string; when: "operating" | "seating" } | null {
  if (report.overallVerdict.status === "indeterminate" || !report.operating || !report.seating) return null;
  let worst: ReturnType<typeof ruleUse> = null;
  for (const when of ["operating", "seating"] as const) {
    for (const r of report[when]!.rules) {
      if (r.calculatedValue === null || r.allowableValue === null) return null;
      const use = r.allowableValue > 0 ? Math.abs(r.calculatedValue) / r.allowableValue : Infinity;
      if (!worst || use > worst.use) worst = { use, ruleId: r.ruleId, when };
    }
  }
  return worst;
}

/** Pressure at which the stress in the pipe wall reaches the allowable stress of the flange material. */
function pipeWallPressure(d: FlangeDesign): number | null {
  const s = d.input416.flangeAllowableOperating.basicAllowablePa;
  if (s === null || !pipeWallCounts(d)) return null;
  const { boreDiameterBM: b, hubSmallG0M: g0 } = d.spec;
  const wall = Math.PI * g0 * (b + g0);
  const piping = pipeWallStresses(b, g0, { ...pipeWallLoads(d), pressurePa: 0 });
  const left = Math.sqrt(Math.max(0, s ** 2 - 4 * piping.shear ** 2)) - piping.along;
  const along = left * wall / (0.25 * Math.PI * b ** 2);
  const hoop = (2 * s * g0) / (b + g0);
  return Math.max(0, Math.min(hoop, along));
}

const HIGHEST_PA = 200e6;

/** Highest pressures the joint takes with the temperature, piping loads, gasket and bolts it has. */
export async function pressureLimits(
  actions: Pick<FlangeUiActions, "evaluateViii2416">, d: FlangeDesign, report: FlangeViii2416Report,
): Promise<PressureLimits> {
  const passes = async (designPressurePa: number) => {
    const r = await actions.evaluateViii2416({ ...d.input416, loads: { ...d.input416.loads, designPressurePa } });
    const worst = ruleUse(r);
    return worst !== null && worst.use <= 1;
  };
  let rulePa: number | null = null;
  if (ruleUse(report) && await passes(1)) {
    let low = 1;
    let high = Math.max(2 * d.pressurePa, 1e6);
    while (high < HIGHEST_PA && await passes(high)) {
      low = high;
      high *= 2;
    }
    while (high - low > 1e-4 * high) {
      const middle = 0.5 * (low + high);
      if (await passes(middle)) low = middle;
      else high = middle;
    }
    rulePa = low;
  }
  const pt = report.b165PtRatingCheck;
  const piping = "external_equivalent_pressure_pa" in pt ? pt.external_equivalent_pressure_pa : 0;
  return {
    rulePa,
    // The rating belongs to the standard flange only.
    ratingPa: d.ratedPressurePa === null || d.changed ? null : Math.max(0, d.ratedPressurePa - piping),
    pipeWallPa: pipeWallPressure(d),
  };
}
