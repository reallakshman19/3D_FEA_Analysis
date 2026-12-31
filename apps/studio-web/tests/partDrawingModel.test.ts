import { createDefaultDocument, DEFAULT_MATERIAL_ID, reducedWall } from "@g3d/core-contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { HistoryManager } from "../src/state/historyManager";
import { useSceneStore } from "../src/state/sceneStore";
import { PartDrawing } from "../src/ui/PartDrawing";
import {
  beginPartDrag,
  displayStepFor,
  dragTo,
  ensureMinPixelSpan,
  formatSizeValue,
  frameForDrawing,
  parseTypedSize,
  stepHandleAxis,
  typeSize,
  updatePartDrag,
  type Drawing,
} from "../src/ui/partDrawingModel";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { buildRebuildPvCommand } from "../src/ui/studioHelpers";

/** Test-only rectangle drawing (width, height, one angle) built solely inside this test file. */
const rectSpec = (widthMm = 120, heightMm = 80, angleDeg = 15): PvComponentSpec => ({
  ...makeDefaultPvSpec("pipe_spool"),
  innerDiameterM: widthMm * 1e-3,
  wallThicknessM: 0.002,
  lengthM: heightMm * 1e-3,
  attachmentAngleDeg: angleDeg,
});

const rectDrawing: Drawing = {
  views: () => [{ id: "front", label: "Front" }],
  sizes: (s) => {
    const w = Number((s.innerDiameterM * 1e3).toFixed(6));
    const h = Number((s.lengthM * 1e3).toFixed(6));
    const a = Number((s.attachmentAngleDeg ?? 0).toFixed(6));
    return [
      { key: "width", label: "Width", value: w, unit: "mm" },
      { key: "height", label: "Height", value: h, unit: "mm" },
      { key: "angle", label: "Tilt angle", value: a, unit: "deg" },
      { key: "area", label: "Area", value: Number((w * h).toFixed(2)), unit: "mm", readOnly: "Calculated from width and height" },
    ];
  },
  handles: (s) => {
    const w = s.innerDiameterM * 1e3;
    const h = s.lengthM * 1e3;
    const a = s.attachmentAngleDeg ?? 0;
    return [
      { id: "width-edge", label: "Width edge", x: w, y: h * 0.5, across: "width" },
      { id: "height-top", label: "Top edge", x: w * 0.5, y: h, along: "height" },
      { id: "angle-knob", label: "Tilt angle", x: a * 2, y: -20, across: "angle" },
    ];
  },
  outlines: (s) => {
    const w = s.innerDiameterM * 1e3;
    const h = s.lengthM * 1e3;
    return [
      { kind: "metal", path: [[[0, 0], [w, 0], [w, h], [0, h]]] },
      { kind: "axis", path: [[[-20, h * 0.5], [w + 20, h * 0.5]]] },
      { kind: "lost", path: [[[0, 0], [w, 0], [w, 1.5], [0, 1.5]]] },
    ];
  },
  valueAt: (_s, key, x, y) => (key === "width" ? x : key === "height" ? y : key === "angle" ? x / 2 : 0),
  withSize: (s, key, value) => {
    if (key === "width") return { ...s, innerDiameterM: value * 1e-3 };
    if (key === "height") return { ...s, lengthM: value * 1e-3 };
    if (key === "angle") return { ...s, attachmentAngleDeg: value };
    return s;
  },
  error: (s) => {
    const w = s.innerDiameterM * 1e3;
    const h = s.lengthM * 1e3;
    const a = s.attachmentAngleDeg ?? 0;
    if (![w, h, a].every(Number.isFinite)) return "All sizes must be finite numbers.";
    if (w < 20 || w > 500) return "Width must be between 20 mm and 500 mm.";
    if (h < 10 || h > 400) return "Height must be between 10 mm and 400 mm.";
    if (a < -45 || a > 45) return "Angle must be between -45 deg and 45 deg.";
    return null;
  },
};

const sizeMap = (s: PvComponentSpec) =>
  Object.fromEntries(rectDrawing.sizes(s).map((item) => [item.key, item.value]));

