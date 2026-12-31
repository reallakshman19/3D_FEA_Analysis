import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BoltTableRow, CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState, FlangeDesign } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { boltTable, resolveFlangeDesign } from "../src/ui/flangeDesign";
import { buildCatalogReport, refreshFlangeDesign, runCatalogContactSolve } from "../src/ui/flangeRunners";
import {
  blankFlange, blankPatch, boltPatch, hasHub, limitsOf, moveHandle, ownCopy, renamed, sectionHandles, sectionOf, sectionPatch, SectionHistory,
  specWith, withHub, withSize, type Section, type SectionKey,
} from "../src/ui/flangeSectionModel";
import { openTemplate, saveAsTemplate, templateById } from "../src/ui/flangeTemplatesModel";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];
let bolts: BoltTableRow[];

const design = (form: CatalogFormState) => resolveFlangeDesign(actions, form, presets);
const form = (patch: Partial<CatalogFormState> = {}): CatalogFormState => ({ ...initial.catalogForm, npsInch: "8", pressureClass: 300, meshAuto: false, ...patch });
/** Applies a change of the drawing the way the screen does. */
const drawn = async (f: CatalogFormState, d: FlangeDesign, next: Section) => {
  const after = { ...f, ...sectionPatch(f, d, next) };
  return { form: after, design: await design(after) };
};

