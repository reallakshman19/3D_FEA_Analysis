/**
 * Core contracts for Module 2: Parametric Conformal Tet10 Meshing & OCCT/Gmsh B-Rep recipes.
 */

import type {
  FlangeFacing,
  FlangeGeometrySpec,
  FlangeType,
  GasketSpec416,
} from "./flangeAnalysis";

export interface FlangeLoadSymmetryHint {
  internalPressurePa: number;
  boltPreloadN: number;
  axialForceN: number;
  inPlaneBendingMyNm: number;
  outOfPlaneBendingMzNm: number;
  torsionTxNm: number;
  /** Shear force across the pipe, along the plane of symmetry of half a flange and across it. */
  shearXN?: number;
  shearYN?: number;
}

export type FlangeSectorMode =
  | "auto"
  | "singleBoltHalfSector"
  | "halfModel180"
  | "fullModel360";

export type ResolvedSectorMode =
  | "singleBoltHalfSector"
  | "halfModel180"
  | "fullModel360";

export type FlangeMeshDensity =
  | { preset: "coarse" }
  | { preset: "standard" }
  | { preset: "fine" }
  | {
      preset: "custom";
      radial_wall_layers: number;
      ring_axial_layers: number;
      hub_axial_layers: number;
      angular_steps_per_half_bolt_pitch: number;
      pipe_stub_axial_layers: number;
    };

/** Element sizes where stress changes fast, on top of the overall density. A size of 0 is off. */
export interface LocalMeshRefinement {
  hubCornerM: number;
  gasketEdgeM: number;
  boltSeatM: number;
  /** Size of each element over the one before it, going away from a refined place. */
  growthRatio: number;
  /** Meshes the hub fillet radius instead of a sharp corner (weld neck only). */
  meshHubFillet: boolean;
}

export interface FlangeMeshConfig {
  geometry: FlangeGeometrySpec;
  gasket: GasketSpec416 | null;
  sectorMode: FlangeSectorMode;
  loadHint: FlangeLoadSymmetryHint;
  density: FlangeMeshDensity;
  pipeStubLengthM: number | null;
  wasmMemoryBudgetBytes: number | null;
  localRefinement?: LocalMeshRefinement | null;
  /** Cuts the bolt holes out of the ring and loads it at the nut seats. */
  meshBoltHoles?: boolean;
}

export type SclClassification = "primaryMembraneBending" | "localNotchPeakOnly";

export interface Part5SclPath {
  id: string;
  description: string;
  startXyzM: [number, number, number];
  endXyzM: [number, number, number];
  thicknessM: number;
  classification: SclClassification;
}

export interface FlangeNamedRegion {
  name: string;
  nodeIndices: number[];
  tri6Indices: number[];
  faceCount: number;
  areaM2: number;
  outwardNormalHint: [number, number, number] | null;
}

export interface BeamToSolidCouplingSpec {
  regionName: string;
  referencePointXyzM: [number, number, number];
  pipeAxisDir: [number, number, number];
  pipeStubLengthM: number;
  requiredDecayLengthM: number;
  crossSectionAreaM2: number;
  sectionIxIyM4: number;
  polarJM4: number;
  sectorFraction: number;
  allowRadialPoissonExpansion: boolean;
  nodeIndices: number[];
}

export type MemoryBudgetRecommendation =
  | "runInBrowserWasm"
  | "switchToSectorSymmetry"
  | "exportNativeCalculix";

export interface FlangeMeshMemoryEstimate {
  resolvedSector: ResolvedSectorMode;
  estimatedNodeCount: number;
  estimatedTet10Count: number;
  estimatedDofCount: number;
  estimatedPeakRamBytes: number;
  budgetBytes: number;
  fitsBrowserWasmBudget: boolean;
  estimatedGasketNodeCount: number;
  /** Above either size the contact solver has to iterate, which thin elements mostly defeat. */
  directSolverMaxDofs: number;
  directSolverMaxGasketNodes: number;
  fitsDirectSolver: boolean;
  recommendation: MemoryBudgetRecommendation;
}

export interface FlangeMeshQualityAudit {
  nodeCount: number;
  tet10Count: number;
  dofCount: number;
  boundaryTriCount: number;
  minScaledJacobian: number;
  invertedTetCount: number;
  nonConformingInteriorFaceCount: number;
  radialWallLayers: number;
  ringAxialLayers: number;
  swGapVerifiedUnfused: boolean | null;
  swAxialGapMeasuredM: number | null;
  allRequiredRegionsNonEmpty: boolean;
}

/** Where the blind cover is in the mesh; its nodes and elements come after those of the flange. */
export interface BlindCoverBody {
  firstNode: number;
  firstTet: number;
  frontZM: number;
  backZM: number;
  centerNode: number;
}

export interface BlindCoverStepResult {
  maxVonMisesPa: number;
  /** How far the middle bends away from the flange, against the face under the gasket. */
  centerDeflectionM: number;
  /** Slope of the rim; positive where it bends towards the flange. */
  rimRotationDeg: number;
}

export interface FlangeTet10Mesh {
  flangeType: FlangeType;
  resolvedSector: ResolvedSectorMode;
  sectorAngleRad: number;
  nodeCoordsF64: number[];
  tet10Conn: number[];
  boundaryTriIndices: number[];
  namedRegions: FlangeNamedRegion[];
  part5Scls: Part5SclPath[];
  beamToSolidCoupling: BeamToSolidCouplingSpec;
  qualityAudit: FlangeMeshQualityAudit;
  memoryEstimate: FlangeMeshMemoryEstimate;
  blindCover?: BlindCoverBody | null;
}

export interface RevolveVertexRz {
  rM: number;
  zM: number;
  cornerFilletM: number | null;
}

export interface BoltHoleCylinderSpec {
  index: number;
  centerXM: number;
  centerYM: number;
  zStartM: number;
  zEndM: number;
  holeRadiusM: number;
}

export interface FlangeOcctBrepRecipe {
  flangeType: FlangeType;
  facing: FlangeFacing;
  resolvedSector: ResolvedSectorMode;
  sectorAngleRad: number;
  pipeStubLengthM: number;
  flangeProfileRz: RevolveVertexRz[];
  swPipeProfileRz: RevolveVertexRz[] | null;
  swFilletProfileRz: RevolveVertexRz[] | null;
  /** Slip-on: the weld at the pipe end. */
  frontFilletProfileRz: RevolveVertexRz[] | null;
  boltHoles: BoltHoleCylinderSpec[];
  meshSizesM: [number, number, number];
  gasketRadialBandM: [number, number];
  requiredPhysicalSurfaces: string[];
}
