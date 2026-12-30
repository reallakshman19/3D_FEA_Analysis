import type { FlangeUiActions, FlangeViii2416Report } from "@g3d/core-contracts";
import type { FlangeDesign, PressureLimits } from "../state/flangeTypes";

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
  if (s === null || d.spec.flangeType !== "weldNeck") return null;
  const { boreDiameterBM: b, hubSmallG0M: g0 } = d.spec;
  const { externalAxialForceN: f, externalBendingMomentNm: m } = d.input416.loads;
  const od = b + 2 * g0;
  const wall = Math.PI * g0 * (b + g0);
  const piping = Math.max(f, 0) / wall + (32 * od * Math.abs(m)) / (Math.PI * (od ** 4 - b ** 4));
  const along = (s - piping) * wall / (0.25 * Math.PI * b ** 2);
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
    ratingPa: d.ratedPressurePa === null ? null : Math.max(0, d.ratedPressurePa - piping),
    pipeWallPa: pipeWallPressure(d),
  };
}
