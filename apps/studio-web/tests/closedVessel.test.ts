import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Generic3dDocument, PrimitiveNode, SolidNode } from "@g3d/core-contracts";
import { describe, expect, it } from "vitest";
import {
  closedVesselError,
  closedVesselStepNote,
  defaultClosedVessel,
  headInsideDepthM,
  parseClosedVessel,
  type ClosedVessel,
} from "../src/ui/closedVessel";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";

const VESSEL_FIXTURES = resolve(__dirname, "fixtures/shared-models/pressure-vessel");

type CleanNode = Record<string, unknown> & { operandIds?: string[] };

function shapeTree(nodes: Record<string, CleanNode>, id: string): unknown {
  const { id: _i, name: _n, operandIds, visible: _v, revision: _r, metadata: _m, ...rest } = nodes[id];
  const clean = (v: unknown): unknown =>
    typeof v === "number"
      ? Number(v.toFixed(10)) + 0
      : Array.isArray(v)
        ? v.map(clean)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.entries(v)
                .filter(([, x]) => x !== undefined)
                .sort(([a], [b]) => (a < b ? -1 : 1))
                .map(([k, x]) => [k, clean(x)]),
            )
          : v;
  return { ...(clean(rest) as object), parts: operandIds?.map((k) => shapeTree(nodes, k)) };
}

function makeSpec(overrides: Partial<ClosedVessel>): PvComponentSpec {
  const vessel: ClosedVessel = { ...defaultClosedVessel(), ...overrides };
  return {
    ...makeDefaultPvSpec("closed_vessel"),
    materialId: "mat_skirt_t3_ref",
    innerDiameterM: vessel.insideDiameterM,
    wallThicknessM: vessel.shellWallM,
    lengthM: vessel.shellLengthM,
    vessel,
  };
}

