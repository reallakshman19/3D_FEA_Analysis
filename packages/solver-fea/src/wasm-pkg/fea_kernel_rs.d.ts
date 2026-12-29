/* tslint:disable */
/* eslint-disable */

export class WasmBucklingHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_mode_shapes(): Float32Array;
}

export class WasmGeneralShellHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_displacements(): Float32Array;
    take_element_surface_tensor(layer: number): Float32Array;
    take_principals(): Float32Array;
    take_safety_factor(): Float32Array;
    take_shell_layer(layer: number): Float32Array;
    take_stress_error(): Float32Array;
    take_stress_tensor(): Float32Array;
    take_tresca(): Float32Array;
    take_von_mises(): Float32Array;
}

export class WasmModalHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_mode_shapes(): Float32Array;
}

export class WasmShellNozzleHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_boundary_tri_indices(): Uint32Array;
    take_boundary_tri_to_element(): Uint32Array;
    take_displacements(): Float32Array;
    take_element_quality(): Float32Array;
    take_node_coords(): Float64Array;
    take_principals(): Float32Array;
    take_safety_factor(): Float32Array;
    take_stress_error(): Float32Array;
    take_stress_tensor(): Float32Array;
    take_tresca(): Float32Array;
    take_von_mises(): Float32Array;
}

export class WasmSliceHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    cut_area_m2(): number;
    max_scalar(): number;
    min_scalar(): number;
    take_base_positions(): Float32Array;
    take_displacements(): Float32Array;
    take_scalars(): Float32Array;
    take_tri_element_ids(): Uint32Array;
    triangle_count(): number;
}

export class WasmSolveHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_displacements(): Float32Array;
    take_principals(): Float32Array;
    take_safety_factor(): Float32Array;
    take_stress_error(): Float32Array;
    take_stress_tensor(): Float32Array;
    take_tresca(): Float32Array;
    take_von_mises(): Float32Array;
}

export class WasmThermalHandle {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    summary(): any;
    take_flux_magnitudes(): Float32Array;
    take_flux_vectors(): Float32Array;
    take_temperatures_f32(): Float32Array;
    take_temperatures_f64(): Float64Array;
}

export function initThreadPool(num_threads: number): Promise<any>;

export function linearize_stress_wasm(coords_f64: Float64Array | number[], elem_conn_u32: Uint32Array | number[], is_tet10: boolean, stress_tensor_f32: Float32Array | number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number, num_samples: number): any;

export function run_general_shell_wasm(node_coords_f64: Float64Array | number[], tri_conn_u32: Uint32Array | number[], config_js: any): WasmGeneralShellHandle;

export function run_linear_static_wasm(node_coords_f64: Float64Array | number[], elem_conn_u32: Uint32Array | number[], config_js: any): WasmSolveHandle;

export function run_modal_wasm(node_coords_f64: Float64Array | number[], elem_conn_u32: Uint32Array | number[], config_js: any): WasmModalHandle;

export function run_shell_buckling_wasm(coords: Float64Array | number[], tri: Uint32Array | number[], config: any): WasmBucklingHandle;

export function run_shell_modal_wasm(node_coords_f64: Float64Array | number[], tri_conn_u32: Uint32Array | number[], config_js: any): WasmModalHandle;

export function run_shell_nozzle_wasm(config_js: any): WasmShellNozzleHandle;

export function run_shell_thermal_wasm(coords: Float64Array | number[], tri: Uint32Array | number[], config: any): WasmThermalHandle;

export function run_solid_buckling_wasm(coords: Float64Array | number[], conn: Uint32Array | number[], config: any): WasmBucklingHandle;

export function run_thermal_wasm(node_coords_f64: Float64Array | number[], elem_conn_u32: Uint32Array | number[], config_js: any): WasmThermalHandle;

export function slice_mesh_wasm(coords_f64: Float64Array | number[], elem_conn_u32: Uint32Array | number[], is_tet10: boolean, disp_f32: Float32Array | number[], scalars_f32: Float32Array | number[], nx: number, ny: number, nz: number, offset: number): WasmSliceHandle;

export function solve_radial_thermal_wasm(config: any): any;

export class wbg_rayon_PoolBuilder {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    build(): void;
    numThreads(): number;
    receiver(): number;
}

