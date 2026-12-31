import type {
  CatalogPresetEntry,
  CitedAllowableRecord,
  FlangeGeometrySpec,
  FlangeMeshConfig,
  FlangeSizingResult,
  FlangeViii2416Report,
  FlangeStandard,
  FlangeType,
  FlangeViii2416Input,
  GasketContactLaw,
  GasketSpec416,
  PipeSchedule,
} from "@g3d/core-contracts";

export type FlangeUnits = "metric" | "us";

export type FlangeDimensionKey =
  | "outsideDiameter"
  | "bore"
  | "boltCircle"
  | "ringThickness"
  | "raisedFaceOd"
  | "raisedFaceHeight"
  | "hubSmallG0"
  | "hubLargeG1"
  | "hubLength"
  | "hubFillet"
  | "boltHole"
  | "flangeBore"
  | "pipeEnd"
  | "backWeld";

/** Loads the piping puts on the joint, at the middle of the gasket face. */
export interface PipingLoads {
  /** Pull positive. */
  axialForceKn: number;
  shearXKn: number;
  shearYKn: number;
  /** About X. The only moment of inputs saved by earlier versions. */
  bendingMomentKnm: number;
  bendingMomentYKnm: number;
  torsionKnm: number;
}

/** A flange from the design mode, in the place of a database flange. */
export interface SizedFlange {
  /** Drawn by the user, not sized by the app. */
  drawn?: boolean;
  label: string;
  /** Used in file names. */
  fileName: string;
  boltSizeIn: string;
  /** Already without the corrosion allowance. */
  geometry: FlangeGeometrySpec;
  corrosionMm: number;
}

export interface CatalogFormState extends PipingLoads {
  sized: SizedFlange | null;
  standard: FlangeStandard;
  flangeType: FlangeType;
  npsInch: string;
  pressureClass: number;
  /** "auto": lightest of STD, XS and Sch 160 that carries the design pressure, else the wall it needs. */
  pipeWall: "auto" | "typed" | PipeSchedule;
  pipeWallMm: number;
  /** Design pressure = the flange's pressure-temperature rating. */
  pressureAuto: boolean;
  pressureMpa: number;
  temperatureC: number;
  corrosionMm: number;
  /** Wall the pipe may lack from the mill, %. */
  millTolerancePct: number;
  gasketPresetId: string;
  useCustomGasket: boolean;
  customGasketIdMm: number;
  customGasketOdMm: number;
  boltPreloadPctSy: number;
  /** Gasket stress limits for tightness and crushing; a maximum of 0 is not checked. */
  gasketSeatingMinMpa: number;
  gasketServiceMinMpa: number;
  gasketMaxMpa: number;
  /** Friction coefficient that holds shear and torsion. */
  gasketFriction: number;
  /** Bolt load lost after tightening, %. */
  relaxationPct: number;
  /** False while the gasket limits are only the examples the app starts with. */
  gasketLimitsConfirmed: boolean;
  sectorMode: "auto" | "singleBoltHalfSector" | "halfModel180" | "fullModel360";
  /** Element sizes chosen for a mesh error of about 5 %, as far as the solver can take them. */
  meshAuto: boolean;
  density: "coarse" | "standard" | "fine";
  meshBoltHoles: boolean;
  localRefinement: boolean;
  /** First element size at each place; 0 leaves it at the overall density. */
  hubCornerMm: number;
  gasketEdgeMm: number;
  boltSeatMm: number;
  growthRatio: number;
  meshHubFillet: boolean;
  materialId: string;
  boltMaterialId: string;
  attachmentWeldQualified: boolean;
  /** Dimensions typed over the database values. */
  dimensionOverridesMm: Partial<Record<FlangeDimensionKey, number>>;
  /** Bolts in the place of the standard ones; null keeps those. */
  boltCountTyped: number | null;
  boltSizeTyped: string | null;
  /** Bolted to a solid blind cover instead of a second flange like this one. */
  matingBlind: boolean;
  /** Thickness of the new cover without its raised face; null takes that of the standard blind flange. */
  coverThicknessMm: number | null;
  /** Check the joint in its pressure test too. */
  testOn: boolean;
  testCode: PressureTestCode;
  testGas: boolean;
  /** The smallest test pressure of the code. */
  testPressureAuto: boolean;
  testPressureMpa: number;
  testTemperatureC: number;
  /** The loads of the piping act in the test as well. */
  testPiping: boolean;
  /** A blind cover closes the flange for the test. */
  testCover: boolean;
  testCoverMm: number | null;
}

