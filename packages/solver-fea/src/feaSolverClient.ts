import {
  createCancelToken,
  createReqId,
  toClonedTransferableBuffer,
  type FeaResultPayload,
  type FeaSolverPort,
  type FeaStudySpec,
  type Generic3dDocument,
  type ModalResultPayload,
  type StressLinearizationPayload,
  type ThermalResultPayload,
  type Vec3,
  type VolumeMeshPayload,
  type VolumetricSlicePayload,
  type WorkerCancelToken,
  type WorkerOutboundMessage,
  type WorkerProgress,
  type WorkerRequest,
} from "@g3d/core-contracts";
import { estimateStudyMemory } from "./memoryEstimator";

interface PendingSolveJob {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (ev: WorkerProgress) => void;
}

function cloneVolumeMeshForWorker(mesh: VolumeMeshPayload): { cloned: VolumeMeshPayload; transferables: ArrayBuffer[] } {
  const coordsBuf = toClonedTransferableBuffer(mesh.nodeCoordsF64);
  const connBuf = toClonedTransferableBuffer(mesh.elementConn);
  const bTriBuf = toClonedTransferableBuffer(mesh.boundaryTriIndices);
  const bElemBuf = toClonedTransferableBuffer(mesh.boundaryTriToElement);
  const qualBuf = toClonedTransferableBuffer(mesh.elementQuality);
  const transferables: ArrayBuffer[] = [coordsBuf, connBuf, bTriBuf, bElemBuf, qualBuf];

  const physicalGroups = mesh.physicalGroups.map((pg) => {
    const nodeBuf = toClonedTransferableBuffer(pg.nodeIndices);
    transferables.push(nodeBuf);
    let boundaryTriIds: Uint32Array | undefined;
    if (pg.boundaryTriIds) {
      const btBuf = toClonedTransferableBuffer(pg.boundaryTriIds);
      boundaryTriIds = new Uint32Array(btBuf);
      transferables.push(btBuf);
    }
    let surfaceTris: Uint32Array | undefined;
    if (pg.surfaceTris) {
      const stBuf = toClonedTransferableBuffer(pg.surfaceTris);
      surfaceTris = new Uint32Array(stBuf);
      transferables.push(stBuf);
    }
    let edgeSegments: Uint32Array | undefined;
    if (pg.edgeSegments) {
      const esBuf = toClonedTransferableBuffer(pg.edgeSegments);
      edgeSegments = new Uint32Array(esBuf);
      transferables.push(esBuf);
    }
    return { ...pg, nodeIndices: new Uint32Array(nodeBuf), boundaryTriIds, surfaceTris, edgeSegments };
  });

  let shellMeta = mesh.shellMeta ? { ...mesh.shellMeta } : undefined;
  if (mesh.shellMeta?.elementThicknessesM) {
    const etBuf = toClonedTransferableBuffer(mesh.shellMeta.elementThicknessesM);
    shellMeta = { ...mesh.shellMeta, elementThicknessesM: new Float64Array(etBuf) };
    transferables.push(etBuf);
  }

  if(shellMeta&&mesh.shellMeta?.pressureReferenceCoordsF64){const b=toClonedTransferableBuffer(mesh.shellMeta.pressureReferenceCoordsF64);shellMeta={...shellMeta,pressureReferenceCoordsF64:new Float64Array(b)};transferables.push(b);}
  return {
    cloned: {
      nodeCoordsF64: new Float64Array(coordsBuf), elementConn: new Int32Array(connBuf), elementType: mesh.elementType,
      boundaryTriIndices: new Uint32Array(bTriBuf), boundaryTriToElement: new Uint32Array(bElemBuf),
      elementQuality: new Float32Array(qualBuf), physicalGroups, qualityStats: { ...mesh.qualityStats },meshZoneAudit:mesh.meshZoneAudit,
      shellMeta,
    },
    transferables,
  };
}

export class FeaSolverClient implements FeaSolverPort {
  constructor(private readonly currentSourceManifest?:string){}
  private worker: Worker | null = null;
  private reqSeq = 0;
  private retireOnIdle = false;
  private readonly pending = new Map<string, PendingSolveJob>();

  /** A WASM heap retains its high-water allocation. Release the worker
   * between large independent studies, never while another request is pending. */
  private retireIfIdle(worker:Worker):void{
    if(this.retireOnIdle&&this.pending.size===0&&this.worker===worker){
      worker.terminate();this.worker=null;this.retireOnIdle=false;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./solverWorker.ts", import.meta.url), { name:this.currentSourceManifest?"g3d-current-source:"+this.currentSourceManifest:"", type:"module" });
    worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      if(this.worker!==worker)return;
      const msg = ev.data;
      const job = this.pending.get(msg.reqId);
      if (!job) return;
      if (msg.kind === "progress") { job.onProgress?.(msg); return; }
      this.pending.delete(msg.reqId);
      if (msg.ok) job.resolve(msg.result);
      else job.reject(new Error(`[${msg.error?.code ?? "SOLVER_ERROR"}] ${msg.error?.message ?? "Unknown error"}`));
      if(!msg.ok&&msg.error?.code==="MEMORY_LIMIT")this.retireOnIdle=true;
      this.retireIfIdle(worker);
    };
    worker.onerror = (err) => {
      if(this.worker!==worker)return;
      const error = new Error(err.message || "FEA solver worker crashed.");
      for (const job of this.pending.values()) job.reject(error);
      this.pending.clear();
      worker.terminate();this.worker=null;this.retireOnIdle=false;
    };
    this.worker = worker;
    return worker;
  }

