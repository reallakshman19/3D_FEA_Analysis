import type {
  EngineeringMaterialProps,
  FeaAuditWarning,
  FeaStudySpec,
  Generic3dDocument,
  VolumeMeshPayload,
} from "@g3d/core-contracts";

export const DIRECT_SOLVER_DOF_CUTOFF = 1800;
export const BROWSER_PEAK_RAM_BUDGET_BYTES = 1.6 * 1024 * 1024 * 1024;

export function estimateStudyMemory(mesh: VolumeMeshPayload): {
  dofCount: number;
  recommendedSolver: "direct_ldlt" | "pcg_amg";
  estimatedPeakBytes: number;
} {
  const nodeCount = Math.floor(mesh.nodeCoordsF64.length / 3);
  const isShell = Boolean(mesh.shellMeta?.isShellMesh);
  const dofCount = nodeCount * (isShell ? 6 : 3);
  const recommendedSolver = dofCount <= DIRECT_SOLVER_DOF_CUTOFF ? "direct_ldlt" : "pcg_amg";
  const nnzEstimate = dofCount * (isShell ? 42 : mesh.elementType === "tet10" ? 81 : 45);
  const sparseBytes = nnzEstimate * 12 + dofCount * 8 * 8;
  // The actual linear-static Rust kernel is sparse Cholesky, not the
  // historical PCG estimate. Its element stiffness arrays and lower-triplet
  // assembly coexist with CSC construction. Protect the browser from a WASM
  // allocation trap; this is a conservative planning estimate, not a guarantee.
  const dim = isShell ? 18 : mesh.elementType === "tet10" ? 30 : 12;
  const assemblyBytes = mesh.qualityStats.elementCount * (dim * dim * 8 + dim * (dim + 1) / 2 * 16);
  const directBytes = assemblyBytes + sparseBytes * 1.5;
  return { dofCount, recommendedSolver, estimatedPeakBytes: Math.max(sparseBytes, directBytes) };
}

export function resolveStudyMaterial(
  doc: Generic3dDocument,
  study: FeaStudySpec
): { materialName: string; props: EngineeringMaterialProps; targetNodeId: string } {
  const targetNodeId = study.targetNodeIds[0] ?? doc.rootNodeIds.at(-1);
  const node = targetNodeId ? doc.nodes[targetNodeId] : undefined;
  if (!targetNodeId || !node) {
    throw new Error("Select an existing analysis body and assign it an engineering material.");
  }
  const material = "materialId" in node ? doc.materials[node.materialId] : undefined;
  if (!material?.engineering) {
    throw new Error(`Assign an engineering material to analysis body "${node.name}".`);
  }
  return { materialName: material.name, props: material.engineering, targetNodeId };
}

/** The mesh delivered to every numerical route must be valid, not merely the corner tetrahedron. */
export function assertAnalysisMeshGeometry(mesh:VolumeMeshPayload):void {
  if(mesh.qualityStats.invertedElementCount>0)throw Error("[INVERTED_ELEMENTS] Invalid elements; remesh.");
  if(mesh.elementType==="tet10"&&!mesh.shellMeta?.isShellMesh){
    const q=mesh.qualityStats.tet10JacobianAudit;
    if(!q||q.certified!==mesh.qualityStats.elementCount||q.invalid!==0||q.unresolved!==0)
      throw Error("[TET10_JACOBIAN_UNRESOLVED] Quadratic element determinant certificate missing or incomplete; remesh.");
  }
}

export function auditStudyPreFlight(
  study: FeaStudySpec,
  mesh: VolumeMeshPayload,
  materialName: string,
  props: EngineeringMaterialProps
): FeaAuditWarning[] {
  const warnings: FeaAuditWarning[] = [];
  if (mesh.qualityStats.invertedElementCount > 0) {
    warnings.push({
      severity: "error",
      code: "INVERTED_ELEMENTS",
      message: `${mesh.qualityStats.invertedElementCount} inverted or zero-volume tetrahedra detected. Remesh before trusting results.`,
    });
  } else if (mesh.qualityStats.minScaledJacobian < 0.1) {
    warnings.push({
      severity: "warning",
      code: "LOW_ELEMENT_QUALITY",
      message: `Minimum ${mesh.shellMeta?.isShellMesh?"Tri3 shape measure":"corner scaled Jacobian"} is ${mesh.qualityStats.minScaledJacobian.toFixed(3)} (< 0.10). Local peak stresses may be inaccurate.`,
    });
  }
  const jac=mesh.qualityStats.tet10JacobianAudit;
  if(jac?.unresolved)warnings.push({severity:"error",code:"TET10_JACOBIAN_UNRESOLVED",message:`${jac.unresolved} quadratic elements lack a positive determinant certificate; remesh.`});
  if(jac?.healedElementPasses)warnings.push({severity:"warning",code:"TET10_GEOMETRY_HEALED",message:`${jac.healedElementPasses} element healing passes adjusted shared midsides; recheck curved boundary fidelity.`});
  const cap=mesh.qualityStats.branchCapGeometryAudit;
  if(cap&&cap.status!=="within_tolerance")warnings.push({severity:"warning",code:"TET10_CAP_GEOMETRY_DRIFT",message:cap.status==="geometry_drift"?`Actual branch cap area differs by ${cap.areaErrorPct?.toFixed(2)}%, radius error ${(1000*(cap.maxRadiusErrorM??0)).toFixed(3)} mm. Geometry qualification held despite determinant validity; review the cap refinement advisor.`:cap.reason});
  if (study.constraints.length === 0) {
    warnings.push({
      severity: "error",
      code: "UNCONSTRAINED_RIGID_BODY",
      message: "No supports or constraints assigned. The model has unconstrained rigid-body modes.",
    });
  }
  if (study.loads.length === 0 && study.analysisType !== "coupled_thermal_static" && study.analysisType !== "modal") {
    warnings.push({
      severity: "warning",
      code: "NO_LOADS",
      message: "No external mechanical loads or gravity assigned. Check for prescribed displacements or other imposed actions.",
    });
  }
  if (props.poissonsRatio <= -0.99 || props.poissonsRatio >= 0.495) {
    warnings.push({
      severity: "error",
      code: "INVALID_POISSON",
      message: `Poisson's ratio (${props.poissonsRatio}) is outside valid compressible elastic range (-1, 0.495).`,
    });
  }
  if (props.isAnisotropicFdm) {
    const factor = props.zAxisStrengthFactor ?? 0.65;
    warnings.push({
      severity: "warning",
      code: "FDM_ANISOTROPY",
      message: `Material "${materialName}" is marked as FDM 3D-printed. Safety factor applies a ${(factor * 100).toFixed(0)}% conservative interlayer knockdown.`,
    });
  }
  const mem = estimateStudyMemory(mesh);
  if (mem.estimatedPeakBytes > BROWSER_PEAK_RAM_BUDGET_BYTES) {
    warnings.push({
      severity: "error",
      code: "MEMORY_BUDGET_EXCEEDED",
      message: `Estimated peak memory (${(mem.estimatedPeakBytes / 1e9).toFixed(2)} GB for ${mem.dofCount.toLocaleString()} DOFs) exceeds browser safety cap. Select a coarser mesh explicitly or reduce the model; no solver is silently substituted.`,
    });
  }
  return warnings;
}
