import type {
  FeaAuditWarning,
  FeaResultPayload,
  FlangeContactStepResult,
  FlangeTet10Mesh,
  FlangeViewportArtifacts,
  PhysicalGroupSet,
  SpecialAssemblyStepResult,
  VolumeMeshPayload,
} from "@g3d/core-contracts";

function sortedTriKey(a: number, b: number, c: number): bigint {
  let x = a;
  let y = b;
  let z = c;
  if (x > y) {
    const tmp = x;
    x = y;
    y = tmp;
  }
  if (y > z) {
    const tmp = y;
    y = z;
    z = tmp;
  }
  if (x > y) {
    const tmp = x;
    x = y;
    y = tmp;
  }
  return (BigInt(x) << 42n) | (BigInt(y) << 21n) | BigInt(z);
}

function buildBoundaryTriToElement(
  tet10Conn: number[],
  boundaryTriIndices: number[],
): Uint32Array {
  const tetCount = Math.floor(tet10Conn.length / 10);
  const faceToElem = new Map<bigint, number>();
  for (let e = 0; e < tetCount; e++) {
    const o = e * 10;
    const n0 = tet10Conn[o];
    const n1 = tet10Conn[o + 1];
    const n2 = tet10Conn[o + 2];
    const n3 = tet10Conn[o + 3];
    faceToElem.set(sortedTriKey(n0, n1, n2), e);
    faceToElem.set(sortedTriKey(n0, n1, n3), e);
    faceToElem.set(sortedTriKey(n0, n2, n3), e);
    faceToElem.set(sortedTriKey(n1, n2, n3), e);
  }
  const triCount = Math.floor(boundaryTriIndices.length / 3);
  const triToElem = new Uint32Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const k = sortedTriKey(
      boundaryTriIndices[t * 3],
      boundaryTriIndices[t * 3 + 1],
      boundaryTriIndices[t * 3 + 2],
    );
    triToElem[t] = faceToElem.get(k) ?? 0;
  }
  return triToElem;
}

/** Corner scaled Jacobian of each tet, 1 for the regular tet (same measure as the mesher's audit). */
function tetScaledJacobians(coords: ArrayLike<number>, conn: ArrayLike<number>): Float32Array {
  const out = new Float32Array(Math.floor(conn.length / 10));
  const edge = (a: number, b: number) =>
    Math.hypot(coords[b] - coords[a], coords[b + 1] - coords[a + 1], coords[b + 2] - coords[a + 2]);
  for (let e = 0; e < out.length; e++) {
    const [p0, p1, p2, p3] = [0, 1, 2, 3].map((k) => conn[e * 10 + k] * 3);
    const d = (p: number, k: number) => coords[p + k] - coords[p0 + k];
    const det =
      d(p1, 0) * (d(p2, 1) * d(p3, 2) - d(p2, 2) * d(p3, 1)) -
      d(p1, 1) * (d(p2, 0) * d(p3, 2) - d(p2, 2) * d(p3, 0)) +
      d(p1, 2) * (d(p2, 0) * d(p3, 1) - d(p2, 1) * d(p3, 0));
    const [l01, l02, l03, l12, l13, l23] = [
      edge(p0, p1), edge(p0, p2), edge(p0, p3), edge(p1, p2), edge(p1, p3), edge(p2, p3),
    ];
    const maxProduct = Math.max(l01 * l02 * l03, l01 * l12 * l13, l02 * l12 * l23, l03 * l13 * l23);
    out[e] = maxProduct > 0 ? (Math.SQRT2 * det) / maxProduct : 0;
  }
  return out;
}

function buildSafetyFactors(vonMisesPa: number[], yieldStrengthPa: number): Float32Array {
  const out = new Float32Array(vonMisesPa.length);
  const safeYield = yieldStrengthPa > 0 ? yieldStrengthPa : 250e6;
  let minSf = Infinity;
  for (let i = 0; i < vonMisesPa.length; i++) {
    const vm = Math.abs(vonMisesPa[i]);
    const sf = vm > 1e3 ? Math.min(safeYield / vm, 99.0) : 99.0;
    out[i] = sf;
    if (sf < minSf) minSf = sf;
  }
  return out;
}

function buildPhysicalGroups(
  mesh: FlangeTet10Mesh,
  nodeOffset = 0,
  tagStart = 1,
): PhysicalGroupSet[] {
  return mesh.namedRegions.map((reg, idx) => ({
    tag: tagStart + idx,
    name: nodeOffset > 0 ? `bodyB_${reg.name}` : reg.name,
    dim: reg.faceCount > 0 ? 2 : 0,
    nodeIndices: Uint32Array.from(reg.nodeIndices, (n) => n + nodeOffset),
    averageNormal: reg.outwardNormalHint ?? undefined,
  }));
}

