import type {
  Annex3dPlasticitySpec,
  CitedAllowableRecord,
  FlangeMeshDensity,
  GasketContactLaw,
  GasketSpec416,
} from "@g3d/core-contracts";
import type { CatalogFormState } from "../state/useFlangeStore";

export interface FlangeMaterialOption {
  id: string;
  label: string;
  temperatureC: number;
  youngsModulusOpPa: number;
  youngsModulusAmbPa: number;
  poissonsRatio: number;
  allowableOp: CitedAllowableRecord;
  allowableAmb: CitedAllowableRecord;
  plasticity: Annex3dPlasticitySpec;
  alphaPerC: number;
}

export const FLANGE_MATERIAL_OPTIONS: FlangeMaterialOption[] = [
  {
    id: "sa105_200c",
    label: "SA-105 Carbon Forging @ 200 C",
    temperatureC: 200,
    youngsModulusOpPa: 191.0e9,
    youngsModulusAmbPa: 202.0e9,
    poissonsRatio: 0.30,
    allowableOp: {
      materialSpec: "SA-105",
      grade: "Forging",
      productForm: "Flange Forging",
      temperatureC: 200,
      basicAllowablePa: 138.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Table 2A (2023)",
    },
    allowableAmb: {
      materialSpec: "SA-105",
      grade: "Forging",
      productForm: "Flange Forging",
      temperatureC: 20,
      basicAllowablePa: 138.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Table 2A (2023)",
    },
    plasticity: {
      materialName: "SA-105",
      youngsModulusPa: 191.0e9,
      poissonsRatio: 0.30,
      basicAllowableSmPa: 138.0e6,
      yieldStrengthSyPa: 221.0e6,
      ultimateTensileSuPa: 485.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Tables Y-1 & U (2023)",
    },
    alphaPerC: 12.1e-6,
  },
  {
    id: "sa182_316l_200c",
    label: "SA-182 F316L Stainless @ 200 C",
    temperatureC: 200,
    youngsModulusOpPa: 183.0e9,
    youngsModulusAmbPa: 195.0e9,
    poissonsRatio: 0.30,
    allowableOp: {
      materialSpec: "SA-182",
      grade: "F316L",
      productForm: "Forging",
      temperatureC: 200,
      basicAllowablePa: 115.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Table 2A (2023)",
    },
    allowableAmb: {
      materialSpec: "SA-182",
      grade: "F316L",
      productForm: "Flange Forging",
      temperatureC: 20,
      basicAllowablePa: 115.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Table 2A (2023)",
    },
    plasticity: {
      materialName: "SA-182 F316L",
      youngsModulusPa: 183.0e9,
      poissonsRatio: 0.30,
      basicAllowableSmPa: 115.0e6,
      yieldStrengthSyPa: 131.0e6,
      ultimateTensileSuPa: 430.0e6,
      sourceCitation: "ASME BPVC Sec. II-D Tables Y-1 & U (2023)",
    },
    alphaPerC: 16.5e-6,
  },
];

export const BOLT_SA193_B7: CitedAllowableRecord = {
  materialSpec: "SA-193",
  grade: "B7",
  productForm: "Bolting (<= 2.5 in)",
  temperatureC: 200,
  basicAllowablePa: 172.0e6,
  sourceCitation: "ASME BPVC Sec. II-D Table 3 (2023)",
};

export interface GasketPresetOption {
  id: string;
  label: string;
  m: number;
  yPa: number;
  law: GasketContactLaw;
}

export const GASKET_PRESET_OPTIONS: GasketPresetOption[] = [
  {
    id: "sw_graphite",
    label: "ASME B16.20 Spiral-Wound (316L / Graphite)",
    m: 3.0,
    yPa: 68.95e6,
    law: {
      thicknessM: 0.0045,
      loadingModulusPa: 450.0e6,
      unloadingModulusPa: 2250.0e6,
      en13555UnloadingTable: null,
      gasketFactorM: 3.0,
      minSeatingStressYPa: 68.95e6,
    },
  },
  {
    id: "sw_en13555",
    label: "Spiral-Wound + EN 13555 E_G(Q_A) Unloading Table",
    m: 3.0,
    yPa: 68.95e6,
    law: {
      thicknessM: 0.0045,
      loadingModulusPa: 450.0e6,
      unloadingModulusPa: 2250.0e6,
      en13555UnloadingTable: [
        [20.0e6, 1500.0e6],
        [60.0e6, 3500.0e6],
        [120.0e6, 6000.0e6],
      ],
      gasketFactorM: 3.0,
      minSeatingStressYPa: 68.95e6,
    },
  },
  {
    id: "rtj_soft_iron",
    label: "RTJ Octagonal Ring (Soft Iron / SS)",
    m: 5.5,
    yPa: 124.1e6,
    law: {
      thicknessM: 0.008,
      loadingModulusPa: 5000.0e6,
      unloadingModulusPa: 15000.0e6,
      en13555UnloadingTable: null,
      gasketFactorM: 5.5,
      minSeatingStressYPa: 124.1e6,
    },
  },
];

export const DEFAULT_GASKET_BY_CLASS = (
  rfOdM: number,
  boreBM: number,
  preset: GasketPresetOption,
  facingColumn: GasketSpec416["facingColumn"] = "columnIIFlatOrRf",
): GasketSpec416 => {
  const id = Math.max(boreBM + 0.012, rfOdM - 0.038);
  const od = Math.max(id + 0.010, rfOdM - 0.004);
  return {
    description: preset.label,
    gasketOdM: od,
    gasketIdM: id,
    facingColumn,
    customB0M: null,
    gasketFactorM: preset.m,
    seatingStressYPa: preset.yPa,
    selfEnergizing: false,
  };
};

export function toDensityObject(preset: "coarse" | "standard" | "fine"): FlangeMeshDensity {
  return { preset };
}

export function formatMpa(pa: number | null | undefined, digits = 2): string {
  if (pa === null || pa === undefined || !Number.isFinite(pa)) return "—";
  return `${(pa / 1e6).toFixed(digits)} MPa`;
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const INITIAL_CATALOG_FORM: CatalogFormState = {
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
