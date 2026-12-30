//! WASM bindings for Flange Modules 1–4 (`flange_db`, `flange_viii2_416`, `flange_mesh`,
//! `flange_occt_spec`, `flange_contact`, `flange_ccx_export`, `flange_special_profile`,
//! `flange_special_assembly`).

use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

use crate::flange_ccx_export::{
    export_flange_calculix_deck, parse_calculix_flange_collapse_sta, Annex3dPlasticitySpec,
    AsmePart5CollapseMethod, FlangeCcxExportConfig,
};
use crate::flange_contact::{solve_flange_2step_contact, FlangeContactStudyConfig};
use crate::flange_db::{
    list_catalog_presets, list_pt_ratings, lookup_asme_bolt_spec_si, lookup_pipe_wall_m, pipe_size_of_api_size, rated_working_pressure_pa, resolve_catalog_flange_for_wall, FlangeCustomOverrides,
    FlangeStandard, FlangeType, PipeSchedule,
};
use crate::flange_mesh::{
    estimate_flange_tet10_memory, generate_flange_tet10_mesh, FlangeLoadSymmetryHint,
    FlangeMeshConfig, FlangeMeshDensity, FlangeSectorMode, FlangeTet10Mesh,
};
use crate::flange_occt_spec::{build_flange_occt_recipe, generate_gmsh_occ_script};
use crate::flange_sizing::{list_bolt_table, size_weld_neck_flange, FlangeSizingRequest};
use crate::flange_special_assembly::{
    export_special_assembly_calculix_deck, solve_special_flange_assembly,
    SpecialFlangeAssemblyConfig,
};
use crate::flange_special_profile::{
    build_blind_flange_spec, build_flat_face_mmc_spec, build_reverse_flange_spec,
    generate_special_flange_gmsh_occ_script, generate_special_flange_tet10_mesh,
    mirror_flange_mesh_to_mating_side, SpecialFlangeSpec,
};
use crate::flange_viii2_416::{evaluate_flange_viii2_part4_416, FlangeViii2416Input};

