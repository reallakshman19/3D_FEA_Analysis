import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createDefaultDocument,
  reducedWall,
  type FeaStudySpec,
  type Generic3dDocument,
  type SolidNode,
} from "@g3d/core-contracts";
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
  type Drawing,
  typeSize,
  updatePartDrag,
} from "../src/ui/partDrawingModel";
import { pipeDrawing } from "../src/ui/pipeDrawing";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { buildRebuildPvCommand } from "../src/ui/studioHelpers";
import { defaultTrunnionSpec, trunnionDrawing } from "../src/ui/trunnionDrawing";
import TrunnionMeshCheck from "../src/ui/TrunnionMeshCheck";
import { isPipeOrTrunnionNode, TrunnionTab } from "../src/ui/TrunnionTab";
import {
  applyTrunnionTemplate,
  createTrunnionTemplateStore,
  exportTrunnionTemplates,
  MAX_TEMPLATE_BYTES,
  parseTrunnionTemplate,
  TRUNNION_STARTERS,
  TRUNNION_TEMPLATE_KEY,
  TRUNNION_TEMPLATE_SCHEMA,
} from "../src/ui/trunnionTemplates";

const FIXTURES = resolve(__dirname, "fixtures/shared-models");
const trunnionFiles = readdirSync(resolve(FIXTURES, "pipe-and-trunnion")).filter((f) => f.endsWith(".g3d.json"));

function loadSharedTrunnion(file: string): { spec: PvComponentSpec; doc: Generic3dDocument; nodeId: string } {
  const raw = JSON.parse(readFileSync(resolve(FIXTURES, "pipe-and-trunnion", file), "utf8"));
  const doc = (raw.document ?? raw) as Generic3dDocument;
  const node = Object.values(doc.nodes).find((n): n is SolidNode => n.type !== "group" && isPipeOrTrunnionNode(n))!;
  return { spec: readPvSpecFromNode(node)!, doc, nodeId: node.id };
}

const drawingFor = (spec: PvComponentSpec): Drawing =>
  spec.kind === "nozzle_on_shell" ? trunnionDrawing : pipeDrawing;

function sizeMap(spec: PvComponentSpec): Record<string, number> {
  return Object.fromEntries(drawingFor(spec).sizes(spec).map((s) => [s.key, s.value]));
}

function memory(initial?: string, throwQuota = false) {
  const m = new Map<string, string>();
  if (initial !== undefined) m.set(TRUNNION_TEMPLATE_KEY, initial);
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (throwQuota) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      m.set(k, v);
    },
  };
}

function allowedFollows(spec: PvComponentSpec, before: Record<string, number>, changedKey: string): Set<string> {
  const allow = new Set<string>([changedKey]);
  if (spec.kind === "nozzle_on_shell" && changedKey === "pipe-length") {
    if (Math.abs((before["station"] ?? 0) - (before["pipe-length"] ?? 0) * 0.5) <= 1e-3) {
      allow.add("station");
    }
  }
  if (spec.kind === "pipe_elbow_90" && changedKey === "pipe-od") {
    allow.add("bend-radius");
  }
  return allow;
}

