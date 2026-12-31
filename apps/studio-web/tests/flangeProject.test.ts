import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flangeProfile, type CatalogPresetEntry, type FlangeUiActions, type MeshBufferPayload } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { buildCodeComparison } from "../src/ui/flangeCodeComparison";
import { flangeDataSheet } from "../src/ui/flangeDataSheet";
import { resolveFlangeDesign } from "../src/ui/flangeDesign";
import { buildJointParts } from "../src/ui/flangeJointView";
import { ruleUse } from "../src/ui/flangeLimits";
import { currentLoads, refreshLoadCases } from "../src/ui/flangeLoadCasesModel";
import { refreshFlangeDesign, runAllLoadCases, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { fromShown, show, toShown } from "../src/ui/flangeUnits";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

const design = (patch: Partial<CatalogFormState> = {}) => resolveFlangeDesign(actions, { ...initial.catalogForm, ...patch }, presets);

beforeAll(async () => {
  initSync({ module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")) });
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

describe("automatic mesh", () => {
  it("has the bolt holes on every database flange and fits the solver", async () => {
    for (const { standard, flangeType, npsInch, pressureClass } of presets) {
      const { meshCfg } = await design({ standard, flangeType, npsInch, pressureClass });
      const est = await actions.estimateMeshMemory(meshCfg);
      const name = `${flangeType} NPS ${npsInch} Class ${pressureClass}`;
      expect(meshCfg.meshBoltHoles, name).toBe(true);
      expect(est.fitsDirectSolver, name).toBe(true);
      expect(est.estimatedDofCount, name).toBeLessThanOrEqual(100_000);
    }
  }, 60_000);

  it.each([["2", 300], ["8", 300], ["24", 600]])("keeps the mesh error of NPS %s Class %s near 5 %%", async (npsInch, pressureClass) => {
    store().patchCatalogForm({ npsInch, pressureClass });
    await runCatalogContactSolve(actions);
    expect(store().errorText).toBeNull();
    for (const s of [store().contactReport!.step1BoltSeating, store().contactReport!.step2Operating]) {
      expect(s.zzErrorAudit.globalEnergyErrorPercent).toBeLessThan(6);
    }
  }, 120_000);
});

describe("units", () => {
  it("convert both ways and show the usual US units", () => {
    expect(show(5, "MPa", "us")).toBe("725 psi");
    expect(show(100, "°C", "us")).toBe("212 °F");
    expect(show(25.4, "mm", "us")).toBe("1.000 in.");
    expect(show(5, "MPa", "metric", 2)).toBe("5.00 MPa");
    expect(show(null, "MPa", "us")).toBe("—");
    for (const unit of ["mm", "mm²", "MPa", "kN", "kN·m", "N·m", "°C", "kg"]) expect(fromShown(toShown(12.5, unit, "us"), unit, "us")).toBeCloseTo(12.5, 9);
  });
});

describe("saved inputs", () => {
  it("come back after a reload, without broken values", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k),
    });
    try {
      vi.resetModules();
      const first = (await import("../src/state/useFlangeStore")).useFlangeStore;
      first.getState().patchCatalogForm({ npsInch: "6", dimensionOverridesMm: { ringThickness: 40 } });
      first.getState().patchDesignForm({ npsInch: null });
      first.getState().setUnits("us");
      first.getState().setLoadCases([{ id: 1, name: "Upset", pressureMpa: 2, temperatureC: 90, axialForceKn: 0, bendingMomentKnm: 0, shearXKn: 0, shearYKn: 0, bendingMomentYKnm: 0, torsionKnm: 0 }]);
      const [key, text] = [...kept][0];

      vi.resetModules();
      const second = (await import("../src/state/useFlangeStore")).useFlangeStore.getState();
      expect(second.catalogForm).toMatchObject({ npsInch: "6", dimensionOverridesMm: { ringThickness: 40 } });
      expect(second.designForm.npsInch).toBeNull();
      expect(second.units).toBe("us");
      expect(second.loadCases).toHaveLength(1);
      expect(second.contactReport).toBeNull();

      const saved = JSON.parse(text);
      kept.set(key, JSON.stringify({ ...saved, units: 7, loadCases: [{ id: 1 }], catalogForm: { ...saved.catalogForm, temperatureC: "hot" } }));
      vi.resetModules();
      const third = (await import("../src/state/useFlangeStore")).useFlangeStore;
      expect(third.getState().units).toBe("metric");
      expect(third.getState().loadCases).toEqual([]);
      expect(third.getState().catalogForm).toMatchObject({ npsInch: "6", temperatureC: initial.catalogForm.temperatureC });
      third.getState().resetInputs();
      expect(third.getState().catalogForm).toEqual(initial.catalogForm);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe("largest allowable pressure", () => {
  it("is where Para. 4.16 just passes", async () => {
    store().patchCatalogForm({ npsInch: "4", pressureAuto: false, pressureMpa: 1 });
    await refreshFlangeDesign(actions);
    const { pressureLimits: limits, design: d } = store();
    const useAt = async (designPressurePa: number) =>
      ruleUse(await actions.evaluateViii2416({ ...d!.input416, loads: { ...d!.input416.loads, designPressurePa } }))!.use;
    expect(await useAt(limits!.rulePa!)).toBeLessThanOrEqual(1);
    expect(await useAt(limits!.rulePa! * 1.001)).toBeGreaterThan(1);
    expect(limits!.ratingPa).toBeCloseTo(d!.ratedPressurePa!, 0);
    // The hoop stress of the pipe is then the allowable stress.
    const { hubSmallG0M: g0, boreDiameterBM: b } = d!.spec;
    expect((limits!.pipeWallPa! * (b + g0)) / (2 * g0)).toBeCloseTo(d!.input416.flangeAllowableOperating.basicAllowablePa!, 0);
  });
});

describe("gasket check", () => {
  it("follows the force balance and the typed limits", async () => {
    const d = await design({ npsInch: "8", pressureAuto: false, pressureMpa: 2, relaxationPct: 20, gasketMaxMpa: 1, gasketLimitsConfirmed: true });
    const rows = buildCodeComparison(d, await actions.evaluateViii2416(d.input416), null).find((g) => g.id === "gasket")!.rows;
    const area = (Math.PI / 4) * (d.gasket.gasketOdM ** 2 - d.gasket.gasketIdM ** 2);
    const pull = (Math.PI / 4) * d.gasket.gasketOdM ** 2 * 2e6;
    expect(rows.map((r) => r.calculated)).toEqual([
      expect.closeTo(d.totalBoltPreloadN / area / 1e6, 6), expect.closeTo(d.totalBoltPreloadN / area / 1e6, 6),
      expect.closeTo((0.8 * d.totalBoltPreloadN - pull) / area / 1e6, 6),
    ]);
    expect(rows[1].status).toBe("fail");
    // A joint that opens has a negative pressure and must not pass on its size.
    const open = await design({ npsInch: "8", pressureAuto: false, pressureMpa: 2, axialForceKn: 5000, gasketLimitsConfirmed: true });
    const service = buildCodeComparison(open, await actions.evaluateViii2416(open.input416), null).find((g) => g.id === "gasket")!.rows[2];
    expect(service.calculated).toBeLessThan(0);
    expect(service.status).toBe("fail");
    // The example limits give no verdict.
    const example = await design({ npsInch: "8" });
    const undecided = buildCodeComparison(example, await actions.evaluateViii2416(example.input416), null).find((g) => g.id === "gasket")!.rows;
    expect(undecided.every((r) => r.status === "open" && r.utilization !== null)).toBe(true);
  });
});

describe("load cases", () => {
  it("are checked for one joint and can be run in 3D", async () => {
    store().patchCatalogForm({ npsInch: "8", meshAuto: false, localRefinement: false, meshBoltHoles: false, density: "coarse" });
    await refreshFlangeDesign(actions);
    const now = currentLoads(store().catalogForm, store().design);
    store().setLoadCases([
      { id: 1, name: "Now", ...now },
      { id: 2, name: "Hot", ...now, pressureMpa: 1, temperatureC: 250 },
      { id: 3, name: "Too much", ...now, pressureMpa: 9 },
    ]);
    await refreshLoadCases(actions);
    const [a, b, c] = store().loadCaseChecks;
    expect([a, b, c].map((x) => x.status)).toEqual(["pass", "pass", "fail"]);
    expect(a.ratingUse).toBeCloseTo(1, 3);
    expect(b.use).toBeLessThan(c.use!);

    await runAllLoadCases(actions);
    expect(store().errorText).toBeNull();
    const runs = store().loadCaseChecks.map((x) => store().loadCase3d[x.key]);
    expect(runs.every(Boolean)).toBe(true);
    expect(runs[2].gasketMeanPa).toBeLessThan(runs[1].gasketMeanPa);
  }, 60_000);
});

describe("joint view", () => {
  it("draws closed parts of the right size", async () => {
    const d = await design({ npsInch: "8" });
    const parts = buildJointParts(d.spec, d.gasket, d.gasketLaw.thicknessM);
    expect(parts.map((p) => p.id)).toEqual(["__joint_flange", "__joint_mating", "__joint_gasket", "__joint_bolts"]);
    const extent = ({ positions: p }: MeshBufferPayload, axis: number) => {
      const v = Array.from({ length: p.length / 3 }, (_, i) => p[3 * i + axis]);
      return [Math.min(...v), Math.max(...v)];
    };
    const g = d.spec;
    const height = g.raisedFaceHeightM + g.ringThicknessTM + g.hubLengthHM;
    expect(extent(parts[0].mesh, 0)[1]).toBeCloseTo(g.outsideDiameterAM / 2, 6);
    expect(extent(parts[0].mesh, 2)).toEqual([expect.closeTo(0, 6), expect.closeTo(height, 6)]);
    expect(extent(parts[1].mesh, 2)).toEqual([expect.closeTo(-height - d.gasketLaw.thicknessM, 6), expect.closeTo(-d.gasketLaw.thicknessM, 6)]);

    // Volume from the signed tetrahedra to the origin, with the triangles turned to their normals.
    const { positions: p, normals: n, indices } = parts[0].mesh;
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => p[3 * indices[i + k] + j]));
      const cross = [
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      ];
      const facing = Math.sign(cross.reduce((s, v, j) => s + v * n[3 * indices[i] + j], 0));
      volume += (facing * cross.reduce((s, v, j) => s + v * a[j], 0)) / 6;
    }
    const outline = flangeProfile(g);
    let solid = 0;
    outline.forEach((q, i) => {
      const r = outline[(i + 1) % outline.length];
      solid += (Math.PI / 3) * (q.r ** 2 + q.r * r.r + r.r ** 2) * (r.z - q.z);
    });
    const holes = g.boltCount * (Math.PI / 4) * g.boltHoleDiaM ** 2 * g.ringThicknessTM;
    expect(volume / (Math.abs(solid) - holes)).toBeCloseTo(1, 1.5);
    expect(Math.abs(volume / (Math.abs(solid) - holes) - 1)).toBeLessThan(0.01);
  });
});

describe("values to check", () => {
  it("lists every value in use beside the standard it comes from", async () => {
    const sheet = flangeDataSheet(presets, await actions.listReferenceTables());
    const lines = sheet.trim().split("\r\n");
    // Nine more values for a ring joint, a tenth for the largest API bore, and no spiral-wound gasket for API 6B.
    const api = presets.filter((p) => p.standard === "api6aType6b").length;
    const rings = presets.filter((p) => p.ring).length;
    expect([api, rings]).toEqual([24, 150 + 0]);
    expect(lines.filter((l) => l.startsWith("Flange,"))).toHaveLength(presets.length * 14 - 2 * api + 9 * rings + api);
    expect(sheet).toContain("Wrench clearance,'1/2,Smallest bolt spacing B,,1.25,in.,TEMA Table D-5");
    expect(sheet).toContain('Rating,Class 300,"Working pressure, group 1.1",38 °C,51.1,bar,ASME B16.5 Table 2-1.1');
    expect(sheet).toContain("Weld neck NPS 60 Class 300");
    expect(lines.every((l) => l.replace(/"[^"]*"/g, "").split(",").length === 9)).toBe(true);
    expect(sheet).not.toMatch(/undefined|NaN/);
  });
});
