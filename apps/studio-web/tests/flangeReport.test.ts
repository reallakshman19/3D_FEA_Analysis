import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CatalogPresetEntry, FlangeUiActions } from "@g3d/core-contracts";
import { FlangeAnalysisClient, FlangeKernelDirectApi, flangeMeshOnlyArtifacts, flangeMeshToViewportArtifacts } from "@g3d/flange-analysis";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import type { CatalogFormState } from "../src/state/flangeTypes";
import { useFlangeStore } from "../src/state/useFlangeStore";
import { resolveFlangeDesign } from "../src/ui/flangeDesign";
import { buildCatalogReport, runCatalogContactSolve } from "../src/ui/flangeRunners";
import { openSizedFlange, refreshSizing } from "../src/ui/flangeSizing";
import { evaluate, formatNumber, formulaHtml, workedCalculation } from "../src/ui/flangeWorkedCalc";

const initial = useFlangeStore.getState();
const store = useFlangeStore.getState;
let actions: FlangeUiActions;
let presets: CatalogPresetEntry[];

async function worked(patch: Partial<CatalogFormState>) {
  const design = await resolveFlangeDesign(actions, { ...initial.catalogForm, ...patch }, presets);
  const report = await actions.evaluateViii2416(design.input416);
  return { design, report, calc: workedCalculation(design, report) };
}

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

describe("written formulas", () => {
  it("are evaluated by the usual rules", () => {
    expect(evaluate("2 + 3 * 4 ^ 2 / 6 - 1", {})).toBe(9);
    expect(evaluate("(a - b) / (2 * a) * max(1, sqrt(b), 2)", { a: 10, b: 4 })).toBeCloseTo(0.6, 12);
    expect(evaluate("a - b - 1", { a: 10, b: 4 })).toBe(5);
    expect(() => evaluate("a + q", { a: 1 })).toThrow('"q" has no value');
    expect(() => evaluate("a b", { a: 1, b: 2 })).toThrow();
    expect(() => evaluate("(a", { a: 1 })).toThrow();
  });

  it("are shown with symbols and with their numbers", () => {
    expect(formulaHtml("pi / 4 * G^2 * P")).toBe("π / 4 · G² · P");
    expect(formulaHtml("pi / 4 * G^2 * P", { G: 1234.56, P: -2 })).toBe("π / 4 · 1\u202f234.6² · (−2)");
    expect(formulaHtml("sqrt(B * g0)")).toBe("√(B · g<sub>0</sub>)");
    expect([0, 0.123456, 12345.678, 2.5e8, -0.5].map(formatNumber)).toEqual(["0", "0.12346", "12\u202f346", "2.5000·10<sup>8</sup>", "−0.5"]);
  });

  it("give the solver's values for every database flange", async () => {
    let count = 0;
    for (const p of presets) {
      const { calc, report } = await worked({
        standard: p.standard, flangeType: p.flangeType, npsInch: p.npsInch, pressureClass: p.pressureClass, bendingMomentKnm: count % 3, axialForceKn: (count % 5) - 2,
      });
      if (!calc) {
        expect(report.overallVerdict.status).toBe("indeterminate");
        continue;
      }
      expect(calc.compared).toBeGreaterThan(40);
      expect(calc.largestDifference).toBeLessThan(1e-9);
      count++;
    }
    expect(count).toBeGreaterThan(200);
  });

  it("follow the solver for external pressure and the sizing for tightening and the pipe wall", async () => {
    const vacuum = await worked({ pressureAuto: false, pressureMpa: -0.1 });
    expect(vacuum.calc!.largestDifference).toBeLessThan(1e-9);
    expect(vacuum.calc!.pipeWall).toBeNull();

    const { calc, design } = await worked({ bendingMomentKnm: 40, axialForceKn: 15 });
    const sized = await actions.sizeWeldNeckFlange({
      input: design.input416, boltOptions: [], flangeYieldAssemblyPa: design.flangeMaterial.yieldAmbientPa, maxUtilization: 1, maxOutsideDiameterM: null, maxResults: 0,
    });
    expect(Math.max(...calc!.tightening!.checks.map((c) => c.value / c.limit))).toBeCloseTo(sized.givenTighteningUtilization!, 9);
    expect(calc!.pipeWall!.stressMpa / calc!.pipeWall!.limitMpa).toBeCloseTo(sized.pipeWallUtilization, 9);
  });
});

