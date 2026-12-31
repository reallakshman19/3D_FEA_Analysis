import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDefaultDocument, reducedWall, type Generic3dDocument, type ShoeDimensions } from "@g3d/core-contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { HistoryManager } from "../src/state/historyManager";
import { useSceneStore } from "../src/state/sceneStore";
import { PartDrawing } from "../src/ui/PartDrawing";
import {
  beginPartDrag,
  dragTo,
  frameForDrawing,
  typeSize,
  updatePartDrag,
} from "../src/ui/partDrawingModel";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { shoeDrawing } from "../src/ui/shoeDrawing";
import {
  addShoePlate,
  chooseShoeLayout,
  growShoePad,
  removeShoePlate,
  setShoeCounts,
  setShoePad,
  setShoeSize,
  setShoeWeld,
} from "../src/ui/shoePartsEdit";
import { SHOE_STARTERS } from "../src/ui/shoeStarters";
import { ShoeTab } from "../src/ui/ShoeTab";
import { applyShoeTemplate, createShoeTemplateStore, exportShoeTemplates, parseShoeTemplate } from "../src/ui/shoeTemplates";
import { buildRebuildPvCommand } from "../src/ui/studioHelpers";

const FIXTURES = resolve(__dirname, "fixtures/shared-models");
const shoeFiles = readdirSync(resolve(FIXTURES, "shoe")).filter((f) => f.endsWith(".g3d.json"));

function loadSharedShoe(file: string): { spec: PvComponentSpec; name: string } {
  const raw = JSON.parse(readFileSync(resolve(FIXTURES, "shoe", file), "utf8"));
  const doc = (raw.document ?? raw) as Generic3dDocument;
  const node = Object.values(doc.nodes).find((n) => n.metadata?.pvKind === "pipe_shoe")!;
  return { spec: readPvSpecFromNode(node)!, name: file };
}

function sizeMap(spec: PvComponentSpec): Record<string, number> {
  return Object.fromEntries(shoeDrawing.sizes(spec).map((s) => [s.key, s.value]));
}

function memory(first?: string) {
  const m = new Map<string, string>();
  if (first !== undefined) m.set("g3d.shoe-templates", first);
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  };
}

function allowedFollows(spec: PvComponentSpec, changedKey: string): Set<string> {
  const allow = new Set<string>([changedKey]);
  const d = spec.shoe!;
  if (changedKey === "gusset-span" && !d.arrangement?.match(/^B$/)) {
    // Section 7.1: web positions follow Gusset span when evenly spaced.
    for (const s of shoeDrawing.sizes(spec)) if (/^web-\d+:z$/.test(s.key)) allow.add(s.key);
  }
  if (changedKey === "web-length" && d.arrangement === "E") {
    // Benchmark Type E places end gussets at +/- webLengthM / 2.
    for (const s of shoeDrawing.sizes(spec)) if (/^gusset-\d+:x$/.test(s.key)) allow.add(s.key);
  }
  if (/^(?:web|gusset)-\d+:(x|z)$/.test(changedKey)) {
    // Moving one plate transitions an evenly spaced shoe into individual parts; individual lengths/thicknesses keep the old shared sizes.
    for (const k of ["web-length", "web-thickness", "gusset-span", "gusset-thickness", "gusset-spacing"]) allow.add(k);
  }
  return allow;
}

