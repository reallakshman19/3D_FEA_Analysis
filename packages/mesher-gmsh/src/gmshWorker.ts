import {
  isCancelBufferTriggered,
  postWorkerMessage,
  type FeaMeshSettings,type QuadraticSpoolRequest,type QuadraticShoeRequest,type QuadraticTrunnionRequest,
  type VolumeMeshPayload,
  type WorkerProgress,
  type WorkerRequest,
  type WorkerResponse,
} from "@g3d/core-contracts";
import { meshQuadraticTrunnionCad } from "./quadraticTrunnionCad";
import { meshQuadraticShoeCad } from "./quadraticShoeCad";
import { meshQuadraticCad } from "./quadraticCad";
import { meshQuadraticSpoolCad } from "./quadraticSpoolCad";
import { GmshMesherSession } from "./mesherSession";

export type GmshWorkerReq =
  | WorkerRequest<"init", null>
  | WorkerRequest<"generateVolumeMesh", { brepBytes: Uint8Array; settings: FeaMeshSettings; faceTagMap: Record<number, string>; backupOnly?: boolean }>
  | WorkerRequest<"meshQuadraticTrunnionHalf",{brepBytes:Uint8Array;request:QuadraticTrunnionRequest}>
  | WorkerRequest<"meshQuadraticTrunnion",{brepBytes:Uint8Array;request:QuadraticTrunnionRequest}>
  | WorkerRequest<"meshQuadraticShoe",{brepBytes:Uint8Array;request:QuadraticShoeRequest}>
  | WorkerRequest<"meshQuadraticCad",{brepBytes:Uint8Array;divisions:number}>
  | WorkerRequest<"meshQuadraticSpool",{brepBytes:Uint8Array;request:QuadraticSpoolRequest}>
  | WorkerRequest<"dispose", null>;

const session = new GmshMesherSession();

function collectVolumeMeshTransferables(mesh: VolumeMeshPayload): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [
    mesh.nodeCoordsF64.buffer as ArrayBuffer,
    mesh.elementConn.buffer as ArrayBuffer,
    mesh.boundaryTriIndices.buffer as ArrayBuffer,
    mesh.boundaryTriToElement.buffer as ArrayBuffer,
    mesh.elementQuality.buffer as ArrayBuffer,
  ];
  for (const pg of mesh.physicalGroups) {
    buffers.push(pg.nodeIndices.buffer as ArrayBuffer);
    if (pg.boundaryTriIds) buffers.push(pg.boundaryTriIds.buffer as ArrayBuffer);
    if (pg.surfaceTris) buffers.push(pg.surfaceTris.buffer as ArrayBuffer);
    if (pg.edgeSegments) buffers.push(pg.edgeSegments.buffer as ArrayBuffer);
  }
  if(mesh.shellMeta?.elementThicknessesM)buffers.push(mesh.shellMeta.elementThicknessesM.buffer as ArrayBuffer);
  if(mesh.shellMeta?.pressureReferenceCoordsF64)buffers.push(mesh.shellMeta.pressureReferenceCoordsF64.buffer as ArrayBuffer);
  return buffers;
}

self.onmessage = async (ev: MessageEvent<GmshWorkerReq>) => {
  const req = ev.data;
  if (isCancelBufferTriggered(req.cancelBuffer)) {
    self.postMessage({
      reqId: req.reqId, kind: "response", ok: false,
      error: { code: "CANCELLED", message: "Meshing cancelled before start." },
    } satisfies WorkerResponse);
    return;
  }

  try {
    if (req.type === "init") {
      await session.init();
      self.postMessage({ reqId: req.reqId, kind: "response", ok: true } satisfies WorkerResponse);
      return;
    }
    if (req.type === "generateVolumeMesh") {
      const emitProgress = (progress: WorkerProgress) => self.postMessage(progress);
      const mesh = await session.generateVolumeMesh(
        req.reqId, req.payload.brepBytes, req.payload.settings, req.payload.faceTagMap, emitProgress, req.cancelBuffer, req.payload.backupOnly
      );
      postWorkerMessage(
        { reqId: req.reqId, kind: "response", ok: true, result: mesh } satisfies WorkerResponse<VolumeMeshPayload>,
        collectVolumeMeshTransferables(mesh)
      );
      return;
    }
    if(req.type==="meshQuadraticTrunnionHalf"){
      const result=await meshQuadraticTrunnionCad(req.payload.brepBytes,req.payload.request,true);self.postMessage({reqId:req.reqId,kind:"response",ok:true,result} satisfies WorkerResponse);return;
    }
    if(req.type==="meshQuadraticTrunnion"){
      const result=await meshQuadraticTrunnionCad(req.payload.brepBytes,req.payload.request);self.postMessage({reqId:req.reqId,kind:"response",ok:true,result} satisfies WorkerResponse);return;
    }
    if(req.type==="meshQuadraticShoe"){
      const result=await meshQuadraticShoeCad(req.payload.brepBytes,req.payload.request);self.postMessage({reqId:req.reqId,kind:"response",ok:true,result} satisfies WorkerResponse);return;
    }
    if(req.type==="meshQuadraticCad"){
      const result=await meshQuadraticCad(req.payload.brepBytes,req.payload.divisions);self.postMessage({reqId:req.reqId,kind:"response",ok:true,result} satisfies WorkerResponse);return;
    }
    if(req.type==="meshQuadraticSpool"){
      const result=await meshQuadraticSpoolCad(req.payload.brepBytes,req.payload.request);self.postMessage({reqId:req.reqId,kind:"response",ok:true,result} satisfies WorkerResponse);return;
    }
    if (req.type === "dispose") {
      session.dispose();
      self.postMessage({ reqId: req.reqId, kind: "response", ok: true } satisfies WorkerResponse);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      reqId: req.reqId, kind: "response", ok: false,
      error: { code: message.includes("[CANCELLED]") ? "CANCELLED" : "MESHER_ERROR", message },
    } satisfies WorkerResponse);
  }
};
