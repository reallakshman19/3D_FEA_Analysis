import type { FlangeContactStepResult, FlangeUiActions, FlangeViii2416Input } from "@g3d/core-contracts";
import type { CatalogFormState, FlangeDesign, FlangeUnits, PressureTest, PressureTestCode } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { linearizedMax, onCover, row, ruleRow, sclLabel, type ComparisonGroup } from "./flangeCodeComparison";
import { STANDARD_LABELS } from "./flangeDefaults";
import { newCoverMm, resolveFlangeDesign, solveKey } from "./flangeDesign";
import { gasketPressures } from "./flangeGasketCheck";
import { NO_PIPING, pipeWallCounts, pipeWallLoads, pipeWallStresses } from "./flangePiping";
import { showLength } from "./flangeUnits";

interface TestRule {
  label: string;
  /** Test pressure over the design pressure, without and with the ratio of the allowable stresses. */
  plain: number;
  ratio: number;
  paragraph: string;
}

/** Smallest test pressure of each code, with water and with gas. */
export const TEST_RULES: Record<PressureTestCode, { label: string; water: TestRule; gas: TestRule }> = {
  viii2: {
    label: "ASME VIII-2",
    water: { label: "ASME VIII-2", plain: 1.43, ratio: 1.25, paragraph: "Para. 8.2.1" },
    gas: { label: "ASME VIII-2", plain: 0, ratio: 1.15, paragraph: "Para. 8.3.1" },
  },
  viii1: {
    label: "ASME VIII-1",
    water: { label: "ASME VIII-1", plain: 0, ratio: 1.3, paragraph: "UG-99" },
    gas: { label: "ASME VIII-1", plain: 0, ratio: 1.1, paragraph: "UG-100" },
  },
  b313: {
    label: "ASME B31.3",
    water: { label: "ASME B31.3", plain: 0, ratio: 1.5, paragraph: "Para. 345.4.2" },
    gas: { label: "ASME B31.3", plain: 1.1, ratio: 0, paragraph: "Para. 345.5.4" },
  },
};

/** Shares of the yield strength that the stresses may reach in a test, VIII-2 Para. 4.1.6.2. */
const TEST_LIMITS = {
  water: { membrane: 0.95, bending: 1.43, less: 2.43 },
  gas: { membrane: 0.8, bending: 1.2, less: 2.2 },
};
const WARMEST_C = 50;
const COLDEST_C = -29;
/** Bolts in a test: the average stress that VIII-2 Para. 5.7.2 allows in service is twice the design stress. */
const BOLT_SHARE = 2;

const limitsOf = (t: Pick<PressureTest, "gas">) => (t.gas ? TEST_LIMITS.gas : TEST_LIMITS.water);

/** The rule with its numbers, such as `1.3 · P · ST/S`. */
export function testFormula(t: Pick<PressureTest, "code" | "gas">): string {
  const { plain, ratio } = TEST_RULES[t.code][t.gas ? "gas" : "water"];
  const parts = [...(plain > 0 ? [`${plain} · P`] : []), ...(ratio > 0 ? [`${ratio} · P · ST/S`] : [])];
  return parts.length > 1 ? `the higher of ${parts.join(" and ")}` : parts[0];
}

/** The input of the 4.16 calculation with the loads and the limits of the test. */
function testInput(d: FlangeDesign, membranePa: number): FlangeViii2416Input {
  const flange = {
    ...d.input416.flangeAllowableOperating, basicAllowablePa: membranePa,
    sourceCitation: "Share of the specified yield strength allowed in a pressure test, ASME VIII-2 Para. 4.1.6.2",
  };
  const s = d.boltMaterial.ambient.basicAllowablePa;
  const bolts = {
    ...d.boltMaterial.ambient, basicAllowablePa: s === null ? null : BOLT_SHARE * s,
    sourceCitation: "Twice the design stress of the bolts, ASME VIII-2 Para. 5.7.2",
  };
  return {
    ...d.input416, flangeAllowableOperating: flange, flangeAllowableSeating: flange,
    boltAllowableOperating: bolts, boltAllowableSeating: bolts, flangeModulusOperatingPa: d.flangeMaterial.modulusOperatingPa,
  };
}

