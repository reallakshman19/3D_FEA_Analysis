import type {
  Annex3dPlasticitySpec,
  AsmePart5CollapseMethod,
  CalculixCollapseReceipt,
  CatalogPresetEntry,
  FlangeAnalysisPort,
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
  LafeaFlangeBenchmarkResult,
  ResolveCatalogFlangeRequest,
  SpecialFlangeAssemblyConfig,
  SpecialFlangeAssemblyReport,
  SpecialFlangeSpec,
  SpecialPresetRequest,
} from "@g3d/core-contracts";
import {
  dispatchFlangeRpc,
  type FlangeKernelDirectApi,
  type FlangeRpcMethod,
  type FlangeWorkerRequest,
  type FlangeWorkerResponse,
} from "./flangeKernelApi";
import { executeLafeaBenchmark } from "./lafeaBenchmark";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/**
 * Browser Web Worker client (and optional direct in-process adapter for tests)
 * implementing `FlangeAnalysisPort`.
 */
export class FlangeAnalysisClient implements FlangeAnalysisPort {
  private worker: Worker | null = null;
  private directApi: FlangeKernelDirectApi | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private disposed = false;

  constructor(directApi?: FlangeKernelDirectApi) {
    if (directApi) {
      this.directApi = directApi;
    }
  }

  private ensureWorker(): Worker {
    if (this.disposed) {
      throw new Error("FlangeAnalysisClient has been disposed.");
    }
    if (!this.worker) {
      const worker = new Worker(new URL("./flangeWorker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event: MessageEvent<FlangeWorkerResponse>) => {
        const { id, ok, result, error } = event.data;
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        if (ok) {
          entry.resolve(result);
        } else {
          entry.reject(new Error(error ?? "Flange WASM worker call failed."));
        }
      };
      worker.onerror = (ev) => {
        const err = new Error(ev.message || "Flange WASM worker error.");
        for (const [, entry] of this.pending) {
          entry.reject(err);
        }
        this.pending.clear();
      };
      this.worker = worker;
    }
    return this.worker;
  }

  private call<T>(method: FlangeRpcMethod, ...args: unknown[]): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error("FlangeAnalysisClient has been disposed."));
    }
    if (this.directApi) {
      try {
        return Promise.resolve(dispatchFlangeRpc(this.directApi, method, args) as T);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      const req: FlangeWorkerRequest = { id, method, args };
      worker.postMessage(req);
    });
  }

  listCatalogFlanges(): Promise<CatalogPresetEntry[]> {
    return this.call("listCatalogFlanges");
  }

  listReferenceTables(): Promise<FlangeReferenceTables> {
    return this.call("listReferenceTables");
  }

  resolveCatalogFlange(req: ResolveCatalogFlangeRequest): Promise<FlangeGeometrySpec> {
    return this.call("resolveCatalogFlange", req);
  }

  ratedWorkingPressure(pressureClass: number, materialGroup: string, temperatureC: number): Promise<number> {
    return this.call("ratedWorkingPressure", pressureClass, materialGroup, temperatureC);
  }

  evaluateViii2416(input: FlangeViii2416Input): Promise<FlangeViii2416Report> {
    return this.call("evaluateViii2416", input);
  }

  sizeWeldNeckFlange(req: FlangeSizingRequest): Promise<FlangeSizingResult> {
    return this.call("sizeWeldNeckFlange", req);
  }

  estimateMeshMemory(cfg: FlangeMeshConfig): Promise<FlangeMeshMemoryEstimate> {
    return this.call("estimateMeshMemory", cfg);
  }

  generateTet10Mesh(cfg: FlangeMeshConfig): Promise<FlangeTet10Mesh> {
    return this.call("generateTet10Mesh", cfg);
  }

  buildOcctRecipe(cfg: FlangeMeshConfig): Promise<FlangeOcctBrepRecipe> {
    return this.call("buildOcctRecipe", cfg);
  }

  generateGmshScript(cfg: FlangeMeshConfig, outMshPath: string): Promise<string> {
    return this.call("generateGmshScript", cfg, outMshPath);
  }

  solve2StepContact(
    mesh: FlangeTet10Mesh,
    config: FlangeContactStudyConfig,
  ): Promise<FlangeContactStudyReport> {
    return this.call("solve2StepContact", mesh, config);
  }

  exportCalculixDeck(
    mesh: FlangeTet10Mesh,
    config: FlangeCcxExportConfig,
  ): Promise<FlangeCcxExportBundle> {
    return this.call("exportCalculixDeck", mesh, config);
  }

  parseCalculixSta(
    staText: string,
    requiredLoadFactor: number,
  ): Promise<CalculixCollapseReceipt> {
    return this.call("parseCalculixSta", staText, requiredLoadFactor);
  }

  buildSpecialPreset(req: SpecialPresetRequest): Promise<SpecialFlangeSpec> {
    return this.call("buildSpecialPreset", req);
  }

  generateSpecialMesh(req: {
    spec: SpecialFlangeSpec;
    sectorMode: FlangeSectorMode;
    loadHint: FlangeLoadSymmetryHint;
    density: FlangeMeshDensity;
    mirrorToBodyB?: boolean | null;
  }): Promise<FlangeTet10Mesh> {
    return this.call("generateSpecialMesh", req);
  }

  solveSpecialAssembly(req: {
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    config: SpecialFlangeAssemblyConfig;
  }): Promise<SpecialFlangeAssemblyReport> {
    return this.call("solveSpecialAssembly", req);
  }

  generateSpecialOccScript(
    bodyA: SpecialFlangeSpec,
    bodyB: SpecialFlangeSpec | null,
    sectorMode: FlangeSectorMode,
    loadHint: FlangeLoadSymmetryHint,
    outMshPath: string,
  ): Promise<string> {
    return this.call("generateSpecialOccScript", bodyA, bodyB, sectorMode, loadHint, outMshPath);
  }

  exportSpecialCcx(req: {
    jobName: string;
    bodyA: FlangeTet10Mesh;
    bodyBMating: FlangeTet10Mesh | null;
    materialA: Annex3dPlasticitySpec;
    method: AsmePart5CollapseMethod;
    config: SpecialFlangeAssemblyConfig;
  }): Promise<string> {
    return this.call("exportSpecialCcx", req);
  }

  runLafeaBenchmark(density?: FlangeMeshDensity): Promise<LafeaFlangeBenchmarkResult> {
    return executeLafeaBenchmark(this, density);
  }

  dispose(): void {
    this.disposed = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, entry] of this.pending) {
      entry.reject(new Error("FlangeAnalysisClient disposed."));
    }
    this.pending.clear();
  }
}
