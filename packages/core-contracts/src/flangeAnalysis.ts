/**
 * Core contracts for ASME B16.5 / B16.47 Catalog Flanges, ASME VIII-2 Part 4 Para. 4.16
 * Design-by-Rule verification, Parametric Conformal Tet10 Meshing, and OCCT/Gmsh B-Rep recipes.
 */

export type AsmeViii2Edition = "ed2021" | "ed2023" | "ed2025";

export type FlangeStandard =
  | "asmeB165Ed2020"
  | "asmeB1647SeriesAEd2020"
  /** API 6A type 6B, 2000 to 5000 psi. Its pressure class is the pressure in psi. */
  | "api6aType6b"
  | "custom";

export type FlangeType =
  | "weldNeck"
  | "socketWeld"
  | "slipOn"
  | "lapJoint"
  | "integralBody";

export type FlangeFacing = "raisedFace" | "flatFace" | "ringTypeJoint";

export type PipeSchedule = "sch40Std" | "sch80Xs" | "sch160";

export type FlangeDesignClass =
  | "integral"
  | "looseWithHub"
  | "looseWithoutHub"
  | "optionalAsIntegral"
  | "optionalAsLoose";

export type GasketFacingColumn =
  | "columnIIFlatOrRf"
  | "ringJointOctagonalOrOval"
  | "customB0";

export type ExternalMomentMethod =
  | "viii2Eq41616TorsionalReduction"
  | "conservativeFmUnity";

export type FlangeRuleQuantity = "stressPa" | "areaM2" | "lengthM" | "dimensionless";

export interface CitedAllowableRecord {
  materialSpec: string | null;
  grade: string | null;
  productForm: string | null;
  temperatureC: number | null;
  basicAllowablePa: number | null;
  sourceCitation: string | null;
}

export interface RtjGrooveSpec {
  ringNumber: string;
  pitchDiameterPM: number;
  grooveWidthFM: number;
  grooveDepthEM: number;
  /** Octagonal type R ring: width, height, and width of its flat top. */
  ringWidthAM: number;
  ringHeightHM: number;
  ringFlatCM: number;
  /** Distance between the faces of the tightened flanges. */
  flangeGapM: number;
}

/** The ring joint of a catalog flange. */
export interface CatalogRingJoint {
  number: string;
  pitchMm: number;
  ringWidthMm: number;
  ringHeightMm: number;
  ringFlatMm: number;
  grooveWidthMm: number;
  grooveDepthMm: number;
  faceOdMm: number;
  gapMm: number;
  /** Largest bore API 6A allows. */
  maxBoreMm: number | null;
}

export type CatalogProvenance =
  | {
      kind: "standardCatalog";
      standard: FlangeStandard;
      nps_label: string;
      pressure_class: number;
      citation: string;
    }
  | {
      kind: "customModified";
      base_standard: FlangeStandard;
      base_nps_label: string;
      base_class: number;
      modified_fields: string[];
    }
  | {
      kind: "fullyCustom";
      drawing_or_spec_ref: string;
    };

/** A solid cover with the outside diameter, bolts and face of the flange it closes. */
export interface BlindCoverSpec {
  /** Without the raised face, and without the corrosion allowance. */
  thicknessM: number;
  /** Distance between the two faces of the tightened joint. */
  gapM: number;
}

export interface FlangeGeometrySpec {
  flangeType: FlangeType;
  facing: FlangeFacing;
  provenance: CatalogProvenance;
  outsideDiameterAM: number;
  boreDiameterBM: number;
  boltCircleCM: number;
  ringThicknessTM: number;
  raisedFaceOdM: number;
  raisedFaceHeightM: number;
  hubSmallG0M: number;
  hubLargeG1M: number;
  hubLengthHM: number;
  pipeOdM: number;
  hubFilletRadiusM: number;
  boltCount: number;
  boltNominalDiaM: number;
  boltHoleDiaM: number;
  singleBoltRootAreaM2: number;
  rtjGroove: RtjGrooveSpec | null;
  socketBoreDiaM: number | null;
  socketDepthM: number | null;
  socketAxialGapM: number | null;
  socketFilletLegM: number | null;
  /** The blind cover on the other side of the gasket. Without one the mating flange is the same flange. */
  blindCover?: BlindCoverSpec | null;
}

export interface FlangeCustomOverrides {
  facing?: FlangeFacing | null;
  outsideDiameterAM?: number | null;
  boreDiameterBM?: number | null;
  boltCircleCM?: number | null;
  ringThicknessTM?: number | null;
  raisedFaceOdM?: number | null;
  raisedFaceHeightM?: number | null;
  hubSmallG0M?: number | null;
  hubLargeG1M?: number | null;
  hubLengthHM?: number | null;
  hubFilletRadiusM?: number | null;
  boltCount?: number | null;
  boltNominalDiaM?: number | null;
  boltHoleDiaM?: number | null;
  singleBoltRootAreaM2?: number | null;
  rtjGroove?: RtjGrooveSpec | null;
  socketBoreDiaM?: number | null;
  socketDepthM?: number | null;
  socketAxialGapM?: number | null;
  socketFilletLegM?: number | null;
  corrosionAllowanceM?: number | null;
}

