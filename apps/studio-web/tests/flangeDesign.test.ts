import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import {
  FlangeAnalysisClient,
  FlangeKernelDirectApi,
  flangeMeshOnlyArtifacts,
  flangeMeshToViewportArtifacts,
  specialAssemblyToViewportArtifacts,
} from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import {
  buildCodeComparison,
  buildRuleVersusFea,
  comparisonToCsv,
  meshQualityRows,
} from "../src/ui/flangeCodeComparison";
import { nearestCatalogChoice, requiredPipeWallM, resolveFlangeDesign, solveKey } from "../src/ui/flangeDesign";
import { boltMaterialAt, flangeMaterialAt } from "../src/ui/flangeMaterialDb";
import { refreshFlangeDesign, runCatalogContactSolve, runCatalogMesh } from "../src/ui/flangeRunners";
import { fillSpecialFromDatabase, runSpecialAssemblySolve } from "../src/ui/flangeSpecialRunners";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const design = (patch: Partial<CatalogFormState> = {}) =>
  resolveFlangeDesign(actions, { ...initial.catalogForm, ...patch }, presets);

beforeAll(async () => {
  initSync({
    module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")),
  });
  const client = new FlangeAnalysisClient(new FlangeKernelDirectApi("test"));
  actions = Object.assign(client, {
    buildMeshOnlyArtifacts: flangeMeshOnlyArtifacts,
    buildViewportArtifacts: flangeMeshToViewportArtifacts,
    buildSpecialViewportArtifacts: specialAssemblyToViewportArtifacts,
  });
  presets = await actions.listCatalogFlanges();
});

beforeEach(() => {
  useFlangeStore.setState(initial, true);
  store().setPresets(presets);
});

describe("flange database", () => {
  it("covers B16.5 and B16.47 Series A without duplicates", () => {
    const keys = presets.map((p) => [p.standard, p.flangeType, p.npsInch, p.pressureClass].join("|"));
    expect(new Set(keys).size).toBe(243);
    const weldNeck = presets.filter((p) => p.flangeType === "weldNeck");
    expect(new Set(weldNeck.map((p) => p.pressureClass))).toEqual(new Set([150, 300, 400, 600, 900, 1500, 2500]));
    expect(new Set(weldNeck.map((p) => p.npsInch)).size).toBe(37);
  });

  it("keeps the size and class that the new choice still has", () => {
    const want = { standard: "asmeB165Ed2020", flangeType: "weldNeck", npsInch: "8", pressureClass: 600 } as const;
    expect(nearestCatalogChoice(presets, want)).toEqual(want);
    expect(nearestCatalogChoice(presets, { ...want, npsInch: "24", pressureClass: 2500 })).toMatchObject({ npsInch: "24" });
    const large = nearestCatalogChoice(presets, { ...want, standard: "asmeB1647SeriesAEd2020" });
    expect(large).toMatchObject({ standard: "asmeB1647SeriesAEd2020", flangeType: "weldNeck", pressureClass: 600 });
  });
});

describe("filling in a flange", () => {
  it("takes every input of the default flange from the database", async () => {
    const d = await design();
    expect(d.notes).toEqual([]);
    expect(d.pipeWallLabel).toBe("STD");
    expect(d.pressurePa / 1e6).toBeCloseTo(4.38, 6);
    expect(d.spec.provenance.kind).toBe("standardCatalog");
    expect([d.gasket.gasketIdM, d.gasket.gasketOdM].map((m) => m * 1e3)).toEqual([
      expect.closeTo(d.entry.gasketIdMm, 6), expect.closeTo(d.entry.gasketOdMm, 6),
    ]);
    expect(d.targetBoltStressPa / 1e6).toBeCloseTo(362, 0);
  });

  it("rates stainless flanges in their own material group", async () => {
    const d = await design({ materialId: "sa182_f316l" });
    expect(d.pressurePa / 1e6).toBeCloseTo(2.92, 6);
    const report = await actions.evaluateViii2416({ ...d.input416, loads: { ...d.input416.loads, designPressurePa: 4e6 } });
    expect(report.b165PtRatingCheck.status).toBe("exceedsClassRating");
  });

  it("bores a large flange to the wall its pressure needs and still treats it as standard", async () => {
    const d = await design({ standard: "asmeB1647SeriesAEd2020", npsInch: "36", pressureClass: 300 });
    const wall = d.spec.hubSmallG0M;
    const need = requiredPipeWallM(d.pressurePa, d.spec.pipeOdM, d.flangeMaterial.operating.basicAllowablePa!, 0);
    expect(wall).toBeGreaterThanOrEqual(need);
    expect(wall - need).toBeLessThan(0.0011);
    const report = await actions.evaluateViii2416(d.input416);
    expect(report.b165PtRatingCheck.status).toBe("compliant");
  });

  it("marks typed dimensions as changed and withholds the standard rating", async () => {
    const d = await design({ dimensionOverridesMm: { ringThickness: 40 } });
    expect(d.spec.ringThicknessTM).toBeCloseTo(0.04, 9);
    const report = await actions.evaluateViii2416(d.input416);
    const [rating] = buildCodeComparison(d, report, null);
    expect(rating.rows[0].status).toBe("open");
    expect(rating.note).toContain("ringThicknessT");
  });

  it("leaves the check open where the tables have no value", async () => {
    const d = await design({ temperatureC: 500 });
    expect(d.notes.join(" ")).toContain("no allowable stress");
    const report = await actions.evaluateViii2416(d.input416);
    expect(report.overallVerdict.status).toBe("indeterminate");
    expect(boltMaterialAt("sa320_l7", 0.0762, 20).yieldPa).toBeNull();
  });
});