describe("calculation report", () => {
  it("covers a database flange and says that no 3D analysis was run", async () => {
    store().patchReportInfo({ project: "A <b>& B", preparedBy: "X" });
    const { html, fileName } = await buildCatalogReport(actions);
    expect(fileName).toBe("flange_nps12_cl300_report.html");
    for (const text of [
      "Flange calculation: NPS 12 Class 300", "A &lt;b&gt;&amp; B", "B16.5 pressure-temperature rating", "Hub stress along the pipe",
      "SA-105", "agree with it", "Not run for these inputs", "Assumptions and limits", "Preliminary.", "<svg",
    ]) expect(html).toContain(text);
    expect(html).not.toContain("A <b>& B");
    expect(html).not.toMatch(/NaN|undefined|Infinity|\[object/);
    expect(html).not.toContain("Von Mises stress on the symmetry plane");
  });

  it("adds the 3D results only while they belong to the inputs", async () => {
    await runCatalogContactSolve(actions);
    const { html } = await buildCatalogReport(actions);
    expect(html.match(/aria-label="Von Mises stress on the symmetry plane"/g)).toHaveLength(2);
    expect(html).toContain("against Part 5 limits");
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
    store().patchCatalogForm({ bendingMomentKnm: 5 });
    const changed = (await buildCatalogReport(actions)).html;
    expect(changed).toContain("Not run for these inputs");
    expect(changed).not.toContain("Von Mises stress on the symmetry plane");
  });

  it("covers a designed flange, with its sizes before corrosion", async () => {
    store().patchDesignForm({ corrosionMm: 1.5, bendingMomentKnm: 20 });
    await refreshSizing(actions);
    openSizedFlange(store().sizing!, store().sizing!.result.candidates[0]);
    const { html, fileName } = await buildCatalogReport(actions);
    expect(fileName).toBe("flange_designed_nps12_report.html");
    expect(html).toContain("Not a standard flange");
    expect(html).toContain("A corrosion allowance of 1.5 mm is already taken off");
    expect(html).toContain("TEMA Table D-5");
    expect(html).toContain("The formulas of Para. 4.16 leave out the bolt holes");
    expect(html).not.toContain("pressure-temperature rating");
  });

  it("shows US units, the load cases and the largest pressures", async () => {
    store().setUnits("us");
    store().setLoadCases([
      { id: 1, name: "Start-up", pressureMpa: 1, temperatureC: 20, axialForceKn: 0, bendingMomentKnm: 0, shearXKn: 0, shearYKn: 0, bendingMomentYKnm: 0, torsionKnm: 0 },
      { id: 2, name: "Upset", pressureMpa: 9, temperatureC: 100, axialForceKn: 10, bendingMomentKnm: 0, shearXKn: 0, shearYKn: 0, bendingMomentYKnm: 0, torsionKnm: 0 },
    ]);
    const { html } = await buildCatalogReport(actions);
    for (const text of ["145 psi", "68 °F", "Start-up", "Upset", "Largest allowable pressure", "Gasket tightness and crushing", "Units are N, mm and MPa in this section"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("names what is missing instead of a calculation", async () => {
    store().patchCatalogForm({ temperatureC: 500 });
    const { html } = await buildCatalogReport(actions);
    expect(html).toContain("The calculation is not complete");
    expect(html).toContain("Not decided");
    expect(html).not.toMatch(/NaN|undefined/);
  });
});
