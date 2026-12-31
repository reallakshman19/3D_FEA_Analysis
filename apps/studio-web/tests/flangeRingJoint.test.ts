import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison } from "../src/ui/flangeCodeComparison";
import { resolveFlangeDesign } from "../src/ui/flangeDesign";
import { buildJointParts } from "../src/ui/flangeJointView";
import { sectionDrawing } from "../src/ui/flangeReportDrawings";
import { gasketChange, gasketsFor, standardChange } from "../src/ui/flangeRingJoint";
import { buildCatalogReport, refreshFlangeDesign, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { openTemplate, templateById } from "../src/ui/flangeTemplatesModel";
import { workedCalculation } from "../src/ui/flangeWorkedCalc";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const api6b = (patch: Partial<CatalogFormState> = {}): CatalogFormState => ({
  ...initial.catalogForm, ...standardChange(initial.catalogForm, "api6aType6b"), standard: "api6aType6b", npsInch: "7-1/16", pressureClass: 5000, ...patch,
});
const design = (form: CatalogFormState) => resolveFlangeDesign(actions, form, presets);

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

describe("API 6A type 6B flanges", () => {
  it("are in the database in eight sizes and three pressures", () => {
    const api = presets.filter((p) => p.standard === "api6aType6b");
    expect(new Set(api.map((p) => p.npsInch))).toEqual(new Set(["2-1/16", "2-9/16", "3-1/8", "4-1/16", "5-1/8", "7-1/16", "9", "11"]));
    expect(new Set(api.map((p) => p.pressureClass))).toEqual(new Set([2000, 3000, 5000]));
    expect(api.find((p) => p.npsInch === "7-1/16" && p.pressureClass === 5000)).toMatchObject({
      outsideDiameterMm: 395, boltCircleMm: 317.5, boltCount: 12, boltSizeIn: "1-3/8", ring: { number: "R46", pitchMm: 211.15, ringWidthMm: 12.7 },
    });
  });

  it("are calculated with the ring in every size, and the written calculation agrees with the solver", async () => {
    for (const p of presets.filter((x) => x.standard === "api6aType6b")) {
      const name = `${p.npsInch} ${p.pressureClass}`;
      const d = await design(api6b({ npsInch: p.npsInch, pressureClass: p.pressureClass, meshAuto: false }));
      expect(d.spec.facing, name).toBe("ringTypeJoint");
      expect(d.changed, name).toBe(false);
      // The bore stays within the limit of API 6A.
      expect((p.pipeOdMm - 2e3 * d.spec.hubSmallG0M), name).toBeLessThanOrEqual(p.ring!.maxBoreMm! + 1e-6);
      expect(d.pressurePa / 6894.757293, name).toBeCloseTo(p.pressureClass, 2);
      const calc = workedCalculation(d, await actions.evaluateViii2416(d.input416))!;
      expect(calc.compared, name).toBeGreaterThan(30);
      expect(calc.largestDifference, name).toBeLessThan(1e-6);
    }
  });

  it("have the bolt load of a hand calculation", async () => {
    const d = await design(api6b());
    const { loadsAndMoments: loads } = await actions.evaluateViii2416(d.input416);
    // G is the pitch diameter, b = 12.7 / 8, m = 5.5, y = 124.1 MPa.
    const [G, b, P] = [211.15, 12.7 / 8, 34.473785];
    const H = 0.25 * Math.PI * G * G * P;
    const Hp = 2 * b * Math.PI * G * 5.5 * P;
    expect(loads!.operatingBoltLoadWoN / (H + Hp)).toBeCloseTo(1, 6);
    expect(loads!.seatingBoltLoadWgMinN / (Math.PI * b * G * 124.1)).toBeCloseTo(1, 6);
  });

  it("keep to their rating, material and temperature", async () => {
    const changed = standardChange({ ...initial.catalogForm, temperatureC: 200 }, "api6aType6b");
    expect(changed).toMatchObject({ gasketPresetId: "rtj_soft_iron", materialId: "api_45k", temperatureC: 121 });
    expect(standardChange(api6b(), "asmeB165Ed2020")).toMatchObject({ gasketPresetId: initial.catalogForm.gasketPresetId, materialId: initial.catalogForm.materialId });
    expect(gasketsFor("api6aType6b").every((g) => g.ring)).toBe(true);

    // Nothing is said about higher temperatures or other steels: the rating is unknown there.
    for (const patch of [{ temperatureC: 180 }, { materialId: initial.catalogForm.materialId }]) {
      const d = await design(api6b({ ...patch, pressureAuto: false, pressureMpa: 20 }));
      const rating = buildCodeComparison(d, await actions.evaluateViii2416(d.input416), null).find((g) => g.id === "rating")!;
      expect(rating.rows[0].status, JSON.stringify(patch)).toBe("open");
    }
    const over = await design(api6b({ pressureAuto: false, pressureMpa: 36 }));
    const rows = buildCodeComparison(over, await actions.evaluateViii2416(over.input416), null).find((g) => g.id === "rating")!;
    expect(rows.title).toBe("API 6A type 6B pressure-temperature rating");
    expect(rows.rows[0]).toMatchObject({ status: "fail", basis: expect.stringContaining("5000 psi, API 6A 45K") });
  });

  it("run in 3D from the template, with the ring in the views and the report", async () => {
    const t = templateById("starter-api-7-1/16-5000", [])!;
    expect(t.name).toBe('6" weld neck, API 6B 5000 psi');
    openTemplate(t);
    await refreshFlangeDesign(actions);
    await runCatalogContactSolve(actions);
    const { contactReport: contact, design: d, errorText } = store();
    expect(errorText).toBeNull();
    const step = contact!.step2Operating;
    expect(step.equilibriumResidual).toBeLessThan(1e-6);
    expect(step.zzErrorAudit.globalEnergyErrorPercent).toBeLessThan(6);
    // Bolts, the pressure up to the pitch diameter, and the ring are in balance.
    const end = 0.25 * Math.PI * d!.spec.rtjGroove!.pitchDiameterPM ** 2 * d!.pressurePa;
    expect((step.gasket.totalGasketReactionN / contact!.sectorFraction + end) / step.full360BoltLoadN).toBeCloseTo(1, 2);
    const ring = buildJointParts(d!.spec, d!.gasket, d!.gasketLaw.thicknessM).find((p) => p.id === "__joint_gasket")!.mesh.positions;
    const radii = Array.from({ length: ring.length / 3 }, (_, i) => Math.hypot(ring[3 * i], ring[3 * i + 1]));
    expect([Math.min(...radii) * 2e3, Math.max(...radii) * 2e3].map((v) => Number(v.toFixed(2)))).toEqual([198.45, 223.85]);
    expect(sectionDrawing(d!.spec, d!.gasket)).toContain("P (ring pitch)");
    const { html } = (await buildCatalogReport(actions))!;
    for (const text of ["R46", "Ring groove, pitch diameter", "not from a controlled API copy", "Basic seating width of a ring joint"]) expect(html).toContain(text);
    expect(html).not.toMatch(/NaN|undefined/);
  }, 120_000);
});

describe("ring joints of ASME flanges", () => {
  it("follow from the gasket, and other flanges say that they have none", async () => {
    const form = { ...initial.catalogForm, npsInch: "6", pressureClass: 1500, meshAuto: false };
    const plain = await design(form);
    const ring = await design({ ...form, ...gasketChange(form, "rtj_soft_iron") });
    expect([plain.spec.facing, ring.spec.facing]).toEqual(["raisedFace", "ringTypeJoint"]);
    expect([ring.changed, ring.spec.rtjGroove!.ringNumber]).toEqual([false, "R46"]);
    const slipOn = { ...form, flangeType: "slipOn" as const, pressureClass: 300 };
    const none = await design({ ...slipOn, ...gasketChange(slipOn, "rtj_soft_iron") });
    expect(none.spec.facing).toBe("raisedFace");
    expect(none.notes.join()).toContain("no ring joint face");
  });

  it("start without the example limits of a spiral-wound gasket", () => {
    const f = { ...initial.catalogForm, gasketLimitsConfirmed: true };
    expect(gasketChange(f, "rtj_stainless")).toMatchObject({ gasketSeatingMinMpa: 0, gasketMaxMpa: 0, gasketLimitsConfirmed: false });
    expect(gasketChange({ ...f, ...gasketChange(f, "rtj_stainless") }, f.gasketPresetId)).toMatchObject({ gasketSeatingMinMpa: f.gasketSeatingMinMpa });
    expect(gasketChange({ ...f, gasketPresetId: "rtj_stainless" }, "rtj_soft_iron")).toEqual({ gasketPresetId: "rtj_soft_iron" });
  });
});