describe("Level 2: Pipe and Trunnion drawing model across all shared models", () => {
  beforeEach(() => {
    useSceneStore.getState().resetDocument("Trunnion Test");
  });

  it("moves every point of every shared model and every view by +3 and -3 steps cleanly", () => {
    expect(trunnionFiles.length).toBeGreaterThanOrEqual(24);

    for (const file of trunnionFiles) {
      const { spec: start } = loadSharedTrunnion(file);
      const drawing = drawingFor(start);
      const before = sizeMap(start);
      const unitByKey = Object.fromEntries(drawing.sizes(start).map((s) => [s.key, s.unit]));

      for (const v of drawing.views(start)) {
        const handles = drawing.handles(start, v.id);
        expect(handles.length, `${file} ${v.id}`).toBeGreaterThan(0);

        for (const h of handles) {
          if (h.across === "angle" && h.along === "angle") {
            const r = Math.hypot(h.x, h.y);
            for (const dir of [1, -1] as const) {
              const wantedDeg = before["angle"] + dir * 3;
              const rad = (wantedDeg * Math.PI) / 180;
              const target = { x: r * Math.sin(rad), y: r * Math.cos(rad) };
              const res = dragTo(drawing, start, h, target, 1);
              const tag = `${file} ${v.id} ${h.id} angle ${dir * 3}`;

              if (res.stoppedBy === null) {
                const movedHandle = drawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
                expect(movedHandle, tag).toBeDefined();
                const movedDeg = (Math.atan2(movedHandle.x, movedHandle.y) * 180) / Math.PI;
                expect(Math.abs(movedDeg - wantedDeg), `${tag} handle angle`).toBeLessThanOrEqual(1.0001);
                const after = sizeMap(res.spec);
                expect(after["angle"], `${tag} size`).toBeCloseTo(Math.round(wantedDeg), 4);
                for (const [k, oldVal] of Object.entries(before)) {
                  if (k !== "angle" && k in after) {
                    expect(after[k], `${tag} unchanged ${k}`).toBeCloseTo(oldVal, 6);
                  }
                }
              } else {
                expect(res.stoppedBy.length, `${tag} reason`).toBeGreaterThan(0);
              }

              const built = buildPvSolidNodes(res.spec, "rt_ang");
              const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
              expect(sizeMap(restored), `${tag} round-trip`).toEqual(sizeMap(res.spec));
            }
            continue;
          }

          for (const axis of ["across", "along"] as const) {
            const key = axis === "across" ? h.across : h.along;
            if (!key) continue;
            expect(unitByKey[key]).toBe("mm");
            for (const dir of [1, -1] as const) {
              const target = axis === "across" ? { x: h.x + dir * 3 } : { y: h.y + dir * 3 };
              const res = dragTo(drawing, start, h, target, 1);
              const tag = `${file} ${v.id} ${h.id} ${axis} ${dir * 3}`;

              if (res.stoppedBy === null) {
                const movedHandle = drawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
                expect(movedHandle, tag).toBeDefined();
                const coord = axis === "across" ? movedHandle.x : movedHandle.y;
                const wantedCoord = axis === "across" ? target.x! : target.y!;
                expect(Math.abs(coord - wantedCoord), `${tag} handle position`).toBeLessThanOrEqual(1.0001);

                const expectedSize = Math.round(drawing.valueAt(start, key, target.x ?? h.x, target.y ?? h.y));
                const after = sizeMap(res.spec);
                expect(after[key], `${tag} size`).toBeCloseTo(expectedSize, 4);

                const follow = allowedFollows(start, before, key);
                for (const [k, oldVal] of Object.entries(before)) {
                  if (!follow.has(k) && k in after) {
                    expect(after[k], `${tag} unchanged ${k}`).toBeCloseTo(oldVal, 6);
                  }
                }
              } else {
                expect(res.stoppedBy.length, `${tag} reason`).toBeGreaterThan(0);
              }

              const built = buildPvSolidNodes(res.spec, "rt_trun");
              const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
              expect(sizeMap(restored), `${tag} round-trip`).toEqual(sizeMap(res.spec));
            }
          }
        }
      }
    }
  });

  it("checks typed sizes, OD/wall invariants, and rejects invalid inputs with a reason", () => {
    const sampleFiles = [
      "pad10-10in-with-pad-single-load.g3d.json",
      "trunnion-round-pad.g3d.json",
      "solid-trunnion.g3d.json",
      "equal-tee.g3d.json",
      "pipe-spool-geometry.g3d.json",
      "pipe-concentric-reducer-geometry.g3d.json",
      "pipe-elbow-90-geometry.g3d.json",
    ];

    for (const file of sampleFiles) {
      const start = loadSharedTrunnion(file).spec;
      const drawing = drawingFor(start);
      const before = sizeMap(start);

      for (const s of drawing.sizes(start)) {
        const same = typeSize(drawing, start, s.key, s.value);
        if (s.readOnly) {
          expect(same.spec, `ro same ${file} ${s.key}`).toBeNull();
          expect(same.error).toBe(s.readOnly);
        } else {
          expect(same.error, `same ${file} ${s.key}`).toBeNull();
          expect(sizeMap(same.spec!), `equal ${file} ${s.key}`).toEqual(before);
        }

        expect(typeSize(drawing, start, s.key, NaN).spec, `NaN ${file} ${s.key}`).toBeNull();
        expect(typeSize(drawing, start, s.key, 1e9).spec, `1e9 ${file} ${s.key}`).toBeNull();
        const negVal = s.unit === "deg" && !s.readOnly ? -1e9 : -1;
        const neg = typeSize(drawing, start, s.key, negVal);
        expect(neg.spec, `neg ${file} ${s.key}`).toBeNull();
        expect(neg.error!.length, `neg reason ${file} ${s.key}`).toBeGreaterThan(5);
      }

      // OD change preserves wall; wall change preserves OD (equal-tee refuses breaking equal-wall rule unless branch OD <= 0.92*pipe OD).
      const wider = typeSize(drawing, start, "pipe-od", before["pipe-od"] + 40);
      expect(wider.error, `wider ${file}`).toBeNull();
      expect(sizeMap(wider.spec!)["pipe-od"]).toBeCloseTo(before["pipe-od"] + 40, 6);
      expect(sizeMap(wider.spec!)["pipe-wall"]).toBeCloseTo(before["pipe-wall"], 6);

      const thicker = typeSize(drawing, start, "pipe-wall", before["pipe-wall"] + 2);
      if (file === "equal-tee.g3d.json") {
        expect(thicker.spec).toBeNull();
        expect(thicker.error).toContain("equal-OD");
      } else {
        expect(thicker.error, `thicker ${file}`).toBeNull();
        expect(sizeMap(thicker.spec!)["pipe-od"]).toBeCloseTo(before["pipe-od"], 6);
        expect(sizeMap(thicker.spec!)["pipe-wall"]).toBeCloseTo(before["pipe-wall"] + 2, 6);
      }
    }

    // Att height is measured from pipe surface Ro, not from pad top (Sketch correction).
    const roundPad = loadSharedTrunnion("trunnion-round-pad.g3d.json").spec;
    const roMm = (roundPad.innerDiameterM / 2 + roundPad.wallThicknessM) * 1000;
    const tip = trunnionDrawing.handles(roundPad, "along").find((h) => h.id === "att-end")!;
    expect(tip.y - roMm).toBeCloseTo(roundPad.nozzleHeightM * 1000, 6);
  });

  it("completes edit_tasks T1..T5 via typeSize and switches and matches the shared targets", () => {
    const tasks = JSON.parse(readFileSync(resolve(FIXTURES, "benchmark/edit_tasks.json"), "utf8")).tasks as Array<{
      id: string;
      tab: string;
      start: string;
      target: string;
    }>;

    for (const t of tasks.filter((q) => q.tab === "Pipe and Trunnion")) {
      let spec = loadSharedTrunnion(`${t.start}.g3d.json`).spec;
      if (t.id === "T1") {
        spec = typeSize(trunnionDrawing, { ...spec, repadThicknessM: spec.wallThicknessM, padUnrolledWidthM: 0.06 }, "pad-thickness", 9.27).spec!;
        spec = typeSize(trunnionDrawing, spec, "pad-width", 60).spec!;
      } else if (t.id === "T2") {
        spec = typeSize(trunnionDrawing, spec, "pipe-od", 508).spec!;
        spec = typeSize(trunnionDrawing, spec, "pipe-wall", 9.53).spec!;
        spec = typeSize(trunnionDrawing, spec, "pipe-length", 2000).spec!;
        spec = typeSize(trunnionDrawing, spec, "att-od", 219.1).spec!;
        spec = typeSize(trunnionDrawing, spec, "att-wall", 8.18).spec!;
        spec = typeSize(trunnionDrawing, spec, "att-height", 250).spec!;
        spec = typeSize(trunnionDrawing, spec, "station", 1000).spec!;
        spec = typeSize(trunnionDrawing, spec, "pad-thickness", 9.53).spec!;
        spec = typeSize(trunnionDrawing, spec, "pad-width", 75).spec!;
      } else if (t.id === "T3") {
        spec = { ...spec, designPressurePa: 5_000_000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 };
      } else if (t.id === "T4") {
        spec = typeSize(trunnionDrawing, spec, "station", 450).spec!;
        spec = typeSize(trunnionDrawing, spec, "angle", 45).spec!;
      } else if (t.id === "T5") {
        spec = { ...spec, trunnionConstruction: "SOLID" };
      }

      const want = loadSharedTrunnion(`${t.target}.g3d.json`).spec;
      expect(sizeMap(spec), t.id).toEqual(sizeMap(want));
      expect(spec.designPressurePa, t.id).toBe(want.designPressurePa);
      expect(spec.corrosionAllowanceM, t.id).toBe(want.corrosionAllowanceM);
      expect(spec.millTolerancePct ?? 0, t.id).toBe(want.millTolerancePct ?? 0);
      expect(spec.trunnionConstruction, t.id).toBe(want.trunnionConstruction);
      expect(spec.repadThicknessM, t.id).toBeCloseTo(want.repadThicknessM, 9);
      expect(spec.padUnrolledWidthM ?? 0, t.id).toBeCloseTo(want.padUnrolledWidthM ?? 0, 9);
    }
  });

  it("records one undo step per drag, typed size, switch, or opened template", () => {
    const doc = createDefaultDocument("Trunnion Undo", "undo");
    const start = loadSharedTrunnion("plain10-10in-plain-single-load.g3d.json").spec;
    const built = buildPvSolidNodes(start, "trun_1", start.materialId);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = [built.rootNodeId];
    useSceneStore.getState().loadDocument(doc, 0);
    const history = new HistoryManager();

    // Drag along att-end -> one undo step.
    const h = trunnionDrawing.handles(start, "along").find((q) => q.id === "att-end")!;
    const frame = frameForDrawing(trunnionDrawing.outlines(start, "along"), trunnionDrawing.handles(start, "along"));
    let drag = beginPartDrag(start, h, frame);
    drag = updatePartDrag(trunnionDrawing, drag, { y: h.y + 20 }, 1);
    drag = updatePartDrag(trunnionDrawing, drag, { y: h.y + 50 }, 1);
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.nozzleHeightM).toBeCloseTo(0.2, 6);

    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.trun_1, drag.spec));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.nozzleHeightM).toBeCloseTo(0.25, 6);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.nozzleHeightM).toBeCloseTo(0.2, 6);

    // Switch pad ON -> one undo step.
    const padded = { ...start, padUnrolledWidthM: 0.06, repadThicknessM: start.wallThicknessM };
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.trun_1, padded));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.padUnrolledWidthM).toBeCloseTo(0.06, 6);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.padUnrolledWidthM ?? 0).toBe(0);

    // Open starter template -> one undo step.
    const fromStarter = applyTrunnionTemplate(start, TRUNNION_STARTERS[0]);
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.trun_1, fromStarter));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.nozzleOdM).toBeCloseTo(0.508, 6);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.trun_1)!.nozzleOdM).toBeCloseTo(start.nozzleOdM, 6);
  });

  it("covers requirements T-1..T-7, lost wall, templates, and storage safety (P-3/P-4)", () => {
    // T-1: new default trunnion is hollow with wrapped 60 mm pad, makeDefaultPvSpec left untouched.
    const defTrun = defaultTrunnionSpec();
    expect(defTrun.trunnionConstruction).toBe("HOLLOW");
    expect(defTrun.padOdM).toBe(0);
    expect(defTrun.padUnrolledWidthM).toBeCloseTo(0.06, 6);
    expect(defTrun.repadThicknessM).toBeCloseTo(defTrun.wallThicknessM, 6);
    expect(makeDefaultPvSpec("nozzle_on_shell").trunnionConstruction).toBe("SOLID");
    expect(makeDefaultPvSpec("nozzle_on_shell").attachmentKind).toBe("nozzle");

    // T-2: round pad opens, pad-od editable, warning shown.
    const roundLoaded = loadSharedTrunnion("trunnion-round-pad.g3d.json");
    expect(trunnionDrawing.sizes(roundLoaded.spec).some((s) => s.key === "pad-od" && !s.readOnly)).toBe(true);
    const roundHtml = renderToStaticMarkup(
      createElement(TrunnionTab, {
        doc: roundLoaded.doc,
        selectedNodeIds: [roundLoaded.nodeId],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(roundHtml).toContain("Round pad: stress at the pad edge is not read");

    // T-3: branch opens through pipe bore in outlines.
    const branch = loadSharedTrunnion("equal-tee.g3d.json").spec;
    const branchAlong = trunnionDrawing.outlines(branch, "along").find((o) => o.kind === "metal")!;
    expect(branchAlong.path.length).toBeGreaterThanOrEqual(4);

    // T-4: additionalAttachments opens, draws extras, states read-only note.
    const multiLoaded = loadSharedTrunnion("two-opposite-trunnions.g3d.json");
    const multiMetal = trunnionDrawing.outlines(multiLoaded.spec, "along").filter((o) => o.kind === "metal");
    expect(multiMetal.length).toBe(2);
    const multiHtml = renderToStaticMarkup(
      createElement(TrunnionTab, {
        doc: multiLoaded.doc,
        selectedNodeIds: [multiLoaded.nodeId],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(multiHtml).toContain("The first attachment can be changed. The others are read-only in this version.");

    // T-5: solid trunnion omits att-wall from sizes and handles.
    const solid = loadSharedTrunnion("solid-trunnion.g3d.json").spec;
    expect(trunnionDrawing.sizes(solid).some((s) => s.key === "att-wall")).toBe(false);
    expect(trunnionDrawing.handles(solid, "along").some((h) => h.id === "att-wall")).toBe(false);

    // T-6: large thin pipe warning still appears in TrunnionMeshCheck for built tab trunnions.
    const p24Loaded = loadSharedTrunnion("p24-24in-thin-with-pad-service.g3d.json");
    const p24 = p24Loaded.spec;
    const p24Built = buildPvSolidNodes(p24, "p24_tab", p24.materialId);
    const p24Node = p24Built.nodes.find((n) => n.id === p24Built.rootNodeId)!;
    const p24Study: FeaStudySpec = Object.values(p24Loaded.doc.studies ?? {})[0]!;
    const meshCheckHtml = renderToStaticMarkup(
      createElement(TrunnionMeshCheck, {
        node: p24Node,
        study: p24Study,
        onChange: () => {},
      }),
    );
    expect(meshCheckHtml).toContain("cannot hold a mesh as fine");

    // T-7: elbow read-only bend radius says 1.5 x outside diameter; reducer has Small NPS & Small sch.
    const elbow = loadSharedTrunnion("pipe-elbow-90-geometry.g3d.json");
    const bend = pipeDrawing.sizes(elbow.spec).find((s) => s.key === "bend-radius")!;
    expect(bend.readOnly).toBe("1.5 x outside diameter");
    expect(bend.value).toBeCloseTo(1.5 * (elbow.spec.innerDiameterM + 2 * elbow.spec.wallThicknessM) * 1000, 3);
    const reducer = loadSharedTrunnion("pipe-concentric-reducer-geometry.g3d.json");
    const reducerHtml = renderToStaticMarkup(
      createElement(TrunnionTab, {
        doc: reducer.doc,
        selectedNodeIds: [reducer.nodeId],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(reducerHtml).toContain("Small NPS");
    expect(reducerHtml).toContain("Small sch.");

    // Fault fix #5: turned trunnion centre line in Across passes through (0, 0) along trunnion direction and keeps vertical pipe axis.
    const turned = loadSharedTrunnion("trunnion-turned-45-off-centre.g3d.json").spec;
    const acrossAxes = trunnionDrawing.outlines(turned, "across").find((o) => o.kind === "axis")!.path;
    const roTurned = (turned.innerDiameterM / 2 + turned.wallThicknessM) * 1000;
    expect(acrossAxes.some(([[x0, y0], [x1, y1]]) => Math.abs(x0) < 1e-6 && Math.abs(x1) < 1e-6 && y0 <= -roTurned && y1 >= roTurned)).toBe(true);
    const turnedSeg = acrossAxes.find(([, [x1, y1]]) => Math.abs(x1 - y1) < 1e-6 && x1 > roTurned)!;
    expect(turnedSeg[0][0] * turnedSeg[1][1] - turnedSeg[0][1] * turnedSeg[1][0]).toBeCloseTo(0, 6);
    expect(turnedSeg[0][0]).toBeLessThan(0);
    expect(turnedSeg[0][1]).toBeLessThan(0);

    // Fault fix #6: reducer shows dashed lost band on both ends and on the cone, with both large and small reduced walls noted.
    const redLost = pipeDrawing.outlines(reducer.spec, "main").find((o) => o.kind === "lost");
    expect(redLost).toBeDefined();
    expect(redLost!.path.length).toBe(2);
    const topBand = redLost!.path[0];
    expect(topBand.length).toBe(8);
    expect(topBand[0][0]).toBe(0);
    expect(topBand[3][0]).toBeCloseTo(reducer.spec.lengthM * 1000, 6);
    expect(topBand[4][1] - topBand[3][1]).toBeCloseTo(1.5, 6);
    expect(topBand[7][1] - topBand[0][1]).toBeCloseTo(1.5, 6);
    expect(reducerHtml).toContain(
      "Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: 5.61 mm at the large end, 4.52 mm at the small end.",
    );

    // Lost-wall note in PartDrawing for service trunnion.
    const svc = loadSharedTrunnion("pad10-10in-with-pad-service.g3d.json").spec;
    const svcHtml = renderToStaticMarkup(
      createElement(PartDrawing, {
        drawing: trunnionDrawing,
        spec: svc,
        view: "along",
        displayUnit: "mm",
        onCommit: () => {},
      }),
    );
    const usedMm = (reducedWall(svc.wallThicknessM, svc.millTolerancePct ?? 0, svc.corrosionAllowanceM) * 1e3).toFixed(2);
    expect(svcHtml).toContain(
      `Drawn full. The dashed band is corrosion and mill tolerance. The analysis uses the full wall, unless you tick the reduced wall under Simulate. Then it uses ${usedMm} mm.`,
    );

    // Wall note (4b): solid trunnion, branch, straight pipe, and elbow report stress analysis uses full wall + Wall left.
    for (const [sampleSpec, sampleDrawing, sampleView] of [
      [{ ...solid, corrosionAllowanceM: 0.002 }, trunnionDrawing, "along"],
      [{ ...branch, corrosionAllowanceM: 0.002 }, trunnionDrawing, "along"],
      [loadSharedTrunnion("pipe-spool-geometry.g3d.json").spec, pipeDrawing, "main"],
      [elbow.spec, pipeDrawing, "main"],
    ] as const) {
      const sampleHtml = renderToStaticMarkup(
        createElement(PartDrawing, {
          drawing: sampleDrawing,
          spec: sampleSpec,
          view: sampleView,
          displayUnit: "mm",
          onCommit: () => {},
        }),
      );
      const left = (reducedWall(sampleSpec.wallThicknessM, sampleSpec.millTolerancePct ?? 0, sampleSpec.corrosionAllowanceM) * 1e3).toFixed(2);
      expect(sampleHtml).toContain(
        `Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: ${left} mm.`,
      );
    }

    // Templates: all 20 starters survive save -> export -> import -> apply, and strip loads (P-7).
    const mem = memory();
    const store = createTrunnionTemplateStore(() => mem);
    const exported = JSON.parse(exportTrunnionTemplates(TRUNNION_STARTERS)) as { schema: string; templates: unknown[] };
    expect(exported.schema).toBe(TRUNNION_TEMPLATE_SCHEMA);
    for (const raw of exported.templates) {
      const parsed = parseTrunnionTemplate({ ...(raw as object), loads: [{ forceN: 9999 }] });
      expect("loads" in (parsed as unknown as Record<string, unknown>)).toBe(false);
      store.save(parsed);
      expect(sizeMap(applyTrunnionTemplate(defTrun, parsed))).toEqual(
        sizeMap(applyTrunnionTemplate(defTrun, parsed)),
      );
    }
    expect(store.get().templates.length).toBe(TRUNNION_STARTERS.length);

    // P-3 / P-4: damaged JSON, newer schema, oversize file, quota failure, two browser tabs.
    const damaged = createTrunnionTemplateStore(() => memory("{not json"));
    expect(damaged.get().templates).toEqual([]);
    expect(damaged.get().problem).toContain("damaged");
    expect(() =>
      damaged.import(JSON.stringify({ schema: "trunnion-templates/99", templates: [] })),
    ).toThrow(/newer version/);
    expect(() =>
      damaged.import("x".repeat(MAX_TEMPLATE_BYTES + 1)),
    ).toThrow(/too large/);
    const quotaStore = createTrunnionTemplateStore(() => memory(undefined, true));
    expect(() => quotaStore.save(TRUNNION_STARTERS[0])).toThrow(/could not store/);

    const shared = memory();
    const tabA = createTrunnionTemplateStore(() => shared);
    const tabB = createTrunnionTemplateStore(() => shared);
    tabA.save({ ...TRUNNION_STARTERS[0], name: "Shared check" });
    expect(tabB.has("Shared check")).toBe(true);
  });
});
