import * as legacy from "./wasm-pkg/fea_kernel_rs.js";
import {loadVerifiedRuntime} from "./verifiedRuntime";
let active=legacy;
let initialization:Promise<void>|undefined;
let loadedSha256:string|null=null;
export function loadedKernelWasmSha256(){return loadedSha256;}

export async function ensureRustFeaWasm(): Promise<void> {
  if(!initialization) initialization=(async()=>{
    // Candidate is an explicitly separate worker/tab; default binary remains unchanged.
    if(self.name.startsWith("g3d-current-source:")){
      const manifestUrl=self.name.slice("g3d-current-source:".length);
      const {mod,digest}=await loadVerifiedRuntime(manifestUrl,"st");
      for(const name of ["run_linear_static_wasm","run_general_shell_wasm","run_modal_wasm","run_shell_modal_wasm","run_shell_buckling_wasm","run_solid_buckling_wasm","run_shell_nozzle_wasm","run_thermal_wasm","run_shell_thermal_wasm","solve_radial_thermal_wasm","slice_mesh_wasm","linearize_stress_wasm"])if(typeof mod[name]!=="function")throw Error("Current-source ABI missing "+name);
      active=mod;loadedSha256=digest;return;
    }
    const response=await fetch(new URL("./wasm-pkg/fea_kernel_rs_bg.wasm",import.meta.url));
    if(!response.ok)throw Error("FEA WASM asset failed to load: "+response.status);
    const bytes=await response.arrayBuffer();
    // Hash the bytes actually supplied to wasm-bindgen, not a filename or manifest assertion.
    loadedSha256=globalThis.crypto?.subtle?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join(""):null;
    await legacy.default({module_or_path:bytes});
    if(typeof SharedArrayBuffer!=="undefined"&&globalThis.crossOriginIsolated){
      const threads=Math.max(1,Math.min(navigator.hardwareConcurrency||4,8));
      if(typeof legacy.initThreadPool==="function")await legacy.initThreadPool(threads);
    }
  })().catch(err=>{initialization=undefined;loadedSha256=null;throw err;});
  await initialization;
}

export async function executeRustStaticSolve(
  nodeCoordsF64: Float64Array,
  elemConnU32: Uint32Array,
  config: unknown
) {
  await ensureRustFeaWasm();
  const t0 = performance.now();
  const handle = active.run_linear_static_wasm(nodeCoordsF64, elemConnU32, config);

  try {
    const summary = handle.summary();
    const displacements = handle.take_displacements();
    const stressTensor = handle.take_stress_tensor();
    const principals = handle.take_principals();
    const vonMises = handle.take_von_mises();
    const tresca = handle.take_tresca();
    const safetyFactor = handle.take_safety_factor();
    const stressError = handle.take_stress_error();

    return {
      summary: { ...summary, solve_time_ms: Number((performance.now() - t0).toFixed(2)) },
      buffers: { displacements, stressTensor, principals, vonMises, tresca, safetyFactor, stressError },
      transferables: [
        displacements.buffer, stressTensor.buffer, principals.buffer,
        vonMises.buffer, tresca.buffer, safetyFactor.buffer, stressError.buffer,
      ] as ArrayBuffer[],
    };
  } finally {
    handle.free();
  }
}

export const linearize_stress_wasm:typeof legacy.linearize_stress_wasm=(...args)=>active.linearize_stress_wasm(...args);
export const run_general_shell_wasm:typeof legacy.run_general_shell_wasm=(...args)=>active.run_general_shell_wasm(...args);
export const run_modal_wasm:typeof legacy.run_modal_wasm=(...args)=>active.run_modal_wasm(...args);
export const run_shell_modal_wasm:typeof legacy.run_shell_modal_wasm=(...args)=>active.run_shell_modal_wasm(...args);
export const run_shell_buckling_wasm:typeof legacy.run_shell_buckling_wasm=(...args)=>active.run_shell_buckling_wasm(...args);
export const run_solid_buckling_wasm:typeof legacy.run_solid_buckling_wasm=(...args)=>active.run_solid_buckling_wasm(...args);
export const run_shell_nozzle_wasm:typeof legacy.run_shell_nozzle_wasm=(...args)=>active.run_shell_nozzle_wasm(...args);
export const run_thermal_wasm:typeof legacy.run_thermal_wasm=(...args)=>active.run_thermal_wasm(...args);
export const run_shell_thermal_wasm:typeof legacy.run_shell_thermal_wasm=(...args)=>active.run_shell_thermal_wasm(...args);
export const solve_radial_thermal_wasm:typeof legacy.solve_radial_thermal_wasm=(...args)=>active.solve_radial_thermal_wasm(...args);
export const slice_mesh_wasm:typeof legacy.slice_mesh_wasm=(...args)=>active.slice_mesh_wasm(...args);
