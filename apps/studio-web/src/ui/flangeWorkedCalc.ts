import { flangeBoreM, type FlangeViii2416Report } from "@g3d/core-contracts";
import type { FlangeDesign } from "../state/flangeTypes";
import { pipeWallCounts } from "./flangePiping";

/**
 * The Para. 4.16 calculation written out step by step. Each formula is a text that is both shown and
 * evaluated, so the report cannot show one formula and use another. Units: N, mm, MPa.
 */

type Values = Record<string, number>;
type Token = { kind: "number" | "name" | "sign"; text: string };

const FUNCTIONS: Record<string, (...v: number[]) => number> = {
  sqrt: Math.sqrt, log10: Math.log10, abs: Math.abs, max: Math.max, min: Math.min,
};

function tokens(expr: string): Token[] {
  const out: Token[] = [];
  const pattern = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z]\w*)|([-+*/^(),]))/y;
  while (pattern.lastIndex < expr.length) {
    const at = pattern.lastIndex;
    const m = pattern.exec(expr);
    if (!m) throw new Error(`Cannot read "${expr}" at ${at}.`);
    out.push(m[1] ? { kind: "number", text: m[1] } : m[2] ? { kind: "name", text: m[2] } : { kind: "sign", text: m[3] });
  }
  return out;
}

export function evaluate(expr: string, values: Values): number {
  const list = tokens(expr);
  let i = 0;
  const peek = (s: string) => list[i]?.kind === "sign" && list[i].text === s;
  const take = (s: string) => {
    if (!peek(s)) throw new Error(`Expected "${s}" in "${expr}".`);
    i++;
  };
  const sum = (): number => {
    let v = product();
    while (peek("+") || peek("-")) v = list[i++].text === "+" ? v + product() : v - product();
    return v;
  };
  const product = (): number => {
    let v = power();
    while (peek("*") || peek("/")) v = list[i++].text === "*" ? v * power() : v / power();
    return v;
  };
  const power = (): number => {
    const base = atom();
    if (!peek("^")) return base;
    i++;
    return base ** power();
  };
  const atom = (): number => {
    const t = list[i++];
    if (!t) throw new Error(`"${expr}" ends too early.`);
    if (t.kind === "number") return Number(t.text);
    if (t.text === "(") {
      const v = sum();
      take(")");
      return v;
    }
    if (t.kind !== "name") throw new Error(`Unexpected "${t.text}" in "${expr}".`);
    if (peek("(")) {
      const fn = FUNCTIONS[t.text];
      if (!fn) throw new Error(`Unknown function "${t.text}".`);
      i++;
      const args = [sum()];
      while (peek(",")) {
        i++;
        args.push(sum());
      }
      take(")");
      return fn(...args);
    }
    const v = t.text === "pi" ? Math.PI : values[t.text];
    if (v === undefined) throw new Error(`"${t.text}" has no value in "${expr}".`);
    return v;
  };
  const v = sum();
  if (i !== list.length) throw new Error(`Cannot read all of "${expr}".`);
  return v;
}

const SUPERSCRIPT: Record<string, string> = { "2": "²", "3": "³", "4": "⁴" };

/** `b0` as b with a lowered 0. */
export const symbolHtml = (name: string) => (name === "pi" ? "π" : name.length > 1 ? `${name[0]}<sub>${name.slice(1)}</sub>` : name);

