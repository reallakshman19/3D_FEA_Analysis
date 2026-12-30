pub mod support_reaction_audit;
pub mod code_checks;
pub mod flange_db;
pub mod flange_viii2_416;
pub mod flange_sizing;
pub mod flange_mesh;
pub mod flange_occt_spec;
pub mod flange_contact;
pub mod flange_ccx_export;
pub mod flange_special_profile;
pub mod flange_special_assembly;
#[cfg(feature = "wasm")]
pub mod flange_wasm;
pub mod elements;
pub mod frames;
mod rigid_ring;
mod shell_layers;
mod radial_thermal;
mod compression_contact;
pub mod modal;
pub mod shell_modal;
pub mod shell_thermal;
pub mod shell_buckling;
pub mod solid_buckling;
pub mod solid_shell_quadratic;
pub mod quadratic_cad_input;
#[cfg(feature = "wasm")]
mod quadratic_cad_wasm;
#[cfg(test)]
mod quadratic_cad_replay;
pub mod post;
pub mod shell;
pub mod shell_general;
mod shell_rotation;
mod shell_pressure;
pub mod solver;
pub mod stress;
pub mod surface;
pub mod thermal;
pub mod types;

#[cfg(test)]
mod tests;

#[cfg(feature = "wasm-threads")]
pub use wasm_bindgen_rayon::init_thread_pool;

#[cfg(feature = "wasm")]
mod wasm_api {
    use crate::modal::{solve_modal, ModalConfig, ModalOutput};
    use crate::post::{linearize_stress_along_line, slice_tet_mesh_by_plane, VolumetricSliceOutput};
    use crate::shell::{solve_shell_nozzle, ShellNozzleConfig, ShellNozzleOutput, ShellPointResult};
    use crate::shell_general::{solve_general_shell, GeneralShellConfig, GeneralShellOutput};
    use crate::solver::solve_linear_static;
    use crate::thermal::{solve_steady_thermal, ThermalConfig, ThermalOutput};
    use crate::types::{ElementType, EquilibriumAudit, SolveConfig, SolveOutput};
    use js_sys::{Float32Array, Float64Array, Uint32Array};
    use serde::Serialize;
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub fn solve_radial_thermal_wasm(config:JsValue)->Result<JsValue,JsValue>{
        let c:crate::radial_thermal::RadialThermalConfig=serde_wasm_bindgen::from_value(config).map_err(|e|JsValue::from_str(&e.to_string()))?;
        let r=crate::radial_thermal::solve_radial_thermal(&c).map_err(|e|JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&r).map_err(|e|JsValue::from_str(&e.to_string()))
    }

    #[derive(Serialize)]
    struct WasmSolveSummary {
        dof_count: usize,
        nnz_lower: usize,
        max_displacement_m: f64,
        max_von_mises_pa: f64,
        max_principal_pa: f64,
        min_principal_pa: f64,
        min_safety_factor: f64,
        audit: EquilibriumAudit,
        contact: Option<crate::compression_contact::ContactAudit>,
    }

    #[wasm_bindgen]
    pub struct WasmSolveHandle {
        inner: SolveOutput,
    }

