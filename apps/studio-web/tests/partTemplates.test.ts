import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDefaultDocument, shoeJoints, type SolidNode } from "@g3d/core-contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PartDrawing } from "../src/ui/PartDrawing";
import { PartTab, findTabNode } from "../src/ui/PartTab";
import { PartTemplateBar, type PartTemplateBarProps } from "../src/ui/PartTemplateBar";
import {
  applyPartTemplate,
  createTemplateStore,
  exportTemplates,
  MAX_TEMPLATES,
  nextTemplateCopyName,
  parsePartTemplate,
  toPartTemplate,
  type PartTemplate,
} from "../src/ui/partTemplates";
import { nozzleGeometryError } from "../src/ui/pvNozzleGeometry";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { SHOE_STARTERS } from "../src/ui/shoeStarters";
import {
  applyShoeTemplate,
  createShoeTemplateStore,
  parseShoeTemplate,
  type ShoeTemplate,
  TEMPLATE_KEY,
  TEMPLATE_SCHEMA,
} from "../src/ui/shoeTemplates";

function memory(key: string, initial?: string) {
  const m = new Map<string, string>();
  if (initial !== undefined) m.set(key, initial);
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  };
}

const trunnionOpts = {
  kinds: ["nozzle_on_shell", "pipe_spool"] as const,
  error: (s: PvComponentSpec) => nozzleGeometryError(s),
};

const makeTrunnion = (name = "Trunnion 1"): PvComponentSpec => ({
  ...makeDefaultPvSpec("nozzle_on_shell"),
  name,
  attachmentKind: "trunnion",
  trunnionConstruction: "HOLLOW",
  innerDiameterM: 0.25451,
  wallThicknessM: 0.00927,
  lengthM: 1.2,
  attachmentStationM: 0.6,
  nozzleOdM: 0.1683,
  nozzleWallM: 0.00711,
  nozzleHeightM: 0.2,
  designPressurePa: 5e6,
  corrosionAllowanceM: 0.002,
  millTolerancePct: 12.5,
});

describe("General template store and PartTemplate", () => {
  it("strips unknown fields including loads, rejects invalid specs, and preserves design when omitted", () => {
    const t = toPartTemplate(makeTrunnion(), "T-101", trunnionOpts);
    const rawWithNoise = {
      ...t,
      sharedModel: "plain10",
      loads: [{ id: "bad", forceN: [0, 1000, 0] }],
      spec: { ...t.spec, unknownField: 99, loads: [123] },
    };
    const parsed = parsePartTemplate(rawWithNoise, trunnionOpts);
    expect(parsed).not.toHaveProperty("sharedModel");
    expect(parsed).not.toHaveProperty("loads");
    expect(parsed.spec).not.toHaveProperty("unknownField");
    expect(parsed.spec).not.toHaveProperty("loads");

    // Without design, existing body design fields stay untouched (P-2).
    const noDesign: PartTemplate = {
      name: "No design",
      materialId: t.materialId,
      spec: { ...t.spec, designPressurePa: undefined, corrosionAllowanceM: undefined, millTolerancePct: undefined },
    };
    const cur = { ...makeTrunnion("My name"), designPressurePa: 7e6, corrosionAllowanceM: 0.003, millTolerancePct: 10 };
    const applied = applyPartTemplate(cur, noDesign);
    expect(applied.name).toBe("My name");
    expect([applied.designPressurePa, applied.corrosionAllowanceM, applied.millTolerancePct]).toEqual([7e6, 0.003, 10]);

    // Refuses non-finite numbers and geometry errors (P-1).
    expect(() =>
      parsePartTemplate({ ...t, spec: { ...t.spec, innerDiameterM: NaN } }, trunnionOpts),
    ).toThrow(/finite number/);
    expect(() =>
      parsePartTemplate({ ...t, spec: { ...t.spec, nozzleWallM: 0.2 } }, trunnionOpts),
    ).toThrow();
    expect(() => parsePartTemplate({ ...t, materialId: "unknown_mat" }, trunnionOpts)).toThrow(/material/);
  });

  it("handles two browser tabs, damaged storage, newer files, full storage, and copy names", () => {
    const key = "g3d.trunnion-templates";
    const schema = "trunnion-templates/1";
    const parse = (v: unknown) => parsePartTemplate(v, trunnionOpts);
    const disk = memory(key);
    const a = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => disk });
    const b = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => disk });

    const t1 = toPartTemplate(makeTrunnion(), "Alpha", trunnionOpts);
    const t2 = toPartTemplate({ ...makeTrunnion(), lengthM: 1.5 }, "Beta", trunnionOpts);
    a.save(t1);
    expect(b.get().templates).toHaveLength(1);
    b.save(t2);
    expect(a.get().templates.map((x) => x.name)).toEqual(["Alpha", "Beta"]);

    expect(nextTemplateCopyName(a.has, "Alpha")).toBe("Alpha (2)");
    a.save({ ...t1, name: "Alpha (2)" });
    expect(nextTemplateCopyName(a.has, "Alpha")).toBe("Alpha (3)");

    // Import never replaces an existing template (P-3).
    const sameFile = exportTemplates(schema, [t1]);
    expect(a.import(sameFile)).toEqual({ added: 0, skipped: 1, refused: [] });
    const diffSameName = exportTemplates(schema, [{ ...t2, name: "Alpha" }]);
    const res = a.import(diffSameName);
    expect([res.added, res.skipped, res.refused.length]).toEqual([1, 0, 0]);
    expect(a.get().templates.map((x) => x.name)).toEqual(["Alpha", "Alpha (2)", "Alpha (3)", "Beta"]);

    // Newer schema refused & preserved; damaged data set aside (P-4).
    const newerDisk = memory(key, '{"schema":"trunnion-templates/2","templates":[]}');
    const newerStore = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => newerDisk });
    expect(newerStore.get().problem).toMatch(/newer version/);
    expect(() => newerStore.save(t1)).toThrow(/newer version/);

    const badDisk = memory(key, "{damaged");
    const badStore = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => badDisk });
    expect(badStore.get().problem).toMatch(/damaged/);
    badStore.save(t1);
    expect(badDisk.m.get(`${key}.damaged`)).toBe("{damaged");

    const fullDisk = { getItem: () => null, setItem: () => { throw Error("quota"); } };
    const fullStore = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => fullDisk });
    expect(() => fullStore.save(t1)).toThrow(/could not store/);

    const maxDisk = memory(
      key,
      exportTemplates(
        schema,
        Array.from({ length: MAX_TEMPLATES }, (_, i) => ({ ...t1, name: `T${i}` })),
      ),
    );
    const maxStore = createTemplateStore<PartTemplate>({ key, schema, word: "trunnion", parse, storage: () => maxDisk });
    expect(() => maxStore.save({ ...t1, name: "Overflow" })).toThrow(/At most/);
  });
});