function toVolumeMesh(mesh: FlangeTet10Mesh): VolumeMeshPayload {
  return {
    nodeCoordsF64: Float64Array.from(mesh.nodeCoordsF64),
    elementConn: Int32Array.from(mesh.tet10Conn),
    elementType: "tet10",
    boundaryTriIndices: Uint32Array.from(mesh.boundaryTriIndices),
    boundaryTriToElement: buildBoundaryTriToElement(mesh.tet10Conn, mesh.boundaryTriIndices),
    elementQuality: tetScaledJacobians(mesh.nodeCoordsF64, mesh.tet10Conn),
    physicalGroups: buildPhysicalGroups(mesh),
    qualityStats: {
      elementCount: mesh.qualityAudit.tet10Count,
      nodeCount: mesh.qualityAudit.nodeCount,
      minScaledJacobian: mesh.qualityAudit.minScaledJacobian,
      maxAspectRatio:
        mesh.qualityAudit.minScaledJacobian > 1e-4
          ? 1 / mesh.qualityAudit.minScaledJacobian
          : 100,
      invertedElementCount: mesh.qualityAudit.invertedTetCount,
    },
  };
}

/** The mesh alone, for viewing before a solve. Every result field is zero. */
export function flangeMeshOnlyArtifacts(mesh: FlangeTet10Mesh): FlangeViewportArtifacts {
  const nodes = mesh.qualityAudit.nodeCount;
  return {
    mesh: toVolumeMesh(mesh),
    result: {
      kernelWasmSha256: null,
      studyId: "flange_mesh_only",
      solverUsed: "direct_ldlt",
      dofCount: mesh.qualityAudit.dofCount,
      solveTimeMs: 0,
      nodalDisplacementF32: new Float32Array(nodes * 3),
      nodalVonMisesPaF32: new Float32Array(nodes),
      nodalSafetyFactorF32: new Float32Array(nodes),
      maxDisplacementM: 0,
      maxVonMisesPa: 0,
      minSafetyFactor: 0,
      reactionForceN: [0, 0, 0],
      warnings: [],
    },
    meshOnly: true,
  };
}

/**
 * Converts a flange Tet10 mesh + 2-step contact step result into `VolumeMeshPayload` and
 * `FeaResultPayload` for Three.js `ViewportCanvas` + `FeaLegendHud` rendering.
 */
export function flangeMeshToViewportArtifacts(
  mesh: FlangeTet10Mesh,
  step: FlangeContactStepResult,
  yieldStrengthPa = 250e6,
  kernelWasmSha256: string | null = null,
): FlangeViewportArtifacts {
  const volumeMesh = toVolumeMesh(mesh);
  const sfArray = buildSafetyFactors(step.nodalVonMisesPaF32, yieldStrengthPa);
  let minSf = 99.0;
  for (let i = 0; i < sfArray.length; i++) {
    if (sfArray[i] < minSf) minSf = sfArray[i];
  }

  const warnings: FeaAuditWarning[] = [];
  if (!step.converged) {
    warnings.push({
      severity: "error",
      code: "CONTACT_NONCONVERGENCE",
      message: `${step.stepName} active-set contact did not fully converge in ${step.contactIterations} iterations.`,
    });
  }
  if (!step.zzErrorAudit.meets5pctSignoffTarget) {
    warnings.push({
      severity: "warning",
      code: "ZZ_ERROR_ABOVE_5PCT",
      message: `Global ZZ discretization error is ${step.zzErrorAudit.globalEnergyErrorPercent.toFixed(2)}% (> 5.0% target); refine mesh density for Part 5 sign-off.`,
    });
  }
  if (step.gasket.liftedAreaFraction > 0.25) {
    warnings.push({
      severity: "warning",
      code: "GASKET_LIFT_OFF",
      message: `Gasket outer edge lifted over ${(step.gasket.liftedAreaFraction * 100).toFixed(1)}% of contact band.`,
    });
  }

  const result: FeaResultPayload = {
    kernelWasmSha256,
    studyId: `flange_${step.stepName}`,
    solverUsed: step.solverBackend === "directSchurLdlt" ? "direct_ldlt" : "pcg_jacobi",
    dofCount: mesh.qualityAudit.dofCount,
    solveTimeMs: 0,
    nodalDisplacementF32: Float32Array.from(step.nodalDisplacementF32),
    nodalVonMisesPaF32: Float32Array.from(step.nodalVonMisesPaF32),
    nodalSafetyFactorF32: sfArray,
    maxDisplacementM: step.maxDisplacementM,
    maxVonMisesPa: Math.max(step.maxVonMisesPa, step.blindCover?.maxVonMisesPa ?? 0),
    minSafetyFactor: minSf,
    reactionForceN: [0, 0, step.gasket.totalGasketReactionN],
    warnings,
  };

  return { mesh: volumeMesh, result };
}

