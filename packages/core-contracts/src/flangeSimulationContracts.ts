/**
 * Core contracts for Flange Contact FEA (Modules 3 & 3.5), CalculiX Part 5 export/collapse
 * verification, Special & Non-Standard Flanges (Module 4), LAFEA-Empirical-WRC Benchmark,
 * and the layer-inverted `FlangeAnalysisPort`.
 */

import type {
  BoltTableRow,
  FlangeGeometrySpec,
  FlangeViii2416Input,
  FlangeSizingRequest,
  FlangeSizingResult,
  FlangeViii2416Report,
  CatalogPresetEntry,
  ResolveCatalogFlangeRequest,
} from "./flangeAnalysis";
import type {
  BlindCoverStepResult,
  FlangeLoadSymmetryHint,
  FlangeMeshConfig,
  FlangeMeshDensity,
  FlangeMeshMemoryEstimate,
  FlangeOcctBrepRecipe,
  FlangeSectorMode,
  FlangeTet10Mesh,
  ResolvedSectorMode,
  SclClassification,
} from "./flangeMeshContracts";
import type { FeaResultPayload, VolumeMeshPayload } from "./simulationPort";

// --- Modules 3 & 3.5: 2-Step Schur Contact FEA & Part 5 CalculiX Export ---

export type ContactSolverBackend = "directSchurLdlt" | "projectedPcgFallback";

export interface GasketContactLaw {
  thicknessM: number;
  loadingModulusPa: number;
  unloadingModulusPa: number;
  en13555UnloadingTable?: [number, number][] | null;
  gasketFactorM: number;
  minSeatingStressYPa: number;
}

export interface FlangeContactStudyConfig {
  geometry: FlangeGeometrySpec;
  flangeYoungsModulusPa: number;
  flangePoissonsRatio: number;
  boltYoungsModulusPa: number;
  totalBoltPreloadN: number;
  internalPressurePa: number;
  externalAxialForceN: number;
  externalBendingMyNm: number;
  externalBendingMzNm: number;
  externalTorsionTxNm: number;
  /** All piping loads act at the middle of the gasket face. */
  externalShearXN?: number;
  externalShearYN?: number;
  gasketLaw: GasketContactLaw;
  maxContactIterations: number | null;
  pcgTolerance: number | null;
  maxPcgIterations: number | null;
}

export interface GasketContactSummary {
  activeContactNodeCount: number;
  liftedOffNodeCount: number;
  totalGasketNodeCount: number;
  liftedAreaFraction: number;
  minContactPressurePa: number;
  meanContactPressurePa: number;
  maxContactPressurePa: number;
  totalGasketReactionN: number;
  meetsMinPressureCriterion: boolean;
  requiredPressurePa: number;
}

export interface ZzMeshErrorAudit {
  globalEnergyErrorRatio: number;
  globalEnergyErrorPercent: number;
  maxNodalStressJumpRatio: number;
  meets5pctSignoffTarget: boolean;
}

export interface Part5SclLinearizedResult {
  sclId: string;
  classification: SclClassification;
  thicknessM: number;
  samplesInsideSolid: number;
  membraneVonMisesPa: number;
  bendingVonMisesPa: number;
  membranePlusBendingStartPa: number;
  membranePlusBendingEndPa: number;
  peakStartPa: number;
  peakEndPa: number;
  cylMembraneRrTtZzPa: [number, number, number];
  cylBendingRrTtZzPa: [number, number, number];
  cylMbStartRrTtZzPa: [number, number, number];
  cylMbEndRrTtZzPa: [number, number, number];
  localZzErrorRatio: number;
}

export interface FlangeContactStepResult {
  stepName: string;
  solverBackend: ContactSolverBackend;
  contactIterations: number;
  converged: boolean;
  equilibriumResidual: number;
  maxDisplacementM: number;
  flangeRotationRad: number;
  flangeRotationDeg: number;
  sectorBoltForceN: number;
  full360BoltLoadN: number;
  boltPryingRatio: number;
  averageBoltStressPa: number;
  gasket: GasketContactSummary;
  maxVonMisesPa: number;
  zzErrorAudit: ZzMeshErrorAudit;
  nodalDisplacementF32: number[];
  nodalVonMisesPaF32: number[];
  nodalZzErrorRatioF32: number[];
  part5SclResults: Part5SclLinearizedResult[];
  /** With a blind cover; `maxVonMisesPa` is then that of the flange alone. */
  blindCover?: BlindCoverStepResult | null;
}