  private dispatch<TResult>(
    type: string, payload: unknown, transferables: Transferable[] = [],
    onProgress?: (ev: WorkerProgress) => void, cancel?: WorkerCancelToken, retireWhenIdle=false
  ): Promise<TResult> {
    const worker = this.ensureWorker();
    if(retireWhenIdle)this.retireOnIdle=true;
    const reqId = cancel?.reqId ?? createReqId("fea");
    const token = cancel ?? createCancelToken(reqId);
    this.reqSeq += 1;
    return new Promise<TResult>((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      const req: WorkerRequest = { reqId, reqSeq: this.reqSeq, type, payload, cancelBuffer: token.signalBuffer };
      worker.postMessage(req, transferables);
    });
  }

  async init(): Promise<void> { await this.dispatch<void>("init", null); }
  estimateMemoryBytes(mesh: VolumeMeshPayload) { return estimateStudyMemory(mesh); }

  solveStudy(
    doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void, cancel?: WorkerCancelToken, thermalFieldF64?: Float64Array
  ): Promise<FeaResultPayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    let clonedThermal: Float64Array | undefined;
    if (thermalFieldF64) {
      const tBuf = toClonedTransferableBuffer(thermalFieldF64);
      clonedThermal = new Float64Array(tBuf);
      transferables.push(tBuf);
    }
    return this.dispatch<FeaResultPayload>("solveStudy", { doc, study, mesh: cloned, thermalFieldF64: clonedThermal }, transferables, onProgress, cancel, estimateStudyMemory(mesh).dofCount>=100_000);
  }

  solveModal(
    doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void, cancel?: WorkerCancelToken
  ): Promise<ModalResultPayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    return this.dispatch<ModalResultPayload>("solveModal", { doc, study, mesh: cloned }, transferables, onProgress, cancel, estimateStudyMemory(mesh).dofCount>=100_000);
  }

  solveShellNozzle(
    doc: Generic3dDocument, study: FeaStudySpec,
    onProgress?: (event: WorkerProgress) => void, cancel?: WorkerCancelToken
  ): Promise<{ mesh: VolumeMeshPayload; result: FeaResultPayload }> {
    return this.dispatch<{ mesh: VolumeMeshPayload; result: FeaResultPayload }>("solveShellNozzle", { doc, study }, [], onProgress, cancel);
  }

  solveGeneralShell(
    doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void, cancel?: WorkerCancelToken,thermalFieldF64?:Float64Array
  ): Promise<FeaResultPayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    const thermal=thermalFieldF64?.slice();if(thermal)transferables.push(thermal.buffer as ArrayBuffer);
    return this.dispatch<FeaResultPayload>("solveGeneralShell", { doc, study, mesh: cloned,thermalFieldF64:thermal }, transferables, onProgress, cancel, estimateStudyMemory(mesh).dofCount>=100_000);
  }

  solveThermal(
    doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,
    onProgress?: (event: WorkerProgress) => void, cancel?: WorkerCancelToken
  ): Promise<ThermalResultPayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    return this.dispatch<ThermalResultPayload>("solveThermal", { doc, study, mesh: cloned }, transferables, onProgress, cancel, estimateStudyMemory(mesh).dofCount>=100_000);
  }

  sliceVolumeMesh(
    mesh: VolumeMeshPayload, result: FeaResultPayload, scalarArray: Float32Array, planeNormal: Vec3, planeOffset: number
  ): Promise<VolumetricSlicePayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    const sBuf = toClonedTransferableBuffer(scalarArray);
    transferables.push(sBuf);
    return this.dispatch<VolumetricSlicePayload>(
      "sliceVolumeMesh", { mesh: cloned, result, scalarArray: new Float32Array(sBuf), planeNormal, planeOffset }, transferables
    );
  }

  linearizeStress(
    mesh: VolumeMeshPayload, result: FeaResultPayload, pointA: Vec3, pointB: Vec3, numSamples = 41
  ): Promise<StressLinearizationPayload> {
    const { cloned, transferables } = cloneVolumeMeshForWorker(mesh);
    return this.dispatch<StressLinearizationPayload>(
      "linearizeStress", { mesh: cloned, result, pointA, pointB, numSamples }, transferables
    );
  }

  async dispose(): Promise<void> {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.retireOnIdle=false;
    this.pending.clear();
  }
}
