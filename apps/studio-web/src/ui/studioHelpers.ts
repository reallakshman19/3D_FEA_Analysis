import {
  DEFAULT_MATERIAL_ID,
  IDENTITY_TRANSFORM,selectShellStressSurface,normalizeAnalysisStudy,
  type DeltaOp,
  type FeaAnalysisType,
  type FeaElementFormulation,
  type FeaResultPayload,
  type FeaStudySpec,
  type Generic3dDocument,
  type MaterialSpec,
  type MeshBufferPayload,
  type ModalResultPayload,
  type ModifierOp,
  type PrimitiveOp,
  type SolidNode,
  type ThermalResultPayload,
  type Vec3,
  type VolumeMeshPayload,
} from "@g3d/core-contracts";
import { withShoeMesh, withoutAutoMesh } from "./shoeStressMesh";
import { withTrunnionMesh } from "./trunnionStressMesh";
import { feaSkinRange,type FeaScalarFieldKind,type ViewportFeaStyle } from "@g3d/viewport-gpu";
import { readBenchmarkProject } from "./benchmarkProjectIo";
import { importCadBytes } from "./cadImporter";
import type { FeaDisplayControls } from "./FeaLegendHud";
import { findMaterialPreset,studyTargetMaterial,nominalYieldPa } from "./materialLibrary";
import { extractShellNozzleSettingsFromNode } from "./pvNozzleBuilder";
import { buildPvSolidNodes, type PvComponentSpec } from "./pvPipingBuilder";
import type { SketchCommitPayload } from "./SketchEditorModal";
import type { ModifierCreateKind, PrimitiveCreateKind } from "./StudioRibbon";

export function makeDefaultPrimitiveOp(kind: PrimitiveCreateKind): PrimitiveOp {
  if (kind === "cylinder") return { kind: "cylinder", radiusTop: 0.25, radiusBottom: 0.25, height: 0.8, segments: 32 };
  if (kind === "sphere") return { kind: "sphere", radius: 0.35, widthSegments: 32, heightSegments: 24 };
  if (kind === "cone") return { kind: "cone", radius: 0.3, height: 0.7, segments: 32 };
  if (kind === "torus") return { kind: "torus", majorRadius: 0.4, minorRadius: 0.12, segments: 32 };
  return { kind: "box", size: [0.6, 0.4, 0.4], centered: true };
}

export function makeDefaultModifier(kind: ModifierCreateKind): ModifierOp {
  if (kind === "fillet") return { kind: "fillet", radius: 0.015 };
  if (kind === "chamfer") return { kind: "chamfer", distance: 0.015 };
  if (kind === "shell") return { kind: "shell", thickness: 0.02 };
  if (kind === "mirror") return { kind: "mirror", planeNormal: [1, 0, 0], planeOffset: 0 };
  return { kind: "linearPattern", step: [0.3, 0, 0], count: 3 };
}