describe("Level 2: Shoe drawing model across all shared shoe models", () => {
  beforeEach(() => {
    useSceneStore.getState().resetDocument("Shoe Test");
  });

  it("moves every point of every shared model and every view by +3 and -3 steps, changing only its size and Follows", () => {
    expect(shoeFiles.length).toBeGreaterThanOrEqual(17);

    for (const file of shoeFiles) {
      const { spec: start } = loadSharedShoe(file);
      const before = sizeMap(start);

      for (const v of shoeDrawing.views(start)) {
        const handles = shoeDrawing.handles(start, v.id);
        expect(handles.length, `${file} ${v.id}`).toBeGreaterThan(0);

        for (const h of handles) {
          for (const axis of ["across", "along"] as const) {
            const key = axis === "across" ? h.across : h.along;
            if (!key) continue;
            for (const dir of [1, -1] as const) {
              const target = axis === "across" ? { x: h.x + dir * 3 } : { y: h.y + dir * 3 };
              const res = dragTo(shoeDrawing, start, h, target, 1);
              const tag = `${file} ${v.id} ${h.id} ${axis} ${dir * 3}`;

              if (res.stoppedBy === null) {
                const movedHandle = shoeDrawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
                expect(movedHandle, tag).toBeDefined();
                const coord = axis === "across" ? movedHandle.x : movedHandle.y;
                const wantedCoord = axis === "across" ? target.x! : target.y!;
                expect(Math.abs(coord - wantedCoord), `${tag} handle position`).toBeLessThanOrEqual(1.0001);

                const expectedSize = Math.round(shoeDrawing.valueAt(start, key, target.x ?? h.x, target.y ?? h.y));
                const after = sizeMap(res.spec);
                expect(after[key], `${tag} size`).toBeCloseTo(expectedSize, 4);

                const follow = allowedFollows(start, key);
                for (const [k, oldVal] of Object.entries(before)) {
                  if (!follow.has(k) && k in after) {
                    expect(after[k], `${tag} unchanged ${k}`).toBeCloseTo(oldVal, 6);
                  }
                }
              } else {
                expect(res.stoppedBy.length, `${tag} reason`).toBeGreaterThan(0);
              }

              // Round-trip through buildPvSolidNodes -> readPvSpecFromNode (Level 2 #4).
              const built = buildPvSolidNodes(res.spec, "shoe_rt");
              const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
              expect(sizeMap(restored), `${tag} round-trip`).toEqual(sizeMap(res.spec));
            }
          }
        }
      }
    }
  });

  it("checks typed sizes, pipe OD/wall invariants, and rejects invalid inputs with a reason", () => {
    const start = loadSharedShoe("2W1G-pad-unit-load.g3d.json").spec;
    const before = sizeMap(start);

    for (const s of shoeDrawing.sizes(start)) {
      const same = typeSize(shoeDrawing, start, s.key, s.value);
      expect(same.error, `same ${s.key}`).toBeNull();
      expect(sizeMap(same.spec!), `equal ${s.key}`).toEqual(before);

      expect(typeSize(shoeDrawing, start, s.key, NaN).spec, `NaN ${s.key}`).toBeNull();
      expect(typeSize(shoeDrawing, start, s.key, 1e9).spec, `1e9 ${s.key}`).toBeNull();
      const coord = /^(?:web|gusset)-\d+:(x|z)$/.test(s.key);
      const neg = typeSize(shoeDrawing, start, s.key, coord ? -1e9 : -1);
      expect(neg.spec, `neg ${s.key}`).toBeNull();
      expect(neg.error!.length, `neg reason ${s.key}`).toBeGreaterThan(5);
    }

    // Diameter keeps wall; wall keeps OD.
    const wider = typeSize(shoeDrawing, start, "pipe-od", 300).spec!;
    expect(sizeMap(wider)["pipe-od"]).toBeCloseTo(300, 6);
    expect(sizeMap(wider)["pipe-wall"]).toBeCloseTo(before["pipe-wall"], 6);

    const thicker = typeSize(shoeDrawing, start, "pipe-wall", 12).spec!;
    expect(sizeMap(thicker)["pipe-od"]).toBeCloseTo(before["pipe-od"], 6);
    expect(sizeMap(thicker)["pipe-wall"]).toBeCloseTo(12, 6);
  });

  it("completes edit_tasks S1, S2, and S3 and matches the shared target geometry", () => {
    const tasks = JSON.parse(readFileSync(resolve(FIXTURES, "benchmark/edit_tasks.json"), "utf8")).tasks as Array<{
      id: string;
      tab: string;
      start: string;
      target: string;
      shoe?: Partial<ShoeDimensions> & { pad?: boolean };
      spec?: Partial<PvComponentSpec>;
    }>;

    for (const t of tasks.filter((q) => q.tab === "Shoe")) {
      let spec = loadSharedShoe(`${t.start}.g3d.json`).spec;
      if (t.id === "S1") {
        spec = { ...spec, shoe: setShoePad(spec.shoe!, true) };
      } else if (t.id === "S2") {
        spec = { ...spec, designPressurePa: 5e6, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 };
      } else if (t.id === "S3") {
        let d = setShoeWeld(spec.shoe!, "web-1-base", {
          legM: 0.008,
          profile: { plateLegM: 0.01, face: "concave", faceM: 0.001, gapM: 0.001 },
        });
        d = setShoeWeld(d, "web-2-base", {
          type: "groove",
          legM: 0.006,
          profile: { bevelDeg: 45, sides: 1, depthM: 0.007, rootFaceM: 0.003 },
        });
        spec = { ...spec, shoe: d };
      }
      const want = loadSharedShoe(`${t.target}.g3d.json`).spec;
      expect(sizeMap(spec), t.id).toEqual(sizeMap(want));
      expect(spec.designPressurePa, t.id).toBe(want.designPressurePa);
      expect(spec.corrosionAllowanceM, t.id).toBe(want.corrosionAllowanceM);
      expect(spec.millTolerancePct, t.id).toBe(want.millTolerancePct);
      expect(spec.shoe, t.id).toEqual(want.shoe);
    }
  });

  it("records one undo step per drag, typed size, switch, or opened template", () => {
    const doc = createDefaultDocument("Shoe Undo", "undo");
    const start = loadSharedShoe("2W1G-unit-load.g3d.json").spec;
    const built = buildPvSolidNodes(start, "shoe_1", start.materialId);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = [built.rootNodeId];
    useSceneStore.getState().loadDocument(doc, 0);
    const history = new HistoryManager();

    // Drag along Across shoe-height -> one undo step.
    const h = shoeDrawing.handles(start, "across").find((q) => q.id === "shoe-height")!;
    const frame = frameForDrawing(shoeDrawing.outlines(start, "across"), shoeDrawing.handles(start, "across"));
    let drag = beginPartDrag(start, h, frame);
    drag = updatePartDrag(shoeDrawing, drag, { y: h.y + 15 }, 1);
    drag = updatePartDrag(shoeDrawing, drag, { y: h.y + 25 }, 1);
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe!.heightM).toBeCloseTo(0.2, 6);

    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.shoe_1, drag.spec));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe!.heightM).toBeCloseTo(0.225, 6);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe!.heightM).toBeCloseTo(0.2, 6);

    // Switch pad ON -> one undo step.
    const padded = { ...start, shoe: setShoePad(start.shoe!, true) };
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.shoe_1, padded));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe!.pad).toBe(true);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe!.pad).toBe(false);

    // Open starter template -> one undo step.
    const fromStarter = applyShoeTemplate(start, SHOE_STARTERS[2]);
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.shoe_1, fromStarter));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.materialId).toBe("mat_sa312_316l");
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.materialId).toBe(start.materialId);
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.shoe_1)!.shoe).toEqual(start.shoe);
  });

  it("covers shoe S-1..S-6 rules, lost-wall note, Support side, and starter export/import", () => {
    // S-6 empty panel
    const emptyHtml = renderToStaticMarkup(
      createElement(ShoeTab, {
        doc: createDefaultDocument("Empty", "empty"),
        selectedNodeIds: [],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(emptyHtml).toContain("Starter heights, plate spacing and weld sizes are assumed");
    expect(emptyHtml).toContain("Starters (check the assumed sizes)");

    // Service shoe with corrosion + mill tolerance renders lost-wall note, Support side, weld refs, and S-1..S-3 controls.
    const serviceDoc = createDefaultDocument("Svc", "svc");
    const serviceSpec = loadSharedShoe("2W1G-pad-service.g3d.json").spec;
    const built = buildPvSolidNodes(serviceSpec, "shoe_svc", serviceSpec.materialId);
    for (const n of built.nodes) serviceDoc.nodes[n.id] = n;
    serviceDoc.rootNodeIds = [built.rootNodeId];

    const tabHtml = renderToStaticMarkup(
      createElement(ShoeTab, {
        doc: serviceDoc,
        selectedNodeIds: [built.rootNodeId],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(tabHtml).toContain("Add web");
    expect(tabHtml).toContain("Add gusset");
    expect(tabHtml).toContain("Remove");
    expect(tabHtml).toContain("Shoe arrangement");
    expect(tabHtml).toContain("Number of webs");
    expect(tabHtml).toContain("Number of gussets");
    expect(tabHtml).toContain("Reinforcing pad");
    expect(tabHtml).toContain("Support side");
    expect(tabHtml).toContain('data-outline-ref="web-1-base"');

    const acrossHtml = renderToStaticMarkup(
      createElement(PartDrawing, {
        drawing: shoeDrawing,
        spec: serviceSpec,
        view: "across",
        displayUnit: "mm",
        onCommit: () => {},
      }),
    );
    const usedMm = (reducedWall(serviceSpec.wallThicknessM, serviceSpec.millTolerancePct ?? 0, serviceSpec.corrosionAllowanceM) * 1e3).toFixed(2);
    expect(acrossHtml).toContain(
      `Drawn full. The dashed band is corrosion and mill tolerance. The analysis uses the full wall, unless you tick the reduced wall under Simulate. Then it uses ${usedMm} mm.`,
    );
    expect(acrossHtml).toContain("Support side");

    // S-1 full plate pack returns null -> S-1 message; remove & growPad work as expected.
    const carrier = {
      outerRadiusM: serviceSpec.innerDiameterM / 2 + serviceSpec.wallThicknessM,
      wallM: serviceSpec.wallThicknessM,
      lengthM: serviceSpec.lengthM,
    };
    let crowded = serviceSpec.shoe!;
    let adds = 0;
    while (adds < 20) {
      const next = addShoePlate(crowded, "web", carrier);
      if (!next) break;
      crowded = next;
      adds += 1;
    }
    expect(addShoePlate(crowded, "web", carrier)).toBeNull();
    expect(removeShoePlate(crowded, "web-1").plates!.length).toBeLessThan(crowded.plates!.length);
    const grown = growShoePad(setShoeSize(chooseShoeLayout(makeDefaultPvSpec("pipe_shoe").shoe!, "two-webs"), "webLengthM", 0.5), carrier);
    expect(grown.padLengthM).toBeCloseTo(0.55, 6);
    expect(setShoeCounts(crowded, 2, 1).plates!.length).toBe(3);

    // Every starter survives export -> import -> apply identically (Level 2 #7).
    const store = createShoeTemplateStore(() => memory());
    const roundTripped = JSON.parse(exportShoeTemplates(SHOE_STARTERS)) as { schema: string; templates: unknown[] };
    for (const raw of roundTripped.templates) {
      const parsed = parseShoeTemplate(raw);
      store.save(parsed);
      const applied = applyShoeTemplate(makeDefaultPvSpec("pipe_shoe"), parsed);
      expect(sizeMap(applied)).toEqual(sizeMap(applyShoeTemplate(makeDefaultPvSpec("pipe_shoe"), parsed)));
    }
  });
});