export interface FlangeContactStudyReport {
  resolvedSector: ResolvedSectorMode;
  sectorFraction: number;
  dofCount: number;
  step1BoltSeating: FlangeContactStepResult;
  step2Operating: FlangeContactStepResult;
  advisories: string[];
}

export type AsmePart5CollapseMethod = "limitLoadPara523" | "elasticPlasticPara524";

export interface Annex3dPlasticitySpec {
  materialName: string;
  youngsModulusPa: number;
  poissonsRatio: number;
  basicAllowableSmPa: number;
  yieldStrengthSyPa: number;
  ultimateTensileSuPa: number;
  sourceCitation: string;
}

export interface FlangeCcxExportConfig {
  jobName: string;
  geometry: FlangeGeometrySpec;
  method: AsmePart5CollapseMethod;
  flangeMaterial: Annex3dPlasticitySpec;
  boltYoungsModulusPa: number;
  boltPoissonsRatio: number;
  boltYieldStrengthPa: number;
  totalBoltPreloadN: number;
  designPressurePa: number;
  externalAxialForceN: number;
  externalBendingMyNm: number;
  externalBendingMzNm: number;
  externalTorsionTxNm: number;
  /** All piping loads act at the middle of the gasket face. */
  externalShearXN?: number;
  externalShearYN?: number;
  collapseLoadFactor: number | null;
  gasketLaw: GasketContactLaw;
}

export interface FlangeCcxExportBundle {
  jobName: string;
  inpContent: string;
  runScriptSh: string;
  requiredLoadFactor: number;
  c3d10ElementCount: number;
  plasticCurvePoints: [number, number][];
}

export type CalculixCollapseStatus =
  | "pass"
  | "collapseBelowRequiredFactor"
  | "parseFailed";

export interface CalculixCollapseReceipt {
  status: CalculixCollapseStatus;
  requiredLoadFactor: number;
  achievedStep2Fraction: number;
  achievedLoadFactor: number;
  step1Converged: boolean;
  totalIncrements: number;
  notes: string[];
}

// --- Module 4: Special & Non-Standard Flanges + 2-Body Assembly + Thermal ---

export type SpecialFlangeKind =
  | "reverseFlange"
  | "blindCover"
  | "flatFaceMmc"
  | "steppedBodyFlange"
  | "customFreeform";

export type ProfileSegment =
  | { kind: "line"; r_m: number; z_m: number }
  | { kind: "filletCorner"; corner_r_m: number; corner_z_m: number; radius_m: number };

export interface SpecialFlangeSpec {
  name: string;
  kind: SpecialFlangeKind;
  innerBoreRadiusM: number;
  outerRadiusM: number;
  ringThicknessTM: number;
  raisedFaceHeightM: number;
  gasketBandRadiusM: [number, number];
  outerMmcBandRadiusM: [number, number] | null;
  mmcInitialGapM: number;
  boltCircleRadiusM: number;
  boltCount: number;
  boltNominalDiaM: number;
  boltHoleDiaM: number;
  singleBoltRootAreaM2: number;
  hubShellInnerRadiusM: number | null;
  hubBaseThicknessG1M: number | null;
  hubTopThicknessG0M: number | null;
  hubLengthHM: number | null;
  hubFilletRadiusM: number;
  pipeStubLengthM: number | null;
  freeformContour: ProfileSegment[];
}

export type SpecialPresetRequest =
  | {
      kind: "reverse";
      name: string;
      flange_bore_b_m: number;
      bolt_circle_c_m: number;
      shell_od_a_m: number;
      shell_wall_g0_m: number;
      hub_base_g1_m: number;
      hub_length_h_m: number;
      ring_thickness_t_m: number;
      bolt_count: number;
      bolt_size_in: string;
    }
  | {
      kind: "blind";
      name: string;
      outside_dia_a_m: number;
      bolt_circle_c_m: number;
      cover_thickness_t_m: number;
      gasket_id_m: number;
      gasket_od_m: number;
      raised_face_height_m: number;
      bolt_count: number;
      bolt_size_in: string;
    }
  | {
      kind: "flatFaceMmc";
      name: string;
      bore_b_m: number;
      bolt_circle_c_m: number;
      outside_dia_a_m: number;
      ring_thickness_t_m: number;
      g0_m: number;
      g1_m: number;
      hub_length_h_m: number;
      gasket_id_m: number;
      gasket_od_m: number;
      bolt_count: number;
      bolt_size_in: string;
    };

