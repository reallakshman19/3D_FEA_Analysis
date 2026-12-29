import initWasm from "./wasm-pkg/flange_kernel_rs.js";
import {
  FlangeKernelDirectApi,
  dispatchFlangeRpc,
  sha256Hex,
  type FlangeWorkerRequest,
  type FlangeWorkerResponse,
} from "./flangeKernelApi";

let apiPromise: Promise<FlangeKernelDirectApi> | null = null;

async function ensureApi(): Promise<FlangeKernelDirectApi> {
  if (!apiPromise) {
    apiPromise = (async () => {
      const wasmUrl = new URL("./wasm-pkg/flange_kernel_rs_bg.wasm", import.meta.url);
      const resp = await fetch(wasmUrl);
      if (!resp.ok) {
        throw new Error(`Failed to fetch flange WASM (${resp.status} ${resp.statusText})`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      await initWasm({ module_or_path: bytes });
      return new FlangeKernelDirectApi(sha256);
    })();
  }
  return apiPromise;
}

self.onmessage = async (event: MessageEvent<FlangeWorkerRequest>) => {
  const { id, method, args } = event.data;
  try {
    const api = await ensureApi();
    if (method === "__init__") {
      const msg: FlangeWorkerResponse = {
        id,
        ok: true,
        result: { kernelWasmSha256: api.kernelWasmSha256 },
      };
      self.postMessage(msg);
      return;
    }
    const result = dispatchFlangeRpc(api, method, args);
    const msg: FlangeWorkerResponse = { id, ok: true, result };
    self.postMessage(msg);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const msg: FlangeWorkerResponse = { id, ok: false, error: message };
    self.postMessage(msg);
  }
};
