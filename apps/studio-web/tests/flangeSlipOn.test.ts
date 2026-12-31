import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison, buildRuleVersusFea } from "../src/ui/flangeCodeComparison";
import { resolveFlangeDesign } from "../src/ui/flangeDesign";
import { pipeWallCheck } from "../src/ui/flangePiping";
import { buildCatalogReport, refreshFlangeDesign, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { openTemplate, templateById } from "../src/ui/flangeTemplatesModel";
import { workedCalculation } from "../src/ui/flangeWorkedCalc";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const design = (patch: Partial<CatalogFormState> = {}) =>
  resolveFlangeDesign(actions, { ...initial.catalogForm, flangeType: "slipOn", npsInch: "10", pressureClass: 150, ...patch }, presets);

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

describe("slip-on flanges", () => {
  it("are in the database in the sizes of B16.5", () => {
    const classes = (nps: string) => presets.filter((p) => p.flangeType === "slipOn" && p.npsInch === nps).map((p) => p.pressureClass);
    expect(classes("2-1/2")).toEqual([150, 300, 400, 600, 900, 1500]);
    expect(classes("24")).toEqual([150, 300, 400, 600, 900]);
    expect(presets.find((p) => p.flangeType === "slipOn" && p.npsInch === "10" && p.pressureClass === 150)).toMatchObject({
      outsideDiameterMm: 405, boltCircleMm: 362, hubBaseMm: 305, flangeThicknessMm: 28.6, lengthThroughHubMm: 48, raisedFaceOdMm: 323.8,
      raisedFaceHeightMm: 2, boltCount: 12, boltSizeIn: "7/8", boltHoleMm: 25.4,
    });
  });

  it("are calculated as loose flanges, and the written calculation agrees with the solver", async () => {
    for (const patch of [{}, { npsInch: "20" }, { npsInch: "6", pressureClass: 600, bendingMomentKnm: 4, axialForceKn: 10 }, { corrosionMm: 1.5 }]) {
      const d = await design(patch);
      expect(d.input416.designClass).toBe("looseWithHub");
      const report = await actions.evaluateViii2416(d.input416);
      const calc = workedCalculation(d, report)!;
      expect(calc.compared).toBeGreaterThan(30);
      expect(calc.largestDifference).toBeLessThan(1e-6);
      expect(calc.given.find((g) => g.symbol === "B")!.value).toBeCloseTo(d.spec.socketBoreDiaM! * 1e3, 9);
      // The pipe in the flange has its own bore.
      expect(calc.pipeWall!.stressMpa).toBeCloseTo(pipeWallCheck(d)!.stressPa / 1e6, 6);
      expect(buildCodeComparison(d, report, null).some((g) => g.id === "pipeWall")).toBe(true);
    }
  });

  it("can have another bore, setback and weld, and refuse ones that do not fit", async () => {
    const d = await design({ dimensionOverridesMm: { flangeBore: 277, pipeEnd: 9, backWeld: 11 } });
    expect(d.changed).toBe(true);
    expect([d.spec.socketBoreDiaM, d.spec.socketAxialGapM, d.spec.socketFilletLegM].map((v) => Math.round(v! * 1e3))).toEqual([277, 9, 11]);
    await expect(design({ dimensionOverridesMm: { flangeBore: 272 } })).rejects.toThrow(/larger than the pipe/);
    await expect(design({ dimensionOverridesMm: { pipeEnd: 0.5 } })).rejects.toThrow(/behind the gasket face/);
  });

  it("say where the standard gasket starts inside the bore", async () => {
    const small = await design({ npsInch: "1/2" });
    expect(small.gasket.gasketIdM).toBeCloseTo(small.spec.socketBoreDiaM!, 9);
    expect(small.notes.join()).toContain("starts inside the bore");
    expect((await design()).notes.join()).not.toContain("starts inside the bore");
  });

  it("run in 3D from the 20 in. template, with both welds in the results and the drawing in the report", async () => {
    const t = templateById("starter-20-150", [])!;
    expect(t.name).toBe('20" slip-on, Class 150');
    openTemplate(t);
    await refreshFlangeDesign(actions);
    await runCatalogContactSolve(actions);
    const { contactReport: contact, design: d, errorText } = store();
    expect(errorText).toBeNull();
    const step = contact!.step2Operating;
    expect(step.zzErrorAudit.globalEnergyErrorPercent).toBeLessThan(6);
    expect(step.equilibriumResidual).toBeLessThan(1e-6);
    const ids = step.part5SclResults.map((s) => s.sclId);
    for (const id of ["SCL_SO_BACK_WELD_THROAT", "SCL_SO_FRONT_WELD_THROAT", "SCL_SO_HUB_AT_RING", "SCL_RING_AT_BORE"]) expect(ids).toContain(id);
    // A loose flange may turn 0.2 degrees.
    const report = await actions.evaluateViii2416(d!.input416);
    expect(buildRuleVersusFea(report, contact!, "operating").find((r) => r.label === "Rotation")!.limit).toBe(0.2);
    const { html } = (await buildCatalogReport(actions))!;
    expect(html).toContain("Weld at the pipe end, throat");
    expect(html).toContain("calculated as a loose flange with a hub");
    expect(html).toContain("Half section of the flange, to scale");
    expect(html).not.toMatch(/NaN|undefined/);
  }, 120_000);
});
