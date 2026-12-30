import type {
  CalculixCollapseReceipt,
  CatalogPresetEntry,
  FlangeContactStudyReport,
  FlangeMeshMemoryEstimate,
  FlangeTet10Mesh,
  FlangeViewportArtifacts,
  FlangeViii2416Report,
  LafeaFlangeBenchmarkResult,
  SpecialFlangeAssemblyReport,
  SpecialFlangeSpec,
} from "@g3d/core-contracts";
import { create } from "zustand";
import { forgetFlangeInputs, readFlangeInputs, withDefaults, writeFlangeInputs } from "./flangeStorage";
import type {
  CatalogFormState, DesignFormState, FlangeDesign, FlangeReportInfo, FlangeUnits, LoadCase, LoadCase3d, LoadCaseCheck,
  MeshCheckResult, PressureLimits, SizingOutcome,
} from "./flangeTypes";

export type FlangeSubMode = "catalog" | "design" | "special" | "lafea";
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

export interface FlangeWorkspaceState {
  subMode: FlangeSubMode;
  units: FlangeUnits;
  presets: CatalogPresetEntry[];
  catalogForm: CatalogFormState;
  specialForm: SpecialFormState;
  designForm: DesignFormState;
  reportInfo: FlangeReportInfo;
  loadCases: LoadCase[];
  /** Checks of `loadCases` for the current joint, in the same order. */
  loadCaseChecks: LoadCaseCheck[];
  /** 3D results of load cases by the `solveKey` they belong to. */
  loadCase3d: Record<string, LoadCase3d>;
  pressureLimits: PressureLimits | null;
  /** What the 3D view shows of a database or designed flange once it has a mesh. */
  view: "joint" | "model";
  sizing: SizingOutcome | null;
  sizingError: string | null;
  /** Resolved inputs of the current form, with its live VIII-2 4.16 check. */
  design: FlangeDesign | null;
  designError: string | null;
  viii2Report: FlangeViii2416Report | null;
  memoryEstimate: FlangeMeshMemoryEstimate | null;
  mesh: FlangeTet10Mesh | null;
  /** `meshKey` / `solveKey` of the design the mesh and the results belong to. */
  meshKey: string | null;
  solveKey: string | null;
  contactReport: FlangeContactStudyReport | null;
  meshCheck: MeshCheckResult | null;
  specialSpecA: SpecialFlangeSpec | null;
  specialSpecB: SpecialFlangeSpec | null;
  specialMeshA: FlangeTet10Mesh | null;
  specialMeshB: FlangeTet10Mesh | null;
  specialReport: SpecialFlangeAssemblyReport | null;
  lafeaDensity: "coarse" | "standard";
  lafeaBenchmark: LafeaFlangeBenchmarkResult | null;
  staReceipt: CalculixCollapseReceipt | null;
  activeSteps: Record<FlangeSubMode, 1 | 2>;
  viewports: Record<FlangeSubMode, FlangeViewportArtifacts | null>;
  busyLabel: string | null;
  errorText: string | null;
  setSubMode: (mode: FlangeSubMode) => void;
  setUnits: (units: FlangeUnits) => void;
  setView: (view: "joint" | "model") => void;
  setLoadCases: (cases: LoadCase[]) => void;
  setLoadCaseChecks: (checks: LoadCaseCheck[]) => void;
  setLoadCase3d: (key: string, result: LoadCase3d) => void;
  /** Back to the values the app starts with. */
  resetInputs: () => void;
  setPresets: (presets: CatalogPresetEntry[]) => void;
  patchCatalogForm: (patch: Partial<CatalogFormState>) => void;
  patchSpecialForm: (patch: Partial<SpecialFormState>) => void;
  patchDesignForm: (patch: Partial<DesignFormState>) => void;
  patchReportInfo: (patch: Partial<FlangeReportInfo>) => void;
  setSizing: (sizing: SizingOutcome | null, sizingError: string | null) => void;
  setLafeaDensity: (density: "coarse" | "standard") => void;
  setBusy: (label: string | null) => void;
  setError: (err: string | null) => void;
  setDesign: (
    design: FlangeDesign,
    report: FlangeViii2416Report,
    estimate: FlangeMeshMemoryEstimate,
    limits: PressureLimits,
  ) => void;
  setDesignError: (message: string) => void;
  setMeshResult: (key: string, mesh: FlangeTet10Mesh, viewport: FlangeViewportArtifacts) => void;
  setSolveResult: (
    key: string,
    contact: FlangeContactStudyReport,
    viewport: FlangeViewportArtifacts,
  ) => void;
  setSpecialResult: (
    specA: SpecialFlangeSpec,
    specB: SpecialFlangeSpec | null,
    meshA: FlangeTet10Mesh,
    meshB: FlangeTet10Mesh | null,
    report: SpecialFlangeAssemblyReport,
    viewport: FlangeViewportArtifacts,
  ) => void;
  setLafeaBenchmark: (
    result: LafeaFlangeBenchmarkResult,
    viewport: FlangeViewportArtifacts,
  ) => void;
  setMeshCheck: (result: MeshCheckResult) => void;
  setActiveStep: (step: 1 | 2, viewport: FlangeViewportArtifacts) => void;
  setStaReceipt: (receipt: CalculixCollapseReceipt | null) => void;
}