/** The joint of the form in its pressure test: the same flange, gasket and bolt tightening at the test pressure. */
export async function resolvePressureTest(actions: FlangeUiActions, form: CatalogFormState, design: FlangeDesign): Promise<PressureTest | null> {
  if (!form.testOn) return null;
  const { testCode: code, testGas: gas, testTemperatureC: temperatureC } = form;
  if (!(temperatureC >= COLDEST_C && temperatureC <= WARMEST_C)) {
    throw new Error(`Type a test temperature from ${COLDEST_C} to ${WARMEST_C} °C. The yield strength of the test is that at room temperature.`);
  }
  const rule = TEST_RULES[code][gas ? "gas" : "water"];
  const pressure = Math.abs(design.pressurePa);
  const s = design.flangeMaterial.operating.basicAllowablePa;
  const st = design.flangeMaterial.ambient.basicAllowablePa;
  const stressRatio = s === null || st === null ? null : Math.max(1, st / s);
  const smallestPa = stressRatio === null ? null : pressure * Math.max(rule.plain, rule.ratio * stressRatio);
  if (form.testPressureAuto && !smallestPa) {
    throw new Error("The test pressure cannot be worked out without a design pressure and an allowable stress. Type the test pressure.");
  }
  const pressurePa = form.testPressureAuto ? smallestPa! : form.testPressureMpa * 1e6;
  if (!(pressurePa > 0)) throw new Error("Type a test pressure above 0.");

  const forTest: CatalogFormState = {
    ...form,
    ...(form.testPiping ? {} : NO_PIPING),
    pressureAuto: false, pressureMpa: pressurePa / 1e6, temperatureC,
    ...(form.testCover && !form.matingBlind ? { matingBlind: true, coverThicknessMm: form.testCoverMm } : {}),
    // The pipe is the one of the design, whatever wall the test pressure would ask for.
    ...(form.sized || form.pipeWall !== "auto" ? {} : { pipeWall: "typed" as const, pipeWallMm: Number((design.spec.hubSmallG0M * 1e3 + form.corrosionMm).toFixed(4)) }),
  };
  const joint = await resolveFlangeDesign(actions, forTest, useFlangeStore.getState().presets);
  const yieldPa = joint.flangeMaterial.yieldAmbientPa;
  const inTest: FlangeDesign = { ...joint, input416: testInput(joint, limitsOf({ gas }).membrane * yieldPa) };

  // ASME B16.5 and B16.47 let a joint be tested to 1.5 times its cold rating, up to the next full bar.
  let standardMaxPa: number | null = null;
  if (joint.entry && joint.entry.standard !== "api6aType6b" && !joint.changed) {
    const cold = await actions.ratedWorkingPressure(joint.entry.pressureClass, joint.flangeMaterial.entry.ptGroup, 38).catch(() => null);
    if (cold !== null) standardMaxPa = Math.ceil((1.5 * cold) / 1e5 - 1e-6) * 1e5;
  }
  return {
    code, gas, temperatureC, pressurePa, smallestPa, stressRatio, standardMaxPa, yieldPa,
    design: inTest, designPressurePa: design.pressurePa, addedCover: form.testCover && !form.matingBlind,
    report: await actions.evaluateViii2416(inTest.input416),
    key: solveKey(inTest),
    // Those of the joint itself are already on the screen.
    notes: joint.notes.filter((n) => !design.notes.includes(n)),
  };
}

const RULE_BASIS: [suffix: string, basis: (k: { membrane: number }) => string][] = [
  ["BOLT_AREA", () => `4.16.6 at ${BOLT_SHARE} S of the bolts, as 5.7.2`],
  ["RIGIDITY_J", () => "4.16.11, ≤ 1.0"],
  ["_COVER", (k) => `4.6.2 as UG-34, with ${k.membrane} Sy`],
  ["_SH", (k) => `4.16.10, ≤ ${Number((1.5 * k.membrane).toFixed(3))} Sy`],
  ["", (k) => `4.16.10, ≤ ${k.membrane} Sy`],
];

