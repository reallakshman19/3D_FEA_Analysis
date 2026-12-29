import type {
  CalculixCollapseReceipt,
  CatalogPresetEntry,
  FlangeContactStudyReport,
  FlangeGeometrySpec,
  FlangeMeshMemoryEstimate,
  FlangeStandard,
  FlangeTet10Mesh,
  FlangeType,
  FlangeViewportArtifacts,
  FlangeViii2416Report,
  LafeaFlangeBenchmarkResult,
  PipeSchedule,
  SpecialFlangeAssemblyReport,
  SpecialFlangeSpec,
} from "@g3d/core-contracts";
import { create } from "zustand";

export interface CatalogFormState {
  standard: FlangeStandard;
  flangeType: FlangeType;
  npsInch: string;
  pressureClass: number;
  pipeSchedule: PipeSchedule;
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
  materialId: string;
  attachmentWeldQualified: boolean;
}

export type FlangeSubMode = "catalog" | "special" | "lafea";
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
}

export interface FlangeWorkspaceState {
  subMode: FlangeSubMode;
  presets: CatalogPresetEntry[];
  catalogForm: CatalogFormState;
  specialForm: SpecialFormState;
  resolvedSpec: FlangeGeometrySpec | null;
  viii2Report: FlangeViii2416Report | null;
  memoryEstimate: FlangeMeshMemoryEstimate | null;
  mesh: FlangeTet10Mesh | null;
  contactReport: FlangeContactStudyReport | null;
  specialSpecA: SpecialFlangeSpec | null;
  specialSpecB: SpecialFlangeSpec | null;
  specialMeshA: FlangeTet10Mesh | null;
  specialMeshB: FlangeTet10Mesh | null;
  specialReport: SpecialFlangeAssemblyReport | null;
  lafeaDensity: "coarse" | "standard";
  lafeaBenchmark: LafeaFlangeBenchmarkResult | null;
  staReceipt: CalculixCollapseReceipt | null;
  activeStep: 1 | 2;
  viewport: FlangeViewportArtifacts | null;
  busyLabel: string | null;
  errorText: string | null;
  setSubMode: (mode: FlangeSubMode) => void;
  setPresets: (presets: CatalogPresetEntry[]) => void;
  patchCatalogForm: (patch: Partial<CatalogFormState>) => void;
  patchSpecialForm: (patch: Partial<SpecialFormState>) => void;
  setLafeaDensity: (density: "coarse" | "standard") => void;
  setBusy: (label: string | null) => void;
  setError: (err: string | null) => void;
  setCatalogCheckResult: (
    spec: FlangeGeometrySpec,
    report: FlangeViii2416Report,
    est: FlangeMeshMemoryEstimate,
  ) => void;
  setCatalogSolveResult: (
    spec: FlangeGeometrySpec,
    report416: FlangeViii2416Report,
    mesh: FlangeTet10Mesh,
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
  setActiveStep: (step: 1 | 2, viewport: FlangeViewportArtifacts | null) => void;
  setStaReceipt: (receipt: CalculixCollapseReceipt | null) => void;
}

const INITIAL_CATALOG_FORM_COPY: CatalogFormState = {
  standard: "asmeB165Ed2020",
  flangeType: "weldNeck",
  npsInch: "12",
  pressureClass: 300,
  pipeSchedule: "sch40Std",
  pressureMpa: 4.0,
  temperatureC: 200,
  axialForceKn: 10.0,
  bendingMomentKnm: 0.0,
  corrosionMm: 0.0,
  gasketPresetId: "sw_graphite",
  useCustomGasket: false,
  customGasketIdMm: 339.7,
  customGasketOdMm: 377.8,
  boltPreloadPctSy: 50,
  sectorMode: "singleBoltHalfSector",
  density: "coarse",
  materialId: "sa105_200c",
  attachmentWeldQualified: true,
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
};

export const useFlangeStore = create<FlangeWorkspaceState>((set) => ({
  subMode: "catalog",
  presets: [],
  catalogForm: INITIAL_CATALOG_FORM_COPY,
  specialForm: INITIAL_SPECIAL_FORM,
  resolvedSpec: null,
  viii2Report: null,
  memoryEstimate: null,
  mesh: null,
  contactReport: null,
  specialSpecA: null,
  specialSpecB: null,
  specialMeshA: null,
  specialMeshB: null,
  specialReport: null,
  lafeaDensity: "standard",
  lafeaBenchmark: null,
  staReceipt: null,
  activeStep: 2,
  viewport: null,
  busyLabel: null,
  errorText: null,
  setSubMode: (subMode) => set({ subMode, errorText: null }),
  setPresets: (presets) => set({ presets }),
  patchCatalogForm: (patch) =>
    set((s) => ({ catalogForm: { ...s.catalogForm, ...patch } })),
  patchSpecialForm: (patch) =>
    set((s) => ({ specialForm: { ...s.specialForm, ...patch } })),
  setLafeaDensity: (lafeaDensity) => set({ lafeaDensity }),
  setBusy: (busyLabel) => set({ busyLabel, errorText: busyLabel ? null : undefined }),
  setError: (errorText) => set({ errorText, busyLabel: null }),
  setCatalogCheckResult: (resolvedSpec, viii2Report, memoryEstimate) =>
    set({ resolvedSpec, viii2Report, memoryEstimate, busyLabel: null, errorText: null }),
  setCatalogSolveResult: (resolvedSpec, viii2Report, mesh, contactReport, viewport) =>
    set({
      resolvedSpec,
      viii2Report,
      memoryEstimate: mesh.memoryEstimate,
      mesh,
      contactReport,
      specialReport: null,
      activeStep: 2,
      viewport,
      busyLabel: null,
      errorText: null,
    }),
  setSpecialResult: (specialSpecA, specialSpecB, specialMeshA, specialMeshB, specialReport, viewport) =>
    set({
      specialSpecA,
      specialSpecB,
      specialMeshA,
      specialMeshB,
      specialReport,
      contactReport: null,
      activeStep: 2,
      viewport,
      busyLabel: null,
      errorText: null,
    }),
  setLafeaBenchmark: (lafeaBenchmark, viewport) =>
    set({
      lafeaBenchmark,
      resolvedSpec: lafeaBenchmark.spec,
      viii2Report: lafeaBenchmark.viii2Report,
      mesh: lafeaBenchmark.mesh,
      contactReport: lafeaBenchmark.contactReport,
      memoryEstimate: lafeaBenchmark.mesh.memoryEstimate,
      specialReport: null,
      activeStep: 2,
      viewport,
      busyLabel: null,
      errorText: null,
    }),
  setActiveStep: (activeStep, viewport) =>
    set((s) => ({ activeStep, viewport: viewport ?? s.viewport })),
  setStaReceipt: (staReceipt) => set({ staReceipt }),
}));