export const INITIAL_CATALOG_FORM: CatalogFormState = {
  sized: null,
  standard: "asmeB165Ed2020",
  flangeType: "weldNeck",
  npsInch: "12",
  pressureClass: 300,
  pipeWall: "auto",
  pipeWallMm: 0,
  pressureAuto: true,
  pressureMpa: 4.0,
  temperatureC: 200,
  axialForceKn: 0,
  bendingMomentKnm: 0,
  corrosionMm: 0,
  gasketPresetId: "sw_graphite",
  useCustomGasket: false,
  customGasketIdMm: 0,
  customGasketOdMm: 0,
  boltPreloadPctSy: 50,
  gasketSeatingMinMpa: 138,
  gasketServiceMinMpa: 97,
  gasketMaxMpa: 276,
  relaxationPct: 30,
  gasketLimitsConfirmed: false,
  sectorMode: "auto",
  meshAuto: true,
  density: "coarse",
  meshBoltHoles: true,
  localRefinement: true,
  hubCornerMm: 2,
  gasketEdgeMm: 3,
  boltSeatMm: 3,
  growthRatio: 1.6,
  meshHubFillet: true,
  materialId: "sa105",
  boltMaterialId: "sa193_b7",
  attachmentWeldQualified: true,
  dimensionOverridesMm: {},
};

const INITIAL_DESIGN_FORM: DesignFormState = {
  npsInch: "12",
  boreMm: 300,
  wallAuto: true,
  wallMm: 10,
  pressureMpa: 4,
  temperatureC: 200,
  bendingMomentKnm: 0,
  axialForceKn: 0,
  corrosionMm: 0,
  materialId: "sa105",
  boltMaterialId: "sa193_b7",
  gasketPresetId: "sw_graphite",
  gasketAuto: true,
  gasketIdMm: 0,
  gasketOdMm: 0,
  tighteningPctSy: 50,
  minBoltSizeIn: "3/4",
  maxOutsideMm: 0,
  maxUsePct: 90,
};

const INITIAL_SPECIAL_FORM: SpecialFormState = {
  kind: "flatFaceMmc",
  twoBodyMating: true,
  thermalEnabled: true,
  pressureMpa: 2.5,
  boltPreloadKn: 420,
  bodyATempC: 160,
  bodyBTempC: 140,
  boltTempC: 110,
  outerRadiusMm: 220,
  boreMm: 220,
  boltCircleMm: 340,
  thicknessMm: 32,
  boltCount: 12,
  boltSizeIn: "3/4",
  gasketIdMm: 236,
  gasketOdMm: 276,
  hubSmallG0Mm: 10,
  hubLargeG1Mm: 22,
  hubLengthMm: 45,
  sourceFlange: null,
};

const INITIAL_REPORT_INFO: FlangeReportInfo = { title: "", project: "", item: "", documentNo: "", revision: "0", preparedBy: "" };

const STANDARD_INPUTS = {
  subMode: "catalog" as FlangeSubMode,
  units: "metric" as FlangeUnits,
  catalogForm: INITIAL_CATALOG_FORM,
  specialForm: INITIAL_SPECIAL_FORM,
  designForm: INITIAL_DESIGN_FORM,
  reportInfo: INITIAL_REPORT_INFO,
  loadCases: [] as LoadCase[],
};

const isLoadCase = (c: unknown): c is LoadCase => {
  const v = c as LoadCase;
  return typeof c === "object" && c !== null && typeof v.name === "string" &&
    [v.id, v.pressureMpa, v.temperatureC, v.axialForceKn, v.bendingMomentKnm].every(Number.isFinite);
};

function savedInputs(): typeof STANDARD_INPUTS {
  const saved = readFlangeInputs();
  const inputs = withDefaults(STANDARD_INPUTS, saved);
  const { sized } = inputs.catalogForm;
  return {
    ...inputs,
    subMode: ["catalog", "design", "special", "lafea"].includes(inputs.subMode) ? inputs.subMode : "catalog",
    units: inputs.units === "us" ? "us" : "metric",
    loadCases: inputs.loadCases.filter(isLoadCase),
    // Null means that the bore is typed.
    designForm: { ...inputs.designForm, ...((saved.designForm as DesignFormState | undefined)?.npsInch === null ? { npsInch: null } : {}) },
    catalogForm: { ...inputs.catalogForm, sized: typeof sized?.geometry?.outsideDiameterAM === "number" ? sized : null },
  };
}

