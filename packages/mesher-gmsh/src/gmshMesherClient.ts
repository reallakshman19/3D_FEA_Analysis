import {
  createCancelToken,
  createReqId,
  toClonedTransferableBuffer,
  type FeaMeshSettings,type QuadraticSpoolRequest,type QuadraticSpoolMesh,type QuadraticCadReport,type QuadraticShoeRequest,type QuadraticShoeMesh,type QuadraticTrunnionRequest,type QuadraticTrunnionMesh,type QuadraticTrunnionHalfMesh,
  type MesherPort,
  type VolumeMeshPayload,
  type WorkerCancelToken,
  type WorkerOutboundMessage,
  type WorkerProgress,
  type WorkerRequest,
} from "@g3d/core-contracts";

interface PendingMesherJob {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (ev: WorkerProgress) => void;
}

export class GmshMesherClient implements MesherPort {
  private worker: Worker | null = null;
  private reqSeq = 0;
  private readonly pending = new Map<string, PendingMesherJob>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./gmshWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      const msg = ev.data;
      const job = this.pending.get(msg.reqId);
      if (!job) return;
      if (msg.kind === "progress") { job.onProgress?.(msg); return; }
      this.pending.delete(msg.reqId);
      if (msg.ok) job.resolve(msg.result);
      else job.reject(new Error(`[${msg.error?.code ?? "MESHER_ERROR"}] ${msg.error?.message ?? "Unknown error"}`));
    };
    worker.onerror = (err) => {
      const error = new Error(err.message || "Gmsh mesher worker crashed.");
      for (const job of this.pending.values()) job.reject(error);
      this.pending.clear();
    };
    this.worker = worker;
    return worker;
  }

  private dispatch<TResult>(
    type: string,
    payload: unknown,
    transferables: Transferable[] = [],
    onProgress?: (ev: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<TResult> {
    const worker = this.ensureWorker();
    const reqId = cancel?.reqId ?? createReqId("gmsh");
    const token = cancel ?? createCancelToken(reqId);
    this.reqSeq += 1;
    return new Promise<TResult>((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      const req: WorkerRequest = { reqId, reqSeq: this.reqSeq, type, payload, cancelBuffer: token.signalBuffer };
      worker.postMessage(req, transferables);
    });
  }

  async init(): Promise<void> { await this.dispatch<void>("init", null); }

  generateVolumeMesh(
    brepBytes: Uint8Array,
    settings: FeaMeshSettings,
    faceTagMap: Record<number, string>,
    onProgress?: (event: WorkerProgress) => void,
    cancel?: WorkerCancelToken
  ): Promise<VolumeMeshPayload> {
    const clonedBuf = toClonedTransferableBuffer(brepBytes);
    return this.dispatch<VolumeMeshPayload>(
      "generateVolumeMesh", { brepBytes: new Uint8Array(clonedBuf), settings, faceTagMap },
      [clonedBuf], onProgress, cancel
    );
  }

  meshQuadraticTrunnionHalf(brepBytes:Uint8Array,request:QuadraticTrunnionRequest):Promise<QuadraticTrunnionHalfMesh>{
    const buffer=toClonedTransferableBuffer(brepBytes);return this.dispatch("meshQuadraticTrunnionHalf",{brepBytes:new Uint8Array(buffer),request},[buffer]);
  }
  meshQuadraticTrunnion(brepBytes:Uint8Array,request:QuadraticTrunnionRequest):Promise<QuadraticTrunnionMesh>{
    const buffer=toClonedTransferableBuffer(brepBytes);return this.dispatch("meshQuadraticTrunnion",{brepBytes:new Uint8Array(buffer),request},[buffer]);
  }
  meshQuadraticShoe(brepBytes:Uint8Array,request:QuadraticShoeRequest):Promise<QuadraticShoeMesh>{
    const buffer=toClonedTransferableBuffer(brepBytes);return this.dispatch("meshQuadraticShoe",{brepBytes:new Uint8Array(buffer),request},[buffer]);
  }
  meshQuadraticCad(brepBytes:Uint8Array,divisions:number):Promise<QuadraticCadReport>{
    const buffer=toClonedTransferableBuffer(brepBytes);return this.dispatch("meshQuadraticCad",{brepBytes:new Uint8Array(buffer),divisions},[buffer]);
  }
  meshQuadraticSpool(brepBytes:Uint8Array,request:QuadraticSpoolRequest):Promise<QuadraticSpoolMesh>{
    const buffer=toClonedTransferableBuffer(brepBytes);return this.dispatch("meshQuadraticSpool",{brepBytes:new Uint8Array(buffer),request},[buffer]);
  }
  async dispose(): Promise<void> {
    if (!this.worker) return;
    try { await this.dispatch<void>("dispose", null); } catch { /* ignore */ }
    this.worker.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
