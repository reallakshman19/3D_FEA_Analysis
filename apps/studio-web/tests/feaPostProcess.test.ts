import type { FeaResultPayload, VolumeMeshPayload } from "@g3d/core-contracts";
import { extractBoundarySkin } from "@g3d/mesher-gmsh";
import { buildFeaSkinBuffers, feaSkinRange, extractFeaHotspots,formatFeaScalar, FEA_POST_WGSL } from "@g3d/viewport-gpu";
import { describe, expect, it } from "vitest";

describe("FEA GPU Post-Processing Buffer Compaction & Shaders", () => {
  it("extracts exterior skin triangles and Von Mises, Displacement, and Quality scalars", () => {
    const coords = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1]);
    const conn = new Int32Array([0, 1, 2, 3, 0, 2, 1, 4]);
    const { boundaryTriIndices, boundaryTriToElement } = extractBoundarySkin(conn, "tet4");
    const mesh: VolumeMeshPayload = {
      nodeCoordsF64: coords, elementConn: conn, elementType: "tet4",
      boundaryTriIndices, boundaryTriToElement, elementQuality: new Float32Array([0.85, 0.42]),
      physicalGroups: [],
      qualityStats: { elementCount: 2, nodeCount: 5, minScaledJacobian: 0.42, maxAspectRatio: 1.8, invertedElementCount: 0 },
    };
    const result: FeaResultPayload = {
      studyId: "s1", solverUsed: "rust_faer_cholesky", dofCount: 15, solveTimeMs: 1.2,
      nodalDisplacementF32: new Float32Array([0,0,0, 0.003,0.004,0, 0,0,0, 0,0,0.001, 0,0,-0.002]),
      nodalVonMisesPaF32: new Float32Array([10e6, 120e6, 20e6, 40e6, 80e6]),
      nodalSafetyFactorF32: new Float32Array([25, 2.08, 12.5, 6.25, 3.12]),
      maxDisplacementM: 0.005, maxVonMisesPa: 120e6, minSafetyFactor: 2.08, reactionForceN: [0, 0, 0], warnings: [],
    };
    const vm = buildFeaSkinBuffers(mesh, result, "von_mises");
    expect(vm.indices.length).toBe(18);
    expect(vm.maxScalar).toBeCloseTo(120e6, -2);
    expect(buildFeaSkinBuffers(mesh, result, "displacement").maxScalar).toBeCloseTo(0.005, 6);
    expect(buildFeaSkinBuffers(mesh, result, "element_quality").minScalar).toBeCloseTo(0.42, 4);
    // A deliberately different Tresca field must not borrow VM or a global
    // internal-node peak for its visible skin legend/markers.
    result.nodalTrescaPaF32 = new Float32Array([20e6,155e6,33e6,52e6,89e6]);
    const range=feaSkinRange(mesh,result,"tresca");
    expect(range).toEqual({min:20e6,max:155e6});
    expect(buildFeaSkinBuffers(mesh,result,"tresca").maxScalar).toBe(range.max);
    expect(extractFeaHotspots(mesh,result,"tresca")?.max.value).toBe(range.max);
    expect(formatFeaScalar("tresca",range.max)).toBe("155.00 MPa");
    expect(formatFeaScalar("displacement",.005)).toBe("5.000 mm");
    const quality=feaSkinRange(mesh,result,"element_quality");
    expect(quality.min).toBeCloseTo(.42,4);
    expect(extractFeaHotspots(mesh,result,"element_quality")?.max.value).toBe(quality.max);
    expect(FEA_POST_WGSL).toContain("turboColormap");
    expect(FEA_POST_WGSL).toContain("fsFeaPick");
  });
});
