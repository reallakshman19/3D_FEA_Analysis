import { describe, expect, it } from "vitest";
import type { FeaStudySpec, TopoEntityRef, VolumeMeshPayload } from "@g3d/core-contracts";
import { buildRustGeneralShellConfig, buildRustSolveConfig } from "../../../packages/solver-fea/src/rustConfigAdapter";
import { buildPvScenarioPreset } from "../src/ui/pvPipingBuilder";

const { document, study: preset } = buildPvScenarioPreset("pv_vessel_hydrotest");
const nodeId = preset.targetNodeIds[0];
const face: TopoEntityRef = { nodeId, kind: "face", entityId: 7 };
const missingFace: TopoEntityRef = { ...face, entityId: 8 };
const group = {
  tag: 8, name: "face_7", dim: 2 as const,
  nodeIndices: Uint32Array.of(0, 1, 2), surfaceTris: Uint32Array.of(0, 1, 2), nodesPerSurfaceTri: 3 as const,
};
const mesh: VolumeMeshPayload = {
  nodeCoordsF64: Float64Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
  elementConn: Int32Array.of(0, 1, 2, 3), elementType: "tet4", boundaryTriIndices: Uint32Array.of(0, 1, 2),
  boundaryTriToElement: Uint32Array.of(0), elementQuality: Float32Array.of(1), physicalGroups: [group],
  qualityStats: { nodeCount: 4, elementCount: 1, minScaledJacobian: 1, maxAspectRatio: 1, invertedElementCount: 0 },
};

function pressureStudy(targets: TopoEntityRef[]): FeaStudySpec {
  return { ...preset, constraints: [], loads: [{ id: "service-pressure", kind: "pressure", targets, pressurePa: 500_000 }] };
}

describe.each([
  { route: "solid", build: buildRustSolveConfig, domain: mesh },
  { route: "general shell", build: buildRustGeneralShellConfig, domain: { ...mesh, shellMeta: { isShellMesh: true, defaultThicknessM: 0.01 } } },
])("$route solver input guards", ({ build, domain }) => {
  it("preserves a mapped load and accepts gravity without a face", () => {
    const study = pressureStudy([face]);
    study.loads.push({ id: "weight", kind: "gravity", accelerationMs2: [0, -9.81, 0] });
    expect(build(document, study, domain).loads).toMatchObject([
      { kind: "pressure", surface_tris: [0, 1, 2], pressure_pa: 500_000 },
      { kind: "gravity", acceleration_m_s2: [0, -9.81, 0] },
    ]);
  });

  it("rejects any unmapped target even when its face ID matches an unrelated physical group tag", () => {
    expect(() => build(document, pressureStudy([missingFace]), domain)).toThrow(/service-pressure.*face 8/);
    expect(() => build(document, pressureStudy([face, missingFace]), domain)).toThrow(/service-pressure.*face 8/);
    expect(() => build(document, pressureStudy([]), domain)).toThrow(/service-pressure.*analysis body/);
  });

  it("rejects ambiguous, foreign-body and non-load-bearing face groups", () => {
    const ambiguous = { ...domain, physicalGroups: [group, { ...group, tag: 42 }] };
    expect(() => build(document, pressureStudy([face]), ambiguous)).toThrow(/ambiguous/);
    expect(() => build(document, pressureStudy([{ ...face, nodeId: "other-body" }]), domain)).toThrow(/analysis body/);
    const edgeOnly = { ...domain, physicalGroups: [{ ...group, surfaceTris: undefined, edgeSegments: Uint32Array.of(0, 1) }] };
    expect(() => build(document, pressureStudy([face]), edgeOnly)).toThrow(/no compatible surface triangles/);
  });

  it("rejects a missing target material even when the document or another target has engineering data", () => {
    const node = document.nodes[nodeId];
    if (!("materialId" in node)) throw new Error("Expected a material-bearing vessel.");
    const updated = {
      ...document,
      nodes: { ...document.nodes, [nodeId]: { ...node, materialId: "unassigned" }, other: { ...node, id: "other" } },
    };
    const study = { ...pressureStudy([face]), targetNodeIds: [nodeId, "other"] };
    expect(() => build(updated, study, domain)).toThrow(/Assign an engineering material to analysis body/);
  });
});

it("preserves a general shell wrench applied to a mapped edge", () => {
  const shell = {
    ...mesh,
    shellMeta: { isShellMesh: true, defaultThicknessM: 0.01 },
    physicalGroups: [{ ...group, surfaceTris: undefined, edgeSegments: Uint32Array.of(0, 1) }],
  };
  const study: FeaStudySpec = {
    ...pressureStudy([]),
    loads: [{ id: "nozzle-wrench", kind: "wrench", targets: [face], forceN: [0, 0, 0], momentNm: [1, 2, 3] }],
  };
  expect(buildRustGeneralShellConfig(document, study, shell).loads).toMatchObject([
    { kind: "force_and_moment", surface_tris: [], edge_segments: [0, 1], moment_nm: [1, 2, 3] },
  ]);
});