export const useFlangeStore = create<FlangeWorkspaceState>((set) => ({
  ...savedInputs(),
  presets: [],
  loadCaseChecks: [],
  loadCase3d: {},
  pressureLimits: null,
  view: "model",
  sizing: null,
  sizingError: null,
  design: null,
  designError: null,
  viii2Report: null,
  memoryEstimate: null,
  mesh: null,
  meshKey: null,
  solveKey: null,
  contactReport: null,
  meshCheck: null,
  specialSpecA: null,
  specialSpecB: null,
  specialMeshA: null,
  specialMeshB: null,
  specialReport: null,
  lafeaDensity: "coarse",
  lafeaBenchmark: null,
  staReceipt: null,
  activeSteps: { catalog: 2, design: 2, special: 2, lafea: 2 },
  viewports: { catalog: null, design: null, special: null, lafea: null },
  busyLabel: null,
  errorText: null,
  setSubMode: (subMode) => set({ subMode, errorText: null }),
  setUnits: (units) => set({ units }),
  setView: (view) => set({ view }),
  setLoadCases: (loadCases) => set({ loadCases }),
  setLoadCaseChecks: (loadCaseChecks) => set({ loadCaseChecks }),
  setLoadCase3d: (key, result) => set((s) => ({ loadCase3d: { ...s.loadCase3d, [key]: result } })),
  resetInputs: () => {
    forgetFlangeInputs();
    set(STANDARD_INPUTS);
  },
  setPresets: (presets) => set({ presets }),
  patchCatalogForm: (patch) =>
    set((s) => ({ catalogForm: { ...s.catalogForm, ...patch } })),
  patchSpecialForm: (patch) =>
    set((s) => ({ specialForm: { ...s.specialForm, ...patch } })),
  patchDesignForm: (patch) =>
    set((s) => ({ designForm: { ...s.designForm, ...patch } })),
  patchReportInfo: (patch) =>
    set((s) => ({ reportInfo: { ...s.reportInfo, ...patch } })),
  setSizing: (sizing, sizingError) => set({ sizing, sizingError }),
  setLafeaDensity: (lafeaDensity) => set({ lafeaDensity }),
  setBusy: (busyLabel) => set({ busyLabel, errorText: null }),
  setError: (errorText) => set({ errorText, busyLabel: null }),
  setDesign: (design, viii2Report, memoryEstimate, pressureLimits) =>
    set({ design, viii2Report, memoryEstimate, pressureLimits, designError: null }),
  setDesignError: (designError) =>
    set({ design: null, viii2Report: null, memoryEstimate: null, pressureLimits: null, loadCaseChecks: [], designError }),
  setMeshResult: (meshKey, mesh, viewport) =>
    set((s) => ({
      mesh,
      meshKey,
      contactReport: null,
      solveKey: null,
      view: "model",
      viewports: { ...s.viewports, catalog: viewport },
      busyLabel: null,
      errorText: null,
    })),
  setSolveResult: (solveKey, contactReport, viewport) =>
    set((s) => ({
      solveKey,
      contactReport,
      view: "model",
      activeSteps: { ...s.activeSteps, catalog: 2 },
      viewports: { ...s.viewports, catalog: viewport },
      busyLabel: null,
      errorText: null,
    })),
  setSpecialResult: (specialSpecA, specialSpecB, specialMeshA, specialMeshB, specialReport, viewport) =>
    set((s) => ({
      specialSpecA,
      specialSpecB,
      specialMeshA,
      specialMeshB,
      specialReport,
      activeSteps: { ...s.activeSteps, special: 2 },
      viewports: { ...s.viewports, special: viewport },
      busyLabel: null,
      errorText: null,
    })),
  setLafeaBenchmark: (lafeaBenchmark, viewport) =>
    set((s) => ({
      lafeaBenchmark,
      activeSteps: { ...s.activeSteps, lafea: 2 },
      viewports: { ...s.viewports, lafea: viewport },
      busyLabel: null,
      errorText: null,
    })),
  setMeshCheck: (meshCheck) => set({ meshCheck, busyLabel: null, errorText: null }),
  setActiveStep: (step, viewport) =>
    set((s) => ({
      activeSteps: { ...s.activeSteps, [s.subMode]: step },
      viewports: { ...s.viewports, [s.subMode]: viewport },
    })),
  setStaReceipt: (staReceipt) => set({ staReceipt }),
}));

useFlangeStore.subscribe((s, before) => {
  const keys = Object.keys(STANDARD_INPUTS) as (keyof typeof STANDARD_INPUTS)[];
  if (keys.some((k) => s[k] !== before[k])) writeFlangeInputs(Object.fromEntries(keys.map((k) => [k, s[k]])));
});
