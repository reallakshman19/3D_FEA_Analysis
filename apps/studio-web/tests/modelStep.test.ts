import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createDefaultDocument, type Generic3dDocument, type PrimitiveNode, type PrimitiveOp } from "@g3d/core-contracts";
import { importSTEP, measureVolume, setOC, type Shape3D } from "replicad";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { OcctKernelSession } from "../../../packages/kernel-occt/src/session";
import { buildDemoPreset } from "../src/ui/demoModels";
import { buildPvSolidNodes, makeDefaultPvSpec } from "../src/ui/pvPipingBuilder";

const kernel = vi.hoisted(() => ({ oc: null as unknown }));
vi.mock("../../../packages/kernel-occt/src/occtRuntime", async (original) => ({
  ...(await original<object>()), initializeOcct: async () => kernel.oc,
}));

const part = (id: string, op: PrimitiveOp, position: [number, number, number] = [0, 0, 0]): PrimitiveNode => ({
  id, type: "primitive", name: id, visible: true, materialId: "steel", modifiers: [], op,
  transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
});
function docOf(nodes: Generic3dDocument["nodes"][string][]): Generic3dDocument {
  const doc = createDefaultDocument("step", "step");
  for (const node of nodes) doc.nodes[node.id] = node;
  return doc;
}
async function readBack(session: OcctKernelSession, doc: Generic3dDocument, id: string) {
  const blob = new Blob([new Uint8Array(await session.exportBRep(doc, id, "step"))]);
  expect(await blob.text()).toMatch(/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/);
  return (await importSTEP(blob)) as Shape3D;
}

async function expectSameSize(doc: Generic3dDocument, id: string) {
  const session = new OcctKernelSession();
  const { volumeM3, boundsMin, boundsMax } = (await session.evaluateNode(doc, id)).invariants;
  const back = await readBack(session, doc, id);
  expect(measureVolume(back) * 1e-9 / volumeM3).toBeCloseTo(1, 5);
  const [low, high] = back.boundingBox.bounds;
  for (const i of [0, 1, 2]) {
    expect(low[i]).toBeCloseTo(boundsMin[i] * 1e3, 1);
    expect(high[i]).toBeCloseTo(boundsMax[i] * 1e3, 1);
  }
}

beforeAll(async () => {
  const { default: init } = await import("replicad-opencascadejs/src/replicad_single.js");
  const wasmBinary = readFileSync(createRequire(import.meta.url).resolve("replicad-opencascadejs/src/replicad_single.wasm"));
  kernel.oc = await (init as unknown as (options: object) => Promise<unknown>)({ wasmBinary });
  setOC(kernel.oc as never);
}, 60_000);

describe("a modelled body as a STEP file", () => {
  it("writes a 1 m box as 1000 mm, at its place", async () => {
    const doc = docOf([part("box", { kind: "box", size: [1, 1, 1], centered: true }, [0.2, -0.1, 3])]);
    const [low, high] = (await readBack(new OcctKernelSession(), doc, "box")).boundingBox.bounds;
    [-300, -600, 2500].forEach((v, i) => expect(low[i]).toBeCloseTo(v, 3));
    [700, 400, 3500].forEach((v, i) => expect(high[i]).toBeCloseTo(v, 3));
  }, 60_000);

  it.each([
    "pipe_shoe", "nozzle_on_shell", "nozzle_tee", "pressure_vessel", "pipe_spool", "pipe_elbow_90", "concentric_reducer", "weld_flange", "vessel_skirt",
  ] as const)("keeps the size of a %s", async (kind) => {
    const { nodes, rootNodeId } = buildPvSolidNodes(makeDefaultPvSpec(kind), "body");
    await expectSameSize(docOf(nodes), rootNodeId);
  }, 60_000);

  it.each([["l_bracket_bolted", "bracket_final"], ["thermal_heatsink", "heatsink_asm"], ["cantilever_beam", "beam_1"]] as const)(
    "keeps the size of the demo %s", async (id, nodeId) => expectSameSize(buildDemoPreset(id).document, nodeId), 60_000);

  it("leaves the body itself and the BRep file for the mesher in metres", async () => {
    const doc = docOf([part("box", { kind: "box", size: [1, 2, 0.5], centered: true })]);
    const session = new OcctKernelSession();
    const before = await session.evaluateNode(doc, "box");
    const first = await readBack(session, doc, "box");
    expect(measureVolume(first)).toBeCloseTo(1e9, -1);
    // A second file is the same size, and nothing else has grown.
    expect(measureVolume(await readBack(session, doc, "box"))).toBeCloseTo(1e9, -1);
    expect((await session.evaluateNode(doc, "box")).invariants).toEqual(before.invariants);
    expect(before.invariants.volumeM3).toBeCloseTo(1, 9);
    const brep = async (of: OcctKernelSession) => new TextDecoder().decode(await of.exportBRep(doc, "box", "brep"));
    const untouched = new OcctKernelSession();
    await untouched.evaluateNode(doc, "box");
    expect(await brep(session)).toBe(await brep(untouched));
  }, 60_000);
});