export interface ResolveCatalogFlangeRequest {
  standard: FlangeStandard;
  flangeType: FlangeType;
  npsInch: string;
  pressureClass: number;
  pipeSchedule: PipeSchedule;
  /** Pipe wall the flange is bored to; replaces the schedule when given. */
  pipeWallM?: number | null;
  overrides: FlangeCustomOverrides | null;
}

export interface CatalogPresetEntry {
  standard: FlangeStandard;
  flangeType: FlangeType;
  npsInch: string;
  pressureClass: number;
  boltCount: number;
  boltSizeIn: string;
  outsideDiameterMm: number;
  /** Minimum thickness `tf`, without the raised face. */
  flangeThicknessMm: number;
  blindThicknessMm: number;
  raisedFaceOdMm: number;
  raisedFaceHeightMm: number;
  boltCircleMm: number;
  hubBaseMm: number;
  /** Length through hub `Y`, without the raised face. */
  lengthThroughHubMm: number;
  pipeOdMm: number;
  boltHoleMm: number;
  /** Sealing element of the ASME B16.20 spiral-wound gasket; the ring for API 6B, which has no other. */
  gasketIdMm: number;
  gasketOdMm: number;
  /** The ring joint face of this flange; null without one. */
  ring: CatalogRingJoint | null;
  source: string;
}

export interface Pcc1AssemblyPreload {
  targetBoltStressPa: number;
  nutFactorK: number;
  perBoltPreloadN: number;
  totalAssemblyBoltLoadN: number;
  targetTorqueNm: number;
}

export type B165PtRatingCheck =
  | {
      status: "compliant";
      citation: string;
      pressure_class: number;
      temperature_c: number;
      rated_working_pressure_pa: number;
      /** Pressure equivalent of the piping force and moment, added to the design pressure. */
      external_equivalent_pressure_pa: number;
      utilization_ratio: number;
    }
  | {
      status: "exceedsClassRating";
      citation: string;
      pressure_class: number;
      temperature_c: number;
      rated_working_pressure_pa: number;
      external_equivalent_pressure_pa: number;
      utilization_ratio: number;
    }
  | {
      status: "notApplicableCustomProvenance";
      reason: string;
    }
  | {
      status: "outOfTemperatureRange";
      temperature_c: number;
      reason: string;
    };

export type FlangeRuleVerdict =
  | {
      status: "pass";
      utilization_ratio: number;
      margin_value: number;
    }
  | {
      status: "fail";
      utilization_ratio: number;
      exceedance_value: number;
    }
  | {
      status: "indeterminate";
      missing_or_blocking_inputs: string[];
    };

export interface FlangeRuleCheckResult {
  ruleId: string;
  ruleCitation: string;
  quantity: FlangeRuleQuantity;
  calculatedValue: number | null;
  allowableValue: number | null;
  verdict: FlangeRuleVerdict;
}

export interface GasketSpec416 {
  description: string;
  gasketOdM: number;
  gasketIdM: number;
  facingColumn: GasketFacingColumn;
  customB0M: number | null;
  gasketFactorM: number;
  seatingStressYPa: number;
  selfEnergizing: boolean;
}

export interface FlangeDesignLoads416 {
  designPressurePa: number;
  designTemperatureC: number;
  externalAxialForceN: number;
  externalBendingMomentNm: number;
  externalMomentMethod: ExternalMomentMethod;
}

export interface FlangeViii2416Input {
  edition: AsmeViii2Edition | null;
  designClass: FlangeDesignClass;
  geometry: FlangeGeometrySpec;
  gasket: GasketSpec416;
  loads: FlangeDesignLoads416;
  flangeAllowableOperating: CitedAllowableRecord;
  flangeAllowableSeating: CitedAllowableRecord;
  boltAllowableOperating: CitedAllowableRecord;
  boltAllowableSeating: CitedAllowableRecord;
  neckAllowableOperating: CitedAllowableRecord | null;
  flangeModulusOperatingPa: number | null;
  flangeModulusSeatingPa: number | null;
  attachmentWeldQualified: boolean;
  pcc1TargetBoltStressPa: number | null;
  pcc1NutFactorK: number | null;
  /** ASME B16.5 material group for the pressure-temperature rating (1.1 when not given). */
  ptMaterialGroup?: string | null;
}

