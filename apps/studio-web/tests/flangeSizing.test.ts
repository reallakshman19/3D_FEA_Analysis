import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { DesignFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison } from "../src/ui/flangeCodeComparison";
import { refreshFlangeDesign, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { gasketForPipe, openSizedFlange, openStandardFlange, refreshSizing, sizeFlange } from "../src/ui/flangeSizing";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const size = (patch: Partial<DesignFormState> = {}) => sizeFlange(actions, { ...initial.designForm, ...patch }, presets);

beforeAll(async () => {
  initSync({
    module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")),
  });
  actions = Object.assign(new FlangeAnalysisClient(new FlangeKernelDirectApi("test")), {
    buildMeshOnlyArtifacts: flangeMeshOnlyArtifacts,
    buildViewportArtifacts: flangeMeshToViewportArtifacts,
  }) as unknown as FlangeUiActions;
  presets = await actions.listCatalogFlanges();
});

beforeEach(() => {
  useFlangeStore.setState(initial, true);
  store().setPresets(presets);
});

describe("designing a flange", () => {
  it("finds flanges within the limits and the standard flange that also does", async () => {
    const { result, standard, pipeOdM, pipeWallM } = await size();
    expect(pipeOdM * 1e3).toBeCloseTo(323.8, 1);
    expect(pipeWallM * 1e3).toBeCloseTo(9.53, 1);
    expect(result.candidates).toHaveLength(8);
    for (const c of result.candidates) {
      expect(c.utilization).toBeLessThanOrEqual(0.9);
      expect(c.geometry.boltNominalDiaM).toBeGreaterThanOrEqual(0.019);
    }
    expect(standard).toMatchObject({ entry: { npsInch: "12", pressureClass: 300 } });
    expect(result.candidates[0].weightKg).toBeLessThan(standard!.weightKg);
  });

  it("keeps the chosen limits on bolts and outside diameter", async () => {
    const { result } = await size({ minBoltSizeIn: "1-1/8", maxOutsideMm: 520 });
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const c of result.candidates) {
      expect(c.geometry.boltNominalDiaM).toBeGreaterThanOrEqual(0.0285);
      expect(c.geometry.outsideDiameterAM).toBeLessThanOrEqual(0.52 + 1e-9);
    }
    expect((await size({ maxOutsideMm: 380 })).result.candidates).toEqual([]);
  });

  it("makes the flange strong enough for the tightening of its bolts", async () => {
    const best = (await size()).result.candidates[0];
    const without = (await size({ tighteningPctSy: 0 })).result.candidates[0];
    expect(best.governingRuleId).toMatch(/^BOLT_UP_/);
    expect(without.governingRuleId).toMatch(/^VIII2_/);
    expect(best.weightKg).toBeGreaterThan(without.weightKg);
  });

  it("asks for a higher class when a bending moment is added", async () => {
    const plain = await size();
    const bent = await size({ bendingMomentKnm: 100 });
    expect(bent.result.candidates[0].weightKg).toBeGreaterThan(plain.result.candidates[0].weightKg);
    expect(bent.standard!.entry.pressureClass).toBeGreaterThan(300);
    expect(bent.result.pipeWallUtilization).toBeGreaterThan(1);
  });

  it("accepts a standard flange within its rating, without the 4.16 check", async () => {
    // Class 300 is rated for this, but on the thin wall of a low pressure its hub fails 4.16.
    const { standard } = await size({ npsInch: "24", pressureMpa: 1.4 });
    expect(standard).toMatchObject({ entry: { pressureClass: 300 }, withinRating: true });
    expect((await size({ bendingMomentKnm: 60 })).standard).toMatchObject({ entry: { pressureClass: 300 }, withinRating: false });
  });

  it("sizes a pipe that is not in the database, with corrosion taken off the check only", async () => {
    const out = await size({ npsInch: null, boreMm: 500, corrosionMm: 3 });
    expect(out.standard).toBeNull();
    expect(out.pipeOdM * 1e3).toBeCloseTo(500 + 2e3 * out.pipeWallM, 6);
    const g = out.result.candidates[0].geometry;
    expect(g.boreDiameterBM * 1e3).toBeCloseTo(506, 6);
    expect((g.hubSmallG0M - out.pipeWallM) * 1e3).toBeCloseTo(-3, 6);
    expect(gasketForPipe(323.8).idMm).toBe(337);
    expect(out.gasketIdMm).toBeGreaterThan(506);
  });

  it("explains inputs it cannot use", async () => {
    await expect(size({ npsInch: null, boreMm: 0 })).rejects.toThrow("bore");
    await expect(size({ temperatureC: 900 })).rejects.toThrow("no allowable stress");
    await expect(size({ gasketAuto: false, gasketIdMm: 100, gasketOdMm: 120 })).rejects.toThrow("gasket");
    store().patchDesignForm({ temperatureC: 900 });
    await refreshSizing(actions);
    expect(store().sizing).toBeNull();
    expect(store().sizingError).toContain("no allowable stress");
  });
});

