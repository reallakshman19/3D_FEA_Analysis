import {
  auditTetrahedralQuality,
  descendantBoundaryTags,
  extractBoundarySkin,
  healCurvedTet10Elements,
  nativeFaceHistory,
  parseFaceHint,
  regionHistoryCandidates,
  requireHistorySelection,
  resolveMeshSizesFromBounds,
} from "@g3d/mesher-gmsh";
import { describe, expect, it } from "vitest";

describe("Mesher Invariants & LAFEA Falsifiers", () => {
  it("tracks exact OCC fragment face descendants and rejects outside-boundary claims", () => {
    const history = nativeFaceHistory([1, 2], [[[2, 10], [2, 11]], [[2, 12]]]);
    expect(descendantBoundaryTags([1], history, new Set([10, 11, 12, 13]))).toEqual([10, 11]);
    expect(() => descendantBoundaryTags([1], history, new Set([10]))).toThrow(/outside original material boundary/i);
  });

  it("prevents geometric matching from overriding complete native fragment history", () => {
    const history = nativeFaceHistory([1], [[[2, 10], [2, 11]]]);
    const plan = regionHistoryCandidates([1], history, new Set([10, 11, 12]));
    expect(plan.mode).toBe("native-fragment-history");
    expect(requireHistorySelection(plan, [10, 11])).toEqual([10, 11]);
    expect(() => requireHistorySelection(plan, [10, 12])).toThrow(/omits known native descendants/i);
    expect(() => requireHistorySelection(plan, [10, 11, 12])).toThrow(/changes complete native history/i);
  });

  it("scores a regular tetrahedron at ~1.0 quality and detects inverted tetrahedra", () => {
    const coords = new Float64Array([1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1]);
    const good = auditTetrahedralQuality(coords, new Int32Array([0, 2, 1, 3]), "tet4");
    expect(good.qualityStats.invertedElementCount).toBe(0);
    expect(good.qualityStats.minScaledJacobian).toBeCloseTo(1.0, 5);
    const inverted = auditTetrahedralQuality(coords, new Int32Array([0, 1, 2, 3]), "tet4");
    expect(inverted.qualityStats.invertedElementCount).toBe(1);
    expect(inverted.qualityStats.minScaledJacobian).toBeLessThan(0);
  });

  it("extracts only exterior skin faces", () => {
    const skin = extractBoundarySkin(new Int32Array([0, 1, 2, 3, 0, 2, 1, 4]), "tet4");
    expect(skin.boundaryTriIndices.length / 3).toBe(6);
  });

  it("scales mesh sizing monotonically from draft -> standard -> fine", () => {
    const b = [0, 0, 0, 1, 1, 1] as const;
    const d = resolveMeshSizesFromBounds(b, { preset: "draft", elementOrder: 1, curvatureRefinement: true });
    const s = resolveMeshSizesFromBounds(b, { preset: "standard", elementOrder: 1, curvatureRefinement: true });
    const f = resolveMeshSizesFromBounds(b, { preset: "fine", elementOrder: 1, curvatureRefinement: true });
    expect(d.maxSize).toBeGreaterThan(s.maxSize);
    expect(s.maxSize).toBeGreaterThan(f.maxSize);
  });

  it("preserves explicit custom mesh controls and rejects contradictory sizes",()=>{
    const b=[0,0,0,9,2,2] as const,settings={preset:"custom" as const,elementOrder:2 as const,curvatureRefinement:true,minElementSizeM:.025,maxElementSizeM:.20,localJunctionElementSizeM:.04};
    expect(resolveMeshSizesFromBounds(b,settings)).toEqual({minSize:.025,maxSize:.20});
    expect(()=>resolveMeshSizesFromBounds(b,{...settings,localJunctionElementSizeM:.015})).toThrow(/between/);
    expect(()=>resolveMeshSizesFromBounds(b,{...settings,minElementSizeM:.3})).toThrow(/minimum/);
  });

  it("heals curved TET10 midside distortion to guarantee positive Gauss-point Jacobians", () => {
    // Valid regular-corner tet4 with wildly distorted midside node 4 reversing Gauss Jacobian
    const coords = new Float64Array([
      0, 0, 0,
      1, 0, 0,
      0, 1, 0,
      0, 0, 1,
      -0.8, 0, 0, // heavily distorted midside on edge (0,1) reversing Gauss Jacobian
      0.5, 0.5, 0,
      0, 0.5, 0,
      0, 0, 0.5,
      0, 0.5, 0.5,
      0.5, 0, 0.5,
    ]);
    const conn = new Int32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const fixed = healCurvedTet10Elements(coords, conn);
    expect(fixed).toBeGreaterThan(0);
    // Midside node 4 snapped back to linear edge midpoint (0.5, 0, 0)
    expect(coords[4 * 3]).toBeCloseTo(0.5, 6);
    expect(coords[4 * 3 + 1]).toBeCloseTo(0.0, 6);
  });

  it("detects a Tet10 fold missed by all four Gauss points and certifies the final healed map", () => {
    const coords = new Float64Array([0,0,0, 1,0,0, 0,1,0, 0,0,1,
       .8,0,0, .5,.5,0, 0,.5,0, 0,0,.5, 0,.5,.5, .5,0,.5]);
    const conn = new Int32Array([0,1,2,3,4,5,6,7,8,9]);
    // det J = 2.2 - 2.4*xi - 1.2*eta - 1.2*zeta;
    // corner quality > 0, but the x vertex has det J = -0.2.
    const bad = auditTetrahedralQuality(coords,conn,"tet10");
    expect(bad.qualityStats.minScaledJacobian).toBeGreaterThan(0);
    expect(bad.qualityStats.tet10JacobianAudit).toEqual({certified:0,invalid:1,unresolved:0});
    expect(bad.qualityStats.invertedElementCount).toBe(1);
    expect(healCurvedTet10Elements(coords,conn)).toBe(1);
    expect(auditTetrahedralQuality(coords,conn,"tet10").qualityStats.tet10JacobianAudit)
      .toEqual({certified:1,invalid:0,unresolved:0});
    coords[12]=.6; // valid curved map (minimum determinant 0.6)
    expect(auditTetrahedralQuality(coords,conn,"tet10").qualityStats.tet10JacobianAudit?.certified).toBe(1);
  });

  it("optionally relaxes only enough to certify a curved edge, while legacy straightens",()=>{
    const coords=new Float64Array([0,0,0,1,0,0,0,1,0,0,0,1,.8,0,0,.5,.5,0,0,.5,0,0,0,.5,0,.5,.5,.5,0,.5]);
    const conn=new Int32Array([0,1,2,3,4,5,6,7,8,9]);
    const legacy=coords.slice();
    expect(healCurvedTet10Elements(coords,conn,true)).toBe(1);
    expect(coords[12]).toBeGreaterThan(.5);
    expect(auditTetrahedralQuality(coords,conn,"tet10").qualityStats.tet10JacobianAudit).toEqual({certified:1,invalid:0,unresolved:0});
    healCurvedTet10Elements(legacy,conn);
    expect(legacy[12]).toBeCloseTo(.5,12);
    const frozen=Array.from(coords);
    expect(healCurvedTet10Elements(coords,conn,true)).toBe(0);
    expect(Array.from(coords)).toEqual(frozen);
  });
  it("subdivides a quadratic element whose four vertex determinants are positive but whose edge folds", () => {
    // Independent dense reference check: all four vertex determinants exceed 0.2,
    // det J at (0, 0.375, 0) is -0.03705576. Rounded midsides preserve the witness.
    const coords=new Float64Array([0,0,0,1,0,0,0,1,0,0,0,1,
      .341618,-.081630,-.318991,.388102,.669627,.013448,.093644,.313808,-.123561,
      -.009131,-.086722,.386413,-.159929,.361346,.337618,.415661,-.199173,.486938]);
    const conn=new Int32Array([0,1,2,3,4,5,6,7,8,9]);
    expect(auditTetrahedralQuality(coords,conn,"tet10").qualityStats.tet10JacobianAudit?.invalid).toBe(1);
  });
  it("parses geometric point and normal face hints cleanly", () => {
    const parsed = parseFaceHint("face_9062082|pt:0.00000,0.49400,0.00000|n:-1.0000,0.0000,0.0000");
    expect(parsed.cleanName).toBe("face_9062082");
    expect(parsed.point).toEqual([0, 0.494, 0]);
    expect(parsed.normal).toEqual([-1, 0, 0]);
  });
  it("selective healing certifies a distorted edge without moving unrelated curved boundary midsides",()=>{
    const coords=new Float64Array([0,0,0,1,0,0,0,1,0,0,0,1,.8,0,0,.5,.5,0,0,.5,0,0,0,.5,0,.5,.5,.5,0,.5]);
    const conn=new Int32Array([0,1,2,3,4,5,6,7,8,9]);const old=coords.slice();
    expect(healCurvedTet10Elements(coords,conn,true,new Set([5,6,7,8,9]))).toBeGreaterThan(0);
    expect(auditTetrahedralQuality(coords,conn,"tet10").qualityStats.tet10JacobianAudit?.certified).toBe(1);
    expect(Array.from(coords.slice(15))).toEqual(Array.from(old.slice(15)));
  });
});