describe("Shoe templates backward compatibility on general store", () => {
  it("opens all legacy shoe-templates/1 files from the present app with identical sizes and welds", () => {
    const rawJson = readFileSync(
      resolve(__dirname, "fixtures/shared-models/templates/shoe.shoe-templates.json"),
      "utf8",
    );
    const disk = memory(TEMPLATE_KEY, rawJson);
    const store = createShoeTemplateStore(() => disk);
    const { templates, problem } = store.get();
    expect(problem).toBeUndefined();
    expect(templates.length).toBe(15);

    const custom = templates.find((t) => t.name.includes("own weld shapes"))!;
    expect(custom).toBeDefined();
    const base = makeDefaultPvSpec("pipe_shoe");
    const applied = applyShoeTemplate(base, custom);
    expect(applied.shoe?.welds?.legM).toEqual({ "web-1-base": 0.008, "web-2-base": 0.006 });
    expect(applied.shoe?.welds?.type).toEqual({ "web-2-base": "groove" });
    expect(applied.shoe?.welds?.profile?.["web-1-base"]).toEqual({
      plateLegM: 0.01,
      face: "concave",
      faceM: 0.001,
      gapM: 0.001,
    });
    expect(applied.shoe?.welds?.profile?.["web-2-base"]).toEqual({
      bevelDeg: 45,
      sides: 1,
      depthM: 0.007,
      rootFaceM: 0.003,
    });

    const carrier = {
      outerRadiusM: applied.innerDiameterM / 2 + applied.wallThicknessM,
      wallM: applied.wallThicknessM,
      lengthM: applied.lengthM,
    };
    const joints = shoeJoints(applied.shoe!, carrier);
    expect(joints.find((j) => j.id === "web-2-base")?.type).toBe("groove");

    const solidBeads = templates.find((t) => t.name.includes("solid welds"))!;
    expect(applyShoeTemplate(base, solidBeads).shoe?.welds?.beads).toBe(true);

    // Rebuilding into document preserves shoe sizes & welds through round-trip.
    const built = buildPvSolidNodes(applied, "shoe");
    const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
    expect(restored.shoe).toEqual(applied.shoe);
    expect(parseShoeTemplate(JSON.parse(JSON.stringify(custom))).shoe).toEqual(custom.shoe);

    // Ensure schema & storage key did not change.
    expect(TEMPLATE_KEY).toBe("g3d.shoe-templates");
    expect(TEMPLATE_SCHEMA).toBe("shoe-templates/1");
  });
});

