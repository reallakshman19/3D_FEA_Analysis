import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDefaultDocument, type Generic3dDocument } from "@g3d/core-contracts";
import { describe, expect, it } from "vitest";
import { CrashScreen } from "../src/app/CrashScreen";
import { readBenchmarkProject } from "../src/ui/benchmarkProjectIo";
import { ProblemNotice } from "../src/ui/ProblemNotice";
import { buildPvSolidNodes, makeDefaultPvSpec } from "../src/ui/pvPipingBuilder";
import type { PvComponentKind } from "../src/ui/pvPipingTypes";

const MODELS = resolve(__dirname, "fixtures/shared-models");

function saved(kind: PvComponentKind, metadata: Record<string, unknown> = {}): string {
  const doc: Generic3dDocument = createDefaultDocument("Damaged", "damaged");
  const spec = { ...makeDefaultPvSpec(kind), name: "Part 7" };
  const built = buildPvSolidNodes(spec, "p7", spec.materialId);
  for (const n of built.nodes) doc.nodes[n.id] = n;
  doc.rootNodeIds = [built.rootNodeId];
  const root = doc.nodes[built.rootNodeId];
  doc.nodes[root.id] = { ...root, metadata: { ...root.metadata, ...metadata } } as typeof root;
  const sample = JSON.parse(readFileSync(resolve(MODELS, "shoe/2W1G-pad-service.g3d.json"), "utf8")) as Generic3dDocument;
  const study = Object.values(sample.studies!)[0];
  doc.studies = { [study.id]: { ...study, targetNodeIds: [root.id], constraints: [], loads: [] } };
  return JSON.stringify(doc);
}

describe("damaged project files", () => {
  it("names the part whose sizes cannot be read", () => {
    const cases: [PvComponentKind, Record<string, unknown>, string][] = [
      ["pipe_shoe", { pvShoe: "{broken" }, "damaged."],
      ["pipe_shoe", { pvShoe: "null" }, "damaged."],
      ["pipe_shoe", { pvShoe: undefined }, "Shoe dimensions absent"],
      ["pipe_shoe", { pvShoe: "{}" }, "Invalid shoe webLengthM"],
      ["closed_vessel", { pvVessel: "{broken" }, "damaged."],
      ["closed_vessel", { pvVessel: "{}" }, "Invalid vessel insideDiameterM"],
      ["nozzle_on_shell", { pvAttachments: "7" }, "Invalid attachment list"],
    ];
    for (const [kind, metadata, text] of cases) {
      const open = () => readBenchmarkProject(saved(kind, metadata));
      expect(open, kind).toThrow('The saved sizes of "Part 7" are damaged');
      expect(open, kind).toThrow(text);
      expect(() => readBenchmarkProject(saved(kind)), kind).not.toThrow();
    }
  });

  it("explains a file that is cut short", () => {
    expect(() => readBenchmarkProject(saved("pipe_shoe").slice(0, 500))).toThrow("not a complete project file");
  });

  it("still opens every shared model", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : p.endsWith(".g3d.json") ? [p] : [];
    });
    const all = files(MODELS);
    expect(all.length).toBeGreaterThan(50);
    for (const f of all) expect(() => readBenchmarkProject(readFileSync(f, "utf8")), f).not.toThrow();
  });

  it("shows the message, and a page instead of nothing when drawing fails", () => {
    expect(renderToStaticMarkup(createElement(ProblemNotice, { text: "Bad file", onClose: () => {} }))).toContain("Bad file");
    expect(renderToStaticMarkup(createElement(ProblemNotice, { text: null, onClose: () => {} }))).toBe("");
    const screen = new CrashScreen({ children: null });
    screen.state = CrashScreen.getDerivedStateFromError(new Error("Shoe broke"));
    const html = renderToStaticMarkup(screen.render() as never);
    expect(html).toContain("The app has stopped");
    expect(html).toContain("Shoe broke");
  });
});
