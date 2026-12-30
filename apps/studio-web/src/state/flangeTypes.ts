import type {
  CatalogPresetEntry,
  CitedAllowableRecord,
  FlangeGeometrySpec,
  FlangeMeshConfig,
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

export interface CatalogFormState {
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

export interface FlangeMaterialEntry {
  id: string;
  spec: string;
  grade: string;
  /** ASME B16.5 material group for the pressure-temperature rating. */
  ptGroup: string;
  modulus: "carbonOver030" | "carbonUpTo030" | "austenitic";
  /** Specified minimum tensile strength. */
  tensileMpa: number;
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
  entry: CatalogPresetEntry;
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
