import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi } from "@g3d/flange-analysis";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState, PipingLoads } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison } from "../src/ui/flangeCodeComparison";
import { boltRoomNotes, boltTable, resolveFlangeDesign } from "../src/ui/flangeDesign";
import { slipUse } from "../src/ui/flangeGasketCheck";
import { pressureLimits } from "../src/ui/flangeLimits";
import { currentLoads, refreshLoadCases } from "../src/ui/flangeLoadCases";
import { pipeWallCheck, pipeWallLoads, pipeWallStresses, solverPiping } from "../src/ui/flangePiping";
import { buildCatalogReport, refreshFlangeDesign } from "../src/ui/flangeRunners";
import {
  addTemplateFile, copyTemplate, deleteTemplate, differsFrom, openTemplate, renameTemplate, saveAsTemplate, saveOpenTemplate,
  STARTER_TEMPLATES, templateById, templateFile, undoOpen,
} from "../src/ui/flangeTemplates";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
const NONE: PipingLoads = { axialForceKn: 0, shearXKn: 0, shearYKn: 0, bendingMomentKnm: 0, bendingMomentYKnm: 0, torsionKnm: 0 };
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const design = (patch: Partial<CatalogFormState> = {}) => resolveFlangeDesign(actions, { ...initial.catalogForm, ...patch }, presets);
const group = async (d: Awaited<ReturnType<typeof design>>, id: string) =>
  buildCodeComparison(d, await actions.evaluateViii2416(d.input416), null).find((g) => g.id === id)!;

