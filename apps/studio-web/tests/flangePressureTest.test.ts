import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { cleanCatalogForm, useFlangeStore } from "../src/state/useFlangeStore";
import { resolveFlangeDesign } from "../src/ui/flangeDesign";
import { currentTestGroups, pressureTestGroups, resolvePressureTest } from "../src/ui/flangePressureTest";
import { buildCatalogReport, refreshFlangeDesign, runPressureTest3d } from "../src/ui/flangeRunners";
import { workedCalculation } from "../src/ui/flangeWorkedCalc";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
const KSI = 6.894757293168;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

async function pressureTest(patch: Partial<CatalogFormState> = {}) {
  const form = { ...initial.catalogForm, testOn: true, ...patch };
  const design = await resolveFlangeDesign(actions, form, presets);
  return { design, test: (await resolvePressureTest(actions, form, design))! };
}
type Test = Awaited<ReturnType<typeof pressureTest>>["test"];
const rowsOf = (t: Test) => pressureTestGroups(t, null, 1, "metric")[0].rows;
const rowOf = (t: Test, label: string) => rowsOf(t).find((r) => r.label.startsWith(label))!;

beforeAll(async () => {
  initSync({ module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")) });
  actions = Object.assign(new FlangeAnalysisClient(new FlangeKernelDirectApi("test")), {
    buildMeshOnlyArtifacts: flangeMeshOnlyArtifacts, buildViewportArtifacts: flangeMeshToViewportArtifacts,
  }) as unknown as FlangeUiActions;
  presets = await actions.listCatalogFlanges();
});

beforeEach(() => {
  useFlangeStore.setState(initial, true);
  store().setPresets(presets);
});

describe("the pressure test of a joint", () => {
  it("is off until it is switched on", async () => {
    await refreshFlangeDesign(actions);
    expect(store()).toMatchObject({ pressureTest: null, pressureTestError: null });
    expect((await buildCatalogReport(actions)).html).toContain("Not covered: pressure test,");
  });

  it("has the smallest pressure of each code", async () => {
    const typed = { pressureAuto: false, pressureMpa: 4 };
    // SA-105 has the same allowable stress at 200 °C as in the test; 316L has not.
    for (const [patch, factor] of [
      [{ testCode: "viii2" }, 1.43], [{ testCode: "viii2", testGas: true }, 1.15], [{ testCode: "viii1" }, 1.3],
      [{ testCode: "viii1", testGas: true }, 1.1], [{ testCode: "b313" }, 1.5], [{ testCode: "b313", testGas: true }, 1.1],
    ] as [Partial<CatalogFormState>, number][]) {
      const { test } = await pressureTest({ ...typed, ...patch });
      expect(test.stressRatio).toBeCloseTo(1, 9);
      expect(test.pressurePa / 4e6).toBeCloseTo(factor, 9);
    }
    const { test } = await pressureTest({ ...typed, materialId: "sa182_f316l", temperatureC: 300 });
    const s = test.stressRatio!;
    expect(s).toBeGreaterThan(1.43 / 1.25);
    expect(test.pressurePa).toBeCloseTo(1.25 * s * 4e6, 0);
    // Gas under B31.3 has no ratio of the stresses.
    expect((await pressureTest({ ...typed, materialId: "sa182_f316l", temperatureC: 300, testCode: "b313", testGas: true })).test.pressurePa).toBeCloseTo(4.4e6, 3);
  });

  it("agrees with a calculation by hand", async () => {
    // NPS 12 Class 300 with G = 359.83 mm and b = 7.4327 mm at 1.43 x 4.38 MPa.
    const { test } = await pressureTest({ pressureAuto: false, pressureMpa: 4.38 });
    const loads = test.report.loadsAndMoments!;
    expect(loads.endPressureForceHN / 1e3).toBeCloseTo(636.93, 1);
    expect(loads.gasketCompressionHpN / 1e3).toBeCloseTo(315.78, 1);
    expect(rowOf(test, "Bolt area").calculated).toBeCloseTo((636.93 + 315.78) * 1e3 / (2 * 25 * KSI), 0);
    const sy = 36 * KSI;
    expect(rowOf(test, "SH,").limit).toBeCloseTo(1.425 * sy, 3);
    expect(rowOf(test, "SR,").limit).toBeCloseTo(0.95 * sy, 3);
    expect(rowOf(test, "Pipe wall").limit).toBeCloseTo(0.95 * sy, 3);
    expect(rowOf(test, "Bolt load left")).toMatchObject({ limitKind: "min", status: "pass" });
    expect(rowOf(test, "SR,").basis).toContain("0.95 Sy");
    expect(rowOf((await pressureTest({ testGas: true })).test, "SR,").limit).toBeCloseTo(0.8 * sy, 3);
    // The written steps are the solver's.
    expect(workedCalculation(test.design, test.report)!.largestDifference).toBeLessThan(1e-6);
  });

  it("is held against the highest test pressure of the flange standard", async () => {
    // 1.5 x 51.1 bar is 76.65 bar, so 77 bar.
    const { test } = await pressureTest();
    expect(test.standardMaxPa).toBe(7.7e6);
    expect(pressureTestGroups(test, null, 1, "metric")[0].note).toContain("ASME B16.5 accepts tests");
    const high = (await pressureTest({ testPressureAuto: false, testPressureMpa: 8 })).test;
    expect(rowOf(high, "Test pressure for this class").status).toBe("fail");
    expect(pressureTestGroups(high, null, 1, "metric")[0].note).not.toContain("accepts tests");
    const low = (await pressureTest({ testPressureAuto: false, testPressureMpa: 5 })).test;
    expect(rowsOf(low)[0]).toMatchObject({ label: "Test pressure", status: "fail", limitKind: "min" });
    expect((await pressureTest({ dimensionOverridesMm: { ringThickness: 60 } })).test.standardMaxPa).toBeNull();
  });

  it("keeps the bolts, the pipe and the mesh of the design, and leaves the piping out unless asked", async () => {
    const loads = { pressureAuto: false, pressureMpa: 7, npsInch: "8", pressureClass: 900, bendingMomentKnm: 10, axialForceKn: 5 };
    const { design, test } = await pressureTest(loads);
    expect(test.design.totalBoltPreloadN).toBeCloseTo(design.totalBoltPreloadN, 6);
    expect(test.design.spec.hubSmallG0M).toBeCloseTo(design.spec.hubSmallG0M, 6);
    expect(test.design.input416.loads).toMatchObject({ externalAxialForceN: 0, externalBendingMomentNm: 0 });
    expect((await pressureTest({ ...loads, testPiping: true })).test.design.input416.loads).toMatchObject({ externalAxialForceN: 5e3, externalBendingMomentNm: 1e4 });
  });

  it("can be closed with a blind cover for the test only", async () => {
    const { design, test } = await pressureTest({ testCover: true, pressureAuto: false, pressureMpa: 4.38, bendingMomentKnm: 3 });
    expect(design.spec.blindCover).toBeNull();
    expect(test.addedCover).toBe(true);
    expect(test.design.spec.blindCover!.thicknessM).toBeCloseTo(0.0493, 9);
    // By hand from the formula of UG-34 with 0.95 Sy.
    expect(rowOf(test, "Blind cover").calculated).toBeCloseTo(44.74, 1);
    expect(test.design.input416.loads.externalBendingMomentNm).toBe(0);
    const thin = (await pressureTest({ testCover: true, testCoverMm: 30 })).test;
    expect(rowOf(thin, "Blind cover").status).toBe("fail");
    // The cover of the service joint stays as it is.
    const own = (await pressureTest({ matingBlind: true, coverThicknessMm: 55, testCover: true, testCoverMm: 30 })).test;
    expect(own.addedCover).toBe(false);
    expect(own.design.spec.blindCover!.thicknessM).toBeCloseTo(0.055, 9);
  });

  it("refuses what it cannot check, without taking the design away", async () => {
    await expect(pressureTest({ testTemperatureC: 90 })).rejects.toThrow("test temperature");
    await expect(pressureTest({ testPressureAuto: false, testPressureMpa: 0 })).rejects.toThrow("above 0");
    await expect(pressureTest({ pressureAuto: false, pressureMpa: 0 })).rejects.toThrow("Type the test pressure");
    store().patchCatalogForm({ testOn: true, testTemperatureC: 90 });
    await refreshFlangeDesign(actions);
    expect(store().design).not.toBeNull();
    expect(store().pressureTest).toBeNull();
    expect(store().pressureTestError).toContain("test temperature");
    expect((await buildCatalogReport(actions)).html).toContain("Type a test temperature");
  });

  it("is kept with the inputs, and a wrong code is replaced", () => {
    expect(cleanCatalogForm({ ...initial.catalogForm, testOn: true, testCode: "b313", testCoverMm: 40 })).toMatchObject({ testOn: true, testCode: "b313", testCoverMm: 40 });
    expect(cleanCatalogForm({ testCode: "xyz" })).toMatchObject({ testOn: false, testCode: "viii2", testCoverMm: null });
  });

  it("is solved in 3D and written into the report", async () => {
    store().patchCatalogForm({ testOn: true, testCover: true });
    await refreshFlangeDesign(actions);
    await runPressureTest3d(actions);
    expect(store().errorText).toBeNull();
    const { pressureTest: test, pressureTest3d: run } = store();
    expect(run!.key).toBe(test!.key);
    const op = run!.contact.step2Operating;
    expect(op.converged).toBe(true);
    // The end force of the test pressure takes its share off the gasket.
    expect(op.gasket.totalGasketReactionN).toBeLessThan(run!.contact.step1BoltSeating.gasket.totalGasketReactionN);
    const [, fea] = currentTestGroups(test, run, "metric");
    const row = (label: string) => fea.rows.find((r) => r.label === label)!;
    expect(row("Cover at its middle: membrane + bending").limit).toBeCloseTo(1.43 * 36 * KSI, 3);
    expect(row("Hub at the ring: membrane").limit).toBeCloseTo(1.43 * 36 * KSI, 3);
    expect(row("Load on the gasket").status).toBe("pass");
    const { html } = await buildCatalogReport(actions);
    for (const text of ["Pressure test with water", "3D FEA, pressure test", "for the test only", "Steps with the test pressure", "the higher of 1.43 · P and 1.25 · P · ST/S"]) expect(html).toContain(text);
    expect(html).not.toContain("Not covered: pressure test");
    expect(html).not.toMatch(/NaN|undefined/);
    const unsettled = pressureTestGroups(test!, { ...op, converged: false }, 1, "metric")[1];
    expect(unsettled.note).toContain("did not settle");
    expect(unsettled.rows.every((r) => r.status === "open")).toBe(true);
    // Another test pressure leaves the 3D rows out until they are run again.
    store().patchCatalogForm({ testPressureAuto: false, testPressureMpa: 7 });
    await refreshFlangeDesign(actions);
    expect(currentTestGroups(store().pressureTest, store().pressureTest3d, "metric")).toHaveLength(1);
  }, 60_000);
});
