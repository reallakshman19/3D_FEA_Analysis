import type { FlangeUnits } from "../state/flangeTypes";

/** Metric units the flange screens work in, with their US customary counterparts. */
const US = {
  mm: { unit: "in.", factor: 1 / 25.4, offset: 0, digits: 3, step: 0.125 },
  "mm²": { unit: "in.²", factor: 1 / 645.16, offset: 0, digits: 3, step: 0.01 },
  MPa: { unit: "psi", factor: 1e6 / 6894.757293168, offset: 0, digits: 0, step: 25 },
  kN: { unit: "lbf", factor: 1e3 / 4.4482216152605, offset: 0, digits: 0, step: 1000 },
  "kN·m": { unit: "ft·lbf", factor: 1e3 / 1.3558179483314, offset: 0, digits: 0, step: 1000 },
  "N·m": { unit: "ft·lbf", factor: 1 / 1.3558179483314, offset: 0, digits: 0, step: 5 },
  "°C": { unit: "°F", factor: 1.8, offset: 32, digits: 0, step: 10 },
  kg: { unit: "lb", factor: 1 / 0.45359237, offset: 0, digits: 0, step: 1 },
} as const;

export type MetricUnit = keyof typeof US;

const usOf = (unit: string, units: FlangeUnits) => (units === "us" && unit in US ? US[unit as MetricUnit] : null);

export const unitName = (unit: string, units: FlangeUnits): string => usOf(unit, units)?.unit ?? unit;

export function toShown(value: number, unit: string, units: FlangeUnits): number {
  const us = usOf(unit, units);
  return us ? value * us.factor + us.offset : value;
}

export function fromShown(value: number, unit: string, units: FlangeUnits): number {
  const us = usOf(unit, units);
  return us ? (value - us.offset) / us.factor : value;
}

/** Step of an input field, in the shown unit. */
export const stepShown = (step: number, unit: string, units: FlangeUnits): number => usOf(unit, units)?.step ?? step;

/** The number alone; `digits` are the decimals in the metric unit. */
export function showNumber(value: number | null | undefined, unit: string, units: FlangeUnits, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return toShown(value, unit, units).toFixed(usOf(unit, units)?.digits ?? digits);
}

/** `value` is in the metric unit given. */
export function show(value: number | null | undefined, unit: string, units: FlangeUnits, digits = 1): string {
  const number = showNumber(value, unit, units, digits);
  return number === "—" || unit === "" ? number : `${number} ${unitName(unit, units)}`;
}

export const showLength = (m: number, units: FlangeUnits, digits = 1): string => show(m * 1e3, "mm", units, digits);
export const showStress = (pa: number | null | undefined, units: FlangeUnits, digits = 1): string =>
  show(typeof pa === "number" ? pa / 1e6 : null, "MPa", units, digits);
export const showForce = (n: number, units: FlangeUnits, digits = 1): string => show(n / 1e3, "kN", units, digits);