export type PressureTestCode = "viii2" | "viii1" | "b313";

/** The joint at its test pressure, checked against the limits of a test. */
export interface PressureTest {
  code: PressureTestCode;
  gas: boolean;
  temperatureC: number;
  pressurePa: number;
  /** Smallest test pressure of the code; null without an allowable stress. */
  smallestPa: number | null;
  /** Allowable stress at the test over that at the design temperature, not below 1. */
  stressRatio: number | null;
  /** Highest test pressure the flange standard allows; null for a flange without one. */
  standardMaxPa: number | null;
  /** Specified yield strength of the flange. */
  yieldPa: number;
  designPressurePa: number;
  /** The cover is there for the test only. */
  addedCover: boolean;
  /** The joint with the loads and the limits of the test. */
  design: FlangeDesign;
  report: FlangeViii2416Report;
  /** `solveKey` of the design. */
  key: string;
  notes: string[];
}

export interface DesignFormState extends PipingLoads {
  /** Pipe the flange is welded to; null when the bore is typed. */
  npsInch: string | null;
  boreMm: number;
  /** Wall by the design pressure, or typed. */
  wallAuto: boolean;
  wallMm: number;
  pressureMpa: number;
  temperatureC: number;
  corrosionMm: number;
  millTolerancePct: number;
  materialId: string;
  boltMaterialId: string;
  gasketPresetId: string;
  gasketAuto: boolean;
  gasketIdMm: number;
  gasketOdMm: number;
  /** Bolt stress after tightening, % of the bolt yield strength; 0 leaves tightening out. */
  tighteningPctSy: number;
  minBoltSizeIn: string;
  /** 0: no limit. */
  maxOutsideMm: number;
  maxUsePct: number;
}

/** Loads of one operating condition; the joint and its bolt tightening are the same for all. */
export interface LoadCase extends PipingLoads {
  id: number;
  name: string;
  pressureMpa: number;
  temperatureC: number;
}

export interface LoadCaseCheck {
  id: number;
  name: string;
  /** Loads as checked. */
  loads: Omit<LoadCase, "id" | "name">;
  status: "pass" | "fail" | "open";
  /** Highest use of a Para. 4.16 limit, and which one. */
  use: number | null;
  governing: string;
  /** Highest use of the pipe wall at the weld; null where it is not checked. */
  pipeUse: number | null;
  /** Shear and torsion over the friction that holds them; null without either. */
  slipUse: number | null;
  /** Pressure over the rating, with the piping loads; null without a rating. */
  ratingUse: number | null;
  /** `solveKey` of the design with these loads. */
  key: string;
}

export interface LoadCase3d {
  status: "pass" | "fail" | "open";
  /** Highest use of a Part 5 stress limit or of the gasket load. */
  use: number | null;
  governing: string;
  rotationDeg: number;
  boltLoadN: number;
  gasketMeanPa: number;
  meshErrorPct: number;
}

/** Highest pressures the joint can take with its other loads; null where there is none or no such limit. */
export interface PressureLimits {
  /** Below this every Para. 4.16 check passes. */
  rulePa: number | null;
  /** Rating less the piping loads taken as pressure. */
  ratingPa: number | null;
  pipeWallPa: number | null;
}

/** Title block of the calculation report. */
export interface FlangeReportInfo {
  /** Empty: named after the flange. */
  title: string;
  project: string;
  item: string;
  documentNo: string;
  revision: string;
  preparedBy: string;
}

/** Lowest class of the same pipe that carries the loads. */
export interface StandardFlangeMatch {
  entry: CatalogPresetEntry;
  weightKg: number;
  utilization: number;
  tighteningUtilization: number | null;
  /** The pressure with the piping loads is within the rating, which ASME accepts without the 4.16 check. */
  withinRating: boolean;
}

export interface SizingOutcome {
  label: string;
  fileName: string;
  form: DesignFormState;
  pipeOdM: number;
  /** Highest stress in the pipe at the weld over the allowable one. */
  pipeWallUse: number;
  /** Wall as ordered, with the corrosion allowance. */
  pipeWallM: number;
  gasketIdMm: number;
  gasketOdMm: number;
  result: FlangeSizingResult;
  standard: StandardFlangeMatch | null;
}

