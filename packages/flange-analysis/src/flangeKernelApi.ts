import type {
  Annex3dPlasticitySpec,
  AsmePart5CollapseMethod,
  CalculixCollapseReceipt,
  CatalogPresetEntry,
  FlangeCcxExportBundle,
  FlangeCcxExportConfig,
  FlangeContactStudyConfig,
  FlangeContactStudyReport,
  FlangeGeometrySpec,
  FlangeLoadSymmetryHint,
  FlangeMeshConfig,
  FlangeMeshDensity,
  FlangeMeshMemoryEstimate,
  FlangeOcctBrepRecipe,
  FlangeSectorMode,
  FlangeTet10Mesh,
  FlangeReferenceTables,
  FlangeSizingRequest,
  FlangeSizingResult,
  FlangeViii2416Input,
  FlangeViii2416Report,
  ResolveCatalogFlangeRequest,
  SpecialFlangeAssemblyConfig,
  SpecialFlangeAssemblyReport,
  SpecialFlangeSpec,
  SpecialPresetRequest,
} from "@g3d/core-contracts";
import * as wasm from "./wasm-pkg/flange_kernel_rs.js";

export type FlangeWasmBindings = typeof wasm;

/** Synchronous thin wrapper over initialized `flange_kernel_rs` WASM exports. */
export class FlangeKernelDirectApi {
  readonly kernelWasmSha256: string | null;

  constructor(kernelWasmSha256: string | null = null) {
    this.kernelWasmSha256 = kernelWasmSha256;
  }

  listCatalogFlanges(): CatalogPresetEntry[] {
    return wasm.list_catalog_flanges_wasm() as CatalogPresetEntry[];
  }

  listReferenceTables(): FlangeReferenceTables {
    return wasm.list_reference_tables_wasm() as FlangeReferenceTables;
  }

  resolveCatalogFlange(req: ResolveCatalogFlangeRequest): FlangeGeometrySpec {
    return wasm.resolve_catalog_flange_wasm(req) as FlangeGeometrySpec;
  }

  ratedWorkingPressure(pressureClass: number, materialGroup: string, temperatureC: number): number {
    return wasm.rated_working_pressure_wasm(pressureClass, materialGroup, temperatureC);
  }

  evaluateViii2416(input: FlangeViii2416Input): FlangeViii2416Report {
    return wasm.evaluate_flange_viii2_416_wasm(input) as FlangeViii2416Report;
  }

  sizeWeldNeckFlange(req: FlangeSizingRequest): FlangeSizingResult {
    return wasm.size_weld_neck_flange_wasm(req) as FlangeSizingResult;
  }

  estimateMeshMemory(cfg: FlangeMeshConfig): FlangeMeshMemoryEstimate {
    return wasm.estimate_flange_mesh_memory_wasm(cfg) as FlangeMeshMemoryEstimate;
  }

  generateTet10Mesh(cfg: FlangeMeshConfig): FlangeTet10Mesh {
    return wasm.generate_flange_tet10_mesh_wasm(cfg) as FlangeTet10Mesh;
  }

  buildOcctRecipe(cfg: FlangeMeshConfig): FlangeOcctBrepRecipe {
    return wasm.build_flange_occt_recipe_wasm(cfg) as FlangeOcctBrepRecipe;
  }

  generateGmshScript(cfg: FlangeMeshConfig, outMshPath: string): string {
    return wasm.generate_flange_gmsh_script_wasm(cfg, outMshPath);
  }

  solve2StepContact(
    mesh: FlangeTet10Mesh,
    config: FlangeContactStudyConfig,
  ): FlangeContactStudyReport {
    return wasm.solve_flange_2step_contact_wasm({ mesh, config }) as FlangeContactStudyReport;
  }

  exportCalculixDeck(
    mesh: FlangeTet10Mesh,
    config: FlangeCcxExportConfig,
  ): FlangeCcxExportBundle {
    return wasm.export_flange_calculix_deck_wasm({ mesh, config }) as FlangeCcxExportBundle;
  }

  parseCalculixSta(staText: string, requiredLoadFactor: number): CalculixCollapseReceipt {
    return wasm.parse_calculix_flange_sta_wasm(
      staText,
      requiredLoadFactor,
    ) as CalculixCollapseReceipt;
  }

  buildSpecialPreset(req: SpecialPresetRequest): SpecialFlangeSpec {
    return wasm.build_special_flange_preset_wasm(req) as SpecialFlangeSpec;
  }

  generateSpecialMesh(req: {
    spec: SpecialFlangeSpec;
    sectorMode: FlangeSectorMode;
    loadHint: FlangeLoadSymmetryHint;
    density: FlangeMeshDensity;
    mirrorToBodyB?: boolean | null;
  }): FlangeTet10Mesh {
    return wasm.generate_special_flange_mesh_wasm(req) as FlangeTet10Mesh;
  }

  solveSpecialAssembly(req: {
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    config: SpecialFlangeAssemblyConfig;
  }): SpecialFlangeAssemblyReport {
    return wasm.solve_special_flange_assembly_wasm(req) as SpecialFlangeAssemblyReport;
  }

  generateSpecialOccScript(
    bodyA: SpecialFlangeSpec,
    bodyB: SpecialFlangeSpec | null,
    sectorMode: FlangeSectorMode,
    loadHint: FlangeLoadSymmetryHint,
    outMshPath: string,
  ): string {
    return wasm.generate_special_flange_occ_script_wasm(
      bodyA,
      bodyB,
      sectorMode,
      loadHint,
      outMshPath,
    );
  }

  exportSpecialCcx(req: {
    jobName: string;
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    materialA: Annex3dPlasticitySpec;
    method: AsmePart5CollapseMethod;
    config: SpecialFlangeAssemblyConfig;
  }): string {
    return wasm.export_special_assembly_ccx_wasm(req);
  }
}

export type FlangeRpcMethod = keyof Omit<FlangeKernelDirectApi, "kernelWasmSha256">;

export interface FlangeWorkerRequest {
  id: number;
  method: FlangeRpcMethod | "__init__";
  args: unknown[];
}

export interface FlangeWorkerResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Dispatches a single RPC call against an initialized `FlangeKernelDirectApi`. */
export function dispatchFlangeRpc(
  api: FlangeKernelDirectApi,
  method: FlangeRpcMethod,
  args: unknown[],
): unknown {
  const fn = api[method] as (...fnArgs: unknown[]) => unknown;
  return fn.apply(api, args);
}
