import type { Quat, Vec3 } from "@g3d/core-contracts";

export type PipeScheduleName = "Sch 10S" | "STD" | "Sch 40" | "XS" | "Sch 80" | "Sch 160";
export type PressureUnit = "MPa" | "bar" | "psi" | "kPa";

export interface PipeScheduleSpec {
  nps: string;
  dnMm: number;
  odMm: number;
  schedules: Record<PipeScheduleName, number>; // wall thickness in mm
}

/**
 * Standard ASME B36.10M / B36.19M Pipe Dimensions (OD & Wall Thickness in mm).
 */
export const PIPE_SCHEDULE_TABLE: ReadonlyArray<PipeScheduleSpec> = [
  { nps: "2\"", dnMm: 50, odMm: 60.3, schedules: { "Sch 10S": 2.77, "STD": 3.91, "Sch 40": 3.91, "XS": 5.54, "Sch 80": 5.54, "Sch 160": 8.74 } },
  { nps: "3\"", dnMm: 80, odMm: 88.9, schedules: { "Sch 10S": 3.05, "STD": 5.49, "Sch 40": 5.49, "XS": 7.62, "Sch 80": 7.62, "Sch 160": 11.13 } },
  { nps: "4\"", dnMm: 100, odMm: 114.3, schedules: { "Sch 10S": 3.05, "STD": 6.02, "Sch 40": 6.02, "XS": 8.56, "Sch 80": 8.56, "Sch 160": 13.49 } },
  { nps: "6\"", dnMm: 150, odMm: 168.3, schedules: { "Sch 10S": 3.40, "STD": 7.11, "Sch 40": 7.11, "XS": 10.97, "Sch 80": 10.97, "Sch 160": 18.26 } },
  { nps: "8\"", dnMm: 200, odMm: 219.1, schedules: { "Sch 10S": 3.76, "STD": 8.18, "Sch 40": 8.18, "XS": 12.70, "Sch 80": 12.70, "Sch 160": 23.01 } },
  { nps: "10\"", dnMm: 250, odMm: 273.1, schedules: { "Sch 10S": 4.19, "STD": 9.27, "Sch 40": 9.27, "XS": 12.70, "Sch 80": 15.09, "Sch 160": 28.58 } },
  { nps: "12\"", dnMm: 300, odMm: 323.9, schedules: { "Sch 10S": 4.57, "STD": 9.53, "Sch 40": 10.31, "XS": 12.70, "Sch 80": 17.48, "Sch 160": 33.32 } },
  { nps: "14\"", dnMm: 350, odMm: 355.6, schedules: { "Sch 10S": 4.78, "STD": 9.53, "Sch 40": 11.13, "XS": 12.70, "Sch 80": 19.05, "Sch 160": 35.71 } },
  { nps: "16\"", dnMm: 400, odMm: 406.4, schedules: { "Sch 10S": 4.78, "STD": 9.53, "Sch 40": 12.70, "XS": 12.70, "Sch 80": 21.44, "Sch 160": 40.49 } },
  { nps: "18\"", dnMm: 450, odMm: 457.0, schedules: { "Sch 10S": 4.78, "STD": 9.53, "Sch 40": 14.27, "XS": 12.70, "Sch 80": 23.83, "Sch 160": 45.24 } },
  { nps: "20\"", dnMm: 500, odMm: 508.0, schedules: { "Sch 10S": 5.54, "STD": 9.53, "Sch 40": 15.09, "XS": 12.70, "Sch 80": 26.19, "Sch 160": 50.01 } },
  { nps: "24\"", dnMm: 600, odMm: 609.6, schedules: { "Sch 10S": 6.35, "STD": 9.53, "Sch 40": 17.48, "XS": 12.70, "Sch 80": 30.96, "Sch 160": 59.54 } },
];

export const PIPE_SCHEDULES: ReadonlyArray<PipeScheduleName> = ["Sch 10S", "STD", "Sch 40", "XS", "Sch 80", "Sch 160"];

export function lookupPipeDimensionsM(nps: string, schedule: PipeScheduleName): { odM: number; wtM: number; idM: number } {
  const row = PIPE_SCHEDULE_TABLE.find((r) => r.nps === nps) ?? PIPE_SCHEDULE_TABLE[3]; // default NPS 6"
  const wtMm = row.schedules[schedule] ?? row.schedules["Sch 40"];
  const odM = row.odMm * 0.001;
  const wtM = wtMm * 0.001;
  return { odM, wtM, idM: Math.max(0.004, odM - 2 * wtM) };
}

/** Standard size of a pipe from its dimensions, or undefined for a custom one. The
 * stored schedule wins where two names share a wall (STD and Sch 40 up to NPS 10). */
export function matchPipeSize(odM: number, wtM: number, preferred?: PipeScheduleName): { nps?: string; schedule?: PipeScheduleName } {
  const row = PIPE_SCHEDULE_TABLE.find((r) => Math.abs(r.odMm - odM * 1000) < 0.1);
  if (!row) return {};
  const same = (s: PipeScheduleName) => Math.abs(row.schedules[s] - wtM * 1000) < 0.006;
  return { nps: row.nps, schedule: preferred && same(preferred) ? preferred : PIPE_SCHEDULES.find(same) };
}

const PA_PER_PRESSURE_UNIT: Record<PressureUnit, number> = {
  MPa: 1e6,
  bar: 1e5,
  kPa: 1e3,
  psi: 6894.757293168,
};