export interface FlangeThermalLoadSpec {
  ambientTempC: number;
  bodyAOperatingTempC: number;
  bodyAAlphaPerC: number;
  bodyBOperatingTempC: number | null;
  bodyBAlphaPerC: number | null;
  boltOperatingTempC: number;
  boltAlphaPerC: number;
}

export interface OuterRingMmcSpec {
  enabled: boolean;
  initialGapM: number;
  contactStiffnessPaPerM: number;
}

export interface SpecialFlangeAssemblyConfig {
  bodyAYoungsModulusPa: number;
  bodyAPoissonsRatio: number;
  bodyBYoungsModulusPa: number | null;
  bodyBPoissonsRatio: number | null;
  boltYoungsModulusPa: number;
  boltCount: number;
  singleBoltRootAreaM2: number;
  effectiveBoltLengthM: number;
  totalBoltPreloadN: number;
  internalPressurePa: number;
  externalAxialForceN: number;
  gasketLaw: GasketContactLaw;
  outerMmc: OuterRingMmcSpec;
  thermal: FlangeThermalLoadSpec | null;
  maxContactIterations: number | null;
}

export interface OuterMmcContactSummary {
  activeMmcNodeCount: number;
  totalMmcNodeCount: number;
  contactAreaFraction: number;
  totalMmcReactionN: number;
  maxMmcPressurePa: number;
}

export interface SpecialAssemblyStepResult {
  stepName: string;
  contactIterations: number;
  converged: boolean;
  bodyAMaxVonMisesPa: number;
  bodyBMaxVonMisesPa: number | null;
  bodyARotationDeg: number;
  bodyBRotationDeg: number | null;
  blindCenterDeflectionM: number | null;
  full360BoltLoadN: number;
  boltPryingAndThermalRatio: number;
  gasket: GasketContactSummary;
  outerMmc: OuterMmcContactSummary;
  bodyAZzAudit: ZzMeshErrorAudit;
  bodyANodalDisplacementF32: number[];
  bodyANodalVonMisesPaF32: number[];
  bodyBNodalDisplacementF32: number[] | null;
  bodyBNodalVonMisesPaF32: number[] | null;
}

export interface SpecialFlangeAssemblyReport {
  isTwoBodyAssembly: boolean;
  totalDofCount: number;
  step1BoltSeating: SpecialAssemblyStepResult;
  step2Operating: SpecialAssemblyStepResult;
  boltLoadDeltaN: number;
  advisories: string[];
}

// --- LAFEA-Empirical-WRC Benchmark & Port Inversion Contract ---

export interface LafeaFlangeComparisonRow {
  loadStep: "BOLT_UP" | "OPERATING";
  metricLabel: string;
  unit: "MPa" | "deg";
  lafeaAppValue: number;
  lafeaCalculixValue: number;
  rustWasm3dValue: number;
  asmeViii2416Value: number | null;
  pctDiffVsCalculix: number;
}

export interface LafeaFlangeBenchmarkResult {
  caseId: string;
  flangeLabel: string;
  sourceRepo: string;
  sourceCommitRef: string;
  spec: FlangeGeometrySpec;
  viii2Report: FlangeViii2416Report;
  mesh: FlangeTet10Mesh;
  /** Solve with the physical spiral-wound gasket and elastic bolts. */
  contactReport: FlangeContactStudyReport;
  /** Solve with the reference's loading (uniform gasket pressure, constant bolt load). Feeds `rows`. */
  referenceLoadReport: FlangeContactStudyReport;
  rows: LafeaFlangeComparisonRow[];
  modelingNotes: string[];
}