describe("materials", () => {
  it("interpolates allowables with temperature", () => {
    const s = (id: string, t: number) => flangeMaterialAt(id, t).operating.basicAllowablePa! / 6.894757e6;
    expect(s("sa105", 200)).toBeCloseTo(20, 6);
    expect(s("sa182_f316l", (350 - 32) / 1.8)).toBeCloseTo((12.7 + 11.7) / 2, 6);
    expect(flangeMaterialAt("sa105", 430).operating.basicAllowablePa).toBeNull();
    expect(boltMaterialAt("sa193_b7", 0.0635, 200).operating.basicAllowablePa! / 6.894757e6).toBeCloseTo(25, 6);
    expect(boltMaterialAt("sa193_b7", 0.0889, 200).operating.basicAllowablePa! / 6.894757e6).toBeCloseTo(23, 6);
  });
});

describe("mesh, analysis and code comparison", () => {
  it("puts the gasket of every database flange where the database says", async () => {
    for (const p of presets) {
      const { standard, flangeType, npsInch, pressureClass } = p;
      const d = await design({ standard, flangeType, npsInch, pressureClass });
      const mesh = await actions.generateTet10Mesh(d.meshCfg);
      const band = mesh.namedRegions.find((r) => r.name === "gasket_contact_band")!;
      const radii = band.nodeIndices.map((n) => Math.hypot(mesh.nodeCoordsF64[n * 3], mesh.nodeCoordsF64[n * 3 + 1]));
      const area = Math.max(...radii) ** 2 - Math.min(...radii) ** 2;
      const wanted = (d.gasket.gasketOdM ** 2 - d.gasket.gasketIdM ** 2) / 4;
      expect(Math.abs(area / wanted - 1), `${flangeType} NPS ${npsInch} Class ${pressureClass}`).toBeLessThan(0.07);
      expect(mesh.qualityAudit.invertedTetCount).toBe(0);
    }
  });

  it("meshes, solves and compares with the code limits, and notices changed inputs", async () => {
    await refreshFlangeDesign(actions);
    await runCatalogMesh(actions);
    expect(store().errorText).toBeNull();
    expect(store().viewports.catalog?.meshOnly).toBe(true);
    const quality = store().viewports.catalog!.mesh.elementQuality;
    expect(Math.min(...quality)).toBeCloseTo(store().mesh!.qualityAudit.minScaledJacobian, 5);
    expect(meshQualityRows(store().mesh!).every((r) => r.ok)).toBe(true);

    const mesh = store().mesh;
    await runCatalogContactSolve(actions);
    expect(store().errorText).toBeNull();
    expect(store().mesh).toBe(mesh);
    expect(store().viewports.catalog?.meshOnly).toBeUndefined();

    const { design: d, viii2Report: report, contactReport: contact } = store();
    expect(store().solveKey).toBe(solveKey(d!));
    const groups = buildCodeComparison(d!, report!, contact);
    expect(groups.map((g) => g.id)).toEqual(["rating", "operating", "seating", "feaOperating", "feaSeating"]);
    const ruleRows = groups.filter((g) => g.id === "operating" || g.id === "seating").flatMap((g) => g.rows);
    expect(ruleRows).toHaveLength(13);
    expect(ruleRows.every((r) => r.status === "pass")).toBe(report!.overallVerdict.status === "pass");
    const worst = Math.max(...ruleRows.map((r) => r.utilization!));
    expect(worst).toBeCloseTo("utilization_ratio" in report!.overallVerdict ? report!.overallVerdict.utilization_ratio : NaN, 9);
    for (const r of groups.flatMap((g) => g.rows)) {
      const used = r.limitKind === "max" ? Math.abs(r.calculated!) / r.limit! : r.limit! / Math.abs(r.calculated!);
      expect(r.utilization, r.label).toBeCloseTo(used, 6);
      expect(r.status, r.label).toBe(used <= 1 ? "pass" : "fail");
    }
    expect(comparisonToCsv(groups).trim().split("\n")).toHaveLength(1 + groups.flatMap((g) => g.rows).length);

    store().patchCatalogForm({ boltPreloadPctSy: 40 });
    await refreshFlangeDesign(actions);
    expect(store().solveKey).not.toBe(solveKey(store().design!));
  });

  it("counts a bending moment in the rating and in the 3D model", async () => {
    const run = async (patch: Partial<CatalogFormState>) => {
      store().patchCatalogForm({ npsInch: "4", ...patch });
      await refreshFlangeDesign(actions);
      await runCatalogContactSolve(actions);
      return store();
    };
    const highest = (s: ReturnType<typeof store>) =>
      s.contactReport!.step2Operating.part5SclResults.find((r) => r.sclId === "SCL_WN_HUB_SMALL_END")!.membraneVonMisesPa;

    const plain = highest(await run({}));
    expect(store().mesh!.resolvedSector).toBe("singleBoltHalfSector");
    expect(buildCodeComparison(store().design!, store().viii2Report!, null)[0].rows).toHaveLength(1);

    const bent = await run({ bendingMomentKnm: -5 });
    expect(bent.errorText).toBeNull();
    expect(bent.mesh!.resolvedSector).toBe("halfModel180");
    expect(highest(bent)).toBeGreaterThan(1.3 * plain);
    const [rating] = buildCodeComparison(bent.design!, bent.viii2Report!, null);
    const g = bent.viii2Report!.loadsAndMoments!.gasketReactionDiaGM;
    expect(rating.rows[1].calculated).toBeCloseTo((bent.design!.pressurePa + (16 * 5e3) / (Math.PI * g ** 3)) / 1e6, 9);
    expect(rating.rows.map((r) => r.status)).toEqual(["pass", "fail"]);

    expect((await run({ sectorMode: "singleBoltHalfSector" })).errorText).toContain("cannot carry a bending moment");
  });

  it("agrees with the 4.16 formulas when the 3D model carries the same bolt load", async () => {
    await refreshFlangeDesign(actions);
    const seatingN = store().viii2Report!.loadsAndMoments!.designSeatingBoltLoadWgsN;
    const spec = store().design!.spec;
    const yieldPa = store().design!.boltMaterial.yieldPa!;
    store().patchCatalogForm({
      boltPreloadPctSy: (100 * seatingN) / (spec.boltCount * spec.singleBoltRootAreaM2 * yieldPa),
      density: "standard",
    });
    await refreshFlangeDesign(actions);
    await runCatalogContactSolve(actions);
    const rows = buildRuleVersusFea(store().viii2Report!, store().contactReport!, "seating");
    expect(rows.map((r) => r.label)).toEqual(["Total bolt load", "SH", "SR", "ST", "Rotation"]);
    const ratio = Object.fromEntries(rows.map((r) => [r.label, r.fea / r.rule]));
    expect(ratio["Total bolt load"]).toBeCloseTo(1, 3);
    for (const label of ["SH", "ST", "Rotation"]) {
      expect(ratio[label], label).toBeGreaterThan(0.6);
      expect(ratio[label], label).toBeLessThan(1.4);
    }
  });
});

describe("special flanges from the database", () => {
  it.each(["flatFaceMmc", "blind", "reverse"] as const)("fills and solves %s", async (kind) => {
    store().patchSpecialForm({ kind });
    await fillSpecialFromDatabase(actions, presets.find((p) => p.npsInch === "6" && p.pressureClass === 300)!);
    expect(store().specialForm).toMatchObject({ sourceFlange: "NPS 6 Class 300", boltCount: 12, boltSizeIn: "3/4" });
    await runSpecialAssemblySolve(actions);
    expect(store().errorText).toBeNull();
    expect(store().specialReport!.step2Operating.converged).toBe(true);
    // A pair with unbalanced pressure loads slides away as a rigid body.
    expect(store().viewports.special!.result.maxDisplacementM).toBeLessThan(3e-3);
  });
});
