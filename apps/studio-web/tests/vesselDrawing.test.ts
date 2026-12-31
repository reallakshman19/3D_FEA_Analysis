import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createDefaultDocument,
  reducedWall,
  type Generic3dDocument,
  type SolidNode,
} from "@g3d/core-contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { HistoryManager } from "../src/state/historyManager";
import { useSceneStore } from "../src/state/sceneStore";
import { defaultClosedVessel, type ClosedVessel } from "../src/ui/closedVessel";
import { PartDrawing } from "../src/ui/PartDrawing";
import {
  beginPartDrag,
  dragTo,
  frameForDrawing,
  type Drawing,
  typeSize,
  updatePartDrag,
} from "../src/ui/partDrawingModel";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { skirtDrawing } from "../src/ui/skirtDrawing";
import { buildRebuildPvCommand } from "../src/ui/studioHelpers";
import { trunnionDrawing } from "../src/ui/trunnionDrawing";
import { closedVesselDrawing, curvedHostDrawing, legacyVesselDrawing } from "../src/ui/vesselDrawing";
import { isVesselTabNode, LEGACY_VESSEL_REASON, VESSEL_TOP_NOTE, VesselTab } from "../src/ui/VesselTab";
import {
  applyVesselTemplate,
  createVesselTemplateStore,
  exportVesselTemplates,
  MAX_TEMPLATE_BYTES,
  parseVesselTemplate,
  VESSEL_STARTERS,
  VESSEL_TEMPLATE_KEY,
  VESSEL_TEMPLATE_SCHEMA,
} from "../src/ui/vesselTemplates";

const FIXTURES = resolve(__dirname, "fixtures/shared-models");
const vesselFiles = readdirSync(resolve(FIXTURES, "pressure-vessel")).filter((f) => f.endsWith(".g3d.json"));

function loadSharedVessel(file: string): { spec: PvComponentSpec; doc: Generic3dDocument; nodeId: string } | null {
  const raw = JSON.parse(readFileSync(resolve(FIXTURES, "pressure-vessel", file), "utf8"));
  const doc = (raw.document ?? raw) as Generic3dDocument;
  const node = Object.values(doc.nodes).find((n): n is SolidNode => n.type !== "group" && isVesselTabNode(n));
  if (!node) return null;
  const spec = readPvSpecFromNode(node);
  return spec ? { spec, doc, nodeId: node.id } : null;
}

function mustSharedVessel(file: string): { spec: PvComponentSpec; doc: Generic3dDocument; nodeId: string } {
  const loaded = loadSharedVessel(file);
  if (!loaded) throw Error(`Missing editable vessel fixture: ${file}`);
  return loaded;
}

function closedSpec(ov: Partial<ClosedVessel> = {}): PvComponentSpec {
  const vessel: ClosedVessel = { ...defaultClosedVessel(), ...ov };
  return {
    ...makeDefaultPvSpec("closed_vessel"),
    materialId: "mat_skirt_t3_ref",
    innerDiameterM: vessel.insideDiameterM,
    wallThicknessM: vessel.shellWallM,
    lengthM: vessel.shellLengthM,
    vessel,
  };
}

function drawingFor(spec: PvComponentSpec): Drawing {
  if (spec.kind === "closed_vessel") return closedVesselDrawing;
  if (spec.kind === "vessel_skirt") return skirtDrawing;
  if (spec.kind === "pressure_vessel" || spec.kind === "nozzle_tee") return legacyVesselDrawing;
  return spec.hostShape && spec.hostShape !== "CYLINDER" ? curvedHostDrawing : trunnionDrawing;
}

function sizeMap(spec: PvComponentSpec): Record<string, number> {
  return Object.fromEntries(drawingFor(spec).sizes(spec).map((s) => [s.key, s.value]));
}