describe("closedVessel model, limits, and CSG builder", () => {
  it("computes head depths and checks all limits in closedVesselError", () => {
    expect(headInsideDepthM("2to1", 0.25)).toBeCloseTo(0.125, 12);
    expect(headInsideDepthM("hemispherical", 0.25)).toBeCloseTo(0.25, 12);
    expect(headInsideDepthM("flat", 0.25)).toBe(0);
    expect(headInsideDepthM("open", 0.25)).toBe(0);

    const base = defaultClosedVessel();
    expect(closedVesselError(base)).toBeNull();
    expect(closedVesselError({ ...base, top: { kind: "flat", wallM: 0.04 } })).toBeNull();
    expect(closedVesselError({ ...base, top: { kind: "hemispherical", wallM: 0.016 } })).toBeNull();

    // Diameter limits: 40 mm to 10 m
    expect(closedVesselError({ ...base, insideDiameterM: 0.039 })).toContain("40 mm");
    expect(closedVesselError({ ...base, insideDiameterM: 10.1 })).toContain("10 m");
    expect(closedVesselError({ ...base, insideDiameterM: NaN })).toContain("positive");

    // Wall limits: >= 2 mm and <= a/2
    expect(closedVesselError({ ...base, shellWallM: 0.0019 })).toContain("2 mm");
    expect(closedVesselError({ ...base, shellWallM: 0.13 })).toContain("half the inside radius");
    expect(closedVesselError({ ...base, top: { kind: "2to1", wallM: 0.0015 } })).toContain("Top head");
    expect(closedVesselError({ ...base, bottom: { kind: "flat", wallM: 0.13 } })).toContain("Bottom head");

    // Shell length limits: >= 2 * shellWallM, and >= 2.2 * Ro if both ends open
    expect(closedVesselError({ ...base, shellLengthM: 0.03 })).toContain("twice the shell wall");
    expect(
      closedVesselError({ ...base, top: { kind: "open", wallM: 0.016 }, bottom: { kind: "open", wallM: 0.016 }, shellLengthM: 0.5 }),
    ).toContain("2.2 outside radii");
    expect(
      closedVesselError({ ...base, top: { kind: "open", wallM: 0.016 }, bottom: { kind: "open", wallM: 0.016 }, shellLengthM: 0.6 }),
    ).toBeNull();
  });

  it("warns on sharp shell-head wall steps without blocking build", () => {
    const base = defaultClosedVessel();
    expect(closedVesselStepNote(base)).toBeNull();
    expect(closedVesselStepNote({ ...base, top: { kind: "flat", wallM: 0.04 } })).toBe(
      "The step between shell and head is drawn sharp. A real vessel has a taper.",
    );
    expect(closedVesselStepNote({ ...base, bottom: { kind: "2to1", wallM: 0.02 } })).toBe(
      "The step between shell and head is drawn sharp. A real vessel has a taper.",
    );
  });

  it("builds exact CSG solids matching the three shared closed-vessel fixtures", () => {
    const cases: Array<[string, Partial<ClosedVessel>]> = [
      ["closed-vessel-2to1-head.g3d.json", { top: { kind: "2to1", wallM: 0.016 } }],
      ["closed-vessel-hemispherical-head.g3d.json", { top: { kind: "hemispherical", wallM: 0.016 } }],
      ["closed-vessel-flat-head.g3d.json", { top: { kind: "flat", wallM: 0.04 } }],
    ];

    for (const [file, ov] of cases) {
      const raw = JSON.parse(readFileSync(resolve(VESSEL_FIXTURES, file), "utf8"));
      const sharedDoc = (raw.document ?? raw) as Generic3dDocument;
      const spec = makeSpec(ov);
      const built = buildPvSolidNodes(spec, "body", "mat_skirt_t3_ref");
      const builtMap = Object.fromEntries(built.nodes.map((n) => [n.id, n])) as unknown as Record<string, CleanNode>;
      const sharedMap = sharedDoc.nodes as unknown as Record<string, CleanNode>;

      expect(shapeTree(builtMap, "body"), file).toEqual(shapeTree(sharedMap, "body"));

      const root = built.nodes.find((n) => n.id === "body") as SolidNode;
      expect(root.metadata?.pvKind).toBe("closed_vessel");
      expect(root.metadata?.pvIdM).toBe(0.5);
      expect(root.metadata?.pvWtM).toBe(0.016);
      expect(root.metadata?.pvLengthM).toBe(0.3);
      expect(parseClosedVessel(root.metadata?.pvVessel)).toEqual(spec.vessel);

      const roundTripped = readPvSpecFromNode(root)!;
      expect(roundTripped.vessel).toEqual(spec.vessel);
    }
  });

  it("builds double-headed and bottom-flat vessels cleanly with 180-deg rotated lower cap", () => {
    const bothHeads = makeSpec({
      shellLengthM: 0.4,
      top: { kind: "2to1", wallM: 0.016 },
      bottom: { kind: "hemispherical", wallM: 0.02 },
    });
    const built = buildPvSolidNodes(bothHeads, "bv");
    const botOut = built.nodes.find((n) => n.id === "bv_bot_head_out") as PrimitiveNode;
    expect(botOut.transform.position).toEqual([0, 0, 0]);
    expect(botOut.transform.rotation).toEqual([1, 0, 0, 0]);
    expect(botOut.op).toEqual({ kind: "axisymmetric_cap", equatorialRadiusM: 0.27, depthM: 0.27 });

    const flatBot = makeSpec({
      shellLengthM: 0.4,
      top: { kind: "open", wallM: 0.016 },
      bottom: { kind: "flat", wallM: 0.03 },
    });
    const builtFlat = buildPvSolidNodes(flatBot, "fv");
    const shellOut = builtFlat.nodes.find((n) => n.id === "fv_shell_out") as PrimitiveNode;
    expect(shellOut.op).toEqual({
      kind: "cylinder",
      radiusTop: 0.266,
      radiusBottom: 0.266,
      height: 0.43,
      segments: 48,
    });
    expect(shellOut.transform.position[1]).toBeCloseTo(0.185, 12);
    const shellIn = builtFlat.nodes.find((n) => n.id === "fv_shell_in") as PrimitiveNode;
    expect(shellIn.op).toEqual({
      kind: "cylinder",
      radiusTop: 0.25,
      radiusBottom: 0.25,
      height: 0.45,
      segments: 48,
    });
    expect(shellIn.transform.position[1]).toBeCloseTo(0.225, 12);
  });
});
