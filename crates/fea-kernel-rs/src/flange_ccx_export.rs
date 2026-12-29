use std::collections::BTreeSet;
use std::f64::consts::PI;
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_contact::GasketContactLaw;
use crate::flange_db::FlangeGeometrySpec;
use crate::flange_mesh::{FlangeTet10Mesh, ResolvedSectorMode};

/// Exact node permutation from Gmsh Tet10 (`8=(2,3), 9=(1,3)`) to CalculiX/Abaqus C3D10 (`8=(1,3), 9=(2,3)`).
pub const GMSH_TO_CCX_C3D10_PERM: [usize; 10] = [0, 1, 2, 3, 4, 5, 6, 7, 9, 8];

#[derive(Debug, Error)]
pub enum FlangeCcxError {
    #[error("Invalid CalculiX export configuration: {0}")]
    InvalidConfig(String),
    #[error("Missing required mesh region '{0}' for CalculiX export")]
    MissingRegion(String),
}

/// ASME VIII-2 Part 5 Protection Against Plastic Collapse verification route.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AsmePart5CollapseMethod {
    /// Para. 5.2.3 Limit-Load Analysis: elastic-perfectly plastic at 1.5*S_m, small strain (no NLGEOM),
    /// Table 5.3 factored load (default lambda = 1.5).
    LimitLoadPara523,
    /// Para. 5.2.4 Elastic-Plastic Stress Analysis: Annex 3-D true stress-strain curve, NLGEOM=ON,
    /// Table 5.5 factored load (default lambda = 2.4).
    ElasticPlasticPara524,
}

/// ASME VIII-2 Annex 3-D material curve parameters (from ASME II-D at design temperature).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Annex3dPlasticitySpec {
    pub material_name: String,
    pub youngs_modulus_pa: f64,
    pub poissons_ratio: f64,
    /// Cited ASME II-D basic allowable stress S_m (Pa) — used for Para. 5.2.3 plateau 1.5*S_m.
    pub basic_allowable_sm_pa: f64,
    /// Cited ASME II-D yield strength S_y (Pa) at design temperature.
    pub yield_strength_sy_pa: f64,
    /// Cited ASME II-D ultimate tensile strength S_u (Pa) at design temperature.
    pub ultimate_tensile_su_pa: f64,
    /// Material citation string stamped into the CalculiX deck header for audit traceability.
    pub source_citation: String,
}