describe("partDrawingModel", () => {
  beforeEach(() => {
    useSceneStore.getState().resetDocument("Test");
  });

  it("moves each point by +3 and -3 steps, changing only its own size", () => {
    const start = rectSpec(120, 80, 15);
    const handles = rectDrawing.handles(start, "front");
    for (const h of handles) {
      const key = (h.across ?? h.along)!;
      const by = 3;
      for (const dir of [1, -1] as const) {
        const res = dragTo(
          rectDrawing,
          start,
          h,
          h.across ? { x: h.x + dir * (key === "angle" ? by * 2 : by) } : { y: h.y + dir * by },
          1,
        );
        expect(res.stoppedBy).toBeNull();
        const before = sizeMap(start);
        const after = sizeMap(res.spec);
        expect(after[key]).toBeCloseTo(before[key] + dir * by, 6);
        for (const k of ["width", "height", "angle"]) {
          if (k !== key) expect(after[k]).toBe(before[k]);
        }
      }
    }
  });

  it("supports 1 mm, 0.1 mm (Shift), 1/16 in, 1/160 in, 1 deg, and 0.1 deg steps", () => {
    expect(displayStepFor("mm", "mm", false)).toBe(1);
    expect(displayStepFor("mm", "mm", true)).toBe(0.1);
    expect(displayStepFor("mm", "in", false)).toBeCloseTo(25.4 / 16, 12);
    expect(displayStepFor("mm", "in", true)).toBeCloseTo(25.4 / 160, 12);
    expect(displayStepFor("deg", "mm", false)).toBe(1);
    expect(displayStepFor("deg", "mm", true)).toBe(0.1);
    expect(displayStepFor("deg", "in", false)).toBe(1);
    expect(displayStepFor("deg", "in", true)).toBe(0.1);

    const start = rectSpec(100, 80, 10);
    const wHandle = rectDrawing.handles(start, "front")[0];
    const fineMm = dragTo(rectDrawing, start, wHandle, { x: 100.24 }, 0.1);
    expect(sizeMap(fineMm.spec).width).toBeCloseTo(100.2, 6);

    const inStep = displayStepFor("mm", "in", false);
    const inMove = dragTo(rectDrawing, start, wHandle, { x: 100 + inStep }, inStep);
    expect(sizeMap(inMove.spec).width).toBeCloseTo(Math.round((100 + inStep) / inStep) * inStep, 6);

    const fineIn = displayStepFor("mm", "in", true);
    const fineArrow = stepHandleAxis(rectDrawing, start, wHandle, "across", 1, fineIn);
    expect(fineArrow.error).toBeNull();
    expect(sizeMap(fineArrow.spec).width).toBeCloseTo(100 + 25.4 / 160, 9);

    const aHandle = rectDrawing.handles(start, "front")[2];
    const degStep = dragTo(rectDrawing, start, aHandle, { x: (10 + 0.3) * 2 }, 0.1);
    expect(sizeMap(degStep.spec).angle).toBeCloseTo(10.3, 6);
  });

  it("refuses typed values outside limits with a reason and keeps the drawing unchanged", () => {
    const start = rectSpec(120, 80, 15);
    for (const bad of [NaN, -1, 10, 501, 1e9, Infinity]) {
      const res = typeSize(rectDrawing, start, "width", bad);
      expect(res.spec).toBeNull();
      expect(res.error).toMatch(/width|finite|number/i);
    }
    const ro = typeSize(rectDrawing, start, "area", 5000);
    expect(ro.spec).toBeNull();
    expect(ro.error).toBe("Calculated from width and height");

    const ok = typeSize(rectDrawing, start, "width", 120);
    expect(ok.error).toBeNull();
    expect(sizeMap(ok.spec!)).toEqual(sizeMap(start));
  });

  it("stops a drag at the accepted boundary and never lets a touched limit stick", () => {
    const start = rectSpec(490, 80, 15);
    const frame = frameForDrawing(rectDrawing.outlines(start, "front"), rectDrawing.handles(start, "front"));
    const wHandle = rectDrawing.handles(start, "front")[0];
    let session = beginPartDrag(start, wHandle, frame);
    session = updatePartDrag(rectDrawing, session, { x: 700 }, 1);
    expect(session.stoppedBy).toBe("Width must be between 20 mm and 500 mm.");
    expect(sizeMap(session.spec).width).toBe(500);
    // Moving back toward the valid range counts from baseSpec, so it moves immediately.
    session = updatePartDrag(rectDrawing, session, { x: 450 }, 1);
    expect(session.stoppedBy).toBeNull();
    expect(sizeMap(session.spec).width).toBe(450);
  });

  it("records one drag as one undo step and keeps stored sizes exact in inches", () => {
    const doc = createDefaultDocument("Undo test", "undo");
    const start = rectSpec(25.4, 80, 0);
    const built = buildPvSolidNodes(start, "pipe_1", DEFAULT_MATERIAL_ID);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = [built.rootNodeId];
    useSceneStore.getState().loadDocument(doc, 0);
    const history = new HistoryManager();

    const wHandle = rectDrawing.handles(start, "front")[0];
    const frame = frameForDrawing(rectDrawing.outlines(start, "front"), rectDrawing.handles(start, "front"));
    let session = beginPartDrag(start, wHandle, frame);
    const inStep = displayStepFor("mm", "in", false);
    for (const stepCount of [1, 2, 3, 4]) {
      session = updatePartDrag(rectDrawing, session, { x: 25.4 + stepCount * inStep }, inStep);
      // Document stays untouched while dragging.
      expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.pipe_1)!.innerDiameterM).toBeCloseTo(0.0254, 12);
    }

    // Committing once at pointer release makes one undo step.
    history.execute(buildRebuildPvCommand(useSceneStore.getState().document, useSceneStore.getState().document.nodes.pipe_1, session.spec));
    const expectedM = (25.4 + 4 * inStep) * 1e-3; // 25.4 mm + 4/16 in = 1.25 in = 31.75 mm exact
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.pipe_1)!.innerDiameterM).toBeCloseTo(expectedM, 12);

    history.undo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.pipe_1)!.innerDiameterM).toBeCloseTo(0.0254, 12);
    expect(history.canUndo()).toBe(false);

    history.redo();
    expect(readPvSpecFromNode(useSceneStore.getState().document.nodes.pipe_1)!.innerDiameterM).toBeCloseTo(expectedM, 12);

    // Formatting and re-parsing fractional 1/160 in values and non-inch values stays exact.
    const exactMm = 9.27;
    const shownUnchanged = formatSizeValue(exactMm, "mm", "in");
    expect(shownUnchanged).toBe("0.36496");
    // Exact 1/160 in increment round-trips cleanly.
    const fineMm = 25.4 + displayStepFor("mm", "in", true);
    expect(parseTypedSize(formatSizeValue(fineMm, "mm", "in"), "mm", "in")).toBeCloseTo(fineMm, 6);
  });

  it("renders handles, hatched metal, dash-dot axis, 2px minimum thin plate, and reduced-wall note", () => {
    expect(ensureMinPixelSpan([[0, 0], [100, 0], [100, 0.5], [0, 0.5]], 2)).toEqual([
      [0, -0.75], [100, -0.75], [100, 1.25], [0, 1.25],
    ]);

    const corroded: PvComponentSpec = {
      ...rectSpec(200, 120, 0),
      wallThicknessM: 0.01,
      corrosionAllowanceM: 0.002,
      millTolerancePct: 12.5,
    };
    const html = renderToStaticMarkup(
      createElement(PartDrawing, {
        drawing: rectDrawing,
        spec: corroded,
        view: "front",
        displayUnit: "mm",
        onCommit: () => {},
      }),
    );
    expect(html).toContain('data-handle="width-edge"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('id="part-cut-hatch"');
    expect(html).toContain('stroke-dasharray="12 3 2 3"');
    const usedMm = (reducedWall(0.01, 12.5, 0.002) * 1e3).toFixed(2);
    expect(html).toContain(
      `Drawn full. The dashed band is corrosion and mill tolerance. The stress analysis uses the full wall. Wall left: ${usedMm} mm.`,
    );
  });
});
