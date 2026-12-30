import type { FlangeContactStudyReport } from "@g3d/core-contracts";
import type { FlangeDesign } from "../state/flangeTypes";

/** Mean gasket pressures of the joint, in Pa over the whole gasket ring. */
export interface GasketPressures {
  /** Right after tightening. */
  tightened: number;
  /** In service after relaxation, on the side the piping moment opens. */
  service: number;
}

/**
 * The simple force balance of ASME PCC-1, Appendix O: the pressure and the piping loads take off the
 * gasket what they pull. It leaves out the elastic change of the bolt load, which the 3D model has.
 */
export function gasketPressures(d: FlangeDesign, relaxationPct: number): GasketPressures {
  const { gasketIdM: id, gasketOdM: od } = d.gasket;
  const area = 0.25 * Math.PI * (od ** 2 - id ** 2);
  const mean = 0.5 * (id + od);
  const { designPressurePa: p, externalAxialForceN: f, externalBendingMomentNm: m } = d.input416.loads;
  const pull = 0.25 * Math.PI * od ** 2 * Math.max(p, 0) + f + (4 * Math.abs(m)) / mean;
  return {
    tightened: d.totalBoltPreloadN / area,
    service: ((1 - relaxationPct / 100) * d.totalBoltPreloadN - pull) / area,
  };
}

/** Mean contact pressure of the 3D model in service, relaxation taken off its share of the bolt load. */
export const servicePressure3d = (contact: FlangeContactStudyReport, d: FlangeDesign, relaxationPct: number): number =>
  contact.step2Operating.gasket.meanContactPressurePa -
  (relaxationPct / 100) * d.totalBoltPreloadN / (0.25 * Math.PI * (d.gasket.gasketOdM ** 2 - d.gasket.gasketIdM ** 2));

/** Force on the gasket face from the shear and the torsion, and the friction that can hold it, in N. */
export function slipForces(d: FlangeDesign): { force: number; held: number } | null {
  const { shearN, torsionNm } = d.piping;
  if (shearN === 0 && torsionNm === 0) return null;
  const { gasketIdM: id, gasketOdM: od } = d.gasket;
  const { designPressurePa: p, externalAxialForceN: f } = d.input416.loads;
  // A bending moment moves the gasket force to one side but leaves its sum.
  const onGasket = (1 - d.gasketLimits.relaxationPct / 100) * d.totalBoltPreloadN - 0.25 * Math.PI * od ** 2 * Math.max(p, 0) - f;
  return { force: shearN + (4 * torsionNm) / (id + od), held: Math.max(0, d.gasketLimits.friction * onGasket) };
}

export function slipUse(d: FlangeDesign): number | null {
  const s = slipForces(d);
  return s && (s.held > 0 ? s.force / s.held : Infinity);
}