export function pressureToPa(value: number, unit: PressureUnit): number {
  return value * PA_PER_PRESSURE_UNIT[unit];
}

export function paToPressure(pa: number, unit: PressureUnit): number {
  return pa / PA_PER_PRESSURE_UNIT[unit];
}

export function formatPressure(pa: number, unit: PressureUnit, decimals = 2): string {
  return `${paToPressure(pa, unit).toFixed(decimals)} ${unit}`;
}

export type AsmeCodeBasis = "ug27_shell" | "ug32_ellipsoidal" | "b31_3_pipe";

export interface AsmeCheckInput {
  basis: AsmeCodeBasis;
  innerDiameterM: number;
  wallThicknessM: number;
  designPressurePa: number;
  allowableStressPa: number;
  jointEfficiency: number;
  corrosionAllowanceM: number;
}

export interface AsmeCheckResult {
  codeLabel: string;
  requiredWallWithCaM: number;
  corrodedWallM: number;
  mawpPa: number;
  hoopStressPa: number;
  axialEndThrustN: number;
  utilizationRatio: number;
  pass: boolean;
}

/**
 * Legacy unqualified arithmetic regression fixture; do not use for a live code verdict.
 * Source-gated straight-pipe arithmetic is in core-contracts/codeQualification.
 */
export function computeAsmePvCheck(input: AsmeCheckInput): AsmeCheckResult {
  const P = Math.max(0, input.designPressurePa);
  const S = Math.max(1e5, input.allowableStressPa);
  const E = Math.min(1.0, Math.max(0.5, input.jointEfficiency));
  const CA = Math.max(0, input.corrosionAllowanceM);
  const Di = Math.max(0.002, input.innerDiameterM);
  const Ri = Di * 0.5;
  const Do = Di + 2 * Math.max(0.0005, input.wallThicknessM);
  const tc = Math.max(0, input.wallThicknessM - CA);

  let codeLabel = "ASME VIII-1 UG-27 Shell";
  let tMinNet = 0;
  let mawpPa = 0;

  if (input.basis === "ug32_ellipsoidal") {
    codeLabel = "ASME VIII-1 UG-32(d) 2:1 Head";
    const denom = Math.max(1e4, 2 * S * E - 0.2 * P);
    tMinNet = (P * Di) / denom;
    mawpPa = (2 * S * E * tc) / (Di + 0.2 * tc);
  } else if (input.basis === "b31_3_pipe") {
    codeLabel = "ASME B31.3 §304.1.2 Pipe";
    const Y = 0.4;
    const denom = Math.max(1e4, 2 * (S * E + P * Y));
    tMinNet = (P * Do) / denom;
    mawpPa = tc > 0 ? (2 * S * E * tc) / Math.max(1e-4, Do - 2 * Y * tc) : 0;
  } else {
    const denom = Math.max(1e4, S * E - 0.6 * P);
    tMinNet = (P * Ri) / denom;
    mawpPa = (S * E * tc) / (Ri + 0.6 * tc);
  }

  const requiredWallWithCaM = tMinNet + CA;
  const corrodedEffective = Math.max(tc, 1e-5);
  const hoopStressPa = (P * (Di + corrodedEffective)) / (2 * corrodedEffective);
  const axialEndThrustN = P * Math.PI * Ri * Ri;
  const utilizationRatio = requiredWallWithCaM / Math.max(input.wallThicknessM, 1e-6);

  return {
    codeLabel,
    requiredWallWithCaM,
    corrodedWallM: tc,
    mawpPa: Math.max(0, mawpPa),
    hoopStressPa,
    axialEndThrustN,
    utilizationRatio,
    pass: input.wallThicknessM >= requiredWallWithCaM - 1e-7,
  };
}

export function computePipeEndCapThrustN(pressurePa: number, innerDiameterM: number): number {
  const r = Math.max(0, innerDiameterM * 0.5);
  return Math.max(0, pressurePa) * Math.PI * r * r;
}

/** Converts Euler XYZ angles (degrees) into unit quaternion [x, y, z, w]. */
export function eulerDegToQuat(rxDeg: number, ryDeg: number, rzDeg: number): Quat {
  const d2r = Math.PI / 180;
  const cx = Math.cos(rxDeg * d2r * 0.5);
  const sx = Math.sin(rxDeg * d2r * 0.5);
  const cy = Math.cos(ryDeg * d2r * 0.5);
  const sy = Math.sin(ryDeg * d2r * 0.5);
  const cz = Math.cos(rzDeg * d2r * 0.5);
  const sz = Math.sin(rzDeg * d2r * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

/** Extracts Three.js-compatible 'XYZ' intrinsic Euler degrees from quaternion [x, y, z, w]. */
export function quatToEulerDeg(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  const n = Math.hypot(x, y, z, w) || 1;
  const qx = x / n, qy = y / n, qz = z / n, qw = w / n;
  const sinY = Math.min(1, Math.max(-1, 2 * (qx * qz + qy * qw)));
  const ry = Math.asin(sinY);
  const cosY = Math.cos(ry);
  let rx = 0;
  let rz = 0;
  if (Math.abs(cosY) > 1e-6) {
    rx = Math.atan2(-2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy));
    rz = Math.atan2(-2 * (qx * qy - qz * qw), 1 - 2 * (qy * qy + qz * qz));
  } else {
    rx = Math.atan2(2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qz * qz));
  }
  const r2d = 180 / Math.PI;
  return [rx * r2d, ry * r2d, rz * r2d];
}