describe("Shared PartTemplateBar and PartTab", () => {
  it("shows browser-only backup notice and Copy on starters without Rename/Delete (P-5, P-6)", () => {
    const store = createShoeTemplateStore(() => memory(TEMPLATE_KEY));
    const props: PartTemplateBarProps<ShoeTemplate> = {
      spec: makeDefaultPvSpec("pipe_shoe"),
      onLoad: () => {},
      store,
      starters: SHOE_STARTERS,
      schema: TEMPLATE_SCHEMA,
      fileSuffix: ".shoe-templates.json",
      word: "shoe",
      selectLabel: "Shoe template",
      fileLabel: "Shoe template file",
      saveLabel: "Save this shoe as",
      placeholder: "Name",
      startersLabel: "Starters",
      error: null,
      toTemplate: (s, n) => ({
        name: n,
        materialId: s.materialId,
        outerDiameterM: s.innerDiameterM + 2 * s.wallThicknessM,
        wallThicknessM: s.wallThicknessM,
        lengthM: s.lengthM,
        shoe: s.shoe!,
      }),
      applyTemplate: applyShoeTemplate,
      copyTemplate: (t, nextName) => ({ ...t, name: nextName }),
    };
    const html = renderToStaticMarkup(createElement(PartTemplateBar as (p: PartTemplateBarProps<ShoeTemplate>) => ReturnType<typeof PartTemplateBar>, props));
    expect(html).toContain("Templates are kept in this browser only.");
    expect(html).toContain('aria-label="Copy starter 4&quot; CS, 1 web from half UB, L=200"');
    expect(html).not.toContain('aria-label="Delete 4&quot; CS');
    expect(html).not.toContain('aria-label="Rename 4&quot; CS');
  });

  it("finds active tab node and renders empty start panel or Drawing/3D switch", () => {
    const doc = createDefaultDocument("Tab test", "tab");
    const s1 = buildPvSolidNodes(makeDefaultPvSpec("pipe_spool"), "p1");
    const s2 = buildPvSolidNodes({ ...makeDefaultPvSpec("pipe_spool"), name: "Second pipe" }, "p2");
    for (const n of [...s1.nodes, ...s2.nodes]) doc.nodes[n.id] = n;
    doc.rootNodeIds = ["p1", "p2"];
    const isSpool = (n: SolidNode) => n.metadata?.pvKind === "pipe_spool";

    expect(findTabNode(doc, [], isSpool)?.id).toBe("p2");
    expect(findTabNode(doc, ["p1"], isSpool)?.id).toBe("p1");

    const dummyDrawing = {
      views: () => [{ id: "main", label: "Main" }],
      sizes: () => [{ key: "len", label: "Length", value: 600, unit: "mm" as const }],
      handles: () => [],
      outlines: () => [],
      valueAt: () => 600,
      withSize: (s: PvComponentSpec) => s,
      error: () => null,
    };

    const emptyHtml = renderToStaticMarkup(
      createElement(PartTab, {
        title: "Pipe",
        doc: createDefaultDocument("Empty", "empty"),
        selectedNodeIds: [],
        displayUnit: "mm",
        belongs: isSpool,
        defaultSpec: makeDefaultPvSpec("pipe_spool"),
        drawingFor: () => ({ drawing: dummyDrawing }),
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
        renderTemplateBar: () => createElement("div", null, "TemplateMenu"),
      }),
    );
    expect(emptyHtml).toContain("part-tab-empty");
    expect(emptyHtml).toContain("TemplateMenu");
    expect(emptyHtml).toContain("Drawing");
    expect(emptyHtml).toContain("3D");

    const activeHtml = renderToStaticMarkup(
      createElement(PartTab, {
        title: "Pipe",
        doc,
        selectedNodeIds: ["p1"],
        displayUnit: "mm",
        belongs: isSpool,
        defaultSpec: makeDefaultPvSpec("pipe_spool"),
        drawingFor: () => ({ drawing: dummyDrawing }),
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
        renderTemplateBar: () => createElement("div", null, "TemplateMenu"),
      }),
    );
    expect(activeHtml).toContain("part-tab-drawing");
    expect(activeHtml).toContain("Pipe Spool");
    expect(PartDrawing).toBeDefined();
  });
});