/** Five significant digits, with a narrow space between thousands. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  const size = Math.abs(v);
  if (size >= 1e7 || size < 1e-4) {
    const [digits, power] = v.toExponential(4).split("e");
    return `${digits}·10<sup>${Number(power)}</sup>`.replace("-", "−");
  }
  const [whole, part] = v.toFixed(Math.min(6, Math.max(0, 4 - Math.floor(Math.log10(size))))).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, "\u202f").replace("-", "−");
  const rest = part?.replace(/0+$/, "");
  return rest ? `${grouped}.${rest}` : grouped;
}

/** The formula for reading; with `values`, its numbers in the place of the symbols. */
export function formulaHtml(expr: string, values?: Values): string {
  const list = tokens(expr);
  let out = "";
  for (let i = 0; i < list.length; i++) {
    const { kind, text } = list[i];
    if (kind === "number") out += text;
    else if (kind === "name") {
      if (text === "sqrt") out += "√";
      else if (text === "log10") out += "log<sub>10</sub>";
      else if (text in FUNCTIONS) out += text;
      else if (!values || text === "pi") out += symbolHtml(text);
      else {
        const v = values[text];
        const shown = formatNumber(v);
        out += v < 0 || (shown.includes("·") && list[i + 1]?.text === "^") ? `(${shown})` : shown;
      }
    } else if (text === "^" && SUPERSCRIPT[list[i + 1]?.text]) out += SUPERSCRIPT[list[++i].text];
    else out += { "*": " · ", "/": " / ", "+": " + ", "-": " − ", ",": "; " }[text] ?? text;
  }
  return out;
}

export interface CalcStep {
  symbol: string;
  meaning: string;
  unit: string;
  expr: string;
  /** The values the formula used. */
  values: Values;
  value: number;
  /** The same quantity from the solver, or null where it does not report one. */
  solver: number | null;
}

export interface CalcSection {
  title: string;
  note?: string;
  steps: CalcStep[];
}

export interface TighteningCheck {
  label: string;
  value: number;
  limit: number;
  unit: string;
}

export interface WorkedCalculation {
  given: { symbol: string; meaning: string; unit: string; value: number }[];
  sections: CalcSection[];
  tightening: { section: CalcSection; checks: TighteningCheck[] } | null;
  pipeWall: { section: CalcSection; stressMpa: number; limitMpa: number } | null;
  compared: number;
  /** Largest difference between a recalculated value and the solver's, relative to the solver's. */
  largestDifference: number;
}

