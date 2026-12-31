import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDefaultDocument } from "@g3d/core-contracts";
import { describe, expect, it, vi } from "vitest";
import { PartDrawing } from "../src/ui/PartDrawing";
import { buildPvSolidNodes, makeDefaultPvSpec } from "../src/ui/pvPipingBuilder";
import { PvPipingInspectorSection } from "../src/ui/PvPipingInspectorSection";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { trunnionDrawing } from "../src/ui/trunnionDrawing";
import { hotspotSetup } from "../src/ui/trunnionSetup";
import { hasTrunnionToeStress } from "../src/ui/trunnionStressScope";
import { closedVesselFromOlder, loadVesselTemplate, VesselTab } from "../src/ui/VesselTab";
import { vesselTabError } from "../src/ui/vesselTemplates";

const trunnion: PvComponentSpec = {
  ...makeDefaultPvSpec("nozzle_on_shell"),
  innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2,
  attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", hostShape: "CYLINDER",
  nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentStationM: 0.6, attachmentAngleDeg: 0,
  padOdM: 0, padUnrolledWidthM: 0, repadThicknessM: 0, designPressurePa: 0, corrosionAllowanceM: 0.0015,
};

describe("part tab corrections", () => {
  it("promises the reduced wall only for the trunnions that offer it under Simulate", () => {
    const cases: [string, PvComponentSpec, boolean][] = [
      ["no pad", trunnion, true],
      ["wrapped pad", { ...trunnion, padUnrolledWidthM: 0.05, padSections: 32, repadThicknessM: 0.009 }, true],
      ["round pad", { ...trunnion, padOdM: 0.24, repadThicknessM: 0.009 }, false],
      ["off centre", { ...trunnion, attachmentStationM: 0.5 }, false],
      ["solid", { ...trunnion, trunnionConstruction: "SOLID" }, false],
    ];
    for (const [name, spec, offered] of cases) {
      expect(hasTrunnionToeStress(spec), name).toBe(offered);
      const html = renderToStaticMarkup(createElement(PartDrawing, { drawing: trunnionDrawing, spec, view: "along", displayUnit: "mm", onCommit: () => {} }));
      expect(html.includes("unless you tick the reduced wall"), name).toBe(offered);
      const built = buildPvSolidNodes(spec, "t", spec.materialId);
      const node = built.nodes.find((n) => n.id === built.rootNodeId)!;
      const set = () => hotspotSetup(node, "FA", 1000, 2e11, 0.3);
      if (offered) expect(set, name).not.toThrow();
      else expect(set, name).toThrow("Use a centred hollow dummy trunnion");
    }
  });

  it("shows a typed slice angle in the skirt menu", () => {
    const spec = { ...makeDefaultPvSpec("vessel_skirt"), sectorAngleDeg: 7 };
    const doc = createDefaultDocument("S", "s");
    const built = buildPvSolidNodes(spec, "s1", spec.materialId);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = [built.rootNodeId];
    const html = renderToStaticMarkup(createElement(VesselTab, { doc, selectedNodeIds: [], onRebuildPvSpec: () => {}, onCreatePvComponent: () => {} }));
    expect(html).toMatch(/<option value="7" selected="">/);
  });

  it("lets the design pressure and corrosion of a closed vessel be seen and changed", () => {
    const spec = { ...makeDefaultPvSpec("closed_vessel"), designPressurePa: 2e6, corrosionAllowanceM: 0.0015 };
    const doc = createDefaultDocument("C", "c");
    const built = buildPvSolidNodes(spec, "c1", spec.materialId);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    const node = doc.nodes[built.rootNodeId];
    const html = renderToStaticMarkup(createElement(PvPipingInspectorSection, { doc, node, displayUnit: "mm", onRebuildPvSpec: () => {} } as never));
    expect(html).toContain("CA (mm)");
    expect(html).toContain('value="20"');
    expect(html).toContain('value="1.5"');
  });

  it("makes a valid closed vessel from an older part", () => {
    for (const kind of ["pressure_vessel", "nozzle_tee"] as const) {
      const older = { ...makeDefaultPvSpec(kind), corrosionAllowanceM: 0.0015 };
      const next = closedVesselFromOlder(older);
      expect(vesselTabError(next)).toBeNull();
      expect(next).toMatchObject({ kind: "closed_vessel", innerDiameterM: older.innerDiameterM, wallThicknessM: older.wallThicknessM, lengthM: older.lengthM, corrosionAllowanceM: 0.0015 });
    }
  });

  it("adds a template that the tab cannot draw as a new body", () => {
    const load = vi.fn(), create = vi.fn();
    expect(loadVesselTemplate(makeDefaultPvSpec("closed_vessel"), load, create)).toBeUndefined();
    expect([load.mock.calls.length, create.mock.calls.length]).toEqual([1, 0]);
    expect(loadVesselTemplate(makeDefaultPvSpec("pipe_spool"), load, create)).toContain("new body");
    expect([load.mock.calls.length, create.mock.calls.length]).toEqual([1, 1]);
  });
});