beforeAll(async () => {
  initSync({ module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")) });
  actions = new FlangeAnalysisClient(new FlangeKernelDirectApi("test")) as unknown as FlangeUiActions;
  presets = await actions.listCatalogFlanges();
});

beforeEach(() => {
  useFlangeStore.setState(initial, true);
  store().setPresets(presets);
});

describe("piping loads", () => {
  it("are turned so that the moment opens the side with the stress lines", () => {
    // The moment pulls on the side at (-4, 3) and the shear points there.
    const inPlane = solverPiping({ ...NONE, bendingMomentKnm: 3, bendingMomentYKnm: 4, shearXKn: -8, shearYKn: 6 });
    expect(inPlane).toMatchObject({ outOfPlaneBendingMzNm: 0, torsionTxNm: 0, shearYN: 0 });
    expect(inPlane.inPlaneBendingMyNm).toBeCloseTo(5000, 6);
    expect(inPlane.shearXN).toBeCloseTo(10_000, 6);
    const across = solverPiping({ ...NONE, bendingMomentKnm: 5, shearXKn: 2 });
    expect(across.shearXN).toBeCloseTo(0, 6);
    expect(Math.abs(across.shearYN!)).toBeCloseTo(2000, 6);
    expect(solverPiping({ ...NONE, shearXKn: 3, shearYKn: 4 })).toMatchObject({ shearXN: 5000, shearYN: 0 });
  });

  it("choose the smallest model that carries them", async () => {
    const sector = async (loads: Partial<PipingLoads>) => (await actions.estimateMeshMemory((await design(loads)).meshCfg)).resolvedSector;
    expect(await sector({ axialForceKn: 10 })).toBe("singleBoltHalfSector");
    expect(await sector({ bendingMomentKnm: 5, bendingMomentYKnm: -7 })).toBe("halfModel180");
    expect(await sector({ shearYKn: 5 })).toBe("halfModel180");
    expect(await sector({ shearYKn: 5, bendingMomentYKnm: 5 })).toBe("fullModel360");
    expect(await sector({ torsionKnm: 1 })).toBe("fullModel360");
    expect((await design({ torsionKnm: 1, sectorMode: "halfModel180" })).notes.join()).toContain("cannot carry torsion");
  });

  it("give 4.16 the resultant moment", async () => {
    const d = await design({ bendingMomentKnm: 30, bendingMomentYKnm: -40, shearXKn: 3, shearYKn: 4, torsionKnm: -6 });
    expect(d.input416.loads.externalBendingMomentNm).toBeCloseTo(50_000, 6);
    expect(d.piping).toEqual({ shearN: 5000, torsionNm: 6000 });
  });

  it("count in the pipe wall and in its largest pressure", async () => {
    // Bore 100, wall 10: area 3455.75 mm², section modulus 87 833 mm³.
    const s = pipeWallStresses(0.1, 0.01, { pressurePa: 5e6, axialN: 20e3, bendingNm: 4e3, shearN: 10e3, torsionNm: 3e3 });
    expect(s.hoop / 1e6).toBeCloseTo(27.5, 6);
    expect(s.along / 1e6).toBeCloseTo((Math.PI * 2500 * 5 + 20e3) / 3455.7519 + 4e6 / 87833.0, 2);
    expect(s.shear / 1e6).toBeCloseTo(3e6 / (2 * 87833.0) + 20e3 / 3455.7519, 2);
    expect(s.highest).toBeCloseTo(Math.sqrt(s.along ** 2 + 4 * s.shear ** 2), 0);

    const d = await design({ npsInch: "4", torsionKnm: 4, bendingMomentKnm: 2 });
    const { pipeWallPa } = await pressureLimits(actions, d, await actions.evaluateViii2416(d.input416));
    const at = pipeWallStresses(d.spec.boreDiameterBM, d.spec.hubSmallG0M, { ...pipeWallLoads(d), pressurePa: pipeWallPa! });
    expect(pipeWallPa).toBeGreaterThan(1e6);
    expect(at.highest / d.flangeMaterial.operating.basicAllowablePa!).toBeCloseTo(1, 6);
    expect((await group(await design({ npsInch: "4", torsionKnm: 30 }), "pipeWall")).rows[1].status).toBe("fail");
  });

  it("have to be held by friction on the gasket", async () => {
    const patch = { npsInch: "8", pressureAuto: false, pressureMpa: 2, relaxationPct: 20, gasketFriction: 0.15, shearXKn: 20, torsionKnm: 4, axialForceKn: 10 };
    const d = await design(patch);
    const { gasketIdM: id, gasketOdM: od } = d.gasket;
    const held = 0.15 * (0.8 * d.totalBoltPreloadN - (Math.PI / 4) * od ** 2 * 2e6 - 10e3);
    expect(slipUse(d)).toBeCloseTo((20e3 + 4e3 / ((id + od) / 4)) / held, 9);
    const row = async (p: Partial<CatalogFormState>) => (await group(await design({ ...patch, ...p }), "gasket")).rows.find((r) => r.label.startsWith("Sliding"));
    expect((await row({ torsionKnm: 900 }))!.status).toBe("open");
    expect((await row({ torsionKnm: 900, gasketLimitsConfirmed: true }))!.status).toBe("fail");
    expect((await row({ gasketLimitsConfirmed: true }))!.status).toBe("pass");
    expect(await row({ torsionKnm: 0, shearXKn: 0 })).toBeUndefined();
  });

  it("of a load case are not lost where 4.16 has no rule for them", async () => {
    store().patchCatalogForm({ npsInch: "8" });
    await refreshFlangeDesign(actions);
    const now = currentLoads(store().catalogForm, store().design);
    store().setLoadCases([
      { id: 1, name: "Now", ...now, pressureMpa: 3 },
      { id: 2, name: "Slips", ...now, pressureMpa: 3, shearXKn: 130 },
      { id: 3, name: "Twists the pipe", ...now, pressureMpa: 3, torsionKnm: 150 },
    ]);
    await refreshLoadCases(actions);
    expect(store().loadCaseChecks.map((c) => c.status)).toEqual(["pass", "open", "fail"]);
    const [, slips, twists] = store().loadCaseChecks;
    expect(slips.slipUse).toBeGreaterThan(1);
    expect(slips.pipeUse).toBeLessThan(1);
    expect(twists.pipeUse).toBeGreaterThan(1);
    const { html } = await buildCatalogReport(actions);
    expect(html).toContain("Mz 150.0 kN·m");
    expect(html).not.toMatch(/NaN|undefined|Infinity|\[object/);
  });
});

describe("mill tolerance", () => {
  it("sets the wall to order", async () => {
    const at = async (millTolerancePct: number) => (await design({ corrosionMm: 2, millTolerancePct })).neededWallM!;
    const none = await at(0);
    expect(await at(12.5)).toBeCloseTo(none / 0.875, 9);
    expect(await at(20)).toBeCloseTo(none / 0.8, 9);
    await expect(design({ millTolerancePct: 100 })).rejects.toThrow("mill tolerance");
  });

  it("can ask for a thicker automatic wall, and fails a typed one that is too thin", async () => {
    const wall = async (patch: Partial<CatalogFormState>) => pipeWallCheck(await design({ npsInch: "8", pressureClass: 900, ...patch }))!;
    const [thin, thick] = [await wall({ millTolerancePct: 0 }), await wall({ millTolerancePct: 40 })];
    expect(thick.wallM).toBeGreaterThan(thin.wallM);
    for (const w of [thin, thick]) expect(w.wallM).toBeGreaterThanOrEqual(w.neededM! - 1e-9);
    const d = await design({ npsInch: "8", pressureClass: 900, pipeWall: "typed", pipeWallMm: thin.neededM! * 1e3 * 1.05 });
    expect((await group(d, "pipeWall")).rows[0].status).toBe("fail");
  });
});

describe("typed bolts", () => {
  it("equal to the standard ones change nothing in the flange", async () => {
    const table = await boltTable(actions);
    for (const p of presets) {
      const choice = { standard: p.standard, flangeType: p.flangeType, npsInch: p.npsInch, pressureClass: p.pressureClass, meshAuto: false };
      const [given, typed] = [await design(choice), await design({ ...choice, boltCountTyped: p.boltCount, boltSizeTyped: p.boltSizeIn })];
      const name = `${p.flangeType} NPS ${p.npsInch} Class ${p.pressureClass}`;
      expect(typed.spec.boltCount, name).toBe(given.spec.boltCount);
      expect(typed.spec.boltNominalDiaM, name).toBeCloseTo(given.spec.boltNominalDiaM, 4);
      expect(typed.spec.singleBoltRootAreaM2, name).toBeCloseTo(given.spec.singleBoltRootAreaM2, 9);
      // The database has a hole 1/4 in. larger than the bolt for this one flange, to be checked against B16.5.
      if (name === "weldNeck NPS 20 Class 400") expect(given.spec.boltHoleDiaM).toBeCloseTo(0.04445, 6);
      else expect(Math.abs(typed.spec.boltHoleDiaM - given.spec.boltHoleDiaM), name).toBeLessThan(0.0011);
      // Standard flanges must not be refused as impossible.
      boltRoomNotes(given.spec, given.boltSizeIn, table);
    }
  }, 60_000);

  it("reach the check and the mesh, and end the standard rating", async () => {
    const d = await design({ npsInch: "8", boltCountTyped: 16, boltSizeTyped: "3/4" });
    expect(d.boltSizeIn).toBe("3/4");
    expect(d.spec).toMatchObject({ boltCount: 16, provenance: { kind: "customModified" } });
    expect(d.spec.boltHoleDiaM * 1e3).toBeCloseTo(22.225, 6);
    const report = await actions.evaluateViii2416(d.input416);
    expect(report.loadsAndMoments!.actualBoltAreaAbM2).toBeCloseTo(16 * d.spec.singleBoltRootAreaM2, 12);
    expect(report.b165PtRatingCheck.status).not.toBe("compliant");
    expect(d.ratedPressurePa).not.toBeNull();
    expect((await pressureLimits(actions, d, report)).ratingPa).toBeNull();
    const mesh = await actions.generateTet10Mesh(d.meshCfg);
    expect(mesh.sectorAngleRad).toBeCloseTo(Math.PI / 16, 9);
    const odd = await design({ npsInch: "8", boltCountTyped: 13, bendingMomentKnm: 5 });
    expect((await actions.generateTet10Mesh(odd.meshCfg)).qualityAudit.invertedTetCount).toBe(0);
  }, 60_000);

  it("are refused where they cannot be made, and noted where a wrench has little room", async () => {
    await expect(design({ boltCountTyped: 3 })).rejects.toThrow("4 to 120");
    await expect(design({ boltCountTyped: 12.5 })).rejects.toThrow("whole number");
    await expect(design({ npsInch: "8", boltCountTyped: 60 })).rejects.toThrow("run into each other");
    await expect(design({ npsInch: "8", boltSizeTyped: "3" })).rejects.toThrow(/cut the/);
    expect((await design({ npsInch: "8", boltCountTyped: 28 })).notes.join()).toContain("room for a wrench");
  });
});

describe("templates", () => {
  let kept: Map<string, string>;
  beforeEach(() => {
    kept = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const mine = () => templateById(store().openTemplateId, store().templates)!;

  it("keep a flange with its loads and cases, and bring it back", () => {
    store().patchCatalogForm({ npsInch: "8", pressureClass: 900, torsionKnm: 4, boltCountTyped: 16, dimensionOverridesMm: { ringThickness: 70, bore: 190 } });
    store().setLoadCases([{ id: 1, name: "Upset", pressureMpa: 12, temperatureC: 90, ...NONE, shearXKn: 3 }]);
    expect(saveAsTemplate("  V-101 inlet ")).toBeNull();
    const saved = store().catalogForm;
    expect(mine().name).toBe("V-101 inlet");
    expect(differsFrom(mine())).toBe(false);

    openTemplate(STARTER_TEMPLATES[0]);
    expect(store().catalogForm).toMatchObject({ npsInch: "4", pressureClass: 300, boltCountTyped: null, dimensionOverridesMm: {} });
    expect(store().loadCases).toEqual([]);
    undoOpen();
    expect(store().catalogForm).toEqual(saved);
    expect(store().loadCases).toHaveLength(1);
    expect(mine().name).toBe("V-101 inlet");

    store().patchCatalogForm({ pressureMpa: 9 });
    expect(differsFrom(mine())).toBe(true);
    expect(saveOpenTemplate(mine())).toBeNull();
    expect(differsFrom(mine())).toBe(false);
    expect(store().templates).toHaveLength(1);
  });

  it("belong to their screen and leave the others alone", () => {
    store().setSubMode("design");
    store().patchDesignForm({ npsInch: null, boreMm: 412 });
    expect(saveAsTemplate("Own bore")).toBeNull();
    store().patchDesignForm({ npsInch: "6" });
    store().setSubMode("catalog");
    store().patchCatalogForm({ npsInch: "10" });
    openTemplate(mine());
    expect(store().subMode).toBe("design");
    expect(store().designForm).toMatchObject({ npsInch: null, boreMm: 412 });
    expect(store().catalogForm.npsInch).toBe("10");
    store().setSubMode("lafea");
    expect(saveAsTemplate("Bench")).toContain("no inputs");
  });

  it("have one name each and can be renamed, copied and deleted", () => {
    saveAsTemplate("A");
    expect(saveAsTemplate(" a")).toContain("already");
    expect(saveAsTemplate(STARTER_TEMPLATES[1].name)).toContain("already");
    expect(saveAsTemplate(" ")).toContain("Type a name");
    copyTemplate(mine());
    copyTemplate(mine());
    expect(store().templates.map((t) => t.name)).toEqual(["A", "Copy of A", "Copy of A (2)"]);
    expect(renameTemplate(mine().id, "Copy of A")).toContain("already");
    expect(renameTemplate(mine().id, "B")).toBeNull();
    expect(mine().name).toBe("B");
    expect(deleteTemplate(mine().id)).toBeNull();
    expect(store().openTemplateId).toBeNull();
    expect(store().templates).toHaveLength(2);
  });

  it("go to a file and back, without broken values", () => {
    store().patchCatalogForm({ npsInch: "6" });
    saveAsTemplate("Six");
    const file = templateFile(store().templates);
    expect(addTemplateFile(file)).toEqual({ added: ["Six (2)"], problem: null });
    const broken = JSON.parse(file);
    broken.templates[0].form.temperatureC = "hot";
    broken.templates[0].form.sized = { label: "x", geometry: {} };
    broken.templates[0].loadCases = [{ id: 1 }, null, { id: 2, name: "Old", pressureMpa: 1, temperatureC: 20, axialForceKn: 5, bendingMomentKnm: 6 }];
    broken.templates.push({ name: "No form" }, null, { id: "x", name: "Odd", mode: "lafea", form: {} });
    expect(addTemplateFile(JSON.stringify(broken)).added).toEqual(["Six (3)"]);
    openTemplate(store().templates.find((t) => t.name === "Six (3)")!);
    expect(store().catalogForm).toMatchObject({ npsInch: "6", temperatureC: initial.catalogForm.temperatureC, sized: null });
    expect(store().loadCases).toEqual([{ id: 2, name: "Old", pressureMpa: 1, temperatureC: 20, ...NONE, axialForceKn: 5, bendingMomentKnm: 6 }]);
    for (const text of ["", "null", "[]", "{}", '{"kind":"g3d-flange-templates","templates":7}']) expect(addTemplateFile(text).problem).toContain("no flange templates");
  });

  it("are read again after a reload and from another tab, and say when the browser is full", async () => {
    saveAsTemplate("Kept");
    vi.resetModules();
    const later = (await import("../src/state/useFlangeStore")).useFlangeStore.getState();
    expect(later.templates.map((t) => t.name)).toEqual(["Kept"]);
    expect(later.openTemplateId).toBe(store().openTemplateId);

    const [key] = [...kept].find(([, v]) => v.includes("Kept") && v.startsWith("["))!;
    kept.set(key, JSON.stringify([...JSON.parse(kept.get(key)!), { ...mine(), id: "other", name: "From another tab" }]));
    saveAsTemplate("Third");
    expect(store().templates.map((t) => t.name)).toEqual(["From another tab", "Kept", "Third"]);

    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => undefined });
    expect(saveAsTemplate("Fourth")).toContain("storage is full");
    expect(store().templates.map((t) => t.name)).toContain("Fourth");
  });

  it("of the app are flanges of the database", async () => {
    for (const t of STARTER_TEMPLATES) {
      openTemplate(t);
      await refreshFlangeDesign(actions);
      expect(store().designError, t.name).toBeNull();
      expect(differsFrom(t), t.name).toBe(false);
    }
  });
});