beforeAll(async () => {
  initSync({ module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")) });
  actions = Object.assign(new FlangeAnalysisClient(new FlangeKernelDirectApi("test")), {
    buildMeshOnlyArtifacts: flangeMeshOnlyArtifacts, buildViewportArtifacts: flangeMeshToViewportArtifacts,
  }) as unknown as FlangeUiActions;
  presets = await actions.listCatalogFlanges();
  bolts = await boltTable(actions);
});

beforeEach(() => {
  useFlangeStore.setState(initial, true);
  store().setPresets(presets);
});

describe("drawing the section of a flange", () => {
  it("moves every point of every kind of flange to the size it shows, and nothing else", async () => {
    const picks: Partial<CatalogFormState>[] = [
      {}, { npsInch: "36", pressureClass: 300, standard: "asmeB1647SeriesAEd2020" }, { flangeType: "slipOn", pressureClass: 150 },
      { flangeType: "socketWeld", npsInch: "2", pressureClass: 600 }, { pressureClass: 900, gasketPresetId: "rtj_soft_iron" }, { corrosionMm: 1.5 },
      { flangeType: "slipOn", pressureClass: 150, corrosionMm: 1.5 },
    ];
    for (const pick of picks) {
      const f = form(pick);
      const d = await design(f);
      const start = sectionOf(d);
      for (const h of sectionHandles(start)) {
        for (const [direction, key] of [["r", h.across?.key], ["z", h.along?.key]] as const) {
          if (!key) continue;
          for (const by of [3, -3]) {
            const next = moveHandle(start, h.id, direction === "r" ? { r: h.r + by } : { z: h.z + by }, 0.1);
            const after = await drawn(f, d, next);
            const name = `${JSON.stringify(pick)} ${h.id} ${key} ${by}`;
            const shown = sectionOf(after.design).sizes;
            for (const k of Object.keys(shown) as SectionKey[]) expect(shown[k], `${name}: ${k}`).toBeCloseTo(next.sizes[k], 2);
          }
        }
      }
    }
  });

  it("keeps the outside where it is when the bore moves, and the hub as thick as the pipe", async () => {
    const start = sectionOf(await design(form()));
    const { bore, hubSmallG0: g0, hubLargeG1: g1 } = start.sizes;
    const wide = withSize(start, "bore", bore + 4).sizes;
    expect([wide.hubSmallG0, wide.hubLargeG1]).toEqual([expect.closeTo(g0 - 2, 6), expect.closeTo(g1 - 2, 6)]);
    expect(withSize(start, "hubSmallG0", g1 + 5).sizes.hubLargeG1).toBeCloseTo(g1 + 5, 6);
    expect(hasHub(withHub(start, false).sizes)).toBe(false);
    expect(hasHub(withHub(withHub(start, false), true).sizes)).toBe(true);
  });

  it("stops at what can be made: whatever is dragged where, the flange still calculates and meshes", async () => {
    const f = { ...form(), ...ownCopy(await design(form())) };
    let state = { form: f, design: await design(f) };
    // A fixed row of large moves that goes through every point several times.
    for (let i = 0; i < 60; i++) {
      const section = sectionOf(state.design);
      const handles = sectionHandles(section);
      const h = handles[(i * 7) % handles.length];
      const by = [400, -400, 60, -60, 15, -25][i % 6];
      const next = moveHandle(section, h.id, { r: h.r + by, z: h.z + (i % 4 < 2 ? by : -by) }, 1);
      state = await drawn(state.form, state.design, next);
      const { spec, gasket, input416 } = state.design;
      const name = `move ${i}, ${h.id} by ${by}`;
      expect(spec.hubLargeG1M, name).toBeGreaterThanOrEqual(spec.hubSmallG0M - 1e-9);
      expect(gasket.gasketIdM, name).toBeGreaterThanOrEqual(spec.boreDiameterBM - 1e-9);
      expect(spec.outsideDiameterAM - spec.boltCircleCM, name).toBeGreaterThan(spec.boltHoleDiaM);
      const report = await actions.evaluateViii2416(input416);
      expect(report.operating, name).not.toBeNull();
      if (i % 10 === 9) expect((await actions.estimateMeshMemory({ ...state.design.meshCfg, meshBoltHoles: false, localRefinement: null })).estimatedGasketNodeCount, name).toBeGreaterThan(0);
    }
  }, 60_000);

  it("takes no size that is not a number, and lets a value outside the limits be put right", async () => {
    const start = sectionOf(await design(form()));
    expect(withSize(start, "bore", NaN)).toBe(start);
    const [lo, hi] = limitsOf(start, "boltCircle");
    expect(withSize(start, "boltCircle", 1).sizes.boltCircle).toBeCloseTo(Math.min(lo, start.sizes.boltCircle), 3);
    expect(withSize(start, "boltCircle", 1e6).sizes.boltCircle).toBeCloseTo(hi, 3);
  });
});

describe("a flange of one's own", () => {
  it("starts as a copy that calculates the same, without the rating of the standard", async () => {
    const f = form({ corrosionMm: 1.5, bendingMomentKnm: 10 });
    const d = await design(f);
    const own = { ...f, ...ownCopy(d) };
    const copy = await design(own);
    const [a, b] = await Promise.all([d, copy].map((x) => actions.evaluateViii2416(x.input416)));
    expect(b.operating!.rules.map((r) => r.calculatedValue)).toEqual(a.operating!.rules.map((r) => expect.closeTo(r.calculatedValue!, 3)));
    expect([copy.entry, copy.ratedPressurePa, copy.drawn, copy.changed, copy.corrosionMm]).toEqual([null, null, true, false, 1.5]);
    expect("reason" in b.b165PtRatingCheck).toBe(true);
    expect(renamed(own.sized!, "Reactor inlet / N1")).toMatchObject({ label: "Reactor inlet / N1", fileName: "flange_reactor_inlet_n1" });
    expect(renamed(own.sized!, "").fileName).toBe("flange_own");
  });

  it("starts blank as a ring with room for its bolts, for any pipe", async () => {
    for (const [boreMm, wallMm, pressureMpa] of [[15, 3, 2], [100, 6, 4], [200, 10, 10], [300, 25, 34], [600, 10, 0], [1500, 20, 2]]) {
      const name = `bore ${boreMm}`;
      const f = { ...form(), ...blankPatch({ boreMm, wallMm, pressureMpa }, bolts) };
      const d = await design(f);
      expect(d.notes, name).toEqual([]);
      expect(d.spec.raisedFaceHeightM, name).toBe(0);
      expect(hasHub(sectionOf(d).sizes), name).toBe(false);
      expect((await actions.evaluateViii2416(d.input416)).operating, name).not.toBeNull();
      // Every size of the blank flange is within its own limits.
      const start = sectionOf(d);
      for (const h of sectionHandles(start)) {
        for (const key of [h.across?.key, h.along?.key]) {
          if (!key) continue;
          const [lo, hi] = limitsOf(start, key);
          expect(start.sizes[key], `${name} ${key} from`).toBeGreaterThanOrEqual(lo - 1e-3);
          expect(start.sizes[key], `${name} ${key} to`).toBeLessThanOrEqual(hi + 1e-3);
        }
      }
    }
    expect(() => blankFlange({ boreMm: 5, wallMm: 5, pressureMpa: 1 }, bolts)).toThrow(/bore/);
    expect(() => blankFlange({ boreMm: 100, wallMm: 0, pressureMpa: 1 }, bolts)).toThrow(/wall/);
  });

  it("takes other bolts, and keeps a hole of its own when only their number changes", async () => {
    const f = { ...form(), ...blankPatch({ boreMm: 200, wallMm: 10, pressureMpa: 2 }, bolts) };
    const d = await design(f);
    const bigHole = await drawn(f, d, withSize(sectionOf(d), "boltHole", d.spec.boltHoleDiaM * 1e3 + 2));
    const more = { ...bigHole.form, ...boltPatch(bigHole.form, bigHole.design, { count: d.spec.boltCount + 4 }) };
    const dMore = await design(more);
    expect([dMore.spec.boltCount, dMore.spec.boltHoleDiaM]).toEqual([d.spec.boltCount + 4, expect.closeTo(d.spec.boltHoleDiaM + 0.002, 6)]);
    const other = await design({ ...more, ...boltPatch(more, dMore, { sizeIn: "5/8" }) });
    expect([other.boltSizeIn, other.spec.boltHoleDiaM * 1e3]).toEqual(["5/8", expect.closeTo(0.75 * 25.4, 6)]);
  });

  it("goes back and forward step by step, and not over a flange that was opened since", async () => {
    const steps = new SectionHistory();
    let f = form();
    const start = f;
    const put = (patch: Partial<CatalogFormState> | null) => { f = { ...f, ...patch }; };
    const d = await design(f);
    const copy = ownCopy(d);
    steps.record(f, copy);
    put(copy);
    const next = sectionPatch(f, d, withSize(sectionOf(d), "ringThickness", 60));
    steps.record(f, next);
    put(next);
    // A load typed in between does not stand in the way and is not taken back.
    f = { ...f, temperatureC: 150 };
    put(steps.undo(f));
    put(steps.undo(f));
    expect(f).toEqual({ ...start, temperatureC: 150 });
    expect(steps.canUndo(f)).toBe(false);
    put(steps.redo(f));
    put(steps.redo(f));
    expect(f.sized!.geometry.ringThicknessTM).toBeCloseTo(0.06, 9);
    expect(steps.canRedo(f)).toBe(false);
    expect(steps.canUndo({ ...f, sized: null })).toBe(false);
    const named = f;
    for (const name of ["N", "N1"]) {
      const patch = { sized: renamed(f.sized!, name) };
      steps.record(f, patch, true);
      put(patch);
    }
    expect(f.sized!.label).toBe("N1");
    put(steps.undo(f));
    expect(f).toEqual(named);
    expect(steps.canUndo(f)).toBe(true);
  });

  it("can be kept as a template, solved in 3D and reported", async () => {
    const blank = { ...form({ meshAuto: true }), ...blankPatch({ boreMm: 200, wallMm: 10, pressureMpa: 4 }, bolts) };
    const d = await design(blank);
    let section = withHub(sectionOf(d), true);
    section = withSize(withSize(section, "raisedFaceHeight", 2), "ringThickness", 45);
    const own = { ...blank, ...sectionPatch(blank, d, section) };
    own.sized = renamed(own.sized!, "Drawn <N1>");
    store().patchCatalogForm(own);
    saveAsTemplate("My drawn flange");
    const id = store().openTemplateId;
    store().patchCatalogForm({ sized: null });
    openTemplate(templateById(id, store().templates)!);
    expect(store().catalogForm.sized).toEqual(own.sized);
    await refreshFlangeDesign(actions);
    await runCatalogContactSolve(actions);
    expect(store().errorText).toBeNull();
    const step = store().contactReport!.step2Operating;
    expect(step.equilibriumResidual).toBeLessThan(1e-6);
    expect(store().design!.spec).toEqual(specWith(store().design!.spec, section.sizes));
    const { html, fileName } = await buildCatalogReport(actions);
    expect(fileName).toBe("flange_drawn_n1_report.html");
    expect(html).toContain("It was drawn by the user");
    expect(html).toContain("Drawn &lt;N1&gt;");
    expect(html).not.toMatch(/NaN|undefined|Drawn <N1>/);
  }, 60_000);
});