/**
 * Converts a 1-body or 2-body Module 4 special flange assembly into combined 3D viewport payloads.
 */
export function specialAssemblyToViewportArtifacts(
  bodyA: FlangeTet10Mesh,
  bodyBMating: FlangeTet10Mesh | null,
  step: SpecialAssemblyStepResult,
  yieldStrengthPa = 250e6,
  kernelWasmSha256: string | null = null,
): FlangeViewportArtifacts {
  const nNodesA = Math.floor(bodyA.nodeCoordsF64.length / 3);
  const hasB =
    bodyBMating !== null &&
    step.bodyBNodalDisplacementF32 !== null &&
    step.bodyBNodalVonMisesPaF32 !== null;

  const coords = hasB
    ? Float64Array.from([...bodyA.nodeCoordsF64, ...bodyBMating.nodeCoordsF64])
    : Float64Array.from(bodyA.nodeCoordsF64);
  const connList = hasB
    ? [...bodyA.tet10Conn, ...bodyBMating.tet10Conn.map((n) => n + nNodesA)]
    : bodyA.tet10Conn;
  const triList = hasB
    ? [...bodyA.boundaryTriIndices, ...bodyBMating.boundaryTriIndices.map((n) => n + nNodesA)]
    : bodyA.boundaryTriIndices;

  const disp = hasB
    ? Float32Array.from([
        ...step.bodyANodalDisplacementF32,
        ...(step.bodyBNodalDisplacementF32 ?? []),
      ])
    : Float32Array.from(step.bodyANodalDisplacementF32);
  const vmList = hasB
    ? [...step.bodyANodalVonMisesPaF32, ...(step.bodyBNodalVonMisesPaF32 ?? [])]
    : step.bodyANodalVonMisesPaF32;

  let maxDisp = 0;
  for (let i = 0; i < disp.length; i += 3) {
    const mag = Math.hypot(disp[i], disp[i + 1], disp[i + 2]);
    if (mag > maxDisp) maxDisp = mag;
  }

  const totalTets = Math.floor(connList.length / 10);
  const minSj = Math.min(
    bodyA.qualityAudit.minScaledJacobian,
    bodyBMating?.qualityAudit.minScaledJacobian ?? 1,
  );

  const volumeMesh: VolumeMeshPayload = {
    nodeCoordsF64: coords,
    elementConn: Int32Array.from(connList),
    elementType: "tet10",
    boundaryTriIndices: Uint32Array.from(triList),
    boundaryTriToElement: buildBoundaryTriToElement(connList, triList),
    elementQuality: tetScaledJacobians(coords, connList),
    physicalGroups: [
      ...buildPhysicalGroups(bodyA, 0, 1),
      ...(bodyBMating
        ? buildPhysicalGroups(bodyBMating, nNodesA, bodyA.namedRegions.length + 1)
        : []),
    ],
    qualityStats: {
      elementCount: totalTets,
      nodeCount: Math.floor(coords.length / 3),
      minScaledJacobian: minSj,
      maxAspectRatio: minSj > 1e-4 ? 1 / minSj : 100,
      invertedElementCount:
        bodyA.qualityAudit.invertedTetCount + (bodyBMating?.qualityAudit.invertedTetCount ?? 0),
    },
  };

  const sf = buildSafetyFactors(vmList, yieldStrengthPa);
  let minSf = 99.0;
  for (let i = 0; i < sf.length; i++) {
    if (sf[i] < minSf) minSf = sf[i];
  }

  const warnings: FeaAuditWarning[] = [];
  if (!step.converged) {
    warnings.push({
      severity: "error",
      code: "SPECIAL_ASSEMBLY_NONCONVERGENCE",
      message: `${step.stepName} bilateral gasket + outer MMC contact did not converge.`,
    });
  }

  const maxVm = Math.max(step.bodyAMaxVonMisesPa, step.bodyBMaxVonMisesPa ?? 0);
  const result: FeaResultPayload = {
    kernelWasmSha256,
    studyId: `special_${step.stepName}`,
    solverUsed: "direct_ldlt",
    dofCount: coords.length,
    solveTimeMs: 0,
    nodalDisplacementF32: disp,
    nodalVonMisesPaF32: Float32Array.from(vmList),
    nodalSafetyFactorF32: sf,
    maxDisplacementM: maxDisp,
    maxVonMisesPa: maxVm,
    minSafetyFactor: minSf,
    reactionForceN: [0, 0, step.gasket.totalGasketReactionN + step.outerMmc.totalMmcReactionN],
    warnings,
  };

  return { mesh: volumeMesh, result };
}
