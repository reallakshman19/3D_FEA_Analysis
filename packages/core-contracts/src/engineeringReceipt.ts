import type { FeaStudySpec, Generic3dDocument } from "./sceneModel";
import type { VolumeMeshPayload } from "./simulationPort";
import type { Vec3 } from "./math3d";

export interface EngineeringReceipt {
  schema: "g3d-engineering-receipt/1";
  inputSha256: string | null;
  meshSha256: string | null;
  wasmSha256: string | null;
  analysisType: FeaStudySpec["analysisType"];
  targetNodeIds: string[];
  formulation: string;
}
export interface WrenchReceipt {
  id: string; kind: string;
  forceN: Vec3 | null; momentNm: Vec3 | null;
  originM: Vec3; attribution: "integrated" | "not_evaluated" | "aggregate_only";
  reason?: string;
}
export interface DeckLoadAudit {
  loads: WrenchReceipt[];
  supports: { id: string; kind: string; nodeCount: number; reaction: "aggregate_only" }[];
  notes: string[];
}
export type Freshness = "input_mesh_match_wasm_unverified" | "verified" | "stale" | "not_verified";

import {canonicalEngineeringJson} from "./engineeringCanonical";
async function shaBytes(bytes: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const copy = new Uint8Array(bytes);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)), n => n.toString(16).padStart(2, "0")).join("");
}
export async function engineeringSha(value: unknown): Promise<string | null> {
  return shaBytes(new TextEncoder().encode(canonicalEngineeringJson(value)));
}
export function normalizeAnalysisStudy(doc: Generic3dDocument, study: FeaStudySpec): FeaStudySpec {
  return {...study, targetNodeIds: study.targetNodeIds.length ? [...study.targetNodeIds] : doc.rootNodeIds.slice(-1)};
}
export function analysisInputSha(doc: Generic3dDocument, study: FeaStudySpec) {
  const {cachedMeshAssetHash: _mesh, cachedResultAssetHash: _res, ...s} = normalizeAnalysisStudy(doc,study);
  return engineeringSha({schema:"g3d-analysis-input/1", documentId:doc.id, nodes:doc.nodes, materials:doc.materials,
    roots:doc.rootNodeIds, workplanes:doc.workplanes, parameters:doc.parameters, study:s});
}
export async function analysisMeshSha(mesh: VolumeMeshPayload): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  // Hash the actual buffer slices rather than IDs, dimensions or an averaged result.
  const digest = async (a: ArrayBufferView | undefined) => a
    ? {type:a.constructor.name, length:a.byteLength, sha:await shaBytes(new Uint8Array(a.buffer,a.byteOffset,a.byteLength))} : null;
  const groups = [];
  for (const g of mesh.physicalGroups) {
    const {nodeIndices, boundaryTriIds, surfaceTris, edgeSegments, ...meta} = g;
    groups.push({meta, nodes:await digest(nodeIndices), boundary:await digest(boundaryTriIds), surfaces:await digest(surfaceTris), edges:await digest(edgeSegments)});
  }
  const {elementThicknessesM,pressureReferenceCoordsF64,...shell} = mesh.shellMeta ?? {};
  return engineeringSha({schema:"g3d-analysis-mesh/1", elementType:mesh.elementType,
    coords:await digest(mesh.nodeCoordsF64), connectivity:await digest(mesh.elementConn),
    boundary:await digest(mesh.boundaryTriIndices), ownership:await digest(mesh.boundaryTriToElement),
    quality:await digest(mesh.elementQuality), qualityStats:mesh.qualityStats, meshZoneAudit:mesh.meshZoneAudit, groups, shell, thickness:await digest(elementThicknessesM),
    pressureReference:await digest(pressureReferenceCoordsF64)});
}
export function engineeringFreshness(receipt: EngineeringReceipt | undefined, input: string | null, mesh: string | null, wasm: string | null): Freshness {
  if (!receipt || !input || !mesh || !receipt.inputSha256 || !receipt.meshSha256) return "not_verified";
  if (input !== receipt.inputSha256 || mesh !== receipt.meshSha256 || (wasm && receipt.wasmSha256 && wasm !== receipt.wasmSha256)) return "stale";
  return wasm && receipt.wasmSha256 ? "verified" : "input_mesh_match_wasm_unverified";
}