fn to_js<T: Serialize>(val: &T) -> Result<JsValue, JsValue> {
    let ser = serde_wasm_bindgen::Serializer::json_compatible();
    val.serialize(&ser)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveCatalogFlangeRequest {
    standard: FlangeStandard,
    flange_type: FlangeType,
    nps_inch: String,
    pressure_class: u16,
    pipe_schedule: PipeSchedule,
    /// Pipe wall in m; replaces the schedule when given.
    pipe_wall_m: Option<f64>,
    overrides: Option<FlangeCustomOverrides>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlangeContactRequest {
    mesh: FlangeTet10Mesh,
    config: FlangeContactStudyConfig,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlangeCcxRequest {
    mesh: FlangeTet10Mesh,
    config: FlangeCcxExportConfig,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpecialMeshRequest {
    spec: SpecialFlangeSpec,
    sector_mode: FlangeSectorMode,
    load_hint: FlangeLoadSymmetryHint,
    density: FlangeMeshDensity,
    mirror_to_body_b: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpecialAssemblySolveRequest {
    body_a: FlangeTet10Mesh,
    body_b_mating: Option<FlangeTet10Mesh>,
    config: SpecialFlangeAssemblyConfig,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpecialCcxRequest {
    job_name: String,
    body_a: FlangeTet10Mesh,
    body_b_mating: Option<FlangeTet10Mesh>,
    material_a: Annex3dPlasticitySpec,
    method: AsmePart5CollapseMethod,
    config: SpecialFlangeAssemblyConfig,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum SpecialPresetRequest {
    Reverse {
        name: String,
        flange_bore_b_m: f64,
        bolt_circle_c_m: f64,
        shell_od_a_m: f64,
        shell_wall_g0_m: f64,
        hub_base_g1_m: f64,
        hub_length_h_m: f64,
        ring_thickness_t_m: f64,
        bolt_count: u32,
        bolt_size_in: String,
    },
    Blind {
        name: String,
        outside_dia_a_m: f64,
        bolt_circle_c_m: f64,
        cover_thickness_t_m: f64,
        gasket_id_m: f64,
        gasket_od_m: f64,
        raised_face_height_m: f64,
        bolt_count: u32,
        bolt_size_in: String,
    },
    FlatFaceMmc {
        name: String,
        bore_b_m: f64,
        bolt_circle_c_m: f64,
        outside_dia_a_m: f64,
        ring_thickness_t_m: f64,
        g0_m: f64,
        g1_m: f64,
        hub_length_h_m: f64,
        gasket_id_m: f64,
        gasket_od_m: f64,
        bolt_count: u32,
        bolt_size_in: String,
    },
}

#[wasm_bindgen]
pub fn list_catalog_flanges_wasm() -> Result<JsValue, JsValue> {
    to_js(&list_catalog_presets())
}

/// The bolt and rating tables in use, for comparison with the standards.
#[wasm_bindgen]
pub fn list_reference_tables_wasm() -> Result<JsValue, JsValue> {
    #[derive(Serialize)]
    struct Tables {
        bolts: Vec<crate::flange_sizing::BoltTableRow>,
        ratings: Vec<crate::flange_db::PtRatingRow>,
    }
    to_js(&Tables { bolts: list_bolt_table(), ratings: list_pt_ratings() })
}

/// ASME B16.5 working pressure in Pa.
#[wasm_bindgen]
pub fn rated_working_pressure_wasm(
    pressure_class: u16,
    material_group: &str,
    temperature_c: f64,
) -> Result<f64, JsValue> {
    rated_working_pressure_pa(pressure_class, material_group, temperature_c)
        .map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn resolve_catalog_flange_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: ResolveCatalogFlangeRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid ResolveCatalogFlangeRequest: {e}")))?;
    let wall_m = match req.pipe_wall_m {
        Some(wall_m) => Ok(wall_m),
        None => lookup_pipe_wall_m(pipe_size_of_api_size(&req.nps_inch), req.pipe_schedule),
    };
    let spec = wall_m
        .and_then(|wall_m| {
            resolve_catalog_flange_for_wall(
                req.standard,
                req.flange_type,
                &req.nps_inch,
                req.pressure_class,
                wall_m,
                req.overrides.as_ref(),
            )
        })
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&spec)
}

#[wasm_bindgen]
pub fn evaluate_flange_viii2_416_wasm(input_js: JsValue) -> Result<JsValue, JsValue> {
    let input: FlangeViii2416Input = serde_wasm_bindgen::from_value(input_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeViii2416Input: {e}")))?;
    let report = evaluate_flange_viii2_part4_416(&input);
    to_js(&report)
}

#[wasm_bindgen]
pub fn size_weld_neck_flange_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: FlangeSizingRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeSizingRequest: {e}")))?;
    to_js(&size_weld_neck_flange(&req).map_err(|e| JsValue::from_str(&e))?)
}

#[wasm_bindgen]
pub fn estimate_flange_mesh_memory_wasm(cfg_js: JsValue) -> Result<JsValue, JsValue> {
    let cfg: FlangeMeshConfig = serde_wasm_bindgen::from_value(cfg_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeMeshConfig: {e}")))?;
    let est = estimate_flange_tet10_memory(&cfg);
    to_js(&est)
}

#[wasm_bindgen]
pub fn generate_flange_tet10_mesh_wasm(cfg_js: JsValue) -> Result<JsValue, JsValue> {
    let cfg: FlangeMeshConfig = serde_wasm_bindgen::from_value(cfg_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeMeshConfig: {e}")))?;
    let mesh = generate_flange_tet10_mesh(&cfg).map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&mesh)
}

#[wasm_bindgen]
pub fn build_flange_occt_recipe_wasm(cfg_js: JsValue) -> Result<JsValue, JsValue> {
    let cfg: FlangeMeshConfig = serde_wasm_bindgen::from_value(cfg_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeMeshConfig: {e}")))?;
    let recipe = build_flange_occt_recipe(
        &cfg.geometry,
        cfg.gasket.as_ref(),
        cfg.sector_mode,
        &cfg.load_hint,
        cfg.pipe_stub_length_m,
    )
    .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&recipe)
}

#[wasm_bindgen]
pub fn generate_flange_gmsh_script_wasm(
    cfg_js: JsValue,
    out_msh_path: String,
) -> Result<String, JsValue> {
    let cfg: FlangeMeshConfig = serde_wasm_bindgen::from_value(cfg_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeMeshConfig: {e}")))?;
    let recipe = build_flange_occt_recipe(
        &cfg.geometry,
        cfg.gasket.as_ref(),
        cfg.sector_mode,
        &cfg.load_hint,
        cfg.pipe_stub_length_m,
    )
    .map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(generate_gmsh_occ_script(&recipe, &out_msh_path))
}

#[wasm_bindgen]
pub fn solve_flange_2step_contact_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: FlangeContactRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeContactRequest: {e}")))?;
    let report = solve_flange_2step_contact(&req.mesh, &req.config)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&report)
}

#[wasm_bindgen]
pub fn export_flange_calculix_deck_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: FlangeCcxRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid FlangeCcxRequest: {e}")))?;
    let bundle = export_flange_calculix_deck(&req.mesh, &req.config)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&bundle)
}

#[wasm_bindgen]
pub fn parse_calculix_flange_sta_wasm(
    sta_text: String,
    required_load_factor: f64,
) -> Result<JsValue, JsValue> {
    let receipt = parse_calculix_flange_collapse_sta(&sta_text, required_load_factor);
    to_js(&receipt)
}

#[wasm_bindgen]
pub fn build_special_flange_preset_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: SpecialPresetRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid SpecialPresetRequest: {e}")))?;
    let spec = match req {
        SpecialPresetRequest::Reverse {
            name,
            flange_bore_b_m,
            bolt_circle_c_m,
            shell_od_a_m,
            shell_wall_g0_m,
            hub_base_g1_m,
            hub_length_h_m,
            ring_thickness_t_m,
            bolt_count,
            bolt_size_in,
        } => {
            let (bolt_dia, bolt_area) = lookup_asme_bolt_spec_si(&bolt_size_in)
                .ok_or_else(|| JsValue::from_str(&format!("Unknown bolt size: {bolt_size_in}")))?;
            build_reverse_flange_spec(
                &name,
                flange_bore_b_m,
                bolt_circle_c_m,
                shell_od_a_m,
                shell_wall_g0_m,
                hub_base_g1_m,
                hub_length_h_m,
                ring_thickness_t_m,
                bolt_count,
                bolt_dia,
                bolt_area,
            )
        }
        SpecialPresetRequest::Blind {
            name,
            outside_dia_a_m,
            bolt_circle_c_m,
            cover_thickness_t_m,
            gasket_id_m,
            gasket_od_m,
            raised_face_height_m,
            bolt_count,
            bolt_size_in,
        } => {
            let (bolt_dia, bolt_area) = lookup_asme_bolt_spec_si(&bolt_size_in)
                .ok_or_else(|| JsValue::from_str(&format!("Unknown bolt size: {bolt_size_in}")))?;
            build_blind_flange_spec(
                &name,
                outside_dia_a_m,
                bolt_circle_c_m,
                cover_thickness_t_m,
                gasket_id_m,
                gasket_od_m,
                raised_face_height_m,
                bolt_count,
                bolt_dia,
                bolt_area,
            )
        }
        SpecialPresetRequest::FlatFaceMmc {
            name,
            bore_b_m,
            bolt_circle_c_m,
            outside_dia_a_m,
            ring_thickness_t_m,
            g0_m,
            g1_m,
            hub_length_h_m,
            gasket_id_m,
            gasket_od_m,
            bolt_count,
            bolt_size_in,
        } => {
            let (bolt_dia, bolt_area) = lookup_asme_bolt_spec_si(&bolt_size_in)
                .ok_or_else(|| JsValue::from_str(&format!("Unknown bolt size: {bolt_size_in}")))?;
            build_flat_face_mmc_spec(
                &name,
                bore_b_m,
                bolt_circle_c_m,
                outside_dia_a_m,
                ring_thickness_t_m,
                g0_m,
                g1_m,
                hub_length_h_m,
                gasket_id_m,
                gasket_od_m,
                bolt_count,
                bolt_dia,
                bolt_area,
            )
        }
    }
    .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&spec)
}

#[wasm_bindgen]
pub fn generate_special_flange_mesh_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: SpecialMeshRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid SpecialMeshRequest: {e}")))?;
    let mut mesh = generate_special_flange_tet10_mesh(
        &req.spec,
        req.sector_mode,
        &req.load_hint,
        req.density,
    )
    .map_err(|e| JsValue::from_str(&e.to_string()))?;
    if req.mirror_to_body_b.unwrap_or(false) {
        mesh = mirror_flange_mesh_to_mating_side(&mesh);
    }
    to_js(&mesh)
}

#[wasm_bindgen]
pub fn solve_special_flange_assembly_wasm(req_js: JsValue) -> Result<JsValue, JsValue> {
    let req: SpecialAssemblySolveRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid SpecialAssemblySolveRequest: {e}")))?;
    let report =
        solve_special_flange_assembly(&req.body_a, req.body_b_mating.as_ref(), &req.config)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
    to_js(&report)
}

#[wasm_bindgen]
pub fn generate_special_flange_occ_script_wasm(
    body_a_js: JsValue,
    body_b_js: JsValue,
    sector_mode_js: JsValue,
    load_hint_js: JsValue,
    out_msh_path: String,
) -> Result<String, JsValue> {
    let body_a: SpecialFlangeSpec = serde_wasm_bindgen::from_value(body_a_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid body_a: {e}")))?;
    let body_b: Option<SpecialFlangeSpec> = if body_b_js.is_null() || body_b_js.is_undefined() {
        None
    } else {
        Some(
            serde_wasm_bindgen::from_value(body_b_js)
                .map_err(|e| JsValue::from_str(&format!("Invalid body_b: {e}")))?,
        )
    };
    let sector_mode: FlangeSectorMode = serde_wasm_bindgen::from_value(sector_mode_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid sector_mode: {e}")))?;
    let load_hint: FlangeLoadSymmetryHint = serde_wasm_bindgen::from_value(load_hint_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid load_hint: {e}")))?;
    Ok(generate_special_flange_gmsh_occ_script(
        &body_a,
        body_b.as_ref(),
        sector_mode,
        &load_hint,
        &out_msh_path,
    ))
}

#[wasm_bindgen]
pub fn export_special_assembly_ccx_wasm(req_js: JsValue) -> Result<String, JsValue> {
    let req: SpecialCcxRequest = serde_wasm_bindgen::from_value(req_js)
        .map_err(|e| JsValue::from_str(&format!("Invalid SpecialCcxRequest: {e}")))?;
    export_special_assembly_calculix_deck(
        &req.job_name,
        &req.body_a,
        req.body_b_mating.as_ref(),
        &req.material_a,
        req.method,
        &req.config,
    )
    .map_err(|e| JsValue::from_str(&e.to_string()))
}