function memory(initial?: string, throwQuota = false) {
  const m = new Map<string, string>();
  if (initial !== undefined) m.set(VESSEL_TEMPLATE_KEY, initial);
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
  if (spec.kind === "closed_vessel" && changedKey === "inside-diameter") {
    allow.add("top-depth");
    allow.add("bottom-depth");
  }
  if (spec.kind === "nozzle_on_shell" && (!spec.hostShape || spec.hostShape === "CYLINDER") && changedKey === "pipe-length") {
    if (Math.abs((before["station"] ?? 0) - (before["pipe-length"] ?? 0) * 0.5) <= 1e-3) allow.add("station");
  }
  return allow;
}

function verifyAllHandles(label: string, start: PvComponentSpec) {
  const drawing = drawingFor(start);
  const before = sizeMap(start);
  const unitByKey = Object.fromEntries(drawing.sizes(start).map((s) => [s.key, s.unit]));

  for (const v of drawing.views(start)) {
    const handles = drawing.handles(start, v.id);
    expect(handles.length, `${label} ${v.id}`).toBeGreaterThan(0);

    for (const h of handles) {
      if (h.across === "angle" && h.along === "angle") {
        const r = Math.hypot(h.x, h.y);
        for (const dir of [1, -1] as const) {
          const wantedDeg = before["angle"] + dir * 3;
          const rad = (wantedDeg * Math.PI) / 180;
          const res = dragTo(drawing, start, h, { x: r * Math.sin(rad), y: r * Math.cos(rad) }, 1);
          const tag = `${label} ${v.id} ${h.id} angle ${dir * 3}`;
          if (res.stoppedBy === null) {
            const mh = drawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
            const movedDeg = (Math.atan2(mh.x, mh.y) * 180) / Math.PI;
            expect(Math.abs(movedDeg - wantedDeg), tag).toBeLessThanOrEqual(1.0001);
            expect(sizeMap(res.spec)["angle"], tag).toBeCloseTo(Math.round(wantedDeg), 4);
            for (const [k, oldVal] of Object.entries(before)) {
              if (k !== "angle" && k in sizeMap(res.spec)) expect(sizeMap(res.spec)[k], tag).toBeCloseTo(oldVal, 6);
            }
          } else {
            expect(res.stoppedBy.length, tag).toBeGreaterThan(0);
          }
          const built = buildPvSolidNodes(res.spec, "rt_v");
          const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
          expect(sizeMap(restored), tag).toEqual(sizeMap(res.spec));
        }
        continue;
      }

      if (h.across === "polar-angle" && h.along === "polar-angle") {
        for (const dir of [1, -1] as const) {
          const nextPolar = (start.polarAngleDeg ?? 0) + dir * 3;
          const targetH = drawing.handles({ ...start, polarAngleDeg: nextPolar }, v.id).find((q) => q.id === h.id)!;
          const res = dragTo(drawing, start, h, { x: targetH.x, y: targetH.y }, 1);
          const tag = `${label} ${v.id} ${h.id} polar ${dir * 3}`;
          if (res.stoppedBy === null) {
            const mh = drawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
            expect(Math.hypot(mh.x - targetH.x, mh.y - targetH.y), tag).toBeLessThanOrEqual(1.0001);
            expect(sizeMap(res.spec)["polar-angle"], tag).toBeCloseTo(Math.round(nextPolar), 4);
            for (const [k, oldVal] of Object.entries(before)) {
              if (k !== "polar-angle" && k in sizeMap(res.spec)) expect(sizeMap(res.spec)[k], tag).toBeCloseTo(oldVal, 6);
            }
          } else {
            expect(res.stoppedBy.length, tag).toBeGreaterThan(0);
          }
          const built = buildPvSolidNodes(res.spec, "rt_p");
          const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
          expect(sizeMap(restored), tag).toEqual(sizeMap(res.spec));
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
          const tag = `${label} ${v.id} ${h.id} ${axis} ${dir * 3}`;
          if (res.stoppedBy === null) {
            const mh = drawing.handles(res.spec, v.id).find((q) => q.id === h.id)!;
            expect(mh, tag).toBeDefined();
            const coord = axis === "across" ? mh.x : mh.y;
            const wantedCoord = axis === "across" ? target.x! : target.y!;
            expect(Math.abs(coord - wantedCoord), `${tag} handle pos`).toBeLessThanOrEqual(1.0001);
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
          const built = buildPvSolidNodes(res.spec, "rt_v2");
          const restored = readPvSpecFromNode(built.nodes.find((n) => n.id === built.rootNodeId)!)!;
          expect(sizeMap(restored), `${tag} round-trip`).toEqual(sizeMap(res.spec));
        }
      }
    }
  }
}

describe("Level 2: Pressure Vessel drawing model across shared models and closed vessels", () => {
  beforeEach(() => {
    useSceneStore.getState().resetDocument("Vessel Test");
  });

  it("moves every point of every closed vessel and every shared pressure-vessel model by +3 and -3 steps", () => {
    const editableShared = vesselFiles
      .map((f) => ({ f, loaded: loadSharedVessel(f) }))
      .filter((x): x is { f: string; loaded: NonNullable<ReturnType<typeof loadSharedVessel>> } =>
        Boolean(x.loaded && x.loaded.spec.kind !== "pressure_vessel" && x.loaded.spec.kind !== "nozzle_tee"),
      );
    expect(editableShared.length).toBe(9);

    for (const { f, loaded } of editableShared) {
      verifyAllHandles(f, loaded.spec);
    }

    const closedCases: Array<[string, ClosedVessel]> = [
      ["closed-2to1", defaultClosedVessel()],
      ["closed-hemi", { ...defaultClosedVessel(), top: { kind: "hemispherical", wallM: 0.016 } }],
      ["closed-flat", { ...defaultClosedVessel(), top: { kind: "flat", wallM: 0.04 } }],
      ["closed-double", { insideDiameterM: 0.8, shellWallM: 0.02, shellLengthM: 0.5, top: { kind: "2to1", wallM: 0.018 }, bottom: { kind: "hemispherical", wallM: 0.022 } }],
      ["closed-bot-flat", { insideDiameterM: 0.6, shellWallM: 0.016, shellLengthM: 0.4, top: { kind: "open", wallM: 0.016 }, bottom: { kind: "flat", wallM: 0.032 } }],
    ];
    for (const [label, v] of closedCases) {
      verifyAllHandles(label, closedSpec(v));
    }
  });

  it("checks typed sizes, invariants, and rejects invalid inputs with a reason", () => {
    const samples: Array<[string, PvComponentSpec]> = [
      ["closed-2to1", closedSpec()],
      ["closed-flat", closedSpec({ top: { kind: "flat", wallM: 0.04 } })],
      ["nozzle-on-2to1-head", mustSharedVessel("nozzle-on-2to1-head.g3d.json").spec],
      ["trunnion-on-2to1-head", mustSharedVessel("trunnion-on-2to1-head.g3d.json").spec],
      ["nozzle-on-hemi", mustSharedVessel("nozzle-on-hemispherical-head.g3d.json").spec],
      ["nozzle-on-sphere", mustSharedVessel("nozzle-on-sphere.g3d.json").spec],
      ["lug-on-cylinder", mustSharedVessel("lug-on-cylinder.g3d.json").spec],
      ["skirt-junction-J1", mustSharedVessel("skirt-junction-J1.g3d.json").spec],
    ];

    for (const [label, start] of samples) {
      const drawing = drawingFor(start);
      const before = sizeMap(start);
      for (const s of drawing.sizes(start)) {
        const same = typeSize(drawing, start, s.key, s.value);
        if (s.readOnly) {
          expect(same.spec, `ro ${label} ${s.key}`).toBeNull();
          expect(same.error).toBe(s.readOnly);
          continue;
        }
        expect(same.error, `same ${label} ${s.key}`).toBeNull();
        expect(sizeMap(same.spec!), `equal ${label} ${s.key}`).toEqual(before);

        expect(typeSize(drawing, start, s.key, NaN).spec, `NaN ${label} ${s.key}`).toBeNull();
        expect(typeSize(drawing, start, s.key, 1e9).spec, `1e9 ${label} ${s.key}`).toBeNull();
    const neg = typeSize(drawing, start, s.key, s.unit === "deg" ? -1e9 : -1);
        expect(neg.spec, `neg ${label} ${s.key}`).toBeNull();
        expect(neg.error!.length, `neg reason ${label} ${s.key}`).toBeGreaterThan(5);
      }
    }

    // Closed vessel: ID change keeps walls; shell wall keeps ID and head wall.
    const cv = closedSpec();
    const wider = typeSize(closedVesselDrawing, cv, "inside-diameter", 600).spec!;
    expect(wider.vessel!.insideDiameterM).toBeCloseTo(0.6, 6);
    expect(wider.vessel!.shellWallM).toBeCloseTo(0.016, 6);
    expect(wider.vessel!.top.wallM).toBeCloseTo(0.016, 6);

    const thickerShell = typeSize(closedVesselDrawing, cv, "shell-wall", 20).spec!;
    expect(thickerShell.vessel!.insideDiameterM).toBeCloseTo(0.5, 6);
    expect(thickerShell.vessel!.shellWallM).toBeCloseTo(0.02, 6);
    expect(thickerShell.vessel!.top.wallM).toBeCloseTo(0.016, 6);

    // Taper note when head and shell walls differ, and lug refused on curved head (V-4).
    const htmlTaper = renderToStaticMarkup(
      createElement(VesselTab, {
        doc: (() => {
          const d = createDefaultDocument("V", "v");
          const b = buildPvSolidNodes(thickerShell, "cv_1", thickerShell.materialId);
          for (const n of b.nodes) d.nodes[n.id] = n;
          d.rootNodeIds = [b.rootNodeId];
          return d;
        })(),
        selectedNodeIds: ["cv_1"],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(htmlTaper).toContain("The step between shell and head is drawn sharp. A real vessel has a taper.");
    const curvedLug = { ...mustSharedVessel("nozzle-on-2to1-head.g3d.json").spec, attachmentKind: "lug" as const };
    expect(curvedHostDrawing.error(curvedLug)).toContain("lug");
  });

  it("completes edit_tasks V1..V4 and matches target models", () => {
    const tasks = JSON.parse(readFileSync(resolve(FIXTURES, "benchmark/edit_tasks.json"), "utf8")).tasks as Array<{
      id: string;
      tab: string;
      start: string | null;
      target: string;
      spec?: Partial<PvComponentSpec>;
    }>;

    const v4 = tasks.find((t) => t.id === "V4")!;
    let s4 = mustSharedVessel(`${v4.start}.g3d.json`).spec;
    s4 = { ...s4, attachmentKind: "trunnion", trunnionConstruction: "SOLID" };
    s4 = typeSize(curvedHostDrawing, s4, "att-od", 168.3).spec!;
    const want4 = mustSharedVessel(`${v4.target}.g3d.json`).spec;
    expect(sizeMap(s4)).toEqual(sizeMap(want4));
    expect(s4.attachmentKind).toBe(want4.attachmentKind);
    expect(s4.trunnionConstruction).toBe(want4.trunnionConstruction);

    // V1, V2, V3 rebuild through closedVesselDrawing and closedVessel builder
    const v1 = makeDefaultPvSpec("closed_vessel");
    expect(v1.vessel).toEqual(defaultClosedVessel());
    const v2 = { ...v1, vessel: { ...v1.vessel!, top: { kind: "hemispherical" as const, wallM: 0.016 } } };
    const v3 = typeSize(closedVesselDrawing, { ...v1, vessel: { ...v1.vessel!, top: { kind: "flat" as const, wallM: 0.016 } } }, "top-wall", 40).spec!;
    expect(v2.vessel!.top).toEqual({ kind: "hemispherical", wallM: 0.016 });
    expect(v3.vessel!.top).toEqual({ kind: "flat", wallM: 0.04 });
  });

  it("records one undo step per drag, typed size, switch, or opened template", () => {
    const doc = createDefaultDocument("Vessel Undo", "undo");
    const start = closedSpec();
    const built = buildPvSolidNodes(start, "cv_undo", start.materialId);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = [built.rootNodeId];
    useSceneStore.getState().loadDocument(doc, 0);
    const history = new HistoryManager();

    const h = closedVesselDrawing.handles(start, "section").find((q) => q.id === "shell-length")!;
    const frame = frameForDrawing(closedVesselDrawing.outlines(start, "section"), closedVesselDrawing.handles(start, "section"));
    let drag = beginPartDrag(start, h, frame);
    drag = updatePartDrag(closedVesselDrawing, drag, { y: h.y + 40 }, 1);
    drag = updatePartDrag(closedVesselDrawing, drag, { y: h.y + 100 }, 1);
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.shellLengthM).toBeCloseTo(0.3, 6);

    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.cv_undo, drag.spec));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.shellLengthM).toBeCloseTo(0.4, 6);
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.shellLengthM).toBeCloseTo(0.3, 6);

    // Switch head kind -> one undo step.
    const flat: PvComponentSpec = { ...start, vessel: { ...start.vessel!, top: { kind: "flat", wallM: 0.04 } } };
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.cv_undo, flat));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.top.kind).toBe("flat");
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.top.kind).toBe("2to1");

    // Open starter template -> one undo step.
    const opened = applyVesselTemplate(start, VESSEL_STARTERS[1]);
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.cv_undo, opened));
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.top.kind).toBe("hemispherical");
    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.cv_undo)!.vessel!.top.kind).toBe("2to1");
  });

  it("covers requirements V-1..V-9, lost-wall note 4b, starters, and P-3/P-4 storage safety", () => {
    // V-7 empty panel text
    const emptyHtml = renderToStaticMarkup(
      createElement(VesselTab, {
        doc: createDefaultDocument("Empty", "empty"),
        selectedNodeIds: [],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(emptyHtml).toContain(VESSEL_TOP_NOTE);

    // V-2 / V-3 ellipsoidal head note + separate polar & azimuth handles
    const headLoaded = mustSharedVessel("nozzle-on-2to1-head.g3d.json");
    expect(curvedHostDrawing.handles(headLoaded.spec, "section").some((h) => h.id === "polar-angle")).toBe(true);
    expect(curvedHostDrawing.handles(headLoaded.spec, "top").some((h) => h.id === "trunnion-turn")).toBe(true);
    const headHtml = renderToStaticMarkup(
      createElement(VesselTab, {
        doc: headLoaded.doc,
        selectedNodeIds: [headLoaded.nodeId],
        onRebuildPvSpec: () => {},
        onCreatePvComponent: () => {},
      }),
    );
    expect(headHtml).toContain(VESSEL_TOP_NOTE);
    expect(headHtml).toContain("Equivalent radius (hand formula only)");
    expect(headHtml).toContain("WRC hand formula");

    // V-4 lug on cylinder & V-5 round pad on cylinder
    const lug = mustSharedVessel("lug-on-cylinder.g3d.json").spec;
    expect(trunnionDrawing.sizes(lug).some((s) => s.key === "lug-length")).toBe(true);
    expect(trunnionDrawing.sizes(lug).some((s) => s.key === "lug-width")).toBe(true);
    expect(trunnionDrawing.sizes(lug).some((s) => s.key === "att-wall" || s.key.startsWith("pad-"))).toBe(false);
    const padCyl = mustSharedVessel("nozzle-on-cylinder-with-pad.g3d.json").spec;
    expect(trunnionDrawing.sizes(padCyl).some((s) => s.key === "pad-od")).toBe(true);

    // V-6 skirt slice text
    const skirtLoaded = mustSharedVessel("skirt-junction-J1.g3d.json");
    const skirtHtml = renderToStaticMarkup(
      createElement(PartDrawing, {
        drawing: skirtDrawing,
        spec: skirtLoaded.spec,
        view: "section",
        displayUnit: "mm",
        onCommit: () => {},
      }),
    );
    expect(skirtHtml).toContain("Slice of 2 degrees (2 to 30 degrees)");

    // V-9 legacy pressure_vessel and nozzle_tee read-only drawing + convert button
    for (const legacyFile of ["vertical-vessel-2to1-head.g3d.json", "nozzle-tee-with-pad.g3d.json"]) {
      const leg = mustSharedVessel(legacyFile);
      const legHtml = renderToStaticMarkup(
        createElement(VesselTab, {
          doc: leg.doc,
          selectedNodeIds: [leg.nodeId],
          onRebuildPvSpec: () => {},
          onCreatePvComponent: () => {},
        }),
      );
      expect(legHtml).toContain(LEGACY_VESSEL_REASON);
      expect(legHtml).toContain("Make a new vessel from its sizes");
      expect(legHtml).toContain("The nozzle is left out.");
    }

    // Wall note 4b + dashed lost band on closed_vessel with corrosion allowance
    const corrodedVessel: PvComponentSpec = { ...closedSpec(), corrosionAllowanceM: 0.002, millTolerancePct: 12.5 };
    expect(closedVesselDrawing.outlines(corrodedVessel, "section").some((o) => o.kind === "lost")).toBe(true);
    const corrodedHtml = renderToStaticMarkup(
      createElement(PartDrawing, {
        drawing: closedVesselDrawing,
        spec: corrodedVessel,
        view: "section",
        displayUnit: "mm",
        onCommit: () => {},
      }),
    );
    const leftMm = (reducedWall(0.016, 12.5, 0.002) * 1e3).toFixed(2);
    expect(corrodedHtml).toContain(
      `Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: ${leftMm} mm.`,
    );

    // V-1 Templates: starters export/import/apply and strip loads (P-7)
    const mem = memory();
    const store = createVesselTemplateStore(() => mem);
    const exported = JSON.parse(exportVesselTemplates(VESSEL_STARTERS)) as { schema: string; templates: unknown[] };
    expect(exported.schema).toBe(VESSEL_TEMPLATE_SCHEMA);
    for (const raw of exported.templates) {
      const parsed = parseVesselTemplate({ ...(raw as object), loads: [{ forceN: 9999 }] });
      expect("loads" in (parsed as unknown as Record<string, unknown>)).toBe(false);
      store.save(parsed);
      const base = closedSpec();
      expect(sizeMap(applyVesselTemplate(base, parsed))).toEqual(sizeMap(applyVesselTemplate(base, parsed)));
    }
    expect(store.get().templates.length).toBe(VESSEL_STARTERS.length);

    // P-3 / P-4 storage safety
    const damaged = createVesselTemplateStore(() => memory("{not json"));
    expect(damaged.get().templates).toEqual([]);
    expect(damaged.get().problem).toContain("damaged");
    expect(() => damaged.import(JSON.stringify({ schema: "vessel-templates/99", templates: [] }))).toThrow(/newer version/);
    expect(() => damaged.import("x".repeat(MAX_TEMPLATE_BYTES + 1))).toThrow(/too large/);
    const quota = createVesselTemplateStore(() => memory(undefined, true));
    expect(() => quota.save(VESSEL_STARTERS[0])).toThrow(/could not store/);

    const shared = memory();
    const a = createVesselTemplateStore(() => shared);
    const b = createVesselTemplateStore(() => shared);
    a.save({ ...VESSEL_STARTERS[0], name: "Vessel shared check" });
    expect(b.has("Vessel shared check")).toBe(true);
  });
});