export interface FlangeViewportArtifacts {
  mesh: VolumeMeshPayload;
  result: FeaResultPayload;
  /** True when the mesh has not been solved: `result` is all zero and only the mesh is shown. */
  meshOnly?: boolean;
}

export interface FlangeReferenceTables {
  /** Root areas and wrench clearances. */
  bolts: BoltTableRow[];
  ratings: { materialGroup: string; pressureClass: number; temperatureC: number; pressureBar: number }[];
}

export interface FlangeAnalysisPort {
  listCatalogFlanges(): Promise<CatalogPresetEntry[]>;
  /** The bolt and rating tables in use, for comparison with the standards. */
  listReferenceTables(): Promise<FlangeReferenceTables>;
  resolveCatalogFlange(req: ResolveCatalogFlangeRequest): Promise<FlangeGeometrySpec>;
  /** ASME B16.5 working pressure in Pa. Rejects outside the rated temperature range. */
  ratedWorkingPressure(pressureClass: number, materialGroup: string, temperatureC: number): Promise<number>;
  evaluateViii2416(input: FlangeViii2416Input): Promise<FlangeViii2416Report>;
  /** Lightest weld neck flanges that pass Para. 4.16 for the loads in the request. */
  sizeWeldNeckFlange(req: FlangeSizingRequest): Promise<FlangeSizingResult>;
  estimateMeshMemory(cfg: FlangeMeshConfig): Promise<FlangeMeshMemoryEstimate>;
  generateTet10Mesh(cfg: FlangeMeshConfig): Promise<FlangeTet10Mesh>;
  buildOcctRecipe(cfg: FlangeMeshConfig): Promise<FlangeOcctBrepRecipe>;
  generateGmshScript(cfg: FlangeMeshConfig, outMshPath: string): Promise<string>;
  solve2StepContact(mesh: FlangeTet10Mesh, config: FlangeContactStudyConfig): Promise<FlangeContactStudyReport>;
  exportCalculixDeck(mesh: FlangeTet10Mesh, config: FlangeCcxExportConfig): Promise<FlangeCcxExportBundle>;
  parseCalculixSta(staText: string, requiredLoadFactor: number): Promise<CalculixCollapseReceipt>;
  buildSpecialPreset(req: SpecialPresetRequest): Promise<SpecialFlangeSpec>;
  generateSpecialMesh(req: {
    spec: SpecialFlangeSpec;
    sectorMode: FlangeSectorMode;
    loadHint: FlangeLoadSymmetryHint;
    density: FlangeMeshDensity;
    mirrorToBodyB?: boolean | null;
  }): Promise<FlangeTet10Mesh>;
  solveSpecialAssembly(req: {
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    config: SpecialFlangeAssemblyConfig;
  }): Promise<SpecialFlangeAssemblyReport>;
  generateSpecialOccScript(
    bodyA: SpecialFlangeSpec,
    bodyB: SpecialFlangeSpec | null,
    sectorMode: FlangeSectorMode,
    loadHint: FlangeLoadSymmetryHint,
    outMshPath: string,
  ): Promise<string>;
  exportSpecialCcx(req: {
    jobName: string;
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    materialA: Annex3dPlasticitySpec;
    method: AsmePart5CollapseMethod;
    config: SpecialFlangeAssemblyConfig;
  }): Promise<string>;
  runLafeaBenchmark(density?: FlangeMeshDensity): Promise<LafeaFlangeBenchmarkResult>;
  dispose(): void;
}

export interface FlangeUiActions extends FlangeAnalysisPort {
  /** One flange with its bolt holes as a STEP file, in millimetres. */
  exportFlangeStep(spec: FlangeGeometrySpec): Promise<Uint8Array>;
  buildMeshOnlyArtifacts(mesh: FlangeTet10Mesh): FlangeViewportArtifacts;
  buildViewportArtifacts(
    mesh: FlangeTet10Mesh,
    step: FlangeContactStepResult,
    yieldStrengthPa?: number,
  ): FlangeViewportArtifacts;
  buildSpecialViewportArtifacts(
    bodyA: FlangeTet10Mesh,
    bodyBMating: FlangeTet10Mesh | null,
    step: SpecialAssemblyStepResult,
    yieldStrengthPa?: number,
  ): FlangeViewportArtifacts;
}
