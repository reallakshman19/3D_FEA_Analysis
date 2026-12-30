import type { FlangeMeshConfig, FlangeUiActions, LocalMeshRefinement } from "@g3d/core-contracts";

/** Shares of the ring thickness for the hub corner, gasket edges and bolt seats, then the growth ratio. */
type Level = { density: "coarse" | "standard"; sizes: [number, number, number, number] | null; holes: boolean; fillet: boolean };

const level = (density: Level["density"], sizes: Level["sizes"], holes = true, fillet = true): Level => ({ density, sizes, holes, fillet });

// Thin rings need smaller elements for the same error: the raised face, the hub fillet and the
// smallest useful element do not shrink with the ring.
const THIN_RING_M = 0.035;
const FINE: Level["sizes"] = [0.04, 0.04, 0.08, 1.6];
const MEDIUM: Level["sizes"] = [0.06, 0.06, 0.1, 1.6];
const PITCH_THIN = [level("standard", FINE), level("standard", MEDIUM), level("coarse", [0.12, 0.1, 0.12, 2.0])];
const PITCH_THICK = [level("coarse", [0.12, 0.1, 0.12, 2.0]), level("coarse", [0.25, 0, 0, 3.0])];
const SOCKET = [level("coarse", FINE), level("coarse", MEDIUM), level("coarse", null)];
const SLIP_ON = [level("coarse", FINE), level("coarse", MEDIUM), level("coarse", [0.12, 0.1, 0.12, 2.0]), level("coarse", null)];
/** The corners of a ring groove need small elements; the stresses away from it hardly change with them. */
const RING_JOINT = [level("coarse", [0.06, 0.015, 0.1, 1.6]), level("coarse", [0.08, 0.025, 0.1, 1.8]), ...PITCH_THICK];
/** A bending moment needs half the flange, which has many times the elements. */
const HALF = [
  level("coarse", [0.25, 0, 0, 3.0]),
  level("coarse", [0.2, 0.2, 0, 2.5], false),
  level("coarse", [0.25, 0, 0, 3.0], false),
  level("coarse", null, true),
  level("coarse", null, false),
];

const SMALLEST_M = 0.0005;
/** Half a flange has many gasket nodes and takes up to about a minute and a half in the browser at this size. */
const MAX_EQUATIONS = { pitch: 100_000, half: 90_000 };

function refinement(cfg: FlangeMeshConfig, { sizes, fillet }: Level): LocalMeshRefinement | null {
  if (!sizes) return null;
  const size = (share: number) => (share > 0 ? Math.max(share * cfg.geometry.ringThicknessTM, SMALLEST_M) : 0);
  return {
    hubCornerM: size(sizes[0]), gasketEdgeM: size(sizes[1]), boltSeatM: size(sizes[2]), growthRatio: sizes[3],
    meshHubFillet: fillet && cfg.geometry.flangeType === "weldNeck",
  };
}

/**
 * The finest mesh of a fixed list that the solver takes directly. On half a bolt pitch it has the bolt
 * holes and an energy error of about 5 % or less for weld neck flanges, and up to 7 % for socket weld ones.
 */
export async function automaticMesh(
  actions: Pick<FlangeUiActions, "estimateMeshMemory">, cfg: FlangeMeshConfig,
): Promise<FlangeMeshConfig> {
  const with_ = (l: Level): FlangeMeshConfig =>
    ({ ...cfg, density: { preset: l.density }, localRefinement: refinement(cfg, l), meshBoltHoles: l.holes });
  const { flangeType } = cfg.geometry;
  const pitch = flangeType === "socketWeld" ? SOCKET : flangeType === "slipOn" ? SLIP_ON
    : cfg.geometry.ringThicknessTM < THIN_RING_M ? PITCH_THIN
    : cfg.geometry.facing === "ringTypeJoint" ? RING_JOINT : PITCH_THICK;
  const { resolvedSector } = await actions.estimateMeshMemory(with_(level("coarse", null, false)));
  const [levels, most] = resolvedSector === "singleBoltHalfSector" ? [pitch, MAX_EQUATIONS.pitch] : [HALF, MAX_EQUATIONS.half];
  for (const l of levels) {
    const est = await actions.estimateMeshMemory(with_(l));
    // Without gasket nodes the estimate is a formula, because this flange cannot be meshed that way.
    if (est.estimatedGasketNodeCount > 0 && est.fitsDirectSolver && est.estimatedDofCount <= most) return with_(l);
  }
  return with_(level("coarse", null, false));
}