describe("taking a designed flange further", () => {
  it("checks and analyses it like a database flange, with the same result", async () => {
    store().patchDesignForm({ bendingMomentKnm: 20, corrosionMm: 1 });
    await refreshSizing(actions);
    const sizing = store().sizing!;
    const best = sizing.result.candidates[0];
    openSizedFlange(sizing, best);
    expect(store().subMode).toBe("catalog");
    await refreshFlangeDesign(actions);
    expect(store().designError).toBeNull();
    const design = store().design!;
    const report = store().viii2Report!;
    expect(design.spec).toEqual(best.geometry);
    expect(design.entry).toBeNull();
    expect(design.boltSizeIn).toBe(best.boltSizeIn);
    expect(report.overallVerdict.status).toBe("pass");
    const groups = buildCodeComparison(design, report, null);
    expect(groups.map((g) => g.id)).toEqual(["operating", "seating", "pipeWall", "gasket"]);
    expect(Math.max(...groups.filter((g) => g.id !== "gasket").flatMap((g) => g.rows.map((r) => r.utilization ?? 9)))).toBeLessThanOrEqual(best.utilization + 1e-9);
    expect(store().catalogForm.boltPreloadPctSy).toBe(50);

    // A typed dimension changes the designed flange too.
    store().patchCatalogForm({ dimensionOverridesMm: { ringThickness: 20 } });
    await refreshFlangeDesign(actions);
    expect(store().design!.spec.ringThicknessTM).toBeCloseTo(0.02, 9);
    expect(store().viii2Report!.overallVerdict.status).toBe("fail");
  });

  it("runs the 3D analysis on it", async () => {
    await refreshSizing(actions);
    openSizedFlange(store().sizing!, store().sizing!.result.candidates[0]);
    await runCatalogContactSolve(actions);
    expect(store().errorText).toBeNull();
    const { step1BoltSeating, step2Operating } = store().contactReport!;
    expect(step2Operating.converged).toBe(true);
    // Formula and 3D model agree roughly on the rotation at the tightening load. The 3D gasket load has a longer arm.
    await refreshFlangeDesign(actions);
    const { seating, loadsAndMoments } = store().viii2Report!;
    const formulaDeg = (0.3 * seating!.rigidityIndexJ * store().design!.totalBoltPreloadN) / loadsAndMoments!.designSeatingBoltLoadWgsN;
    expect(formulaDeg).toBeLessThan(0.3);
    const ratio = step1BoltSeating.flangeRotationDeg / formulaDeg;
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(1.35);
  });

  it("opens the standard flange with the same loads", async () => {
    store().patchDesignForm({ bendingMomentKnm: 100 });
    await refreshSizing(actions);
    openStandardFlange(store().sizing!, store().sizing!.standard!);
    await refreshFlangeDesign(actions);
    const design = store().design!;
    expect(design.entry!.pressureClass).toBe(store().sizing!.standard!.entry.pressureClass);
    expect(design.input416.loads.externalBendingMomentNm).toBe(100e3);
    expect(design.spec.hubSmallG0M).toBeCloseTo(store().sizing!.pipeWallM, 6);
    expect(store().viii2Report!.overallVerdict.status).toBe("pass");
  });
});