    #[wasm_bindgen]
    impl WasmSolveHandle {
        pub fn summary(&self) -> Result<JsValue, JsValue> {
            let s = WasmSolveSummary {
                dof_count: self.inner.dof_count,
                nnz_lower: self.inner.nnz_lower,
                max_displacement_m: self.inner.max_displacement_m,
                max_von_mises_pa: self.inner.max_von_mises_pa,
                max_principal_pa: self.inner.max_principal_pa,
                min_principal_pa: self.inner.min_principal_pa,
                min_safety_factor: self.inner.min_safety_factor,
                audit: self.inner.audit.clone(),
                contact:self.inner.contact.clone(),
            };
            serde_wasm_bindgen::to_value(&s).map_err(|e| JsValue::from_str(&e.to_string()))
        }
        pub fn take_displacements(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_disp_f32.as_slice())
        }
        pub fn take_stress_tensor(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_stress_tensor_f32.as_slice())
        }
        pub fn take_principals(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_principals_f32.as_slice())
        }
        pub fn take_von_mises(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_von_mises_f32.as_slice())
        }
        pub fn take_tresca(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_tresca_f32.as_slice())
        }
        pub fn take_safety_factor(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_safety_factor_f32.as_slice())
        }
        pub fn take_stress_error(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_stress_error_f32.as_slice())
        }
    }

    #[wasm_bindgen]
    pub fn run_linear_static_wasm(
        node_coords_f64: &[f64],
        elem_conn_u32: &[u32],
        config_js: JsValue,
    ) -> Result<WasmSolveHandle, JsValue> {
        let config: SolveConfig = serde_wasm_bindgen::from_value(config_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid SolveConfig: {e}")))?;
        let inner = solve_linear_static(node_coords_f64, elem_conn_u32, &config)
            .map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmSolveHandle { inner })
    }

    #[wasm_bindgen]
    pub struct WasmSliceHandle {
        inner: VolumetricSliceOutput,
    }

    #[wasm_bindgen]
    impl WasmSliceHandle {
        pub fn triangle_count(&self) -> usize { self.inner.triangle_count }
        pub fn cut_area_m2(&self) -> f64 { self.inner.cut_area_m2 }
        pub fn min_scalar(&self) -> f64 { self.inner.min_scalar }
        pub fn max_scalar(&self) -> f64 { self.inner.max_scalar }
        pub fn take_base_positions(&self) -> Float32Array {
            Float32Array::from(self.inner.base_positions_f32.as_slice())
        }
        pub fn take_displacements(&self) -> Float32Array {
            Float32Array::from(self.inner.displacements_f32.as_slice())
        }
        pub fn take_scalars(&self) -> Float32Array {
            Float32Array::from(self.inner.scalars_f32.as_slice())
        }
        pub fn take_tri_element_ids(&self) -> Uint32Array {
            Uint32Array::from(self.inner.tri_element_ids.as_slice())
        }
    }

    #[wasm_bindgen]
    pub fn slice_mesh_wasm(
        coords_f64: &[f64],
        elem_conn_u32: &[u32],
        is_tet10: bool,
        disp_f32: &[f32],
        scalars_f32: &[f32],
        nx: f64, ny: f64, nz: f64, offset: f64,
    ) -> Result<WasmSliceHandle, JsValue> {
        let et = if is_tet10 { ElementType::Tet10 } else { ElementType::Tet4 };
        let inner = slice_tet_mesh_by_plane(
            coords_f64, elem_conn_u32, et, disp_f32, scalars_f32, [nx, ny, nz], offset,
        )
        .map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmSliceHandle { inner })
    }

    #[wasm_bindgen]
    pub fn linearize_stress_wasm(
        coords_f64: &[f64],
        elem_conn_u32: &[u32],
        is_tet10: bool,
        stress_tensor_f32: &[f32],
        ax: f64, ay: f64, az: f64,
        bx: f64, by: f64, bz: f64,
        num_samples: usize,
    ) -> Result<JsValue, JsValue> {
        let et = if is_tet10 { ElementType::Tet10 } else { ElementType::Tet4 };
        let res = linearize_stress_along_line(
            coords_f64, elem_conn_u32, et, stress_tensor_f32, [ax, ay, az], [bx, by, bz], num_samples,
        )
        .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub struct WasmModalHandle {
        inner: ModalOutput,
    }

    #[wasm_bindgen]
    impl WasmModalHandle {
        pub fn summary(&self) -> Result<JsValue, JsValue> {
            #[derive(Serialize)]
            struct S<'a> {
                dof_count: usize,
                total_mass_kg: f64,
                iterations: usize,
                converged: bool,
                modes: &'a [crate::modal::ModeSummary],
            }
            serde_wasm_bindgen::to_value(&S {
                dof_count: self.inner.dof_count,
                total_mass_kg: self.inner.total_mass_kg,
                iterations: self.inner.iterations,
                converged: self.inner.converged,
                modes: &self.inner.modes,
            })
            .map_err(|e| JsValue::from_str(&e.to_string()))
        }
        pub fn take_mode_shapes(&self) -> Float32Array {
            Float32Array::from(self.inner.mode_shapes_f32.as_slice())
        }
    }

    #[wasm_bindgen]
    pub fn run_modal_wasm(
        node_coords_f64: &[f64],
        elem_conn_u32: &[u32],
        config_js: JsValue,
    ) -> Result<WasmModalHandle, JsValue> {
        let cfg: ModalConfig = serde_wasm_bindgen::from_value(config_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid ModalConfig: {e}")))?;
        let inner = solve_modal(node_coords_f64, elem_conn_u32, &cfg)
            .map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmModalHandle { inner })
    }

    #[wasm_bindgen]
    pub fn run_shell_modal_wasm(node_coords_f64:&[f64],tri_conn_u32:&[u32],config_js:JsValue)->Result<WasmModalHandle,JsValue>{
        let cfg:crate::shell_modal::ShellModalConfig=serde_wasm_bindgen::from_value(config_js).map_err(|e|JsValue::from_str(&format!("Invalid ShellModalConfig: {e}")))?;
        let inner=crate::shell_modal::solve_shell_modal(node_coords_f64,tri_conn_u32,&cfg).map_err(|e|JsValue::from_str(&e))?;
        Ok(WasmModalHandle{inner})
    }

    #[wasm_bindgen]
    pub struct WasmBucklingHandle {inner:crate::shell_buckling::BucklingResult}
    #[wasm_bindgen]
    impl WasmBucklingHandle {
      pub fn summary(&self)->Result<JsValue,JsValue>{
        #[derive(Serialize)] struct Summary<'a>{factors:&'a[f64],equation_dofs:usize,iterations:usize,converged:bool,residuals:&'a[f64]}
        serde_wasm_bindgen::to_value(&Summary{factors:&self.inner.factors,equation_dofs:self.inner.equation_dofs,iterations:self.inner.iterations,converged:self.inner.converged,residuals:&self.inner.residuals}).map_err(|e|JsValue::from_str(&e.to_string()))
      }
      pub fn take_mode_shapes(&self)->Float32Array {Float32Array::from(self.inner.mode_shapes.as_slice())}
    }
    #[wasm_bindgen]
    pub fn run_shell_buckling_wasm(coords:&[f64],tri:&[u32],config:JsValue)->Result<WasmBucklingHandle,JsValue>{
        let cfg:crate::shell_buckling::BucklingConfig=serde_wasm_bindgen::from_value(config).map_err(|e|JsValue::from_str(&format!("Invalid BucklingConfig: {e}")))?;
        let inner=crate::shell_buckling::shell_buckling(coords,tri,&cfg).map_err(|e|JsValue::from_str(&e))?;Ok(WasmBucklingHandle{inner})
    }

    #[wasm_bindgen]
    pub fn run_solid_buckling_wasm(coords:&[f64],conn:&[u32],config:JsValue)->Result<WasmBucklingHandle,JsValue>{
      let cfg:crate::solid_buckling::SolidBucklingConfig=serde_wasm_bindgen::from_value(config).map_err(|e|JsValue::from_str(&format!("Invalid SolidBucklingConfig: {e}")))?;
      let inner=crate::solid_buckling::solid_buckling(coords,conn,&cfg).map_err(|e|JsValue::from_str(&e))?;
      Ok(WasmBucklingHandle{inner})
    }

    #[wasm_bindgen]
    pub struct WasmThermalHandle {
        inner: ThermalOutput,
    }

    #[wasm_bindgen]
    impl WasmThermalHandle {
        pub fn summary(&self) -> Result<JsValue, JsValue> {
            #[derive(Serialize)]
            struct S {
                node_count: usize,
                min_temp: f64,
                max_temp: f64,
                max_flux_w_m2: f64,
                audit: crate::thermal::ThermalAudit,
            }
            serde_wasm_bindgen::to_value(&S {
                node_count: self.inner.node_count,
                min_temp: self.inner.min_temp,
                max_temp: self.inner.max_temp,
                max_flux_w_m2: self.inner.max_flux_w_m2,
                audit: self.inner.audit.clone(),
            })
            .map_err(|e| JsValue::from_str(&e.to_string()))
        }
        pub fn take_temperatures_f32(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_temp_f32.as_slice())
        }
        pub fn take_temperatures_f64(&self) -> Float64Array {
            Float64Array::from(self.inner.nodal_temp_f64.as_slice())
        }
        pub fn take_flux_vectors(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_flux_vec_f32.as_slice())
        }
        pub fn take_flux_magnitudes(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_flux_mag_f32.as_slice())
        }
    }

    #[wasm_bindgen]
    pub fn run_thermal_wasm(
        node_coords_f64: &[f64],
        elem_conn_u32: &[u32],
        config_js: JsValue,
    ) -> Result<WasmThermalHandle, JsValue> {
        let cfg: ThermalConfig = serde_wasm_bindgen::from_value(config_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid ThermalConfig: {e}")))?;
        let inner = solve_steady_thermal(node_coords_f64, elem_conn_u32, &cfg)
            .map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmThermalHandle { inner })
    }

    #[wasm_bindgen]
    pub struct WasmShellNozzleHandle {
        inner: ShellNozzleOutput,
    }

    #[wasm_bindgen]
    impl WasmShellNozzleHandle {
        pub fn summary(&self) -> Result<JsValue, JsValue> {
            #[derive(Serialize)]
            #[serde(rename_all = "camelCase")]
            struct S<'a> {
                node_count: usize,
                element_count: usize,
                dof_count: usize,
                max_displacement_m: f64,
                max_von_mises_pa: f64,
                max_tresca_pa: f64,
                max_principal_pa: f64,
                min_principal_pa: f64,
                min_safety_factor: f64,
                wrc_points: &'a [ShellPointResult],
                pressure_plus_external_points: &'a [ShellPointResult],
                pressure_hoop_mpa: Option<f64>,
                governing_location: &'a str,
                governing_si_mpa: f64,
                shell_rm_m: f64,
                shell_thick_m: f64,
                effective_r0_m: f64,
                gamma: f64,
                beta: f64,
                gci_pct: Option<f64>,
                convergence_word: &'a Option<String>,
                richardson_mpa: Option<f64>,
                audit: &'a EquilibriumAudit,
                notes: &'a [String],
            }
            serde_wasm_bindgen::to_value(&S {
                node_count: self.inner.node_count,
                element_count: self.inner.element_count,
                dof_count: self.inner.dof_count,
                max_displacement_m: self.inner.max_displacement_m,
                max_von_mises_pa: self.inner.max_von_mises_pa,
                max_tresca_pa: self.inner.max_tresca_pa,
                max_principal_pa: self.inner.max_principal_pa,
                min_principal_pa: self.inner.min_principal_pa,
                min_safety_factor: self.inner.min_safety_factor,
                wrc_points: &self.inner.wrc_points,
                pressure_plus_external_points: &self.inner.pressure_plus_external_points,
                pressure_hoop_mpa: self.inner.pressure_hoop_mpa,
                governing_location: &self.inner.governing_location,
                governing_si_mpa: self.inner.governing_si_mpa,
                shell_rm_m: self.inner.shell_rm_m,
                shell_thick_m: self.inner.shell_thick_m,
                effective_r0_m: self.inner.effective_r0_m,
                gamma: self.inner.gamma,
                beta: self.inner.beta,
                gci_pct: self.inner.gci_pct,
                convergence_word: &self.inner.convergence_word,
                richardson_mpa: self.inner.richardson_mpa,
                audit: &self.inner.audit,
                notes: &self.inner.notes,
            })
            .map_err(|e| JsValue::from_str(&e.to_string()))
        }
        pub fn take_node_coords(&self) -> Float64Array {
            Float64Array::from(self.inner.node_coords_f64.as_slice())
        }
        pub fn take_boundary_tri_indices(&self) -> Uint32Array {
            Uint32Array::from(self.inner.boundary_tri_indices.as_slice())
        }
        pub fn take_boundary_tri_to_element(&self) -> Uint32Array {
            Uint32Array::from(self.inner.boundary_tri_to_element.as_slice())
        }
        pub fn take_element_quality(&self) -> Float32Array {
            Float32Array::from(self.inner.element_quality.as_slice())
        }
        pub fn take_displacements(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_disp_f32.as_slice())
        }
        pub fn take_stress_tensor(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_stress_tensor_f32.as_slice())
        }
        pub fn take_principals(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_principals_f32.as_slice())
        }
        pub fn take_von_mises(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_von_mises_f32.as_slice())
        }
        pub fn take_tresca(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_tresca_f32.as_slice())
        }
        pub fn take_safety_factor(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_safety_factor_f32.as_slice())
        }
        pub fn take_stress_error(&self) -> Float32Array {
            Float32Array::from(self.inner.nodal_stress_error_f32.as_slice())
        }
    }

    #[wasm_bindgen]
    pub fn run_shell_nozzle_wasm(config_js: JsValue) -> Result<WasmShellNozzleHandle, JsValue> {
        let cfg: ShellNozzleConfig = serde_wasm_bindgen::from_value(config_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid ShellNozzleConfig: {e}")))?;
        let inner = solve_shell_nozzle(&cfg).map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmShellNozzleHandle { inner })
    }

    #[wasm_bindgen]
    pub fn run_shell_thermal_wasm(coords:&[f64],tri:&[u32],config:JsValue)->Result<WasmThermalHandle,JsValue>{
      let cfg:crate::shell_thermal::ShellThermalConfig=serde_wasm_bindgen::from_value(config).map_err(|e|JsValue::from_str(&format!("Invalid ShellThermalConfig: {e}")))?;
      let inner=crate::shell_thermal::solve_shell_thermal(coords,tri,&cfg).map_err(|e|JsValue::from_str(&e))?;
      Ok(WasmThermalHandle{inner})
    }

    #[wasm_bindgen]
    pub struct WasmGeneralShellHandle {
        inner: GeneralShellOutput,
    }

    #[wasm_bindgen]
    impl WasmGeneralShellHandle {
        pub fn summary(&self) -> Result<JsValue, JsValue> {
            #[derive(Serialize)]
            struct S<'a> {
                dof_count: usize,
                nnz_lower: usize,
                max_displacement_m: f64,
                max_von_mises_pa: f64,
                max_tresca_pa: f64,
                max_principal_pa: f64,
                min_principal_pa: f64,
                min_safety_factor: f64,
                audit: &'a EquilibriumAudit,
                contact:&'a Option<crate::compression_contact::ContactAudit>,
            }
            serde_wasm_bindgen::to_value(&S {
                dof_count: self.inner.dof_count,
                nnz_lower: self.inner.nnz_lower,
                max_displacement_m: self.inner.max_displacement_m,
                max_von_mises_pa: self.inner.max_von_mises_pa,
                max_tresca_pa: self.inner.max_tresca_pa,
                max_principal_pa: self.inner.max_principal_pa,
                min_principal_pa: self.inner.min_principal_pa,
                min_safety_factor: self.inner.min_safety_factor,
                audit: &self.inner.audit,
                contact:&self.inner.contact,
            })
            .map_err(|e| JsValue::from_str(&e.to_string()))
        }
        pub fn take_displacements(&self) -> Float32Array { Float32Array::from(self.inner.nodal_disp_f32.as_slice()) }
        pub fn take_stress_tensor(&self) -> Float32Array { Float32Array::from(self.inner.nodal_stress_tensor_f32.as_slice()) }
        pub fn take_shell_layer(&self,layer:usize)->Float32Array{Float32Array::from(self.inner.layers_f32.get(layer).map(Vec::as_slice).unwrap_or(&[]))}
        pub fn take_element_surface_tensor(&self,layer:usize)->Float32Array{Float32Array::from(self.inner.element_surface_tensors_f32.get(layer).map(Vec::as_slice).unwrap_or(&[]))}
        pub fn take_principals(&self) -> Float32Array { Float32Array::from(self.inner.nodal_principals_f32.as_slice()) }
        pub fn take_von_mises(&self) -> Float32Array { Float32Array::from(self.inner.nodal_von_mises_f32.as_slice()) }
        pub fn take_tresca(&self) -> Float32Array { Float32Array::from(self.inner.nodal_tresca_f32.as_slice()) }
        pub fn take_safety_factor(&self) -> Float32Array { Float32Array::from(self.inner.nodal_safety_factor_f32.as_slice()) }
        pub fn take_stress_error(&self) -> Float32Array { Float32Array::from(self.inner.nodal_stress_error_f32.as_slice()) }
    }

    #[wasm_bindgen]
    pub fn run_general_shell_wasm(
        node_coords_f64: &[f64],
        tri_conn_u32: &[u32],
        config_js: JsValue,
    ) -> Result<WasmGeneralShellHandle, JsValue> {
        let cfg: GeneralShellConfig = serde_wasm_bindgen::from_value(config_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid GeneralShellConfig: {e}")))?;
        let inner = solve_general_shell(node_coords_f64, tri_conn_u32, &cfg)
            .map_err(|e| JsValue::from_str(&e))?;
        Ok(WasmGeneralShellHandle { inner })
    }
}

#[cfg(test)]
mod wave2_tests;

#[cfg(test)]
mod wave3_cylinder_tests;

#[cfg(test)]
mod wave11_balance_tests;
#[cfg(test)]
mod reference_replay;
#[cfg(test)]
mod shell_point_moment_tests;
#[cfg(test)]
mod flange_benchmarks;
#[cfg(test)]
mod flange_ring_tests;
#[cfg(test)]
mod flange_cover_tests;