export interface FlangeMaterialEntry {
  id: string;
  spec: string;
  grade: string;
  /** ASME B16.5 material group for the pressure-temperature rating. */
  ptGroup: string;
  modulus: "carbonOver030" | "carbonUpTo030" | "austenitic";
  /** Specified minimum tensile strength. */
  tensileMpa: number;
  /** Specified minimum yield strength at room temperature. */
  yieldKsi: number;
  allowableKsi: number[];
  /** Not from ASME II-D: where the allowable stress comes from, and the highest temperature it holds for. */
  other?: { citation: string; maxC: number };
}

export interface BoltSizeRow {
  maxDiaIn: number;
  yieldKsi: number;
  allowableKsi: number[];
  basis?: string;
}

export interface BoltMaterialEntry {
  id: string;
  spec: string;
  grade: string;
  sizes: BoltSizeRow[];
}

export interface ResolvedFlangeMaterial {
  entry: FlangeMaterialEntry;
  label: string;
  operating: CitedAllowableRecord;
  ambient: CitedAllowableRecord;
  modulusOperatingPa: number | null;
  modulusAmbientPa: number;
  poissonsRatio: number;
  /** 1.5 S, a lower bound: II-D keeps S at or below two thirds of the yield strength at temperature. */
  yieldOperatingPa: number | null;
  yieldAmbientPa: number;
}

export interface ResolvedBoltMaterial {
  entry: BoltMaterialEntry;
  label: string;
  operating: CitedAllowableRecord;
  ambient: CitedAllowableRecord;
  /** Specified minimum yield; null when the material is not listed for this bolt size. */
  yieldPa: number | null;
}

/** Stresses of one run against the same joint on a second mesh. */
export interface MeshCheckResult {
  /** `solveKey` of the design it belongs to. */
  key: string;
  /** The second mesh is finer, or coarser where the solver cannot take a finer one. */
  second: "finer" | "coarser";
  /** Where the second mesh differs. */
  where: string;
  equations: [run: number, second: number];
  meshErrorPct: [run: number, second: number];
  /** `change`: finer mesh over coarser mesh, less 1. */
  lines: { sclId: string; runPa: number; secondPa: number; change: number }[];
}

/** Everything the code check, the mesh and the solver need, filled in from the database and the form. */
export interface FlangeDesign {
  /** Database flange, or null for one from the design mode. */
  entry: CatalogPresetEntry | null;
  label: string;
  fileName: string;
  boltSizeIn: string;
  /** Dimensions or bolts were typed over the given ones. */
  changed: boolean;
  /** Drawn by the user, so there are no other sizes it was changed from. */
  drawn: boolean;
  /** Taken off the bore and hub in `spec`. */
  corrosionMm: number;
  millTolerancePct: number;
  spec: FlangeGeometrySpec;
  pipeWallLabel: string;
  /** Pipe wall to order for the pressure, with corrosion and mill tolerance; null without an allowable stress. */
  neededWallM: number | null;
  /** Loads that Para. 4.16 has no rule for. */
  piping: { shearN: number; torsionNm: number };
  flangeMaterial: ResolvedFlangeMaterial;
  boltMaterial: ResolvedBoltMaterial;
  ratedPressurePa: number | null;
  pressurePa: number;
  gasket: GasketSpec416;
  gasketLaw: GasketContactLaw;
  gasketLimits: { seatingMinPa: number; serviceMinPa: number; maxPa: number; relaxationPct: number; friction: number; confirmed: boolean };
  targetBoltStressPa: number;
  totalBoltPreloadN: number;
  input416: FlangeViii2416Input;
  meshCfg: FlangeMeshConfig;
  notes: string[];
}

export type SpecialKindChoice = "reverse" | "blind" | "flatFaceMmc";

export interface SpecialFormState {
  kind: SpecialKindChoice;
  twoBodyMating: boolean;
  thermalEnabled: boolean;
  pressureMpa: number;
  boltPreloadKn: number;
  bodyATempC: number;
  bodyBTempC: number;
  boltTempC: number;
  outerRadiusMm: number;
  boreMm: number;
  boltCircleMm: number;
  thicknessMm: number;
  boltCount: number;
  boltSizeIn: string;
  gasketIdMm: number;
  gasketOdMm: number;
  hubSmallG0Mm: number;
  hubLargeG1Mm: number;
  hubLengthMm: number;
  /** Database flange the dimensions were taken from; null once they are typed. */
  sourceFlange: string | null;
}

/** The inputs of one flange screen under a name. */
export interface FlangeTemplate {
  id: string;
  name: string;
  mode: "catalog" | "design" | "special";
  form: CatalogFormState | DesignFormState | SpecialFormState;
  /** Only with a flange of the catalog screen. */
  loadCases: LoadCase[];
}
