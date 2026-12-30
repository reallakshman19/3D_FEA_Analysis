import type {TrunnionHotspotResult} from "./trunnionHotspot";
import type {MeshZoneAudit} from "./meshZones";
import type {ShoeStudyResult} from "./shoeSpec";
import type {RadialThermalSummary} from "./radialThermal";
import type {ShellStressLayers,ShellStressSurface} from "./shellStressLayers";
import type {BranchFlexResult} from "./branchFlex";
import type { Vec3 } from "./math3d";
import type { FeaMeshSettings, FeaStudySpec, Generic3dDocument, ShellNozzleAttachmentKind, ShellWrcLoadSet } from "./sceneModel";
import type { WorkerCancelToken, WorkerProgress } from "./workerRpc";

/** Actual source-bound physical end geometry, separate from Jacobian validity. */
export interface BranchCapGeometryAudit {
  groupName:string;centerM:Vec3;axis:Vec3;wallM:number;outerRadiusM:number;
  expectedAreaM2:number;actualAreaM2:number|null;areaBeforeHealingM2:number|null;
  areaErrorPct:number|null;preHealingAreaErrorPct:number|null;maxRadiusErrorM:number|null;maxPlaneDeviationM:number|null;capBoundaryMaxMoveM:number|null;
  status:"within_tolerance"|"geometry_drift"|"not_verified";reason:string;
}
/** Actual external Tri6 midside displacements after Jacobian healing.
 * Measures mesh motion, not exact CAD distance or stress convergence. */
export interface BoundaryFaceMotion {
  surfaceTag:number; nodeCount:number; movedNodes:number; maxMoveM:number;
  worstNode:number|null; worstPointBeforeM:Vec3|null; worstPointAfterM:Vec3|null;
  incidentEdgeM:number|null;
}
export interface BoundaryGeometryMotionAudit {
  referenceWallM:number|null; referenceMinRadiusM:number|null; thresholdM:number|null;
  status:"within_motion_screen"|"geometry_drift"|"not_verified";
  faces:BoundaryFaceMotion[];
}
export interface ElementQualityStats {
  boundaryGeometryMotionAudit?:BoundaryGeometryMotionAudit;
  branchCapGeometryAudit?:BranchCapGeometryAudit;
  elementCount: number;
  nodeCount: number;
  minScaledJacobian: number;
  maxAspectRatio: number;
  invertedElementCount: number;
  /** The usual solid mesh method stopped early, so the second one built this mesh. */
  backupSolidMesh?: boolean;
  tet10JacobianAudit?:{certified:number;invalid:number;unresolved:number;healedElementPasses?:number;healingMode?:"relax"|"straighten"|"selective";boundaryMovedNodes?:number;boundaryMaxMoveM?:number};
}

export interface PhysicalGroupSet {
  tag: number;
  name: string;
  dim: 0 | 1 | 2 | 3;
  nodeIndices: Uint32Array;
  boundaryTriIds?: Uint32Array;
  surfaceTris?: Uint32Array;
  nodesPerSurfaceTri?: 3 | 6;
  edgeSegments?: Uint32Array;
  shellOutwardPressure?: boolean;
  /** Original exterior B-Rep cylinder witness, before shared-node midsurface offset. */
  qualifiedShoeFootprint?:{areaM2:number;centroid:Vec3;sourcePoint:Vec3};
  qualifiedFootprint?:{tipCenter:Vec3;centroid:Vec3;areaM2:number;plugFactor:number};
  qualifiedCylinder?: {innerRadiusM:number;outerRadiiM:number[];maxDeviationM:number;maxOffsetM:number;sourceSurface?:"inner"|"outer"};
  averageNormal?: Vec3;
}

export interface ShellMeshMeta {
  isShellMesh: boolean;
  defaultThicknessM: number;
  elementThicknessesM?: Float64Array;
  /** Actual wetted B-Rep coordinates at retained bore nodes for pressure transfer. */
  pressureReferenceCoordsF64?:Float64Array;
  approximationNotes?:string[];
}