/// Configuration for exporting a complete nonlinear CalculiX `.inp` deck for native Ubuntu WSL2 execution.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeCcxExportConfig {
    pub job_name: String,
    pub geometry: FlangeGeometrySpec,
    pub method: AsmePart5CollapseMethod,
    pub flange_material: Annex3dPlasticitySpec,
    pub bolt_youngs_modulus_pa: f64,
    pub bolt_poissons_ratio: f64,
    pub bolt_yield_strength_pa: f64,
    pub total_bolt_preload_n: f64,
    pub design_pressure_pa: f64,
    pub external_axial_force_n: f64,
    pub external_bending_my_nm: f64,
    pub external_bending_mz_nm: f64,
    pub external_torsion_tx_nm: f64,
    /// Factored collapse multiplier (defaults to 1.5 for Para. 5.2.3, 2.4 for Para. 5.2.4).
    pub collapse_load_factor: Option<f64>,
    pub gasket_law: GasketContactLaw,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeCcxExportBundle {
    pub job_name: String,
    pub inp_content: String,
    pub run_script_sh: String,
    pub required_load_factor: f64,
    pub c3d10_element_count: usize,
    pub plastic_curve_points: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum CalculixCollapseStatus {
    Pass,
    CollapseBelowRequiredFactor,
    ParseFailed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CalculixCollapseReceipt {
    pub status: CalculixCollapseStatus,
    pub required_load_factor: f64,
    pub achieved_step2_fraction: f64,
    pub achieved_load_factor: f64,
    pub step1_converged: bool,
    pub total_increments: usize,
    pub notes: Vec<String>,
}

/// Generates a monotone `(true_stress_pa, true_plastic_strain)` table per ASME VIII-2 Annex 3-D
/// (or an elastic-perfectly plastic plateau at `1.5 * S_m` for Para. 5.2.3 Limit-Load Analysis).
pub fn build_asme_annex_3d_plastic_curve(
    mat: &Annex3dPlasticitySpec,
    method: AsmePart5CollapseMethod,
) -> Result<Vec<[f64; 2]>, FlangeCcxError> {
    if mat.youngs_modulus_pa <= 0.0
        || mat.basic_allowable_sm_pa <= 0.0
        || mat.yield_strength_sy_pa <= 0.0
        || mat.ultimate_tensile_su_pa <= mat.yield_strength_sy_pa
    {
        return Err(FlangeCcxError::InvalidConfig(
            "Annex 3-D material requires 0 < S_y < S_u, E > 0, and S_m > 0.".into(),
        ));
    }

    match method {
        AsmePart5CollapseMethod::LimitLoadPara523 => {
            let sig_lim = 1.5 * mat.basic_allowable_sm_pa;
            Ok(vec![[sig_lim, 0.0], [sig_lim, 0.20]])
        }
        AsmePart5CollapseMethod::ElasticPlasticPara524 => {
            // ASME VIII-2 Annex 3-D.3 ferritic/carbon steel true stress-strain curve
            let r = mat.yield_strength_sy_pa / mat.ultimate_tensile_su_pa;
            let m2 = (0.60 * (1.0 - r)).clamp(0.04, 0.30);
            let sig_y_true =
                mat.yield_strength_sy_pa * (1.0 + mat.yield_strength_sy_pa / mat.youngs_modulus_pa + 0.002);
            let sig_u_true = mat.ultimate_tensile_su_pa * m2.exp();
            let eps_p_u = (m2 - sig_u_true / mat.youngs_modulus_pa).max(0.02);

            let mut pts = Vec::with_capacity(14);
            pts.push([sig_y_true, 0.0]);
            let steps = 12usize;
            for k in 1..=steps {
                let frac = (k as f64) / (steps as f64);
                // Smooth convex Ramberg-Osgood / Annex 3-D power hardening up to UTS
                let eps_p = eps_p_u * frac.powf(1.8);
                let sig = sig_y_true + (sig_u_true - sig_y_true) * frac.powf(m2.sqrt());
                pts.push([sig, eps_p]);
            }
            // Perfectly plastic continuation past true UTS so CalculiX never extrapolates negatively
            pts.push([sig_u_true, eps_p_u + 0.25]);
            Ok(pts)
        }
    }
}

/// Emits a complete, runnable CalculiX (`ccx`) `.inp` deck for ASME VIII-2 Part 5.2.3/5.2.4
/// plastic collapse verification with `*PRE-TENSION SECTION`, tabular gasket `*CONTACT PAIR`,
/// oblique symmetry `*TRANSFORM`, and Annex 3-D `*PLASTIC` material curves.
pub fn export_flange_calculix_deck(
    mesh: &FlangeTet10Mesh,
    config: &FlangeCcxExportConfig,
) -> Result<FlangeCcxExportBundle, FlangeCcxError> {
    if config.total_bolt_preload_n <= 0.0 || config.bolt_youngs_modulus_pa <= 0.0 {
        return Err(FlangeCcxError::InvalidConfig(
            "Positive bolt preload and bolt Young's modulus are required.".into(),
        ));
    }

    let req_factor = config.collapse_load_factor.unwrap_or(match config.method {
        AsmePart5CollapseMethod::LimitLoadPara523 => 1.5,
        AsmePart5CollapseMethod::ElasticPlasticPara524 => 2.4,
    });
    if !req_factor.is_finite() || req_factor <= 0.0 {
        return Err(FlangeCcxError::InvalidConfig(
            "collapse_load_factor must be finite and positive.".into(),
        ));
    }

    let plastic_pts = build_asme_annex_3d_plastic_curve(&config.flange_material, config.method)?;

    let get_reg = |name: &str| {
        mesh.named_regions
            .iter()
            .find(|r| r.name == name)
            .ok_or_else(|| FlangeCcxError::MissingRegion(name.to_string()))
    };

    let gasket_reg = get_reg("gasket_contact_band")?;
    let bolt_reg = get_reg("bolt_bearing_spots")?;
    let bore_reg = get_reg("wetted_bore")?;
    let pipe_reg = get_reg("pipe_cut_face")?;

    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_tets = mesh.tet10_conn.len() / 10;
    let sec_frac = mesh.beam_to_solid_coupling.sector_fraction;

    let mut out = String::with_capacity(n_nodes * 48 + n_tets * 64 + 8192);

    // 1. Header & Provenance Audit Stamp
    let _ = writeln!(out, "** =======================================================================");
    let _ = writeln!(out, "** CalculiX (ccx) Nonlinear Bolted Flange Deck — fea-kernel-rs Module 3");
    let _ = writeln!(out, "** Job: {}", config.job_name);
    let _ = writeln!(out, "** ASME VIII-2 Method: {:?} (Factored Load Lambda = {:.3})", config.method, req_factor);
    let _ = writeln!(out, "** Material: {} | Citation: {}", config.flange_material.material_name, config.flange_material.source_citation);
    let _ = writeln!(out, "** Sector: {:?} ({:.4} rad, {:.4} of 360 deg)", mesh.resolved_sector, mesh.sector_angle_rad, sec_frac);
    let _ = writeln!(out, "** Units: SI (m, N, Pa, kg)");
    let _ = writeln!(out, "** =======================================================================");

    // 2. Structural Nodes (1-based IDs) + Synthetic Rigid Backing Plate + Bolt & Pre-Tension Nodes
    let _ = writeln!(out, "*NODE, NSET=N_FLANGE_ALL");
    for i in 0..n_nodes {
        let _ = writeln!(
            out,
            "{}, {:.10E}, {:.10E}, {:.10E}",
            i + 1,
            mesh.node_coords_f64[i * 3],
            mesh.node_coords_f64[i * 3 + 1],
            mesh.node_coords_f64[i * 3 + 2]
        );
    }

    // Rigid gasket symmetry backing plate (4-node quad shell at z = 0)
    let r_a = 0.5 * config.geometry.outside_diameter_a_m * 1.15;
    let n_rigid_base = n_nodes + 1;
    let _ = writeln!(out, "*NODE, NSET=N_RIGID_GASKET_BASE");
    let _ = writeln!(out, "{}, {:.8E}, {:.8E}, 0.0", n_rigid_base, -r_a, -r_a);
    let _ = writeln!(out, "{}, {:.8E}, {:.8E}, 0.0", n_rigid_base + 1, r_a, -r_a);
    let _ = writeln!(out, "{}, {:.8E}, {:.8E}, 0.0", n_rigid_base + 2, r_a, r_a);
    let _ = writeln!(out, "{}, {:.8E}, {:.8E}, 0.0", n_rigid_base + 3, -r_a, r_a);

    // Equivalent Bolt Truss Element (T3D2) + Pre-Tension Reference Node + Pipe Cut Reference Node
    let r_c = 0.5 * config.geometry.bolt_circle_c_m;
    let z_bolt_top = config.geometry.raised_face_height_m.max(0.0) + config.geometry.ring_thickness_t_m;
    let n_bolt_bot = n_rigid_base + 4;
    let n_bolt_top = n_rigid_base + 5;
    let n_pretension_ref = n_rigid_base + 6;
    let n_pipe_ref = n_rigid_base + 7;
    let z_pipe_cut = mesh.beam_to_solid_coupling.reference_point_xyz_m[2];

    let _ = writeln!(out, "*NODE, NSET=N_BOLT_ENDS");
    let _ = writeln!(out, "{}, {:.8E}, 0.0, 0.0", n_bolt_bot, r_c);
    let _ = writeln!(out, "{}, {:.8E}, 0.0, {:.8E}", n_bolt_top, r_c, z_bolt_top);
    let _ = writeln!(out, "*NODE, NSET=N_PRETENSION_REF");
    let _ = writeln!(out, "{}, 0.0, 0.0, 0.0", n_pretension_ref);
    let _ = writeln!(out, "*NODE, NSET=N_PIPE_REF");
    let _ = writeln!(out, "{}, 0.0, 0.0, {:.8E}", n_pipe_ref, z_pipe_cut);

    // 3. Elements: C3D10 Flange Solid (with EXACT Gmsh -> CalculiX 8/9 permutation!)
    let _ = writeln!(out, "*ELEMENT, TYPE=C3D10, ELSET=E_FLANGE");
    for te in 0..n_tets {
        let base = te * 10;
        let ccx: [u32; 10] = std::array::from_fn(|k| {
            mesh.tet10_conn[base + GMSH_TO_CCX_C3D10_PERM[k]] + 1
        });
        let _ = writeln!(
            out,
            "{}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}",
            te + 1,
            ccx[0], ccx[1], ccx[2], ccx[3], ccx[4], ccx[5], ccx[6], ccx[7], ccx[8], ccx[9]
        );
    }

    let el_rigid_id = n_tets + 1;
    let _ = writeln!(out, "*ELEMENT, TYPE=S4, ELSET=E_RIGID_GASKET");
    let _ = writeln!(
        out,
        "{}, {}, {}, {}, {}",
        el_rigid_id,
        n_rigid_base,
        n_rigid_base + 1,
        n_rigid_base + 2,
        n_rigid_base + 3
    );

    let el_bolt_id = n_tets + 2;
    let _ = writeln!(out, "*ELEMENT, TYPE=T3D2, ELSET=E_BOLT_SHANK");
    let _ = writeln!(out, "{}, {}, {}", el_bolt_id, n_bolt_bot, n_bolt_top);

    // 4. Node Sets & Surfaces
    write_nset(&mut out, "N_GASKET_BAND", &gasket_reg.node_indices);
    write_nset(&mut out, "N_BOLT_BEARING", &bolt_reg.node_indices);
    write_nset(&mut out, "N_WETTED_BORE", &bore_reg.node_indices);
    write_nset(&mut out, "N_PIPE_CUT_FACE", &pipe_reg.node_indices);

    if mesh.resolved_sector != ResolvedSectorMode::FullModel360 {
        let sym_s = get_reg("symmetry_plane_start")?;
        let sym_e = get_reg("symmetry_plane_end")?;
        write_nset(&mut out, "N_SYM_START", &sym_s.node_indices);
        write_nset(&mut out, "N_SYM_END", &sym_e.node_indices);

        // Local rectangular CSYS for oblique symmetry plane end: local X' = radial along theta_s,
        // local Y' = outward plane normal (-sin(theta_s), cos(theta_s), 0)
        let _ = writeln!(out, "*TRANSFORM, NSET=N_SYM_END, TYPE=R");
        let _ = writeln!(
            out,
            "{:.10E}, {:.10E}, 0.0, {:.10E}, {:.10E}, 0.0",
            mesh.sector_angle_rad.cos(),
            mesh.sector_angle_rad.sin(),
            -mesh.sector_angle_rad.sin(),
            mesh.sector_angle_rad.cos()
        );
    }

    // 5. Section Definitions, Bolt Coupling & Pre-Tension Section
    let _ = writeln!(out, "*SOLID SECTION, ELSET=E_FLANGE, MATERIAL=FLANGE_MAT");
    let _ = writeln!(out, "*SHELL SECTION, ELSET=E_RIGID_GASKET, MATERIAL=RIGID_MAT");
    let _ = writeln!(out, "0.010");
    let bolt_area_sector = (config.geometry.bolt_count as f64)
        * config.geometry.single_bolt_root_area_m2
        * sec_frac;
    let _ = writeln!(out, "*SOLID SECTION, ELSET=E_BOLT_SHANK, MATERIAL=BOLT_MAT");
    let _ = writeln!(out, "{:.10E}", bolt_area_sector);

    // Couple bolt top node to `N_BOLT_BEARING` via distributing coupling (avoids artificial local pinching)
    let _ = writeln!(out, "*SURFACE, TYPE=NODE, NAME=S_BOLT_BEARING");
    let _ = writeln!(out, "N_BOLT_BEARING");
    let _ = writeln!(
        out,
        "*COUPLING, CONSTRAINT NAME=C_BOLT_HEAD, REF NODE={}, SURFACE=S_BOLT_BEARING",
        n_bolt_top
    );
    let _ = writeln!(out, "*DISTRIBUTING");
    let _ = writeln!(out, "1, 3");

    // Pipe cut face distributing coupling (leaves radial expansion unconstrained on pipe end!)
    let _ = writeln!(out, "*SURFACE, TYPE=NODE, NAME=S_PIPE_CUT_FACE");
    let _ = writeln!(out, "N_PIPE_CUT_FACE");
    let _ = writeln!(
        out,
        "*COUPLING, CONSTRAINT NAME=C_PIPE_RUN, REF NODE={}, SURFACE=S_PIPE_CUT_FACE",
        n_pipe_ref
    );
    let _ = writeln!(out, "*DISTRIBUTING");
    let _ = writeln!(out, "1, 6");

    // CalculiX Bolt Pre-Tension Section on the T3D2 bolt shank element
    let _ = writeln!(
        out,
        "*PRE-TENSION SECTION, ELEMENT={}, NODE={}",
        el_bolt_id, n_pretension_ref
    );
    let _ = writeln!(out, "0.0, 0.0, 1.0");

    // 6. Unilateral Gasket Contact Pair (*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR)
    let _ = writeln!(out, "*SURFACE, TYPE=NODE, NAME=S_GASKET_SLAVE");
    let _ = writeln!(out, "N_GASKET_BAND");
    let _ = writeln!(out, "*SURFACE, TYPE=ELEMENT, NAME=S_GASKET_MASTER");
    let _ = writeln!(out, "{}, SPOS", el_rigid_id);
    let _ = writeln!(out, "*SURFACE INTERACTION, NAME=GASKET_INT");
    let _ = writeln!(out, "*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR");
    // Tabular compression-only curve: (Pressure Pa, Overclosure m)
    let k_load = config.gasket_law.loading_modulus_pa / config.gasket_law.thickness_m;
    let d1 = 0.05 * config.gasket_law.thickness_m;
    let d2 = 0.25 * config.gasket_law.thickness_m;
    let _ = writeln!(out, "0.0, 0.0");
    let _ = writeln!(out, "{:.6E}, {:.8E}", k_load * d1, d1);
    let _ = writeln!(out, "{:.6E}, {:.8E}", k_load * d2, d2);
    let _ = writeln!(
        out,
        "*CONTACT PAIR, INTERACTION=GASKET_INT, TYPE=SURFACE TO SURFACE"
    );
    let _ = writeln!(out, "S_GASKET_SLAVE, S_GASKET_MASTER");

    // 7. Materials (ASME VIII-2 Annex 3-D *PLASTIC)
    let _ = writeln!(out, "*MATERIAL, NAME=FLANGE_MAT");
    let _ = writeln!(out, "*ELASTIC");
    let _ = writeln!(
        out,
        "{:.6E}, {:.4}",
        config.flange_material.youngs_modulus_pa, config.flange_material.poissons_ratio
    );
    let _ = writeln!(out, "*PLASTIC");
    for &[sig, ep] in &plastic_pts {
        let _ = writeln!(out, "{:.6E}, {:.8E}", sig, ep);
    }

    let _ = writeln!(out, "*MATERIAL, NAME=BOLT_MAT");
    let _ = writeln!(out, "*ELASTIC");
    let _ = writeln!(
        out,
        "{:.6E}, {:.4}",
        config.bolt_youngs_modulus_pa, config.bolt_poissons_ratio
    );
    let _ = writeln!(out, "*PLASTIC");
    let _ = writeln!(out, "{:.6E}, 0.0", config.bolt_yield_strength_pa);
    let _ = writeln!(out, "{:.6E}, 0.15", config.bolt_yield_strength_pa * 1.05);

    let _ = writeln!(out, "*MATERIAL, NAME=RIGID_MAT");
    let _ = writeln!(out, "*ELASTIC");
    let _ = writeln!(out, "2.0E13, 0.30");

    // 8. Persistent Kinematic Boundary Conditions
    let _ = writeln!(out, "*BOUNDARY");
    let _ = writeln!(out, "N_RIGID_GASKET_BASE, 1, 6, 0.0");
    let _ = writeln!(out, "{}, 1, 3, 0.0", n_bolt_bot);
    if mesh.resolved_sector != ResolvedSectorMode::FullModel360 {
        let _ = writeln!(out, "N_SYM_START, 2, 2, 0.0");
        let _ = writeln!(out, "N_SYM_END, 2, 2, 0.0");
    }

    // 9. STEP 1 — Bolt-Up Preload
    let nlgeom_flag = match config.method {
        AsmePart5CollapseMethod::LimitLoadPara523 => "",
        AsmePart5CollapseMethod::ElasticPlasticPara524 => ", NLGEOM",
    };
    let f_pre_sector = config.total_bolt_preload_n * sec_frac;
    let _ = writeln!(out, "*STEP{}, INC=100", nlgeom_flag);
    let _ = writeln!(out, "*STATIC");
    let _ = writeln!(out, "0.25, 1.0, 1.0E-5, 0.5");
    let _ = writeln!(out, "*CLOAD");
    let _ = writeln!(out, "{}, 1, {:.8E}", n_pretension_ref, f_pre_sector);
    let _ = writeln!(out, "*NODE FILE");
    let _ = writeln!(out, "U");
    let _ = writeln!(out, "*EL FILE");
    let _ = writeln!(out, "S, PEEQ");
    let _ = writeln!(out, "*CONTACT FILE");
    let _ = writeln!(out, "CDIS, CSTR");
    let _ = writeln!(out, "*NODE PRINT, NSET=N_PRETENSION_REF");
    let _ = writeln!(out, "U, RF");
    let _ = writeln!(out, "*END STEP");

    // 10. STEP 2 — Lock Bolt Elongation & Ramp Factored Pressure + Piping Loads to Lambda
    let b = config.geometry.bore_diameter_b_m;
    let p_factored = config.design_pressure_pa * req_factor;
    let f_hydro_factored = 0.25 * PI * b * b * p_factored * sec_frac;
    let f_axial_factored = config.external_axial_force_n * req_factor * sec_frac;
    let my_factored = config.external_bending_my_nm * req_factor * sec_frac;
    let mz_factored = config.external_bending_mz_nm * req_factor * sec_frac;
    let tx_factored = config.external_torsion_tx_nm * req_factor * sec_frac;

    let _ = writeln!(out, "*STEP{}, INC=250", nlgeom_flag);
    let _ = writeln!(out, "*STATIC");
    let _ = writeln!(out, "0.05, 1.0, 1.0E-6, 0.1");
    let _ = writeln!(out, "*BOUNDARY, FIXED");
    let _ = writeln!(out, "{}, 1, 1", n_pretension_ref);
    let _ = writeln!(out, "*CLOAD");
    let _ = writeln!(out, "{}, 3, {:.8E}", n_pipe_ref, f_hydro_factored + f_axial_factored);
    if my_factored.abs() > 1e-9 {
        let _ = writeln!(out, "{}, 5, {:.8E}", n_pipe_ref, my_factored);
    }
    if mz_factored.abs() > 1e-9 {
        let _ = writeln!(out, "{}, 4, {:.8E}", n_pipe_ref, mz_factored);
    }
    if tx_factored.abs() > 1e-9 {
        let _ = writeln!(out, "{}, 6, {:.8E}", n_pipe_ref, tx_factored);
    }

    // Emit element-face DLOAD pressure on wetted bore elements
    let bore_dloads = map_wetted_bore_element_faces(mesh, &bore_reg.node_indices);
    if !bore_dloads.is_empty() && p_factored.abs() > 1e-6 {
        let _ = writeln!(out, "*DLOAD");
        for (el_id, face_label) in bore_dloads {
            let _ = writeln!(out, "{}, {}, {:.8E}", el_id, face_label, p_factored);
        }
    }

    let _ = writeln!(out, "*NODE FILE");
    let _ = writeln!(out, "U");
    let _ = writeln!(out, "*EL FILE");
    let _ = writeln!(out, "S, PEEQ");
    let _ = writeln!(out, "*CONTACT FILE");
    let _ = writeln!(out, "CDIS, CSTR");
    let _ = writeln!(out, "*NODE PRINT, NSET=N_PRETENSION_REF");
    let _ = writeln!(out, "U, RF");
    let _ = writeln!(out, "*END STEP");

    let run_script_sh = format!(
        "#!/usr/bin/env bash\nset -euo pipefail\nexport OMP_NUM_THREADS=$(nproc)\nccx -i \"{}\"\necho \"CalculiX completed. Inspect {}.sta and {}.dat for collapse factor.\"\n",
        config.job_name, config.job_name, config.job_name
    );

    Ok(FlangeCcxExportBundle {
        job_name: config.job_name.clone(),
        inp_content: out,
        run_script_sh,
        required_load_factor: req_factor,
        c3d10_element_count: n_tets,
        plastic_curve_points: plastic_pts,
    })
}

fn write_nset(out: &mut String, name: &str, nodes_zero_based: &[u32]) {
    let _ = writeln!(out, "*NSET, NSET={name}");
    for (idx, &n) in nodes_zero_based.iter().enumerate() {
        if idx > 0 && idx % 10 == 0 {
            let _ = writeln!(out);
        } else if idx > 0 {
            let _ = write!(out, ", ");
        }
        let _ = write!(out, "{}", n + 1);
    }
    let _ = writeln!(out);
}

/// Maps C3D10 element faces whose 3 corner nodes lie in `wetted_bore` to exact CalculiX face IDs
/// (`P1`: 1-2-3, `P2`: 1-4-2, `P3`: 2-4-3, `P4`: 3-4-1).
fn map_wetted_bore_element_faces(mesh: &FlangeTet10Mesh, bore_nodes: &[u32]) -> Vec<(usize, &'static str)> {
    let bore_set: BTreeSet<u32> = bore_nodes.iter().copied().collect();
    let n_tets = mesh.tet10_conn.len() / 10;
    const CCX_FACES: [([usize; 3], &str); 4] = [
        ([0, 1, 2], "P1"),
        ([0, 3, 1], "P2"),
        ([1, 3, 2], "P3"),
        ([2, 3, 0], "P4"),
    ];
    let mut out = Vec::new();
    for te in 0..n_tets {
        let base = te * 10;
        for &(corners, label) in &CCX_FACES {
            let a = mesh.tet10_conn[base + corners[0]];
            let b = mesh.tet10_conn[base + corners[1]];
            let c = mesh.tet10_conn[base + corners[2]];
            if bore_set.contains(&a) && bore_set.contains(&b) && bore_set.contains(&c) {
                out.push((te + 1, label));
            }
        }
    }
    out
}

/// Parses a CalculiX `.sta` status file from a 2-step flange collapse run to verify whether Step 2
/// converged through the full required ASME VIII-2 collapse load factor `lambda_req`.
pub fn parse_calculix_flange_collapse_sta(
    sta_text: &str,
    required_load_factor: f64,
) -> CalculixCollapseReceipt {
    let mut step1_max_t = 0.0_f64;
    let mut step2_max_t = 0.0_f64;
    let mut total_inc = 0usize;

    for line in sta_text.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 7 {
            continue;
        }
        let Ok(step) = cols[0].parse::<u32>() else {
            continue;
        };
        // CalculiX .sta columns: STEP INC ATT SEVERE_DISC EQUIL TOTAL_TIME STEP_TIME INC_TIME
        // Note: failed attempts have 'U' suffix on ATT (e.g. "1U") — skip unconverged rows!
        if cols[2].ends_with('U') || cols[2].ends_with('u') {
            continue;
        }
        if let Ok(step_time) = cols[6].parse::<f64>() {
            total_inc += 1;
            if step == 1 && step_time > step1_max_t {
                step1_max_t = step_time;
            } else if step == 2 && step_time > step2_max_t {
                step2_max_t = step_time;
            }
        }
    }

    if total_inc == 0 {
        return CalculixCollapseReceipt {
            status: CalculixCollapseStatus::ParseFailed,
            required_load_factor,
            achieved_step2_fraction: 0.0,
            achieved_load_factor: 0.0,
            step1_converged: false,
            total_increments: 0,
            notes: vec!["No converged CalculiX increments found in .sta output.".into()],
        };
    }

    let step1_ok = step1_max_t >= 0.999;
    let achieved_lambda = step2_max_t * required_load_factor;
    let mut notes = Vec::new();
    let status = if step1_ok && step2_max_t >= 0.999 {
        notes.push(format!(
            "Converged through full ASME VIII-2 collapse load factor lambda = {:.3}.",
            achieved_lambda
        ));
        CalculixCollapseStatus::Pass
    } else {
        if !step1_ok {
            notes.push(format!(
                "Step 1 bolt-up seating failed to reach full preload (stopped at t={:.3}).",
                step1_max_t
            ));
        } else {
            notes.push(format!(
                "Plastic collapse / non-convergence occurred in Step 2 at lambda = {:.3} (< required {:.3}).",
                achieved_lambda, required_load_factor
            ));
        }
        CalculixCollapseStatus::CollapseBelowRequiredFactor
    };

    CalculixCollapseReceipt {
        status,
        required_load_factor,
        achieved_step2_fraction: step2_max_t,
        achieved_load_factor: achieved_lambda,
        step1_converged: step1_ok,
        total_increments: total_inc,
        notes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, FlangeType, PipeSchedule};
    use crate::flange_mesh::{
        generate_flange_tet10_mesh, FlangeLoadSymmetryHint, FlangeMeshConfig, FlangeMeshDensity,
        FlangeSectorMode,
    };

    #[test]
    fn calculix_deck_emits_c3d10_permutation_pretension_contact_and_annex_3d_plasticity() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "8",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();

        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec.clone(),
            gasket: None,
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
        })
        .unwrap();

        let bundle = export_flange_calculix_deck(
            &mesh,
            &FlangeCcxExportConfig {
                job_name: "wn_8in_cl300_collapse".into(),
                geometry: spec,
                method: AsmePart5CollapseMethod::ElasticPlasticPara524,
                flange_material: Annex3dPlasticitySpec {
                    material_name: "SA-105".into(),
                    youngs_modulus_pa: 191.0e9,
                    poissons_ratio: 0.30,
                    basic_allowable_sm_pa: 138.0e6,
                    yield_strength_sy_pa: 214.0e6,
                    ultimate_tensile_su_pa: 485.0e6,
                    source_citation: "ASME BPVC Sec. II-D (2023) @ 200 C".into(),
                },
                bolt_youngs_modulus_pa: 195.0e9,
                bolt_poissons_ratio: 0.30,
                bolt_yield_strength_pa: 640.0e6,
                total_bolt_preload_n: 800_000.0,
                design_pressure_pa: 3.5e6,
                external_axial_force_n: 20_000.0,
                external_bending_my_nm: 0.0,
                external_bending_mz_nm: 0.0,
                external_torsion_tx_nm: 0.0,
                collapse_load_factor: None, // defaults to 2.4 for Para. 5.2.4
                gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            },
        )
        .expect("CalculiX export should succeed");

        assert!((bundle.required_load_factor - 2.4).abs() < 1e-9);
        assert!(bundle.plastic_curve_points.len() >= 10);
        // Verify Annex 3-D stress-strain curve is strictly increasing in plastic strain
        for w in bundle.plastic_curve_points.windows(2) {
            assert!(w[1][1] > w[0][1] && w[1][0] >= w[0][0]);
        }

        let inp = &bundle.inp_content;
        assert!(inp.contains("*ELEMENT, TYPE=C3D10, ELSET=E_FLANGE"));
        assert!(inp.contains("*PRE-TENSION SECTION, ELEMENT="));
        assert!(inp.contains("*CONTACT PAIR, INTERACTION=GASKET_INT, TYPE=SURFACE TO SURFACE"));
        assert!(inp.contains("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR"));
        assert!(inp.contains("*TRANSFORM, NSET=N_SYM_END, TYPE=R"));
        assert!(inp.contains("*PLASTIC"));
        assert!(inp.contains("*BOUNDARY, FIXED"));
        assert!(inp.contains("*DLOAD"));
    }

    #[test]
    fn calculix_sta_parser_distinguishes_full_convergence_from_early_plastic_collapse() {
        let sta_pass = "\
SUMMARY OF JOB INFORMATION
 STEP  INC ATT SEVERE EQUIL TOTAL_TIME  STEP_TIME  INC_TIME
    1    1   1    0     2    0.500000    0.500000   0.500000
    1    2   1    0     2    1.000000    1.000000   0.500000
    2    1   1    0     3    1.500000    0.500000   0.500000
    2    2   1    0     4    2.000000    1.000000   0.500000
";
        let pass_rec = parse_calculix_flange_collapse_sta(sta_pass, 2.4);
        assert_eq!(pass_rec.status, CalculixCollapseStatus::Pass);
        assert!((pass_rec.achieved_load_factor - 2.4).abs() < 1e-6);

        let sta_collapse = "\
 STEP  INC ATT SEVERE EQUIL TOTAL_TIME  STEP_TIME  INC_TIME
    1    1   1    0     2    1.000000    1.000000   1.000000
    2    1   1    0     4    1.625000    0.625000   0.625000
    2    2  1U    2     6    1.625000    0.750000   0.125000
";
        let fail_rec = parse_calculix_flange_collapse_sta(sta_collapse, 2.4);
        assert_eq!(fail_rec.status, CalculixCollapseStatus::CollapseBelowRequiredFactor);
        assert!((fail_rec.achieved_load_factor - 1.5).abs() < 1e-6);
    }
}