/** The checks of the test, and those of its 3D run where there is one. */
export function pressureTestGroups(t: PressureTest, step: FlangeContactStepResult | null, sectorFraction: number, units: FlangeUnits): ComparisonGroup[] {
  const { design: d, report, yieldPa, pressurePa } = t;
  const limits = limitsOf(t);
  const mpa = (share: number) => (share * yieldPa) / 1e6;
  const loads = report.loadsAndMoments;
  const lost = d.gasketLimits.relaxationPct;
  const rule = TEST_RULES[t.code][t.gas ? "gas" : "water"];
  const wall = pipeWallCounts(d) ? pipeWallStresses(d.spec.boreDiameterBM, d.spec.hubSmallG0M, pipeWallLoads(d)).highest : null;
  const standard = d.entry && t.standardMaxPa !== null ? STANDARD_LABELS[d.entry.standard].replace(/ Series A$/, "") : null;
  const groups: ComparisonGroup[] = [{
    id: "test",
    title: `Pressure test with ${t.gas ? "gas" : "water"}`,
    note: [
      standard && pressurePa <= t.standardMaxPa! * (1 + 1e-9)
        ? `${standard} accepts tests of its flanges up to 1.5 times their rating at 38 °C, even where the formulas used here give less.` : "",
      t.addedCover ? `The test is with a blind cover, ${showLength(d.spec.blindCover!.thicknessM, units)} thick, in the place of the second flange.` : "",
      "ASME gives no flange rules for a test. The formulas of 4.16 are held against the test limits of 4.1.6.2, shares of the yield strength.",
    ].filter(Boolean).join(" "),
    rows: [
      row("Test pressure", `${rule.label} ${rule.paragraph}, the smallest`, "MPa", pressurePa / 1e6, t.smallestPa === null ? null : t.smallestPa / 1e6, "min"),
      ...(standard ? [row("Test pressure for this class", `${standard}, ≤ 1.5 × rating at 38 °C, to the next bar`, "MPa", pressurePa / 1e6, t.standardMaxPa! / 1e6)] : []),
      ...(report.operating?.rules ?? []).map((r) => ({ ...ruleRow(r), basis: RULE_BASIS.find(([suffix]) => r.ruleId.endsWith(suffix))![1](limits) })),
      ...(loads && d.totalBoltPreloadN > 0
        ? [row(`Bolt load left, ${lost} % lost after tightening`, "≥ load that keeps the gasket tight, H + Hp", "kN",
          ((1 - lost / 100) * d.totalBoltPreloadN) / 1e3, (loads.operatingBoltLoadWoN + loads.externalEquivBoltLoadN) / 1e3, "min")]
        : []),
      ...(d.gasketLimits.confirmed && d.gasketLimits.serviceMinPa > 0
        ? [row(`Gasket pressure, ${lost} % bolt load lost`, "Force balance, smallest service stress", "MPa", gasketPressures(d, lost).service / 1e6, d.gasketLimits.serviceMinPa / 1e6, "min")]
        : []),
      ...(wall === null ? [] : [row("Pipe wall at the weld, highest stress", `Hoop and along the pipe, ≤ ${limits.membrane} Sy`, "MPa", wall / 1e6, mpa(limits.membrane))]),
    ],
  }];
  if (step) {
    const primary = step.part5SclResults.filter((s) => s.classification === "primaryMembraneBending");
    const covers = step.part5SclResults.filter(onCover);
    groups.push({
      id: "feaTest",
      title: "3D FEA, pressure test",
      note: `${step.converged ? "" : "The contact did not settle, so there is no verdict. "}Flange rotation ${step.flangeRotationDeg.toFixed(3)}°, mesh error ${step.zzErrorAudit.globalEnergyErrorPercent.toFixed(1)} %. The limits of a test are for primary stress, so the bending at the hub, which is secondary, has none.`,
      rows: [
        ...primary.filter((s) => !onCover(s)).map((s) =>
          row(`${sclLabel(s.sclId)}: membrane`, `4.1.6.2, PL ≤ ${limits.bending} Sy`, "MPa", s.membraneVonMisesPa / 1e6, mpa(limits.bending))),
        ...covers.flatMap((s) => {
          const membrane = s.membraneVonMisesPa;
          const high = membrane > 0.67 * yieldPa;
          return [
            row(`${sclLabel(s.sclId)}: membrane`, `4.1.6.2, Pm ≤ ${limits.membrane} Sy`, "MPa", membrane / 1e6, mpa(limits.membrane)),
            row(`${sclLabel(s.sclId)}: membrane + bending`, high ? `4.1.6.2, ≤ ${limits.less} Sy − 1.5 Pm` : `4.1.6.2, Pm + Pb ≤ ${limits.bending} Sy`, "MPa",
              linearizedMax(s) / 1e6, high ? mpa(limits.less) - (1.5 * membrane) / 1e6 : mpa(limits.bending)),
          ];
        }),
        row("Load on the gasket", "4.16.6, ≥ 2b π G m P at the test pressure", "kN", step.gasket.totalGasketReactionN / sectorFraction / 1e3,
          loads ? loads.gasketCompressionHpN / 1e3 : null, "min"),
      ].map((r) => (step.converged ? r : { ...r, status: "open" as const })),
    });
  }
  return groups;
}

/** The groups for what is on the screen; the 3D ones only while they belong to it. */
export function currentTestGroups(test: PressureTest | null, run: { key: string; contact: { step2Operating: FlangeContactStepResult; sectorFraction: number } } | null, units: FlangeUnits): ComparisonGroup[] {
  if (!test) return [];
  const contact = run?.key === test.key ? run.contact : null;
  return pressureTestGroups(test, contact?.step2Operating ?? null, contact?.sectorFraction ?? 1, units);
}

/** Thickness of the cover of the test before corrosion, for the form. */
export const testCoverMm = (t: PressureTest | null): number | null => (t?.addedCover ? newCoverMm(t.design) : null);
