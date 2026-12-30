import type {
  CatalogPresetEntry,
  CitedAllowableRecord,
  FlangeGeometrySpec,
  FlangeMeshConfig,
  FlangeSizingResult,
  FlangeStandard,
  FlangeType,
  FlangeViii2416Input,
  GasketContactLaw,
  GasketSpec416,
  PipeSchedule,
} from "@g3d/core-contracts";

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
  | "boltHole";

/** A flange from the design mode, in the place of a database flange. */
export interface SizedFlange {
  label: string;
  /** Used in file names. */
  fileName: string;
  boltSizeIn: string;
  /** Already without the corrosion allowance. */
  geometry: FlangeGeometrySpec;
  corrosionMm: number;
}

export interface CatalogFormState {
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
  axialForceKn: number;
  bendingMomentKnm: number;
  corrosionMm: number;
  gasketPresetId: string;
  useCustomGasket: boolean;
  customGasketIdMm: number;
  customGasketOdMm: number;
  boltPreloadPctSy: number;
  sectorMode: "auto" | "singleBoltHalfSector" | "halfModel180" | "fullModel360";
  density: "coarse" | "standard" | "fine";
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
}

export interface DesignFormState {
  /** Pipe the flange is welded to; null when the bore is typed. */
  npsInch: string | null;
  boreMm: number;
  /** Wall by the design pressure, or typed. */
  wallAuto: boolean;
  wallMm: number;
  pressureMpa: number;
  temperatureC: number;
  bendingMomentKnm: number;
  axialForceKn: number;
  corrosionMm: number;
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
  /** Taken off the bore and hub in `spec`. */
  corrosionMm: number;
  spec: FlangeGeometrySpec;
  pipeWallLabel: string;
  flangeMaterial: ResolvedFlangeMaterial;
  boltMaterial: ResolvedBoltMaterial;
  ratedPressurePa: number | null;
  pressurePa: number;
  gasket: GasketSpec416;
  gasketLaw: GasketContactLaw;
  targetBoltStressPa: number;
  totalBoltPreloadN: number;
  input416: FlangeViii2416Input;
  meshCfg: FlangeMeshConfig;
  notes: string[];
}