/** One bolt size the sizing may use, with its allowable stresses. */
export interface BoltSizeOption {
  sizeIn: string;
  allowableOperating: CitedAllowableRecord;
  allowableSeating: CitedAllowableRecord;
  /** Bolt stress after tightening. Null: tightening is not checked. */
  assemblyStressPa: number | null;
}

export interface FlangeSizingRequest {
  /**
   * Loads, materials and gasket. Of the geometry, the bore, the wall at the pipe and the raised face
   * height are kept; everything else is sized.
   */
  input: FlangeViii2416Input;
  /** Bolt sizes to try. None: only the given flange is weighed and checked. */
  boltOptions: BoltSizeOption[];
  /** Yield strength of the flange when the bolts are tightened. */
  flangeYieldAssemblyPa: number;
  /** Highest share of any limit the flange may use, 0.5 to 1. */
  maxUtilization: number;
  maxOutsideDiameterM: number | null;
  maxResults: number;
}

export interface FlangeSizingCandidate {
  geometry: FlangeGeometrySpec;
  boltSizeIn: string;
  /** Finished weight of one flange in steel, without bolts. */
  weightKg: number;
  /** Highest calculated value over its limit, and the rule it belongs to. `BOLT_UP_` rules are for tightening. */
  utilization: number;
  governingRuleId: string;
}

export interface FlangeSizingResult {
  /** Lightest first, at most one for each bolt size and count. */
  candidates: FlangeSizingCandidate[];
  evaluated: number;
  givenWeightKg: number;
  givenUtilization: number | null;
  /** The same for bolts tightened to `pcc1TargetBoltStressPa`. */
  givenTighteningUtilization: number | null;
  /** Pipe wall at the weld: higher of hoop and axial stress over the allowable. Not part of Para. 4.16. */
  pipeWallUtilization: number;
}

export interface FlangeShapeFactors416 {
  kRatio: number;
  factorT: number;
  factorU: number;
  factorY: number;
  factorZ: number;
  h0M: number;
  g1OverG0: number;
  hOverH0: number;
  factorF: number;
  factorV: number;
  factorFHub: number;
  factorEInvM: number;
  factorDM3: number;
  factorL: number;
  ringInertiaIM4: number;
  ringTorsionalIpM4: number;
  externalMomentFm: number;
}

export interface BoltAndMomentSummary416 {
  isExternalPressure: boolean;
  gasketWidthNM: number;
  basicSeatingWidthB0M: number;
  effectiveSeatingWidthBM: number;
  gasketReactionDiaGM: number;
  endPressureForceHN: number;
  gasketCompressionHpN: number;
  operatingBoltLoadWoN: number;
  externalEquivBoltLoadN: number;
  seatingBoltLoadWgMinN: number;
  requiredBoltAreaAmM2: number;
  actualBoltAreaAbM2: number;
  designSeatingBoltLoadWgsN: number;
  leverArmsHdHtHgM: [number, number, number];
  boltSpacingBsM: number;
  /** Bolt spacing above which the Code asks for more bolts or a thicker ring. */
  boltSpacingMaxM: number;
  /** Bolt spacing correction factor Bsc on the flange moments. */
  boltSpacingFactorBsc: number;
  externalMomentMoeNm: number;
  operatingMomentMoNm: number;
  seatingMomentMgNm: number;
}

export interface FlangeStressState416 {
  condition: string;
  hubStressShPa: number;
  radialStressSrPa: number;
  tangentialStressStPa: number;
  combinedShSrAvgPa: number;
  combinedShStAvgPa: number;
  rigidityIndexJ: number;
  rules: FlangeRuleCheckResult[];
}

export interface Part5InteractionAdvisory {
  part5VerificationRecommended: boolean;
  triggers: string[];
  recommendedSclHubJunctionRzM: [[number, number], [number, number]];
  recommendedSclSmallEndRzM: [[number, number], [number, number]];
}

export interface FlangeViii2416Report {
  codeEdition: string | null;
  designClass: FlangeDesignClass;
  b165PtRatingCheck: B165PtRatingCheck;
  pcc1AssemblyPreload: Pcc1AssemblyPreload | null;
  shapeFactors: FlangeShapeFactors416 | null;
  loadsAndMoments: BoltAndMomentSummary416 | null;
  operating: FlangeStressState416 | null;
  seating: FlangeStressState416 | null;
  part5Advisory: Part5InteractionAdvisory | null;
  governingRuleId: string | null;
  governingQuantity: FlangeRuleQuantity | null;
  overallVerdict: FlangeRuleVerdict;
}

/** Root area and wrench clearances of a bolt size. */
export interface BoltTableRow {
  sizeIn: string;
  rootAreaMm2: number;
  spacingIn: number;
  toHubIn: number;
  toEdgeIn: number;
}