/** Writes out the calculation behind `report`. Null where the report holds none, or for joints the app does not offer. */
export function workedCalculation(design: FlangeDesign, report: FlangeViii2416Report): WorkedCalculation | null {
  const { input416: input, spec, flangeMaterial, targetBoltStressPa } = design;
  const cover = spec.blindCover;
  const { shapeFactors: sf, loadsAndMoments: lm, operating, seating } = report;
  if (!sf || !lm || !operating || !seating) return null;
  // A slip-on flange is loose: its own bore and hub, without the pipe in it.
  const ring = spec.facing === "ringTypeJoint";
  const loose = input.designClass === "looseWithHub" && spec.flangeType === "slipOn";
  if (!loose && input.designClass !== "integral" && input.designClass !== "optionalAsIntegral") return null;
  if ((input.gasket.facingColumn === "ringJointOctagonalOrOval") !== ring || input.gasket.facingColumn === "customB0" || input.gasket.selfEnergizing) return null;

  const MM = 1e3, MPA = 1e-6;
  const pa = (r: { basicAllowablePa: number | null }) => (r.basicAllowablePa ?? NaN) * MPA;
  const { loads, gasket } = input;
  const external = loads.designPressurePa < 0;
  const given: WorkedCalculation["given"] = [];
  const values: Values = {};
  const know = (symbol: string, meaning: string, unit: string, value: number) => {
    values[symbol] = value;
    given.push({ symbol, meaning, unit, value });
  };
  know("P", external ? "External pressure" : "Design pressure", "MPa", Math.abs(loads.designPressurePa) * MPA);
  know("FA", "Axial force from the piping, pull positive", "N", loads.externalAxialForceN);
  know("ME", "Bending moment from the piping", "N·mm", Math.abs(loads.externalBendingMomentNm) * MM);
  know("VE", "Shear force from the piping", "N", design.piping.shearN);
  know("TE", "Torsion from the piping", "N·mm", design.piping.torsionNm * MM);
  know("A", "Outside diameter", "mm", spec.outsideDiameterAM * MM);
  know("B", loose ? "Bore of the flange" : "Bore", "mm", flangeBoreM(spec) * MM);
  know("C", "Bolt circle", "mm", spec.boltCircleCM * MM);
  know("t", "Ring thickness, without the raised face", "mm", spec.ringThicknessTM * MM);
  know("g0", loose ? "Hub thickness at its end" : "Hub thickness at the pipe", "mm", (loose ? spec.hubLargeG1M : spec.hubSmallG0M) * MM);
  know("g1", "Hub thickness at the ring", "mm", spec.hubLargeG1M * MM);
  know("h", "Hub length", "mm", spec.hubLengthHM * MM);
  know("n", "Number of bolts", "", spec.boltCount);
  know("a", "Bolt diameter", "mm", spec.boltNominalDiaM * MM);
  know("Ar", "Root area of one bolt", "mm²", spec.singleBoltRootAreaM2 * 1e6);
  know("Go", ring ? "Pitch diameter plus ring width" : "Gasket outside diameter", "mm", gasket.gasketOdM * MM);
  know("Gi", ring ? "Pitch diameter less ring width" : "Gasket inside diameter", "mm", gasket.gasketIdM * MM);
  know("m", "Gasket factor", "", gasket.gasketFactorM);
  know("y", "Gasket seating stress", "MPa", gasket.seatingStressYPa * MPA);
  know("Sbo", "Bolt allowable stress, operating", "MPa", pa(input.boltAllowableOperating));
  know("Sbg", "Bolt allowable stress, seating", "MPa", pa(input.boltAllowableSeating));
  know("Sfo", "Flange allowable stress, operating", "MPa", pa(input.flangeAllowableOperating));
  know("Sfg", "Flange allowable stress, seating", "MPa", pa(input.flangeAllowableSeating));
  know("Eo", "Flange modulus, operating", "MPa", (input.flangeModulusOperatingPa ?? NaN) * MPA);
  know("Eg", "Flange modulus, seating", "MPa", (input.flangeModulusSeatingPa ?? NaN) * MPA);
  if (cover) know("tc", "Thickness of the blind cover, without the raised face", "mm", cover.thicknessM * MM);
  if (loose) {
    know("Di", "Bore of the pipe", "mm", spec.boreDiameterBM * MM);
    know("tp", "Wall of the pipe", "mm", spec.hubSmallG0M * MM);
  }

  let compared = 0;
  let largestDifference = 0;
  const step = (symbol: string, meaning: string, unit: string, expr: string, solver: number | null = null): CalcStep => {
    const value = evaluate(expr, values);
    if (solver !== null) {
      compared++;
      const difference = Math.abs(value - solver) / Math.max(Math.abs(solver), 1e-9);
      largestDifference = Math.max(largestDifference, Number.isFinite(difference) ? difference : Infinity);
    }
    const used = { ...values };
    values[symbol] = value;
    return { symbol, meaning, unit, expr, values: used, value, solver };
  };
  const NMM = 1e3; // N·m to N·mm

  const wide = evaluate(ring ? "(Go - Gi) / 16" : "(Go - Gi) / 4", values) > 6.35;
  const sections: CalcSection[] = [
    {
      title: "Gasket",
      steps: [
        step("N", ring ? "Width of the ring" : "Contact width", "mm", "(Go - Gi) / 2", lm.gasketWidthNM * MM),
        step("b0", ring ? "Basic seating width of a ring joint" : "Basic seating width", "mm", ring ? "N / 8" : "N / 2", lm.basicSeatingWidthB0M * MM),
        step("b", wide ? "Effective seating width, b0 above 6.35 mm" : "Effective seating width, b0 up to 6.35 mm", "mm",
          wide ? "0.5 * sqrt(25.4 * b0)" : "b0", lm.effectiveSeatingWidthBM * MM),
        step("G", "Diameter of the gasket load", "mm", wide ? "Go - 2 * b" : "(Go + Gi) / 2", lm.gasketReactionDiaGM * MM),
      ],
    },
    {
      title: "Bolt loads and bolt area",
      note: external ? "External pressure does not unload the gasket, so the operating bolt load is zero." : undefined,
      steps: [
        step("H", "End force of the pressure", "N", "pi / 4 * G^2 * P", lm.endPressureForceHN),
        ...(external ? [] : [step("Hp", "Load that keeps the gasket tight", "N", "2 * b * pi * G * m * P", lm.gasketCompressionHpN)]),
        step("Wo", "Operating bolt load", "N", external ? "0" : "H + Hp", lm.operatingBoltLoadWoN),
        step("WE", "Bolt load of the piping force and moment", "N", "FA + 4 * ME / G", lm.externalEquivBoltLoadN),
        step("Wm", "Smallest bolt load to seat the gasket", "N", "pi * b * G * y", lm.seatingBoltLoadWgMinN),
        step("Am", "Bolt area needed", "mm²", "max(max(Wo + WE, 0) / Sbo, Wm / Sbg)", lm.requiredBoltAreaAmM2 * 1e6),
        step("Ab", "Bolt area fitted", "mm²", "n * Ar", lm.actualBoltAreaAbM2 * 1e6),
        step("Wg", "Design bolt load for seating", "N", "(Am + Ab) / 2 * Sbg", lm.designSeatingBoltLoadWgsN),
      ],
    },
  ];

  values.F = sf.factorF;
  values.V = sf.factorV;
  values.f = sf.factorFHub;
  sections.push({
    title: "Shape factors",
    note: `${loose ? "F and V are F<sub>L</sub> and V<sub>L</sub> of a loose flange. " : ""}F = ${formatNumber(sf.factorF)}, V = ${formatNumber(sf.factorV)} and f = ${formatNumber(sf.factorFHub)} are the solver's solution of the hub equations of Table 4.16.5 for X<sub>g</sub> and X<sub>h</sub>. They are not recalculated here.${
      sf.hOverH0 > 2 ? " X<sub>h</sub> is above 2, the end of their range, so they are taken at 2." : sf.hOverH0 < 0.1 ? " X<sub>h</sub> is below 0.1, the start of their range, so they are taken at 0.1." : ""}`,
    steps: [
      step("K", "Diameter ratio", "", "A / B", sf.kRatio),
      step("Y", "Factor Y", "", "1 / (K - 1) * (0.66845 + 5.71690 * K^2 * log10(K) / (K^2 - 1))", sf.factorY),
      step("T", "Factor T", "", "(K^2 * (1 + 8.55246 * log10(K)) - 1) / ((1.04720 + 1.9448 * K^2) * (K - 1))", sf.factorT),
      step("U", "Factor U", "", "(K^2 * (1 + 8.55246 * log10(K)) - 1) / (1.36136 * (K^2 - 1) * (K - 1))", sf.factorU),
      step("Z", "Factor Z", "", "(K^2 + 1) / (K^2 - 1)", sf.factorZ),
      step("h0", "Hub length parameter", "mm", "sqrt(B * g0)", sf.h0M * MM),
      step("Xg", "Hub thickness ratio", "", "g1 / g0", sf.g1OverG0),
      step("Xh", "Hub length ratio", "", "h / h0", sf.hOverH0),
      step("e", "Factor e", "1/mm", "F / h0", sf.factorEInvM / MM),
      step("d", "Factor d", "mm³", "U * h0 * g0^2 / V", sf.factorDM3 * 1e9),
      step("L", "Factor L", "", "(t * e + 1) / T + t^3 / d", sf.factorL),
    ],
  });

  const piping = values.ME !== 0;
  const rectangle = (long: string, short: string) => `${long} * ${short}^3 * (1 / 3 - 0.21 * ${short} / ${long} * (1 - (${short} / ${long})^4 / 12))`;
  sections.push({
    title: "Lever arms and flange moments",
    steps: [
      ...(loose ? [] : [step("R", "Bolt circle to hub", "mm", "(C - B) / 2 - g1")]),
      step("hD", "Arm of the force on the bore", "mm", loose ? "(C - B) / 2" : "R + g1 / 2", lm.leverArmsHdHtHgM[0] * MM),
      step("hG", "Arm of the gasket load", "mm", "(C - G) / 2", lm.leverArmsHdHtHgM[2] * MM),
      step("hT", "Arm of the force on the face", "mm", loose ? "(hD + hG) / 2" : "(R + g1 + hG) / 2", lm.leverArmsHdHtHgM[1] * MM),
      step("HD", "Pressure force on the bore", "N", "pi / 4 * B^2 * P"),
      step("HT", "Pressure force on the face", "N", "H - HD"),
      ...(external ? [] : [step("HG", "Gasket load", "N", "Wo - H")]),
      ...(piping
        ? [
          step("I", "Bending inertia of the flange", "mm⁴", "0.0874 * L * g0^2 * h0 * B / V", sf.ringInertiaIM4 * 1e12),
          step("w", "Ring width", "mm", "(A - B) / 2"),
          step("gm", "Mean hub thickness", "mm", "(g0 + g1) / 2"),
          step("Ip", "Torsional inertia of ring and hub", "mm⁴",
            `${values.w >= values.t ? rectangle("w", "t") : rectangle("t", "w")} + ${values.h >= values.gm ? rectangle("h", "gm") : rectangle("gm", "h")}`,
            sf.ringTorsionalIpM4 * 1e12),
          step("FM", "Share of the piping moment on the flange", "", "I / (0.3846 * Ip + I)", sf.externalMomentFm),
        ]
        : []),
      step("MoE", "Flange moment of the piping loads", "N·mm", piping ? "4 * ME * FM * hD / (C - 2 * hD) + FA * hD" : "FA * hD",
        lm.externalMomentMoeNm * NMM),
      step("Bs", "Bolt spacing", "mm", "pi * C / n", lm.boltSpacingBsM * MM),
      step("Bm", "Largest bolt spacing", "mm", "2 * a + 6 * t / (m + 0.5)", lm.boltSpacingMaxM * MM),
      step("Bsc", "Bolt spacing factor", "", "max(sqrt(Bs / (2 * a + t)), 1)", lm.boltSpacingFactorBsc),
      step("MP", "Flange moment of the pressure", "N·mm", external ? "HD * (hD - hG) + HT * (hT - hG)" : "HD * hD + HT * hT + HG * hG"),
      step("Mo", "Design moment, operating", "N·mm", "abs(MP * Bsc + MoE)", lm.operatingMomentMoNm * NMM),
      step("Mg", "Design moment, seating", "N·mm", "Wg * hG * Bsc", lm.seatingMomentMgNm * NMM),
    ],
  });

  const stresses = (tag: "o" | "g", moment: string, rigidityMoment: string, s: typeof operating): CalcStep[] => [
    step(`SH${tag}`, "Hub stress along the pipe", "MPa", `f * ${moment} / (L * g1^2 * B)`, s.hubStressShPa * MPA),
    step(`SR${tag}`, "Radial stress in the ring", "MPa", `(1.33 * t * e + 1) * ${moment} / (L * t^2 * B)`, s.radialStressSrPa * MPA),
    step(`ST${tag}`, "Tangential stress in the ring", "MPa", `Y * ${moment} / (t^2 * B) - Z * SR${tag}`, s.tangentialStressStPa * MPA),
    step(`J${tag}`, "Rigidity index", "", `52.14 * V * ${rigidityMoment} / (L * E${tag} * g0^2 * h0 * ${loose ? "0.2" : "0.3"})`, s.rigidityIndexJ),
  ];
  const rigidityNote = "The bolt spacing factor raises the stresses, not the rigidity index.";
  sections.push(
    { title: "Stresses and rigidity, operating", note: rigidityNote, steps: stresses("o", "Mo", "abs(MP + MoE)", operating) },
    { title: "Stresses and rigidity, gasket seating", note: rigidityNote, steps: stresses("g", "Mg", "Wg * hG", seating) },
  );

  if (cover) {
    const needed = (rules: typeof operating.rules) => {
      const m = rules.find((r) => r.ruleId.endsWith("_COVER"))?.calculatedValue;
      return typeof m === "number" ? m * MM : null;
    };
    sections.push({
      title: "Blind cover",
      note: "The formula for a flat cover bolted on over a gasket, Para. 4.6.2 of Division 2 and UG-34 of Division 1.",
      steps: [
        step("tco", "Cover thickness needed, operating", "mm", "G * sqrt(0.3 * P / Sfo + 1.9 * Wo * hG / (Sfo * G^3))", needed(operating.rules)),
        step("tcg", "Cover thickness needed, gasket seating", "mm", "G * sqrt(1.9 * Wg * hG / (Sfg * G^3))", needed(seating.rules)),
      ],
    });
  }

  let tightening: WorkedCalculation["tightening"] = null;
  if (targetBoltStressPa > 0) {
    know("Sa", "Bolt stress after tightening", "MPa", targetBoltStressPa * MPA);
    know("Sy", "Flange yield strength at room temperature", "MPa", flangeMaterial.yieldAmbientPa * MPA);
    const section: CalcSection = {
      title: "Bolt tightening",
      steps: [
        step("Wa", "Bolt load after tightening", "N", "Sa * Ab", design.totalBoltPreloadN),
        step("ka", "Tightening over design seating load", "", "Wa / Wg"),
        step("SHa", "Hub stress along the pipe", "MPa", "ka * SHg"),
        step("SRa", "Radial stress in the ring", "MPa", "ka * SRg"),
        step("STa", "Tangential stress in the ring", "MPa", "ka * STg"),
        step("Ja", "Rigidity index", "", "ka * Jg"),
        ...(cover ? [step("SCa", "Bending stress in the blind cover", "MPa", "1.9 * Wa * hG / (G * tc^2)")] : []),
      ],
    };
    const v = (name: string) => Math.abs(values[name]);
    tightening = {
      section,
      checks: [
        { label: "Hub stress SH ≤ 1.5 Sy", value: v("SHa"), limit: 1.5 * values.Sy, unit: "MPa" },
        { label: "Radial stress SR ≤ Sy", value: v("SRa"), limit: values.Sy, unit: "MPa" },
        { label: "Tangential stress ST ≤ Sy", value: v("STa"), limit: values.Sy, unit: "MPa" },
        { label: "(SH + SR) / 2 ≤ Sy", value: Math.abs(values.SHa + values.SRa) / 2, limit: values.Sy, unit: "MPa" },
        { label: "(SH + ST) / 2 ≤ Sy", value: Math.abs(values.SHa + values.STa) / 2, limit: values.Sy, unit: "MPa" },
        { label: "Rigidity index J ≤ 1", value: v("Ja"), limit: 1, unit: "" },
        ...(cover ? [{ label: "Blind cover ≤ Sy", value: v("SCa"), limit: values.Sy, unit: "MPa" }] : []),
      ],
    };
  }

  let pipeWall: WorkedCalculation["pipeWall"] = null;
  if (pipeWallCounts(design) && !external) {
    const [b, w] = loose ? ["Di", "tp"] : ["B", "g0"];
    const section: CalcSection = {
      title: "Pipe wall at the weld",
      steps: [
        step("Do", "Pipe outside diameter", "mm", `${b} + 2 * ${w}`),
        step("Sc", "Hoop stress", "MPa", `P * (${b} + ${w}) / (2 * ${w})`),
        step("Zp", "Section modulus", "mm³", `pi * (Do^4 - ${b}^4) / (32 * Do)`),
        step("Sl", "Stress along the pipe", "MPa", `(pi / 4 * ${b}^2 * P + max(FA, 0)) / (pi * ${w} * (${b} + ${w})) + ME / Zp`),
        step("Sv", "Shear stress", "MPa", `TE / (2 * Zp) + 2 * VE / (pi * ${w} * (${b} + ${w}))`),
        step("Se", "Stress along the pipe with shear", "MPa", "sqrt(Sl^2 + 4 * Sv^2)"),
      ],
    };
    pipeWall = { section, stressMpa: Math.max(values.Sc, values.Se), limitMpa: values.Sfo };
  }

  return { given, sections, tightening, pipeWall, compared, largestDifference };
}
