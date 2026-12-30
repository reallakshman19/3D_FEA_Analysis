import type {
  FlangeMeshDensity,
  GasketContactLaw,
  GasketSpec416,
  FlangeType,
} from "@g3d/core-contracts";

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
    label: "RTJ ring factors on the raised face (no groove)",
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

export function downloadTextFile(filename: string, content: string | Uint8Array, type = "text/plain"): void {
  const blob = new Blob([content as BlobPart], { type: typeof content === "string" ? `${type};charset=utf-8` : type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const BOLT_SIZES_IN = [
  "1/2", "5/8", "3/4", "7/8", "1", "1-1/8", "1-1/4", "1-3/8", "1-1/2", "1-5/8", "1-3/4", "1-7/8", "2",
  "2-1/4", "2-1/2", "2-3/4", "3", "3-1/4", "3-1/2", "3-3/4", "4",
];

/** Diameter of a bolt size such as 1-1/8. */
export const inches = (size: string) =>
  size.split("-").reduce((sum, part) => {
    const [a, b = "1"] = part.split("/");
    return sum + Number(a) / Number(b);
  }, 0);

export const FLANGE_TYPE_LABELS: Partial<Record<FlangeType, string>> = { weldNeck: "Weld neck", slipOn: "Slip-on", socketWeld: "Socket weld" };
