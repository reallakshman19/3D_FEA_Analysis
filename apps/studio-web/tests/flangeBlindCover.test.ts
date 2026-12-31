import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { cleanTemplate, useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison } from "../src/ui/flangeCodeComparison";
import { meshKey, newCoverMm, resolveFlangeDesign } from "../src/ui/flangeDesign";
import { buildJointParts } from "../src/ui/flangeJointView";
import { checkLoadCases } from "../src/ui/flangeLoadCasesModel";
import { buildCatalogReport, refreshFlangeDesign, runAllLoadCases, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { ownCopy } from "../src/ui/flangeSectionModel";
import { workedCalculation } from "../src/ui/flangeWorkedCalc";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const design = (patch: Partial<CatalogFormState> = {}) =>
  resolveFlangeDesign(actions, { ...initial.catalogForm, matingBlind: true, ...patch }, presets);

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

describe("a blind cover on the other side of the gasket", () => {
  it("is only there when it is chosen", async () => {
    const pair = await design({ matingBlind: false, coverThicknessMm: 40 });
    expect(pair.spec.blindCover).toBeNull();
    expect(pair.changed).toBe(false);
    const report = await actions.evaluateViii2416(pair.input416);
    expect([...report.operating!.rules, ...report.seating!.rules].some((r) => r.ruleId.endsWith("COVER"))).toBe(false);
    expect(buildJointParts(pair.spec, pair.gasket, pair.gasketLaw.thicknessM).map((p) => p.id)).toContain("__joint_mating");
  });

  it("starts as the standard blind flange, which can be thicker than the flange", async () => {
    const entry = presets.find((p) => p.standard === "asmeB1647SeriesAEd2020" && p.flangeType === "weldNeck" && p.pressureClass === 600 && p.npsInch === "36")!;
    expect(entry.blindThicknessMm).toBeGreaterThan(entry.flangeThicknessMm);
    const d = await design({ standard: entry.standard, npsInch: "36", pressureClass: 600, corrosionMm: 3 });
    expect(newCoverMm(d)).toBeCloseTo(entry.blindThicknessMm, 6);
    expect(d.spec.blindCover!.thicknessM * 1e3).toBeCloseTo(entry.blindThicknessMm - 3, 9);
    expect(d.spec.blindCover!.gapM).toBe(d.gasketLaw.thicknessM);
    expect(d.changed).toBe(false);
    // A typed thickness is no longer the standard cover, so its rating does not hold.
    const typed = await design({ coverThicknessMm: 60 });
    expect(typed.changed).toBe(true);
    expect(newCoverMm(typed)).toBe(60);
    expect(meshKey(typed)).not.toBe(meshKey(await design()));
  });

  it("uses the gap of a ring joint, not the ring", async () => {
    const d = await design({ npsInch: "8", pressureClass: 900, gasketPresetId: "rtj_soft_iron" });
    expect(d.spec.facing).toBe("ringTypeJoint");
    expect(d.spec.blindCover!.gapM).toBe(d.spec.rtjGroove!.flangeGapM);
  });

  it("takes no loads from the piping, and says so", async () => {
    const d = await design({ bendingMomentKnm: 20, axialForceKn: 5, torsionKnm: 1, sectorMode: "fullModel360" });
    expect(d.input416.loads).toMatchObject({ externalAxialForceN: 0, externalBendingMomentNm: 0 });
    expect(d.meshCfg).toMatchObject({ sectorMode: "singleBoltHalfSector", loadHint: { axialForceN: 0, inPlaneBendingMyNm: 0, torsionTxNm: 0 } });
    expect(d.notes.join(" ")).toContain("a blind cover holds no pipe");
    expect((await design()).notes).toEqual([]);
    store().patchCatalogForm({ matingBlind: true });
    const [check] = await checkLoadCases(actions, [{ id: 1, name: "Upset", pressureMpa: 4, temperatureC: 100, axialForceKn: 0, shearXKn: 9, shearYKn: 0, bendingMomentKnm: 30, bendingMomentYKnm: 0, torsionKnm: 0 }]);
    expect(check.loads).toMatchObject({ pressureMpa: 4, shearXKn: 0, bendingMomentKnm: 0 });
    expect(check.slipUse).toBeNull();
  });

  it("refuses a thickness that cannot be, and helps a drawn flange to one", async () => {
    await expect(design({ coverThicknessMm: 4, corrosionMm: 2 })).rejects.toThrow("at least 3 mm");
    await expect(design({ coverThicknessMm: 900 })).rejects.toThrow("thinner than its diameter");
    const own = await design({ ...ownCopy(await design({ corrosionMm: 1 })) });
    expect(newCoverMm(own)).toBe(newCoverMm(await design()));
    const ring = await design({ ...ownCopy(await design()), coverThicknessMm: null });
    expect(ring.spec.blindCover!.thicknessM).toBeCloseTo(ring.spec.ringThicknessTM, 12);
    expect(ring.notes.join(" ")).toContain("no standard cover");
  });

  it("has its thickness checked to the code, with the calculation written out", async () => {
    for (const patch of [{}, { flangeType: "slipOn", pressureClass: 150 }, { npsInch: "8", pressureClass: 900, gasketPresetId: "rtj_soft_iron" }, { corrosionMm: 2 }] as Partial<CatalogFormState>[]) {
      const d = await design(patch);
      const report = await actions.evaluateViii2416(d.input416);
      const calc = workedCalculation(d, report)!;
      expect(calc.largestDifference).toBeLessThan(1e-6);
      const steps = calc.sections.find((s) => s.title === "Blind cover")!.steps;
      const groups = buildCodeComparison(d, report, null);
      for (const [id, i] of [["operating", 0], ["seating", 1]] as const) {
        const row = groups.find((g) => g.id === id)!.rows.find((r) => r.label.startsWith("Blind cover"))!;
        expect(row).toMatchObject({ unit: "mm", limitKind: "max" });
        expect(row.calculated).toBeCloseTo(steps[i].value, 6);
        expect(row.limit).toBeCloseTo(d.spec.blindCover!.thicknessM * 1e3, 9);
      }
      expect(calc.tightening!.checks.at(-1)!.label).toBe("Blind cover ≤ Sy");
    }
    const thin = await design({ coverThicknessMm: 30 });
    const failed = await actions.evaluateViii2416(thin.input416);
    expect(failed.overallVerdict.status).toBe("fail");
    // The bolts are as before, so there is nothing to say about the room round them.
    expect(thin.notes).toEqual([]);
    const ratingNote = (x: typeof thin) => buildCodeComparison(x, failed, null).find((g) => g.id === "rating")!.note;
    expect(ratingNote(thin)).toContain("rating of the flange only");
    expect(ratingNote(await design({ coverThicknessMm: 60 }))).toBeUndefined();
  });

  it("is drawn as a solid plate with bolt holes, as thick as it is", async () => {
    const d = await design({ coverThicknessMm: 70 });
    const parts = buildJointParts(d.spec, d.gasket, d.gasketLaw.thicknessM);
    const mating = parts.find((p) => p.id === "__joint_mating")!.mesh.positions;
    let [low, high, nearest] = [Infinity, -Infinity, Infinity];
    for (let i = 0; i < mating.length; i += 3) {
      low = Math.min(low, mating[i + 2]);
      high = Math.max(high, mating[i + 2]);
      nearest = Math.min(nearest, Math.hypot(mating[i], mating[i + 1]));
    }
    expect(nearest).toBeLessThan(1e-9);
    expect(high).toBeCloseTo(-d.gasketLaw.thicknessM, 6);
    expect(low).toBeCloseTo(-d.gasketLaw.thicknessM - d.spec.raisedFaceHeightM - 0.07, 6);
    const bolts = parts.find((p) => p.id === "__joint_bolts")!.mesh.positions;
    let end = 0;
    for (let i = 2; i < bolts.length; i += 3) end = Math.min(end, bolts[i]);
    expect(end).toBeCloseTo(low - 1.3 * d.spec.boltNominalDiaM, 6);
  });

  it("is kept in a template, and older templates have none", () => {
    const form = { ...initial.catalogForm, matingBlind: true, coverThicknessMm: 55 };
    expect(cleanTemplate({ id: "a", name: "a", mode: "catalog", form, loadCases: [] }).form).toMatchObject({ matingBlind: true, coverThicknessMm: 55 });
    const { matingBlind: _m, coverThicknessMm: _c, ...old } = initial.catalogForm;
    expect(cleanTemplate({ id: "a", name: "a", mode: "catalog", form: old as CatalogFormState, loadCases: [] }).form).toMatchObject({ matingBlind: false, coverThicknessMm: null });
  });

  it("is solved with the flange, and its results are in the checks, the view and the report", async () => {
    store().patchCatalogForm({ matingBlind: true });
    await refreshFlangeDesign(actions);
    const { design: d, viii2Report, memoryEstimate } = store();
    await runCatalogContactSolve(actions);
    const s = store();
    expect(s.errorText).toBeNull();
    const contact = s.contactReport!;
    // The size shown before the run counts the cover too.
    expect(contact.dofCount / memoryEstimate!.estimatedDofCount).toBeGreaterThan(0.9);
    expect(contact.dofCount / memoryEstimate!.estimatedDofCount).toBeLessThan(1.1);
    const op = contact.step2Operating;
    expect(op.converged).toBe(true);
    expect(op.blindCover!.maxVonMisesPa).toBeGreaterThan(5e7);
    expect(op.blindCover!.centerDeflectionM).toBeGreaterThan(contact.step1BoltSeating.blindCover!.centerDeflectionM);
    const view = s.viewports.catalog!;
    expect(view.result.maxVonMisesPa).toBe(Math.max(op.maxVonMisesPa, op.blindCover!.maxVonMisesPa));
    expect(view.mesh.nodeCoordsF64.length / 3).toBeGreaterThan(s.mesh!.blindCover!.firstNode);

    const fea = buildCodeComparison(d!, viii2Report!, contact).find((g) => g.id === "feaOperating")!.rows;
    const allowable = d!.flangeMaterial.operating.basicAllowablePa! / 1e6;
    const row = (label: string) => fea.find((r) => r.label === label)!;
    expect(row("Cover at its middle: membrane").limit).toBeCloseTo(allowable, 9);
    expect(row("Cover at its middle: membrane + bending").limit).toBeCloseTo(1.5 * allowable, 9);
    expect(row("Cover between gasket and bolts: membrane + bending").calculated).toBeGreaterThan(0);

    const { fileName, html } = await buildCatalogReport(actions);
    expect(fileName).toBe("flange_nps12_cl300_blind_cover_report.html");
    for (const text of ["closed by a blind cover 49.3 mm thick", "standard blind flange in the flange database", "Highest von Mises stress, blind cover", "second body of the same material"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("The mating flange is taken as identical");
    expect(html.match(/Von Mises stress on the symmetry plane/g)!.length).toBeGreaterThan(1);
  }, 60_000);

  it("runs in the load cases", async () => {
    store().patchCatalogForm({ matingBlind: true, npsInch: "4", meshAuto: false, meshBoltHoles: false, localRefinement: false });
    const none = { axialForceKn: 0, shearXKn: 0, shearYKn: 0, bendingMomentKnm: 0, bendingMomentYKnm: 0, torsionKnm: 0 };
    store().setLoadCases([{ id: 1, name: "Test", pressureMpa: 3, temperatureC: 50, ...none, bendingMomentKnm: 5 }]);
    await runAllLoadCases(actions);
    expect(store().errorText).toBeNull();
    expect(Object.values(store().loadCase3d)).toHaveLength(1);
  }, 60_000);
});
