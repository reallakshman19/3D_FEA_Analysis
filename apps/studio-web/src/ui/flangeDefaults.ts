import type {
  FlangeMeshDensity,
  GasketContactLaw,
  GasketSpec416,
  FlangeStandard,
  FlangeType,
} from "@g3d/core-contracts";

export interface GasketPresetOption {
  id: string;
  label: string;
  m: number;
  yPa: number;
  /** An octagonal ring in a groove. */
  ring?: true;
  law: GasketContactLaw;
}

/**
 * An elastic steel ring wedged between two flanks at 23 degrees is about 25 GPa stiff along the flange axis, over
 * its width and half of it as depth: 2 E sin² 23° times the flank area over the area of the ring from above. It
 * yields while it is seated, so it is taken softer then. The bolts set the load in that step, not this number.
 * The thickness is replaced by the width of the ring in its groove.
 */
const ringLaw = (m: number, yPa: number): GasketContactLaw => ({
  thicknessM: 0.008,
  loadingModulusPa: 5000.0e6,
  unloadingModulusPa: 25000.0e6,
  en13555UnloadingTable: null,
  gasketFactorM: m,
  minSeatingStressYPa: yPa,
});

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
    label: "Ring joint, octagonal type R, soft iron or low-carbon steel",
    m: 5.5,
    yPa: 124.1e6,
    ring: true,
    law: ringLaw(5.5, 124.1e6),
  },
  {
    id: "rtj_stainless",
    label: "Ring joint, octagonal type R, stainless steel",
    m: 6.5,
    yPa: 179.3e6,
    ring: true,
    law: ringLaw(6.5, 179.3e6),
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

export const STANDARD_LABELS: Record<FlangeStandard, string> = {
  asmeB165Ed2020: "ASME B16.5", asmeB1647SeriesAEd2020: "ASME B16.47 Series A", api6aType6b: "API 6A type 6B", custom: "Custom",
};

export const classLabel = (standard: FlangeStandard, pressureClass: number): string =>
  standard === "api6aType6b" ? `${pressureClass} psi` : `Class ${pressureClass}`;

/** Size and class of a standard flange, as it is usually named. */
export const flangeName = (p: { standard: FlangeStandard; npsInch: string; pressureClass: number }): string =>
  p.standard === "api6aType6b" ? `API 6B ${p.npsInch} in. ${p.pressureClass} psi` : `NPS ${p.npsInch} Class ${p.pressureClass}`;

/** Who accepts a flange within its rating without the calculation of ASME VIII. */
export const acceptedByRating = (standard: FlangeStandard): string =>
  standard === "api6aType6b"
    ? "API 6A accepts its flanges up to their rating, even where 4.16 gives less. Check that the code of your vessel or piping accepts API 6A flanges."
    : "ASME VIII accepts a standard flange up to its rating, even where 4.16 gives less.";