export function computeMeshBounds(mesh: VolumeMeshPayload): { min: Vec3; max: Vec3 } {
  const c = mesh.nodeCoordsF64;
  if (c.length < 3) return { min: [0, 0, 0], max: [1, 1, 1] };
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < c.length; i += 3) {
    const x = c[i], y = c[i + 1], z = c[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Extracts a flat per-node Float32Array for the active post-processing scalar field
 * so Rust `slice_tet_mesh_by_plane` slices the exact field currently shown on-screen.
 */
export function extractActiveScalarArray(
  mesh: VolumeMeshPayload,
  result: FeaResultPayload,
  field: FeaScalarFieldKind
): Float32Array {
  const nodeCount = Math.floor(mesh.nodeCoordsF64.length / 3);
  if (field === "von_mises") return result.nodalVonMisesPaF32;
  if (field === "safety_factor") return result.nodalSafetyFactorF32;
  if (field === "tresca" && result.nodalTrescaPaF32) return result.nodalTrescaPaF32;
  if (field === "stress_error" && result.nodalStressErrorPaF32) return result.nodalStressErrorPaF32;

  const out = new Float32Array(nodeCount);
  if (field === "displacement") {
    const u = result.nodalDisplacementF32;
    for (let i = 0; i < nodeCount; i += 1) {
      out[i] = Math.hypot(u[i * 3] ?? 0, u[i * 3 + 1] ?? 0, u[i * 3 + 2] ?? 0);
    }
    return out;
  }
  if (field === "max_principal" && result.nodalPrincipalsPaF32) {
    for (let i = 0; i < nodeCount; i += 1) out[i] = result.nodalPrincipalsPaF32[i * 3] ?? 0;
    return out;
  }
  return result.nodalVonMisesPaF32;
}

export function buildStaticViewportStyle(
  doc: Generic3dDocument,
  controls: FeaDisplayControls,
  result: FeaResultPayload,
  mesh: VolumeMeshPayload,study:FeaStudySpec
): ViewportFeaStyle {
  const effectiveYield=nominalYieldPa(studyTargetMaterial(doc,study))??0;
  if(!effectiveYield&&controls.field==="safety_factor") controls={...controls,field:"von_mises"};
  const isSafety = controls.field === "safety_factor";
  const range=feaSkinRange(mesh,selectShellStressSurface(result,controls.shellSurface),controls.field);

  return {
    field: controls.field,
    minVal: range.min,
    maxVal: range.max,
    deformScale: controls.deformScale,
    isoBands: controls.isoBands,
    yieldThresholdPa: controls.showYieldExceedance && controls.field === "von_mises" ? effectiveYield : 0,
    invertColormap: isSafety,
    showUndeformedEdges: true,
    showMeshWireframe: controls.showMeshWireframe,
    showHotspots: controls.showHotspots,
  };
}

export function buildModalOverlay(
  studyId: string,
  modal: ModalResultPayload,
  modeIdx: number
): { result: FeaResultPayload; style: ViewportFeaStyle } {
  const dof = modal.dofCount;
  const slice = modal.modeShapesF32.subarray(modeIdx * dof, (modeIdx + 1) * dof);
  const nodeCount = Math.floor(dof / 3);
  const mag = new Float32Array(nodeCount);
  let maxM = 0;
  for (let i = 0; i < nodeCount; i += 1) {
    const m = Math.hypot(slice[i * 3], slice[i * 3 + 1], slice[i * 3 + 2]);
    mag[i] = m;
    if (m > maxM) maxM = m;
  }
  const result: FeaResultPayload = {
    studyId, solverUsed: "rust_faer_cholesky", dofCount: dof, solveTimeMs: 0,
    nodalDisplacementF32: slice, nodalVonMisesPaF32: mag,
    nodalSafetyFactorF32: new Float32Array(nodeCount).fill(99.9),
    maxDisplacementM: maxM || 1, maxVonMisesPa: maxM || 1, minSafetyFactor: 99.9,
    reactionForceN: [0, 0, 0], warnings: [],
  };
  const style: ViewportFeaStyle = {
    field: "displacement", minVal: 0, maxVal: maxM || 1,
    deformScale: maxM > 1e-12 ? 0.12 / maxM : 1,
    isoBands: 10, yieldThresholdPa: 0, invertColormap: false,
    showUndeformedEdges: true, showHotspots: false,
  };
  return { result, style };
}

export function buildThermalOverlay(
  studyId: string,
  thermal: ThermalResultPayload
): { result: FeaResultPayload; style: ViewportFeaStyle } {
  const result: FeaResultPayload = {
    studyId, solverUsed: "rust_faer_cholesky", dofCount: thermal.nodeCount * 3, solveTimeMs: 0,
    nodalDisplacementF32: new Float32Array(thermal.nodeCount * 3),
    nodalVonMisesPaF32: thermal.nodalTempF32,
    nodalSafetyFactorF32: new Float32Array(thermal.nodeCount).fill(99.9),
    maxDisplacementM: 0, maxVonMisesPa: thermal.maxTemp, minSafetyFactor: 99.9,
    reactionForceN: [0, 0, 0], warnings: [],
  };
  const style: ViewportFeaStyle = {
    field: "von_mises", minVal: thermal.minTemp, maxVal: Math.max(thermal.maxTemp, thermal.minTemp + 1e-3),
    deformScale: 0, isoBands: 12, yieldThresholdPa: 0, invertColormap: false,
    showUndeformedEdges: true, showHotspots: true,
  };
  return { result, style };
}

export function buildCreatePvCommand(doc: Generic3dDocument, spec: PvComponentSpec) {
  const offsetIdx = Object.values(doc.nodes).filter((n) => n.metadata?.pvKind).length;
  const baseId = `pv_${spec.kind}_${Date.now().toString(36)}`;
  const built = buildPvSolidNodes(spec, baseId, spec.materialId, {
    ...IDENTITY_TRANSFORM,
    position: [offsetIdx * 0.7, 0, 0],
  });
  const presetMat: MaterialSpec | undefined = findMaterialPreset(spec.materialId);
  const forwardOps: DeltaOp[] = [
    ...(presetMat && !(spec.materialId in doc.materials) ? [{ type: "setMaterial" as const, material: presetMat }] : []),
    ...built.nodes.map((node) => ({ type: "setNode" as const, node, appendToRoot: true })),
  ];
  const inverseOps: DeltaOp[] = [...built.nodes].reverse().map((n) => ({ type: "deleteNode" as const, nodeId: n.id }));
  return { rootNodeId: built.rootNodeId, command: { id: `cmd_${baseId}`, label: `Create ${spec.name}`, forwardOps, inverseOps } };
}

export function buildRebuildPvCommand(doc: Generic3dDocument, node: SolidNode, nextSpec: PvComponentSpec) {
  const matId = nextSpec.materialId, presetMat = findMaterialPreset(matId);
  const built = buildPvSolidNodes(nextSpec, node.id, matId, node.transform);
  const old=new Set<string>();const descend=(id:string)=>{if(old.has(id))return;old.add(id);const n=doc.nodes[id];if(n?.type==="boolean")n.operandIds.forEach(descend);};descend(node.id);
  const next=new Set(built.nodes.map(n=>n.id));
  const orphan=[...old].filter(id=>!next.has(id)&&id.startsWith(node.id+"_")&&!Object.values(doc.nodes).some(n=>!old.has(n.id)&&n.type==="boolean"&&n.operandIds.includes(id)));
  const forwardOps:DeltaOp[]=[...(presetMat&&!(matId in doc.materials)?[{type:"setMaterial" as const,material:presetMat}]:[]),...built.nodes.map(n=>({type:"setNode" as const,node:n,appendToRoot:!(n.id in doc.nodes)})),...orphan.map(nodeId=>({type:"deleteNode" as const,nodeId}))];
  const inverseOps:DeltaOp[]=[...built.nodes.map(n=>n.id in doc.nodes?{type:"setNode" as const,node:doc.nodes[n.id]}:{type:"deleteNode" as const,nodeId:n.id}),...orphan.map(id=>({type:"setNode" as const,node:doc.nodes[id],appendToRoot:doc.rootNodeIds.includes(id)}))];
  return { id: `pv_edit_${Date.now().toString(36)}`, label: `Update ${nextSpec.name}`, forwardOps, inverseOps };
}

export function syncStudyForAnalysisType(
  doc: Generic3dDocument,
  study: FeaStudySpec,
  analysisType: FeaAnalysisType
): FeaStudySpec {
  const formulation = resolveStudyFormulation(study);
  if (analysisType !== "shell_nozzle" && formulation !== "shell_5dof") {
    return { ...study, analysisType };
  }
  const targetId = study.targetNodeIds[0] ?? doc.rootNodeIds[doc.rootNodeIds.length - 1];
  const node = targetId ? doc.nodes[targetId] : undefined;
  const pvWt = typeof node?.metadata?.pvWtM === "number" ? node.metadata.pvWtM : undefined;
  const shellNozzleSettings = node?.metadata?.pvKind === "nozzle_on_shell"
    ? extractShellNozzleSettingsFromNode(node, study.shellNozzleSettings)
    : study.shellNozzleSettings;
  return {
    ...study,
    analysisType,
    meshSettings: {
      ...study.meshSettings,
      formulation: analysisType === "shell_nozzle" ? "shell_5dof" : formulation,
      shellThicknessM: study.meshSettings.shellThicknessM ?? pvWt,
    },
    shellNozzleSettings,
  };
}

export function resolveStudyFormulation(study: FeaStudySpec): FeaElementFormulation {
  if (study.analysisType === "shell_nozzle") return "shell_5dof";
  if (study.meshSettings.formulation) return study.meshSettings.formulation;
  return study.meshSettings.elementOrder === 1 ? "tet4" : "tet10";
}

export function applyFormulationChange(
  doc: Generic3dDocument,
  study: FeaStudySpec,
  nextFormulation: FeaElementFormulation
): FeaStudySpec {
  const targetId = study.targetNodeIds[0] ?? doc.rootNodeIds[doc.rootNodeIds.length - 1];
  const node = targetId ? doc.nodes[targetId] : undefined;
  const pvWt = typeof node?.metadata?.pvWtM === "number" ? node.metadata.pvWtM : undefined;
  const isNozShell = node?.metadata?.pvKind === "nozzle_on_shell";
  const curved=Boolean(study.branchFlex)||isNozShell&&(Boolean(node?.metadata?.pvAttachments)||node?.metadata?.pvHostShape!==undefined&&node.metadata.pvHostShape!=="CYLINDER");
  const nextAnalysis: FeaAnalysisType =
    study.radialThermal?(study.analysisType==="coupled_thermal_static"?study.analysisType:"thermal_steady"):study.analysisType==="modal"||study.analysisType==="buckling"||study.analysisType==="thermal_steady"||study.analysisType==="coupled_thermal_static"?study.analysisType:nextFormulation === "shell_5dof"
      ? "linear_static"
      : study.analysisType === "shell_nozzle"
        ? "linear_static"
        : study.analysisType;
  const shellNozzleSettings =
    nextFormulation === "shell_5dof" && isNozShell
      ? extractShellNozzleSettingsFromNode(node, study.shellNozzleSettings)
      : study.shellNozzleSettings;
  const next: FeaStudySpec = {
    ...study,
    analysisType: nextAnalysis,
    meshSettings: {
      ...study.meshSettings,
      formulation: nextFormulation,
      elementOrder: nextFormulation === "tet4" ? 1 : 2,
      shellThicknessM: study.meshSettings.shellThicknessM ?? pvWt,
      useWrcPolarBenchmark:
        nextFormulation === "shell_5dof"
          ? (!curved&&(study.meshSettings.useWrcPolarBenchmark ?? isNozShell))
          : (!curved&&study.meshSettings.useWrcPolarBenchmark),
    },
    shellNozzleSettings,
  };
  return study.shoeStudy ? withShoeMesh(node, next) : withTrunnionMesh(node, next);
}

export function applyPvCreateToStudy(
  doc: Generic3dDocument,
  study: FeaStudySpec,
  spec: PvComponentSpec,
  rootNodeId: string
): FeaStudySpec {
  const rm = 0.5 * (spec.innerDiameterM + spec.wallThicknessM);
  const gamma = rm / Math.max(1e-5, spec.wallThicknessM);
  const isThinShell = gamma > 15 && spec.kind !== "weld_flange" && spec.kind !== "closed_vessel";
  const isNozShell = spec.kind === "nozzle_on_shell";
  const node = doc.nodes[rootNodeId];
  const shellNozzleSettings = isNozShell
    ? extractShellNozzleSettingsFromNode(node, study.shellNozzleSettings)
    : undefined;
  return {
    ...study,
    targetNodeIds: [rootNodeId],
    harmonicCylinder:undefined,branchFlex:undefined,trunnionHotspot:undefined,radialThermal:undefined,shoeStudy:undefined,bearingStudy:undefined,
    meshSettings: {
      ...withoutAutoMesh(study.meshSettings),
      formulation: isThinShell
        ? "shell_5dof"
        : study.meshSettings.formulation === "tet4"
          ? "tet4"
          : "tet10",
      elementOrder: isThinShell ? 2 : study.meshSettings.elementOrder,
      shellThicknessM: spec.wallThicknessM,
      useWrcPolarBenchmark: isNozShell && isThinShell && !spec.additionalAttachments?.length && (!spec.hostShape||spec.hostShape==="CYLINDER"),
    },
    shellNozzleSettings: shellNozzleSettings ?? study.shellNozzleSettings,
  };
}


export function assignStudyMaterialCommand(doc:Generic3dDocument,study:FeaStudySpec,material:MaterialSpec){
 const targets=normalizeAnalysisStudy(doc,study).targetNodeIds.map(id=>doc.nodes[id]).filter((n):n is SolidNode=>!!n&&"materialId" in n);
 const existing=doc.materials[material.id];
 const forwardOps:DeltaOp[]=[...(existing?[]:[{type:"setMaterial" as const,material}]),...targets.map(node=>({type:"setNode" as const,node:{...node,materialId:material.id}}))];
 const inverseOps:DeltaOp[]=targets.map(node=>({type:"setNode",node}));
 return {id:`smat_${Date.now().toString(36)}`,label:`Material ${material.name}`,forwardOps,inverseOps};
}

/** Builds the undoable command to commit a 2D sketch primitive into the document. */
export function buildCommitSketchCommand(p: SketchCommitPayload) {
  const id = `sk_${p.mode}_${Date.now().toString(36)}`;
  const node: SolidNode = {
    id,
    type: "primitive",
    name: p.name,
    visible: true,
    transform: IDENTITY_TRANSFORM,
    materialId: DEFAULT_MATERIAL_ID,
    op: p.mode === "extrude"
      ? { kind: "extrude", workplaneId: p.workplaneId, outerLoop2d: p.points, depth: p.depthM }
      : { kind: "revolve", workplaneId: p.workplaneId, profile2d: p.points, angleDeg: p.revolveAngleDeg, segments: 48 },
    modifiers: [],
  };
  return {
    nodeId: id,
    command: {
      id: `cmd_${id}`,
      label: `Sketch ${p.mode}`,
      forwardOps: [{ type: "setNode" as const, node, appendToRoot: true }],
      inverseOps: [{ type: "deleteNode" as const, nodeId: id }],
    },
  };
}

/** Builds the undoable command to create a default raw primitive node in the document. */
export function buildCreatePrimitiveCommand(doc: Generic3dDocument, kind: PrimitiveCreateKind) {
  const idx = Object.keys(doc.nodes).length;
  const id = `${kind}_${Date.now().toString(36)}`;
  const node: SolidNode = {
    id,
    type: "primitive",
    name: `${kind[0].toUpperCase() + kind.slice(1)} ${idx + 1}`,
    visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [idx * 0.75, 0.25, 0] },
    materialId: DEFAULT_MATERIAL_ID,
    op: makeDefaultPrimitiveOp(kind),
    modifiers: [],
  };
  return {
    nodeId: id,
    command: {
      id: `cmd_${id}`,
      label: `Create ${kind}`,
      forwardOps: [{ type: "setNode" as const, node, appendToRoot: true }],
      inverseOps: [{ type: "deleteNode" as const, nodeId: id }],
    },
  };
}

/** Builds the undoable command to assign a preset or document material to a single node. */
export function assignNodeMaterialCommand(doc: Generic3dDocument, nodeId: string, matId: string) {
  const node = doc.nodes[nodeId];
  if (!node || !("materialId" in node)) return null;
  const preset = findMaterialPreset(matId);
  return {
    id: `mat_${Date.now().toString(36)}`,
    label: "Assign Material",
    forwardOps: [
      ...(preset && !(matId in doc.materials) ? [{ type: "setMaterial" as const, material: preset }] : []),
      { type: "setNode" as const, node: { ...node, materialId: matId } },
    ],
    inverseOps: [{ type: "setNode" as const, node }],
  };
}

export type ImportedFileOutcome =
  | { kind: "project"; filename: string; document: Generic3dDocument; study: FeaStudySpec }
  | {
      kind: "cad";
      nodeId: string;
      summary: string;
      displayMesh?: MeshBufferPayload;
      command: { id: string; label: string; forwardOps: DeltaOp[]; inverseOps: DeltaOp[] };
    };

/** Reads either a .g3d.json project/benchmark file or a raw CAD/mesh file into a typed outcome. */
export async function parseImportedFile(file: File): Promise<ImportedFileOutcome> {
  if (file.name.toLowerCase().endsWith(".g3d.json")) {
    const p = readBenchmarkProject(await file.text());
    return { kind: "project", filename: file.name, document: p.document, study: p.study };
  }
  const art = importCadBytes(file.name, new Uint8Array(await file.arrayBuffer()));
  return {
    kind: "cad",
    nodeId: art.node.id,
    summary: art.summary,
    displayMesh: art.displayMesh,
    command: {
      id: `imp_${art.node.id}`,
      label: `Import ${file.name}`,
      forwardOps: [{ type: "setNode", node: art.node, appendToRoot: true }],
      inverseOps: [{ type: "deleteNode", nodeId: art.node.id }],
    },
  };
}