export function wbg_rayon_start_worker(receiver: number): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly __wbg_wasmbucklinghandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmgeneralshellhandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmmodalhandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmshellnozzlehandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmslicehandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmsolvehandle_free: (a: number, b: number) => void;
    readonly __wbg_wasmthermalhandle_free: (a: number, b: number) => void;
    readonly __wbg_wbg_rayon_poolbuilder_free: (a: number, b: number) => void;
    readonly initThreadPool: (a: number) => any;
    readonly linearize_stress_wasm: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => [number, number, number];
    readonly run_general_shell_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_linear_static_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_modal_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_shell_buckling_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_shell_modal_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_shell_nozzle_wasm: (a: any) => [number, number, number];
    readonly run_shell_thermal_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_solid_buckling_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly run_thermal_wasm: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly slice_mesh_wasm: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => [number, number, number];
    readonly solve_radial_thermal_wasm: (a: any) => [number, number, number];
    readonly wasmbucklinghandle_summary: (a: number) => [number, number, number];
    readonly wasmbucklinghandle_take_mode_shapes: (a: number) => any;
    readonly wasmgeneralshellhandle_summary: (a: number) => [number, number, number];
    readonly wasmgeneralshellhandle_take_displacements: (a: number) => any;
    readonly wasmgeneralshellhandle_take_element_surface_tensor: (a: number, b: number) => any;
    readonly wasmgeneralshellhandle_take_principals: (a: number) => any;
    readonly wasmgeneralshellhandle_take_safety_factor: (a: number) => any;
    readonly wasmgeneralshellhandle_take_shell_layer: (a: number, b: number) => any;
    readonly wasmgeneralshellhandle_take_stress_error: (a: number) => any;
    readonly wasmgeneralshellhandle_take_stress_tensor: (a: number) => any;
    readonly wasmgeneralshellhandle_take_tresca: (a: number) => any;
    readonly wasmgeneralshellhandle_take_von_mises: (a: number) => any;
    readonly wasmmodalhandle_summary: (a: number) => [number, number, number];
    readonly wasmmodalhandle_take_mode_shapes: (a: number) => any;
    readonly wasmshellnozzlehandle_summary: (a: number) => [number, number, number];
    readonly wasmshellnozzlehandle_take_boundary_tri_indices: (a: number) => any;
    readonly wasmshellnozzlehandle_take_boundary_tri_to_element: (a: number) => any;
    readonly wasmshellnozzlehandle_take_displacements: (a: number) => any;
    readonly wasmshellnozzlehandle_take_element_quality: (a: number) => any;
    readonly wasmshellnozzlehandle_take_node_coords: (a: number) => any;
    readonly wasmshellnozzlehandle_take_principals: (a: number) => any;
    readonly wasmshellnozzlehandle_take_safety_factor: (a: number) => any;
    readonly wasmshellnozzlehandle_take_stress_error: (a: number) => any;
    readonly wasmshellnozzlehandle_take_stress_tensor: (a: number) => any;
    readonly wasmshellnozzlehandle_take_tresca: (a: number) => any;
    readonly wasmshellnozzlehandle_take_von_mises: (a: number) => any;
    readonly wasmslicehandle_cut_area_m2: (a: number) => number;
    readonly wasmslicehandle_max_scalar: (a: number) => number;
    readonly wasmslicehandle_min_scalar: (a: number) => number;
    readonly wasmslicehandle_take_base_positions: (a: number) => any;
    readonly wasmslicehandle_take_displacements: (a: number) => any;
    readonly wasmslicehandle_take_scalars: (a: number) => any;
    readonly wasmslicehandle_take_tri_element_ids: (a: number) => any;
    readonly wasmslicehandle_triangle_count: (a: number) => number;
    readonly wasmsolvehandle_summary: (a: number) => [number, number, number];
    readonly wasmsolvehandle_take_displacements: (a: number) => any;
    readonly wasmsolvehandle_take_principals: (a: number) => any;
    readonly wasmsolvehandle_take_safety_factor: (a: number) => any;
    readonly wasmsolvehandle_take_stress_error: (a: number) => any;
    readonly wasmsolvehandle_take_stress_tensor: (a: number) => any;
    readonly wasmsolvehandle_take_tresca: (a: number) => any;
    readonly wasmsolvehandle_take_von_mises: (a: number) => any;
    readonly wasmthermalhandle_summary: (a: number) => [number, number, number];
    readonly wasmthermalhandle_take_flux_magnitudes: (a: number) => any;
    readonly wasmthermalhandle_take_flux_vectors: (a: number) => any;
    readonly wasmthermalhandle_take_temperatures_f32: (a: number) => any;
    readonly wasmthermalhandle_take_temperatures_f64: (a: number) => any;
    readonly wbg_rayon_poolbuilder_build: (a: number) => void;
    readonly wbg_rayon_poolbuilder_numThreads: (a: number) => number;
    readonly wbg_rayon_poolbuilder_receiver: (a: number) => number;
    readonly wbg_rayon_start_worker: (a: number) => void;
    readonly memory: WebAssembly.Memory;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_thread_destroy: (a?: number, b?: number, c?: number) => void;
    readonly __wbindgen_start: (a: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput, memory?: WebAssembly.Memory, thread_stack_size?: number }} module - Passing `SyncInitInput` directly is deprecated.
 * @param {WebAssembly.Memory} memory - Deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput, memory?: WebAssembly.Memory, thread_stack_size?: number } | SyncInitInput, memory?: WebAssembly.Memory): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput>, memory?: WebAssembly.Memory, thread_stack_size?: number }} module_or_path - Passing `InitInput` directly is deprecated.
 * @param {WebAssembly.Memory} memory - Deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput>, memory?: WebAssembly.Memory, thread_stack_size?: number } | InitInput | Promise<InitInput>, memory?: WebAssembly.Memory): Promise<InitOutput>;