export interface VolumeMeshPayload {
  engineeringReceipt?: import("./engineeringReceipt").EngineeringReceipt;
  meshQualification?: import("./meshQualification").MeshQualificationReceipt;
  nodeCoordsF64: Float64Array;
  elementConn: Int32Array;
  elementType: "tet4" | "tet10";
  boundaryTriIndices: Uint32Array;
  boundaryTriToElement: Uint32Array;
  elementQuality: Float32Array;
  physicalGroups: PhysicalGroupSet[];
  qualityStats: ElementQualityStats;
  shellMeta?: ShellMeshMeta;
  meshZoneAudit?:MeshZoneAudit[];
}

export interface MesherPort {
  meshQuadraticTrunnionHalf?(brepBytes:Uint8Array,request:import("./quadraticMesh").QuadraticTrunnionRequest):Promise<import("./quadraticMesh").QuadraticTrunnionHalfMesh>;
  meshQuadraticTrunnion?(brepBytes:Uint8Array,request:import("./quadraticMesh").QuadraticTrunnionRequest):Promise<import("./quadraticMesh").QuadraticTrunnionMesh>;
  meshQuadraticShoe?(brepBytes:Uint8Array,request:import("./quadraticMesh").QuadraticShoeRequest):Promise<import("./quadraticMesh").QuadraticShoeMesh>;
  meshQuadraticCad?(brepBytes:Uint8Array,divisions:number):Promise<import("./quadraticMesh").QuadraticCadReport>;
  meshQuadraticSpool?(brepBytes:Uint8Array, request:import("./quadraticMesh").QuadraticSpoolRequest):Promise<import("./quadraticMesh").QuadraticSpoolMesh>;
  init(): Promise<void>;
  generateVolumeMesh(
    brepBytes: Uint8Array,
    settings: FeaMeshSettings,
    faceTagMap: Record<number, string>,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<VolumeMeshPayload>;
  dispose(): Promise<void>;
}

export interface FeaAuditWarning {
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
  affectedEntityIds?: number[];
}

export interface NativeSupportReactionReceipt {
  status: "attributed" | "shared_nodes" | "unassigned" | "not_evaluated";
  reason:string; origin_m:Vec3;
  rows:{constraint_indices:number[];node_count:number;force_n:Vec3;moment_origin_nm:Vec3}[];
}
export interface EquilibriumAuditSummary {
  supportReactions?:NativeSupportReactionReceipt;
  totalAppliedForceN: Vec3;
  totalReactionForceN: Vec3;
  forceBalanceRelError: number;
  forceBalanceScaleN?:number;
  momentBalanceScaleNm?:number;
  totalAppliedMomentNm: Vec3;
  totalReactionMomentNm: Vec3;
  momentBalanceRelError: number;
  maxStressDiscontinuityPa: number;
  meanStressDiscontinuityRatio: number;
}

export interface WrcPointRow {
  location: "Au" | "Al" | "Bu" | "Bl" | "Cu" | "Cl" | "Du" | "Dl";
  wrcCircMpa?: number;
  wrcLongMpa?: number;
  wrcShearMpa?: number;
  wrcSiMpa?: number;
  wrcPlMpa?: number;
  feCircMpa: number;
  feLongMpa: number;
  feShearMpa: number;
  feSiMpa: number;
  ratio?: number | null;
}

export interface WrcSignedReferencePoint {location:WrcPointRow["location"];circumferentialMpa:number;longitudinalMpa:number;shearMpa:number;stressIntensityMpa:number;membraneIntensityMpa?:number}
export interface WrcSignedWitness {
  schema:"wrc-polar-signed/1";
  method:"polar-CST-DKT";
  externalLocation:"ATTACHMENT"|"PAD_EDGE";
  polarSourceStationM:number;
  settings: import("./sceneModel").ShellNozzleStudySettings;
  material:{elasticModulusPa:number;poissonsRatio:number};
  analyticalLocations:Array<{locationId:string;ok:boolean;tier:string;rows:WrcSignedReferencePoint[];notes:string[]}>;
  pressureSuperpositionPoints:WrcSignedReferencePoint[];
}

export interface WrcBenchmarkSummary {
  attachmentKind: ShellNozzleAttachmentKind;
  gamma: number;
  beta: number;
  shellRmM: number;
  shellThickM: number;
  r0M: number;
  shellDofs: number;
  shellNodes: number;
  shellElements: number;
  shellSolveTimeMs: number;
  wrcTier: string;
  wrcGoverningLocation: string | null;
  wrcGoverningSiMpa: number | null;
  wrcGoverningPlMpa: number | null;
  feGoverningLocation: string;
  feGoverningSiMpa: number;
  feOverWrcRatio: number | null;
  signedWitness?:WrcSignedWitness;
  pressureComparison?:{pressurePa:number;hoopMpa:number;feCombinedSiMpa:number;feLocation:string;wrcLocations:Array<{locationId:string;governingSiMpa:number|null;governingLocation:string|null}>};
  convergenceGciPct?: number | null;
  convergenceWord?: string | null;
  rows: WrcPointRow[];
  notes: string[];
}

export interface ContactAuditSummary{iterations:number;activeNodes:number;totalNodes:number;maxPenetrationM:number;totalCompressionN:number;maxTensileN:number}
export interface FeaResultPayload {
  kernelWasmSha256?:string|null;
  contactAudit?:ContactAuditSummary;
  bearingSummary?:import("./bearingStudy").BearingSummary;
  studyId: string;
  solverUsed: "rust_faer_cholesky" | "direct_ldlt" | "pcg_amg" | "pcg_jacobi" | "rust_shell_cst_dkt" | "rust_general_shell_cst_dkt";
  dofCount: number;
  nnzLower?: number;
  solveTimeMs: number;
  nodalDisplacementF32: Float32Array;
  nodalStressTensorPaF32?: Float32Array;
  nodalPrincipalsPaF32?: Float32Array;
  nodalVonMisesPaF32: Float32Array;
  nodalTrescaPaF32?: Float32Array;
  nodalSafetyFactorF32: Float32Array;
  nodalStressErrorPaF32?: Float32Array;
  maxDisplacementM: number;
  maxVonMisesPa: number;
  maxPrincipalPa?: number;
  minPrincipalPa?: number;
  minSafetyFactor: number;
  reactionForceN: Vec3;
  equilibriumAudit?: EquilibriumAuditSummary;
  wrcBenchmark?: WrcBenchmarkSummary;
  wrcPhysicalStations?:import("./wrcPhysicalStations").WrcPhysicalStationReceipt;
  harmonicRadialAmplitudeM?:number;
  harmonicSettingsKey?:string;
  branchFlexResult?:BranchFlexResult;
  trunnionHotspotResult?:TrunnionHotspotResult;
  shoeStudyResult?:ShoeStudyResult;
  shellStressLayers?:ShellStressLayers;
  shellElementSurfaceTensors?:{top:Float32Array;bottom:Float32Array};
  activeShellStressSurface?:ShellStressSurface;
  warnings: FeaAuditWarning[];
}

export interface VolumetricSlicePayload {
  basePositionsF32: Float32Array;
  displacementsF32: Float32Array;
  scalarsF32: Float32Array;
  triElementIds: Uint32Array;
  triangleCount: number;
  cutAreaM2: number;
  minScalar: number;
  maxScalar: number;
}

export interface StressLinearizationSample {
  distanceM: number;
  position: Vec3;
  insideSolid: boolean;
  stressTensorPa: [number, number, number, number, number, number];
  vonMisesPa: number;
  trescaPa: number;
  principalsPa: Vec3;
}

export interface StressLinearizationPayload {
  pointA: Vec3;
  pointB: Vec3;
  thicknessM: number;
  samples: StressLinearizationSample[];
  membraneTensorPa: [number, number, number, number, number, number];
  bendingTensorPa: [number, number, number, number, number, number];
  membraneVonMisesPa: number;
  membraneTrescaPa: number;
  bendingVonMisesPa: number;
  membranePlusBendingAVonMisesPa: number;
  membranePlusBendingBVonMisesPa: number;
  peakAVonMisesPa: number;
  peakBVonMisesPa: number;
}

export interface ModalModeSummary {
  modeIndex: number;
  frequencyHz: number;
  omegaRadS: number;
  participationFactors: Vec3;
  effectiveMassKg: Vec3;
  effectiveMassRatio: Vec3;
}

export interface ModalResultPayload {
  kernelWasmSha256?:string|null;
  equationDofCount?:number;
  formulation?:"shell_cst_dkt"|"solid";
  buckling?:{factors:number[];pressuresMpa:number[];lobes:number[];residuals:number[];referencePressureMpa:number;pressureDirection?:"fixed"|"follower";closedEndThrustN?:number;pressureBasis?:"midsurface_equivalent"|"outer_surface";barrelPressureMpa?:number};
  dofCount: number;
  totalMassKg: number;
  iterations: number;
  converged: boolean;
  modes: ModalModeSummary[];
  modeShapesF32: Float32Array;
}

export interface ThermalResultPayload {
  kernelWasmSha256?:string|null;
  formulation?:"shell_in_plane"|"solid"|"radial_layer";
  radialSummary?:RadialThermalSummary;
  nodeCount: number;
  nodalTempF32: Float32Array;
  nodalTempF64: Float64Array;
  nodalFluxVecF32: Float32Array;
  nodalFluxMagF32: Float32Array;
  minTemp: number;
  maxTemp: number;
  maxFluxWm2: number;
  totalHeatInW: number;
  totalHeatOutW: number;
  energyBalanceRelError: number;
}

export interface FeaSolverPort {
  init(): Promise<void>;
  estimateMemoryBytes(mesh: VolumeMeshPayload): {
    dofCount: number;
    recommendedSolver: "direct_ldlt" | "pcg_amg";
    estimatedPeakBytes: number;
  };
  solveStudy(
    doc: Generic3dDocument,
    study: FeaStudySpec,
    mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken,
    thermalFieldF64?: Float64Array
  ): Promise<FeaResultPayload>;
  solveShellNozzle?(
    doc: Generic3dDocument,
    study: FeaStudySpec,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<{ mesh: VolumeMeshPayload; result: FeaResultPayload }>;
  solveGeneralShell?(
    doc: Generic3dDocument,
    study: FeaStudySpec,
    mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken,thermalFieldF64?:Float64Array
  ): Promise<FeaResultPayload>;
  solveModal?(
    doc: Generic3dDocument,
    study: FeaStudySpec,
    mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<ModalResultPayload>;
  solveThermal?(
    doc: Generic3dDocument,
    study: FeaStudySpec,
    mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<ThermalResultPayload>;
  sliceVolumeMesh?(
    mesh: VolumeMeshPayload,
    result: FeaResultPayload,
    scalarArray: Float32Array,
    planeNormal: Vec3,
    planeOffset: number
  ): Promise<VolumetricSlicePayload>;
  linearizeStress?(
    mesh: VolumeMeshPayload,
    result: FeaResultPayload,
    pointA: Vec3,
    pointB: Vec3,
    numSamples?: number
  ): Promise<StressLinearizationPayload>;
  dispose(): Promise<void>;
}

/** Port for source-qualified WRC 537 section 3 spherical empirical calculations. */
export interface SphereWrcInput {
 shellType:"SPHERE"|"ELLIPSOIDAL_HEAD"|"TORISPHERICAL_HEAD";
 shellOdM:number;shellThicknessM:number;corrosionAllowanceM:number;headInsideRadiusM?:number;
 attachmentKind:"HOLLOW"|"RIGID";attachmentOdM:number;attachmentWallM?:number;
 squareWidthM?:number;squareLengthM?:number;loads:ShellWrcLoadSet;Kn?:number;Kb?:number;designPressurePa?:number;
 coordinate?:"LINEAR_GAMMA"|"LOG_GAMMA";
}
export interface SphereWrcPoint {location:string;radialMpa:number;tangentialMpa:number;shearMpa:number;stressIntensityMpa:number}
export interface SphereWrcEvaluation {
 tier:string;rows:SphereWrcPoint[];governing:SphereWrcPoint;notes:string[];U?:number;gamma?:number|null;tau?:number|null;
}

/** Result view leaves original envelope and all displacement data intact. */
export function selectShellStressSurface(result:FeaResultPayload,surface:ShellStressSurface|undefined):FeaResultPayload{
 if(!surface||surface==="envelope"||!result.shellStressLayers)return result;
 const l=result.shellStressLayers[surface];return {...result,activeShellStressSurface:surface,nodalStressTensorPaF32:l.tensor,nodalPrincipalsPaF32:l.principals,nodalVonMisesPaF32:l.vonMises,nodalTrescaPaF32:l.tresca,nodalSafetyFactorF32:l.safety};
}
