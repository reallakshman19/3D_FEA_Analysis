use std::collections::HashMap;
use std::f64::consts::PI;
use std::fmt::Write as _;

use faer::linalg::solvers::Solve;
use faer::sparse::{SparseColMat, Triplet};
use faer::{Mat, Side};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_ccx_export::{
    build_asme_annex_3d_plastic_curve, write_mesh_c3d10, write_mesh_nodes, write_nodal_loads,
    write_pressure_faces, write_step_header, write_step_outputs, write_symmetry_constraints,
    Annex3dPlasticitySpec, AsmePart5CollapseMethod, CcxSpringWriter,
};
use crate::flange_contact::{
    add_region_normal_pressure, compute_tri6_nodal_areas, extrapolate_hammer_gp_stresses_to_tet10,
    GasketContactLaw, GasketContactSummary, SymmetryFrame, ZzMeshErrorAudit,
};
use crate::flange_mesh::{FlangeNamedRegion, FlangeTet10Mesh, WETTED_FACE_REGION};

const TET_GAUSS_A: f64 = 0.5854101966249685;
const TET_GAUSS_B: f64 = 0.1381966011250105;
const TET_GAUSS_W: f64 = 1.0 / 24.0;
const TET_GAUSS_PTS: [[f64; 3]; 4] = [
    [TET_GAUSS_A, TET_GAUSS_B, TET_GAUSS_B],
    [TET_GAUSS_B, TET_GAUSS_A, TET_GAUSS_B],
    [TET_GAUSS_B, TET_GAUSS_B, TET_GAUSS_A],
    [TET_GAUSS_B, TET_GAUSS_B, TET_GAUSS_B],
];

const GMSH_TET10_EDGES: [(usize, usize); 6] = [
    (0, 1),
    (1, 2),
    (2, 0),
    (0, 3),
    (2, 3),
    (1, 3),
];

#[derive(Debug, Error)]
pub enum SpecialAssemblyError {
    #[error("Invalid special flange assembly input: {0}")]
    InvalidInput(String),
    #[error("Missing required region '{0}' on {1}")]
    MissingRegion(String, String),
    #[error("Assembly solver failed: {0}")]
    SolveFailed(String),
}

/// Operating differential thermal expansion specification (ASME II-D TE secant coefficients).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeThermalLoadSpec {
    /// Ambient bolt-up assembly temperature T_amb (deg C).
    pub ambient_temp_c: f64,
    /// Body A operating temperature T_A (deg C).
    pub body_a_operating_temp_c: f64,
    /// Body A secant thermal expansion coefficient alpha_A (1/deg C, e.g. 16.5e-6 for 316L).
    pub body_a_alpha_per_c: f64,
    /// Optional Body B operating temperature T_B (deg C) (defaults to T_A in 2-body mode).
    pub body_b_operating_temp_c: Option<f64>,
    /// Optional Body B thermal expansion coefficient alpha_B (1/deg C).
    pub body_b_alpha_per_c: Option<f64>,
    /// Bolt operating temperature T_bolt (deg C) (often 10–30 C cooler than flange bore).
    pub bolt_operating_temp_c: f64,
    /// Bolt secant thermal expansion coefficient alpha_bolt (1/deg C, e.g. 12.0e-6 for SA-193 B7).
    pub bolt_alpha_per_c: f64,
}

/// Outer-ring Metal-to-Metal Contact (MMC) configuration (ASME VIII-1 Appendix Y / Flat-Face / RF heel).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct OuterRingMmcSpec {
    pub enabled: bool,
    /// Initial axial clearance between outer flange faces before engagement (m):
    /// `0.0` for Flat-Face Appendix Y; `h_rf` (1-body) or `2*h_rf` (2-body) for Raised Face heel contact.
    pub initial_gap_m: f64,
    /// Steel-on-steel contact penalty stiffness per unit area (Pa/m, default `5.0e13` Pa/m).
    pub contact_stiffness_pa_per_m: f64,
}

impl Default for OuterRingMmcSpec {
    fn default() -> Self {
        Self {
            enabled: true,
            initial_gap_m: 0.0,
            contact_stiffness_pa_per_m: 5.0e13,
        }
    }
}

/// Input configuration for the unified Special-Flange 2-step nonlinear solver supporting:
/// 1) Single special flange (Reverse / Blind / Flat-Face MMC) against rigid symmetry plane `z = 0`, OR
/// 2) Asymmetric two-flange / flange-to-blind assembly (Body A in `z >= 0` + Body B in `z <= 0`),
/// with simultaneous unilateral gasket contact, outer-ring MMC, and Step 2 thermal expansion!
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SpecialFlangeAssemblyConfig {
    pub body_a_youngs_modulus_pa: f64,
    pub body_a_poissons_ratio: f64,
    pub body_b_youngs_modulus_pa: Option<f64>,
    pub body_b_poissons_ratio: Option<f64>,
    pub bolt_youngs_modulus_pa: f64,
    pub bolt_count: u32,
    pub single_bolt_root_area_m2: f64,
    /// Effective full-stud clamped length L_bolt (m) (half-length for 1-body symmetry, full length for 2-body).
    pub effective_bolt_length_m: f64,
    /// Full-360 Step 1 bolt assembly preload W_pre (N).
    pub total_bolt_preload_n: f64,
    /// Step 2 internal pressure P (Pa).
    pub internal_pressure_pa: f64,
    /// Step 2 net external axial piping force F_A (N) applied on Body A `pipe_cut_face`.
    pub external_axial_force_n: f64,
    pub gasket_law: GasketContactLaw,
    pub outer_mmc: OuterRingMmcSpec,
    pub thermal: Option<FlangeThermalLoadSpec>,
    pub max_contact_iterations: Option<usize>,
}

/// Outer-ring Metal-to-Metal Contact (Appendix Y / RF heel) summary for a solved step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct OuterMmcContactSummary {
    pub active_mmc_node_count: usize,
    pub total_mmc_node_count: usize,
    pub contact_area_fraction: f64,
    pub total_mmc_reaction_n: f64,
    pub max_mmc_pressure_pa: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SpecialAssemblyStepResult {
    pub step_name: String,
    pub contact_iterations: usize,
    pub converged: bool,
    pub body_a_max_von_mises_pa: f64,
    pub body_b_max_von_mises_pa: Option<f64>,
    pub body_a_rotation_deg: f64,
    pub body_b_rotation_deg: Option<f64>,
    /// Center axial dishing deflection of a Blind Cover (m), if present.
    pub blind_center_deflection_m: Option<f64>,
    pub full_360_bolt_load_n: f64,
    pub bolt_prying_and_thermal_ratio: f64,
    pub gasket: GasketContactSummary,
    pub outer_mmc: OuterMmcContactSummary,
    pub body_a_zz_audit: ZzMeshErrorAudit,
    #[serde(default)]
    pub body_a_nodal_displacement_f32: Vec<f32>,
    #[serde(default)]
    pub body_a_nodal_von_mises_pa_f32: Vec<f32>,
    #[serde(default)]
    pub body_b_nodal_displacement_f32: Option<Vec<f32>>,
    #[serde(default)]
    pub body_b_nodal_von_mises_pa_f32: Option<Vec<f32>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SpecialFlangeAssemblyReport {
    pub is_two_body_assembly: bool,
    pub total_dof_count: usize,
    pub step1_bolt_seating: SpecialAssemblyStepResult,
    pub step2_operating: SpecialAssemblyStepResult,
    /// Net bolt load change (N) from Step 1 to Step 2 due to pressure + thermal + MMC leverage.
    pub bolt_load_delta_n: f64,
    pub advisories: Vec<String>,
}

// ---------- Element K_e, Thermal Load Vector f_th, & 4-Point Thermo-Elastic Stress Recovery ----------

/// Largest axial load difference between two mating bodies, as a fraction of the bolt preload.
const MAX_AXIAL_IMBALANCE_FRACTION: f64 = 0.001;

fn isotropic_d(e: f64, nu: f64) -> [[f64; 6]; 6] {
    let c = e / ((1.0 + nu) * (1.0 - 2.0 * nu));
    let d11 = c * (1.0 - nu);
    let d12 = c * nu;
    let g = e / (2.0 * (1.0 + nu));
    [
        [d11, d12, d12, 0.0, 0.0, 0.0],
        [d12, d11, d12, 0.0, 0.0, 0.0],
        [d12, d12, d11, 0.0, 0.0, 0.0],
        [0.0, 0.0, 0.0, g, 0.0, 0.0],
        [0.0, 0.0, 0.0, 0.0, g, 0.0],
        [0.0, 0.0, 0.0, 0.0, 0.0, g],
    ]
}

fn tet10_dnat(r: f64, s: f64, t: f64) -> [[f64; 3]; 10] {
    let l = [1.0 - r - s - t, r, s, t];
    const DL: [[f64; 3]; 4] = [
        [-1.0, -1.0, -1.0],
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 0.0, 1.0],
    ];
    let mut dn = [[0.0; 3]; 10];
    for i in 0..4 {
        let fac = 4.0 * l[i] - 1.0;
        for k in 0..3 {
            dn[i][k] = fac * DL[i][k];
        }
    }
    for (idx, &(a, b)) in GMSH_TET10_EDGES.iter().enumerate() {
        for k in 0..3 {
            dn[idx + 4][k] = 4.0 * (DL[a][k] * l[b] + l[a] * DL[b][k]);
        }
    }
    dn
}

fn tet10_grads(coords: &[[f64; 3]; 10], r: f64, s: f64, t: f64) -> Option<(f64, [[f64; 3]; 10])> {
    let dn = tet10_dnat(r, s, t);
    let mut jac = [[0.0; 3]; 3];
    for i in 0..10 {
        for row in 0..3 {
            for col in 0..3 {
                jac[row][col] += dn[i][row] * coords[i][col];
            }
        }
    }
    let det = jac[0][0] * (jac[1][1] * jac[2][2] - jac[1][2] * jac[2][1])
        - jac[0][1] * (jac[1][0] * jac[2][2] - jac[1][2] * jac[2][0])
        + jac[0][2] * (jac[1][0] * jac[2][1] - jac[1][1] * jac[2][0]);
    if !det.is_finite() || det <= 1e-22 {
        return None;
    }
    let inv_d = 1.0 / det;
    let inv_j = [
        [
            (jac[1][1] * jac[2][2] - jac[1][2] * jac[2][1]) * inv_d,
            (jac[0][2] * jac[2][1] - jac[0][1] * jac[2][2]) * inv_d,
            (jac[0][1] * jac[1][2] - jac[0][2] * jac[1][1]) * inv_d,
        ],
        [
            (jac[1][2] * jac[2][0] - jac[1][0] * jac[2][2]) * inv_d,
            (jac[0][0] * jac[2][2] - jac[0][2] * jac[2][0]) * inv_d,
            (jac[0][2] * jac[1][0] - jac[0][0] * jac[1][2]) * inv_d,
        ],
        [
            (jac[1][0] * jac[2][1] - jac[1][1] * jac[2][0]) * inv_d,
            (jac[0][1] * jac[2][0] - jac[0][0] * jac[2][1]) * inv_d,
            (jac[0][0] * jac[1][1] - jac[0][1] * jac[1][0]) * inv_d,
        ],
    ];
    let mut grad = [[0.0; 3]; 10];
    for i in 0..10 {
        for c in 0..3 {
            grad[i][c] = inv_j[c][0] * dn[i][0] + inv_j[c][1] * dn[i][1] + inv_j[c][2] * dn[i][2];
        }
    }
    Some((det, grad))
}

fn assemble_body_blocks_and_thermal(
    mesh: &FlangeTet10Mesh,
    node_offset: usize,
    e: f64,
    nu: f64,
    thermal_strain_eps_th: f64,
    block_map: &mut HashMap<(usize, usize), [f64; 9]>,
    f_thermal_glob: &mut [f64],
) -> Result<(), SpecialAssemblyError> {
    let d_mat = isotropic_d(e, nu);
    // Volumetric thermo-elastic stress factor: D * [eps_th, eps_th, eps_th, 0, 0, 0] = (E / (1 - 2*nu)) * eps_th
    let sig_th_iso = (e / (1.0 - 2.0 * nu)) * thermal_strain_eps_th;
    let n_tets = mesh.tet10_conn.len() / 10;

    for te in 0..n_tets {
        let base = te * 10;
        let mut nodes = [0usize; 10];
        let mut coords = [[0.0; 3]; 10];
        for i in 0..10 {
            let nid = mesh.tet10_conn[base + i] as usize;
            nodes[i] = nid + node_offset;
            coords[i] = [
                mesh.node_coords_f64[nid * 3],
                mesh.node_coords_f64[nid * 3 + 1],
                mesh.node_coords_f64[nid * 3 + 2],
            ];
        }

        let mut ke = [[0.0; 30]; 30];
        for &[r, s, t] in &TET_GAUSS_PTS {
            let (det, grad) = tet10_grads(&coords, r, s, t).ok_or_else(|| {
                SpecialAssemblyError::SolveFailed(format!("Degenerate Tet10 element #{te}."))
            })?;
            let wj = TET_GAUSS_W * det;

            // Exact thermal load vector f_th,i = integral B_i^T * D * eps_th dV = grad_i * sig_th_iso * wj
            if sig_th_iso.abs() > 1e-18 {
                for i in 0..10 {
                    let gn = nodes[i] * 3;
                    f_thermal_glob[gn] += grad[i][0] * sig_th_iso * wj;
                    f_thermal_glob[gn + 1] += grad[i][1] * sig_th_iso * wj;
                    f_thermal_glob[gn + 2] += grad[i][2] * sig_th_iso * wj;
                }
            }

            let mut db = [[[0.0; 3]; 6]; 10];
            for j in 0..10 {
                let (gx, gy, gz) = (grad[j][0], grad[j][1], grad[j][2]);
                for row in 0..6 {
                    db[j][row][0] = d_mat[row][0] * gx + d_mat[row][3] * gy + d_mat[row][5] * gz;
                    db[j][row][1] = d_mat[row][1] * gy + d_mat[row][3] * gx + d_mat[row][4] * gz;
                    db[j][row][2] = d_mat[row][2] * gz + d_mat[row][4] * gy + d_mat[row][5] * gx;
                }
            }
            for i in 0..10 {
                let (gix, giy, giz) = (grad[i][0], grad[i][1], grad[i][2]);
                let r0 = i * 3;
                for j in i..10 {
                    let c0 = j * 3;
                    for col in 0..3 {
                        ke[r0][c0 + col] +=
                            (gix * db[j][0][col] + giy * db[j][3][col] + giz * db[j][5][col]) * wj;
                        ke[r0 + 1][c0 + col] +=
                            (giy * db[j][1][col] + gix * db[j][3][col] + giz * db[j][4][col]) * wj;
                        ke[r0 + 2][c0 + col] +=
                            (giz * db[j][2][col] + giy * db[j][4][col] + gix * db[j][5][col]) * wj;
                    }
                }
            }
        }

        for i in 0..10 {
            for j in i..10 {
                let (ni, nj, transpose) = if nodes[i] >= nodes[j] {
                    (nodes[i], nodes[j], false)
                } else {
                    (nodes[j], nodes[i], true)
                };
                let blk = block_map.entry((ni, nj)).or_insert([0.0; 9]);
                for a in 0..3 {
                    for b in 0..3 {
                        let val = ke[i * 3 + a][j * 3 + b];
                        if transpose {
                            blk[b * 3 + a] += val;
                        } else {
                            blk[a * 3 + b] += val;
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

fn find_reg<'a>(
    mesh: &'a FlangeTet10Mesh,
    name: &str,
    label: &str,
) -> Result<&'a FlangeNamedRegion, SpecialAssemblyError> {
    mesh.named_regions
        .iter()
        .find(|r| r.name == name)
        .ok_or_else(|| SpecialAssemblyError::MissingRegion(name.into(), label.into()))
}

/// Gasket thickness that a gasket spring stands for. Between two flanges it is the whole gasket. One
/// flange alone is pressed against the middle of the gasket and squeezes half of it.
fn gasket_depth_m(law: &GasketContactLaw, two_flanges: bool) -> f64 {
    if two_flanges { law.thickness_m } else { 0.5 * law.thickness_m }
}

/// Pairs each interface node on Body A `(r, theta)` with its nearest counterpart on Body B
/// (or `None` in 1-body symmetry mode against the rigid `z = 0` plane).
fn pair_interface_nodes(
    mesh_a: &FlangeTet10Mesh,
    nodes_a: &[(usize, f64)],
    mesh_b_opt: Option<&FlangeTet10Mesh>,
    nodes_b_opt: Option<&[(usize, f64)]>,
    node_offset_b: usize,
) -> Vec<(usize, Option<usize>, f64)> {
    let Some((mesh_b, nodes_b)) = mesh_b_opt.zip(nodes_b_opt) else {
        return nodes_a.iter().map(|&(na, ai)| (na, None, ai)).collect();
    };
    let mut pairs = Vec::with_capacity(nodes_a.len());
    for &(na, ai) in nodes_a {
        let xa = mesh_a.node_coords_f64[na * 3];
        let ya = mesh_a.node_coords_f64[na * 3 + 1];
        let best_b = nodes_b
            .iter()
            .min_by(|&&(nb1, _), &&(nb2, _)| {
                let d1 = (mesh_b.node_coords_f64[nb1 * 3] - xa).powi(2)
                    + (mesh_b.node_coords_f64[nb1 * 3 + 1] - ya).powi(2);
                let d2 = (mesh_b.node_coords_f64[nb2 * 3] - xa).powi(2)
                    + (mesh_b.node_coords_f64[nb2 * 3 + 1] - ya).powi(2);
                d1.total_cmp(&d2)
            })
            .map(|&(nb, _)| nb + node_offset_b);
        pairs.push((na, best_b, ai));
    }
    pairs
}

/// Applies pressure along the inward normal of every wetted region of a body.
fn add_wetted_pressure_for_body(
    mesh: &FlangeTet10Mesh,
    node_offset: usize,
    pressure_pa: f64,
    rhs: &mut [f64],
) {
    for region in ["wetted_bore", WETTED_FACE_REGION] {
        add_region_normal_pressure(mesh, region, node_offset, pressure_pa, rhs);
    }
}

/// Closed-end pressure thrust plus external axial force on a body's `pipe_cut_face`.
fn add_end_thrust_for_body(
    mesh: &FlangeTet10Mesh,
    node_offset: usize,
    axis_sign: f64,
    config: &SpecialFlangeAssemblyConfig,
    sector_fraction: f64,
    rhs: &mut [f64],
) {
    let Some(reg) = mesh.named_regions.iter().find(|r| r.name == "pipe_cut_face") else {
        return;
    };
    let (nodes, area) = compute_tri6_nodal_areas(&mesh.node_coords_f64, reg);
    if area <= 1e-12 {
        return;
    }
    // The contained area ends at the inside radius of the attached pipe or shell. For a reverse
    // flange that is the shell radius, not the (smaller) flange bore.
    let r_inside = nodes
        .iter()
        .map(|&(n, _)| mesh.node_coords_f64[n * 3].hypot(mesh.node_coords_f64[n * 3 + 1]))
        .fold(f64::INFINITY, f64::min);
    let thrust = PI * r_inside * r_inside * config.internal_pressure_pa + config.external_axial_force_n;
    for (n, ai) in nodes {
        rhs[(n + node_offset) * 3 + 2] += axis_sign * thrust * sector_fraction * ai / area;
    }
}

/// Evaluates thermo-elastic 4-point Hammer Gauss-to-node stress recovery and ZZ error audit
/// for a single body (`sigma = D * (eps - eps_th * I)`).
fn recover_thermo_elastic_stresses(
    mesh: &FlangeTet10Mesh,
    u_slice: &[f64],
    e: f64,
    nu: f64,
    eps_th: f64,
) -> (f64, Vec<f32>, ZzMeshErrorAudit) {
    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_tets = mesh.tet10_conn.len() / 10;
    let d_mat = isotropic_d(e, nu);
    let mut nodal_sum = vec![[0.0; 6]; n_nodes];
    let mut nodal_wt = vec![0.0; n_nodes];
    let mut cache = Vec::with_capacity(n_tets);

    for te in 0..n_tets {
        let base = te * 10;
        let mut nodes = [0usize; 10];
        let mut coords = [[0.0; 3]; 10];
        let mut ue = [[0.0; 3]; 10];
        for i in 0..10 {
            let nid = mesh.tet10_conn[base + i] as usize;
            nodes[i] = nid;
            coords[i] = [
                mesh.node_coords_f64[nid * 3],
                mesh.node_coords_f64[nid * 3 + 1],
                mesh.node_coords_f64[nid * 3 + 2],
            ];
            ue[i] = [u_slice[nid * 3], u_slice[nid * 3 + 1], u_slice[nid * 3 + 2]];
        }
        let mut gp_sig = [[0.0; 6]; 4];
        let mut gp_det = [0.0; 4];
        let mut vol = 0.0;
        let mut ok = true;
        for (gi, &[r, s, t]) in TET_GAUSS_PTS.iter().enumerate() {
            if let Some((det, grad)) = tet10_grads(&coords, r, s, t) {
                let mut eps = [0.0; 6];
                for i in 0..10 {
                    eps[0] += grad[i][0] * ue[i][0];
                    eps[1] += grad[i][1] * ue[i][1];
                    eps[2] += grad[i][2] * ue[i][2];
                    eps[3] += grad[i][1] * ue[i][0] + grad[i][0] * ue[i][1];
                    eps[4] += grad[i][2] * ue[i][1] + grad[i][1] * ue[i][2];
                    eps[5] += grad[i][2] * ue[i][0] + grad[i][0] * ue[i][2];
                }
                // Subtract free thermal strain so unconstrained heating yields exact zero stress!
                eps[0] -= eps_th;
                eps[1] -= eps_th;
                eps[2] -= eps_th;

                let mut sig = [0.0; 6];
                for row in 0..6 {
                    for col in 0..6 {
                        sig[row] += d_mat[row][col] * eps[col];
                    }
                }
                gp_sig[gi] = sig;
                gp_det[gi] = det;
                vol += TET_GAUSS_W * det;
            } else {
                ok = false;
                break;
            }
        }
        if !ok {
            continue;
        }
        let extrap = extrapolate_hammer_gp_stresses_to_tet10(&gp_sig);
        let w = vol.max(1e-18);
        for i in 0..10 {
            for c in 0..6 {
                nodal_sum[nodes[i]][c] += extrap[i][c] * w;
            }
            nodal_wt[nodes[i]] += w;
        }
        cache.push((nodes, gp_sig, gp_det));
    }

    let mut nodal_sig = vec![[0.0; 6]; n_nodes];
    let mut nodal_vm = vec![0.0_f32; n_nodes];
    let mut max_vm = 0.0_f64;
    for i in 0..n_nodes {
        if nodal_wt[i] > 1e-24 {
            for c in 0..6 {
                nodal_sig[i][c] = nodal_sum[i][c] / nodal_wt[i];
            }
            let s = nodal_sig[i];
            let vm = (0.5 * ((s[0] - s[1]).powi(2) + (s[1] - s[2]).powi(2) + (s[2] - s[0]).powi(2))
                + 3.0 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]))
                .max(0.0)
                .sqrt();
            nodal_vm[i] = vm as f32;
            if vm > max_vm {
                max_vm = vm;
            }
        }
    }

    // ZZ energy error
    let mut err_sq = 0.0;
    let mut tot_sq = 0.0;
    let inv_e = 1.0 / e;
    let inv_g = 2.0 * (1.0 + nu) / e;
    let en = |s: [f64; 6]| -> f64 {
        let e0 = (s[0] - nu * (s[1] + s[2])) * inv_e;
        let e1 = (s[1] - nu * (s[0] + s[2])) * inv_e;
        let e2 = (s[2] - nu * (s[0] + s[1])) * inv_e;
        (s[0] * e0 + s[1] * e1 + s[2] * e2 + (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]) * inv_g).max(0.0)
    };
    let gp_shapes: [[f64; 10]; 4] = std::array::from_fn(|g| {
        let [r, s, t] = TET_GAUSS_PTS[g];
        let l = [1.0 - r - s - t, r, s, t];
        let mut sh = [0.0; 10];
        for i in 0..4 {
            sh[i] = l[i] * (2.0 * l[i] - 1.0);
        }
        for (idx, &(a, b)) in GMSH_TET10_EDGES.iter().enumerate() {
            sh[idx + 4] = 4.0 * l[a] * l[b];
        }
        sh
    });
    for (nodes, gp_sig, gp_det) in &cache {
        for g in 0..4 {
            let mut s_star = [0.0; 6];
            for i in 0..10 {
                for c in 0..6 {
                    s_star[c] += gp_shapes[g][i] * nodal_sig[nodes[i]][c];
                }
            }
            let diff = std::array::from_fn(|c| s_star[c] - gp_sig[g][c]);
            let wj = TET_GAUSS_W * gp_det[g];
            err_sq += wj * en(diff);
            tot_sq += wj * en(gp_sig[g]);
        }
    }
    let ratio = if tot_sq + err_sq > 1e-24 {
        (err_sq / (tot_sq + err_sq)).sqrt()
    } else {
        0.0
    };
    (
        max_vm,
        nodal_vm,
        ZzMeshErrorAudit {
            global_energy_error_ratio: ratio,
            global_energy_error_percent: ratio * 100.0,
            max_nodal_stress_jump_ratio: ratio,
            meets_5pct_signoff_target: ratio <= 0.05,
        },
    )
}

fn measure_rotation_deg(mesh: &FlangeTet10Mesh, u_slice: &[f64]) -> f64 {
    let Some(bolt_reg) = mesh.named_regions.iter().find(|r| r.name == "bolt_bearing_spots") else {
        return 0.0;
    };
    let mut pts = Vec::new();
    for &nid in &bolt_reg.node_indices {
        let i = nid as usize;
        let r = mesh.node_coords_f64[i * 3].hypot(mesh.node_coords_f64[i * 3 + 1]);
        pts.push((r, u_slice[i * 3 + 2]));
    }
    if pts.len() < 2 {
        return 0.0;
    }
    let mr = pts.iter().map(|p| p.0).sum::<f64>() / (pts.len() as f64);
    let mz = pts.iter().map(|p| p.1).sum::<f64>() / (pts.len() as f64);
    let num: f64 = pts.iter().map(|p| (p.0 - mr) * (p.1 - mz)).sum();
    let den: f64 = pts.iter().map(|p| (p.0 - mr).powi(2)).sum();
    if den > 1e-18 {
        (num / den).atan().abs().to_degrees()
    } else {
        0.0
    }
}

/// Bulge of a solid cover: movement of its centre relative to its gasket ring, so that a rigid
/// movement of the whole body does not count.
fn detect_blind_center_deflection(mesh: &FlangeTet10Mesh, u_slice: &[f64]) -> Option<f64> {
    let ring = mesh.named_regions.iter().find(|r| r.name == "gasket_contact_band")?;
    let ring_uz = ring.node_indices.iter().map(|&n| u_slice[n as usize * 3 + 2]).sum::<f64>()
        / ring.node_indices.len().max(1) as f64;
    (0..mesh.node_coords_f64.len() / 3)
        .filter(|&i| mesh.node_coords_f64[i * 3].hypot(mesh.node_coords_f64[i * 3 + 1]) < 1e-4)
        .map(|i| (u_slice[i * 3 + 2] - ring_uz).abs())
        .reduce(f64::max)
}

/// Unified 2-step nonlinear solver for Special / Non-Standard Flanges:
/// - Single special flange (Reverse, Blind, Flat-Face Appendix Y MMC) OR Asymmetric 2-Body Assembly (Flange A + Flange B / Blind)
/// - Simultaneous unilateral Gasket Contact (loading/unloading/EN 13555 + lift-off) AND Outer-Ring MMC contact
/// - Step 2 3D Thermo-Mechanical Differential Expansion (Flange A/B vs. Bolts).
pub fn solve_special_flange_assembly(
    body_a: &FlangeTet10Mesh,
    body_b_mating: Option<&FlangeTet10Mesh>,
    config: &SpecialFlangeAssemblyConfig,
) -> Result<SpecialFlangeAssemblyReport, SpecialAssemblyError> {
    if config.body_a_youngs_modulus_pa <= 0.0
        || config.bolt_youngs_modulus_pa <= 0.0
        || config.total_bolt_preload_n <= 0.0
        || config.effective_bolt_length_m <= 0.0
    {
        return Err(SpecialAssemblyError::InvalidInput(
            "Positive moduli, bolt preload, and effective bolt length are required.".into(),
        ));
    }

    let n_nodes_a = body_a.node_coords_f64.len() / 3;
    let n_nodes_b = body_b_mating.map_or(0, |b| b.node_coords_f64.len() / 3);
    let total_nodes = n_nodes_a + n_nodes_b;
    let total_dofs = total_nodes * 3;
    let is_two_body = body_b_mating.is_some();

    let e_a = config.body_a_youngs_modulus_pa;
    let nu_a = config.body_a_poissons_ratio;
    let e_b = config.body_b_youngs_modulus_pa.unwrap_or(e_a);
    let nu_b = config.body_b_poissons_ratio.unwrap_or(nu_a);

    let (eps_th_a, eps_th_b, eps_th_bolt) = match &config.thermal {
        Some(th) => {
            let ea = th.body_a_alpha_per_c * (th.body_a_operating_temp_c - th.ambient_temp_c);
            let tb = th.body_b_operating_temp_c.unwrap_or(th.body_a_operating_temp_c);
            let ab = th.body_b_alpha_per_c.unwrap_or(th.body_a_alpha_per_c);
            let eb = ab * (tb - th.ambient_temp_c);
            let e_bolt = th.bolt_alpha_per_c * (th.bolt_operating_temp_c - th.ambient_temp_c);
            (ea, eb, e_bolt)
        }
        None => (0.0, 0.0, 0.0),
    };

    // Assemble structural stiffness blocks & Step 2 thermal load vectors
    let mut base_blocks: HashMap<(usize, usize), [f64; 9]> = HashMap::new();
    let mut f_thermal_glob = vec![0.0; total_dofs];
    assemble_body_blocks_and_thermal(body_a, 0, e_a, nu_a, eps_th_a, &mut base_blocks, &mut f_thermal_glob)?;
    if let Some(b) = body_b_mating {
        assemble_body_blocks_and_thermal(b, n_nodes_a, e_b, nu_b, eps_th_b, &mut base_blocks, &mut f_thermal_glob)?;
    }

    // Build exact orthogonal symmetry frames for Body A (and Body B if present)
    let mut node_rot_cs = vec![[1.0, 0.0]; total_nodes];
    let mut fixed_local_dof = vec![false; total_dofs];
    for (mesh, offset) in std::iter::once((body_a, 0)).chain(body_b_mating.map(|b| (b, n_nodes_a))) {
        let gasket = compute_tri6_nodal_areas(&mesh.node_coords_f64, find_reg(mesh, "gasket_contact_band", "flange")?).0;
        let frame = SymmetryFrame::build(mesh, &gasket.iter().map(|g| g.0).collect::<Vec<_>>())
            .map_err(|e| SpecialAssemblyError::InvalidInput(e.to_string()))?;
        let n = frame.node_rot_cs.len();
        node_rot_cs[offset..offset + n].copy_from_slice(&frame.node_rot_cs);
        fixed_local_dof[offset * 3..(offset + n) * 3].copy_from_slice(&frame.fixed_local_dof);
    }

    // Extract contact & bolt regions
    let gasket_a_reg = find_reg(body_a, "gasket_contact_band", "Body A")?;
    let bolt_a_reg = find_reg(body_a, "bolt_bearing_spots", "Body A")?;
    let (gasket_a_nodes, total_gasket_area) = compute_tri6_nodal_areas(&body_a.node_coords_f64, gasket_a_reg);
    let (bolt_a_nodes, total_bolt_area_a) = compute_tri6_nodal_areas(&body_a.node_coords_f64, bolt_a_reg);

    let gasket_b_nodes = match body_b_mating {
        Some(b) => Some(compute_tri6_nodal_areas(&b.node_coords_f64, find_reg(b, "gasket_contact_band", "Body B")?).0),
        None => None,
    };
    let bolt_b_nodes = match body_b_mating {
        Some(b) => Some(compute_tri6_nodal_areas(&b.node_coords_f64, find_reg(b, "bolt_bearing_spots", "Body B")?).0),
        None => None,
    };

    let gasket_pairs = pair_interface_nodes(
        body_a,
        &gasket_a_nodes,
        body_b_mating,
        gasket_b_nodes.as_deref(),
        n_nodes_a,
    );
    let bolt_pairs = pair_interface_nodes(
        body_a,
        &bolt_a_nodes,
        body_b_mating,
        bolt_b_nodes.as_deref(),
        n_nodes_a,
    );

    // Optional Outer-Ring Metal-to-Metal Contact (MMC) node pairs
    let (mmc_pairs, total_mmc_area) = if config.outer_mmc.enabled {
        if let Some(mmc_a_reg) = body_a.named_regions.iter().find(|r| r.name == "outer_mmc_contact_face") {
            let (mmc_a_nodes, area_m) = compute_tri6_nodal_areas(&body_a.node_coords_f64, mmc_a_reg);
            let mmc_b_nodes = body_b_mating.and_then(|b| {
                b.named_regions
                    .iter()
                    .find(|r| r.name == "outer_mmc_contact_face")
                    .map(|r| compute_tri6_nodal_areas(&b.node_coords_f64, r).0)
            });
            (
                pair_interface_nodes(body_a, &mmc_a_nodes, body_b_mating, mmc_b_nodes.as_deref(), n_nodes_a),
                area_m,
            )
        } else {
            (Vec::new(), 0.0)
        }
    } else {
        (Vec::new(), 0.0)
    };

    // Pre-rotate structural base triplets ONCE (z-DOFs are invariant under XY rotation!)
    let mut base_trips: Vec<Triplet<usize, usize, f64>> = Vec::with_capacity(base_blocks.len() * 9);
    for (&(ni, nj), blk) in &base_blocks {
        let [ci, si] = node_rot_cs[ni];
        let [cj, sj] = node_rot_cs[nj];
        let ri = [ci, si, 0.0, -si, ci, 0.0, 0.0, 0.0, 1.0];
        let rj = [cj, sj, 0.0, -sj, cj, 0.0, 0.0, 0.0, 1.0];
        let mut tmp = [0.0; 9];
        for r in 0..3 {
            for c in 0..3 {
                tmp[r * 3 + c] = ri[r * 3] * blk[c]
                    + ri[r * 3 + 1] * blk[3 + c]
                    + ri[r * 3 + 2] * blk[6 + c];
            }
        }
        let mut rot = [0.0; 9];
        for r in 0..3 {
            for c in 0..3 {
                rot[r * 3 + c] = tmp[r * 3] * rj[c * 3]
                    + tmp[r * 3 + 1] * rj[c * 3 + 1]
                    + tmp[r * 3 + 2] * rj[c * 3 + 2];
            }
        }
        for lr in 0..3 {
            let gr = ni * 3 + lr;
            if fixed_local_dof[gr] {
                continue;
            }
            for lc in 0..3 {
                let gc = nj * 3 + lc;
                if fixed_local_dof[gc] || gr < gc {
                    continue;
                }
                let v = rot[lr * 3 + lc];
                if v.abs() > 1e-24 {
                    base_trips.push(Triplet::new(gr, gc, v));
                }
            }
        }
    }
    for d in 0..total_dofs {
        if fixed_local_dof[d] {
            base_trips.push(Triplet::new(d, d, 1.0));
        }
    }

    // Helper: add axial spring `k` coupling `z(a)` and `z(b)` (or `z(a)` to ground if `b` is None)
    let push_axial_spring = |trips: &mut Vec<Triplet<usize, usize, f64>>, na: usize, nb: Option<usize>, k: f64| {
        if k <= 0.0 {
            return;
        }
        let za = na * 3 + 2;
        trips.push(Triplet::new(za, za, k));
        if let Some(b_id) = nb {
            let zb = b_id * 3 + 2;
            trips.push(Triplet::new(zb, zb, k));
            let (hi, lo) = if za >= zb { (za, zb) } else { (zb, za) };
            trips.push(Triplet::new(hi, lo, -k));
        }
    };

    let solve_sparse_state = |extra_trips: &[Triplet<usize, usize, f64>], rhs_glob: &[f64]| -> Result<Vec<f64>, SpecialAssemblyError> {
        let mut all_trips = Vec::with_capacity(base_trips.len() + extra_trips.len());
        all_trips.extend_from_slice(&base_trips);
        all_trips.extend_from_slice(extra_trips);

        let k_sp = SparseColMat::<usize, f64>::try_new_from_triplets(total_dofs, total_dofs, &all_trips)
            .map_err(|e| SpecialAssemblyError::SolveFailed(format!("Sparse assembly error: {e:?}")))?;
        let llt = k_sp
            .sp_cholesky(Side::Lower)
            .map_err(|e| SpecialAssemblyError::SolveFailed(format!("Sparse Cholesky failed: {e:?}")))?;

        let mut rhs_mat = Mat::<f64>::zeros(total_dofs, 1);
        for i in 0..total_nodes {
            let [c, s] = node_rot_cs[i];
            let gx = rhs_glob[i * 3];
            let gy = rhs_glob[i * 3 + 1];
            let loc = [c * gx + s * gy, -s * gx + c * gy, rhs_glob[i * 3 + 2]];
            for k in 0..3 {
                if !fixed_local_dof[i * 3 + k] {
                    rhs_mat[(i * 3 + k, 0)] = loc[k];
                }
            }
        }
        let sol = llt.solve(&rhs_mat);
        let mut u_glob = vec![0.0; total_dofs];
        for i in 0..total_nodes {
            let [c, s] = node_rot_cs[i];
            let lx = sol[(i * 3, 0)];
            let ly = sol[(i * 3 + 1, 0)];
            u_glob[i * 3] = c * lx - s * ly;
            u_glob[i * 3 + 1] = s * lx + c * ly;
            u_glob[i * 3 + 2] = sol[(i * 3 + 2, 0)];
        }
        Ok(u_glob)
    };

    let sec_frac = body_a.beam_to_solid_coupling.sector_fraction;
    let total_bolt_area_full = (config.bolt_count as f64) * config.single_bolt_root_area_m2;
    let k_bolt_sector =
        (config.bolt_youngs_modulus_pa * total_bolt_area_full * sec_frac) / config.effective_bolt_length_m;
    let f_pre_sector = config.total_bolt_preload_n * sec_frac;
    let gasket_depth_m = gasket_depth_m(&config.gasket_law, is_two_body);
    let k_load = config.gasket_law.loading_modulus_pa / gasket_depth_m;
    let k_mmc = config.outer_mmc.contact_stiffness_pa_per_m;
    let g_mmc_init = config.outer_mmc.initial_gap_m.max(0.0);
    let max_iter = config.max_contact_iterations.unwrap_or(25).max(3);

    // Soft axial rigid-body stabilizer for free-floating 2-body assembly (zero net external axial load)
    let soft_stab_z = 1e-6 * k_bolt_sector;

    // =========================================================================
    // STEP 1: BOLT-UP SEATING (Gasket + Optional Outer-Ring MMC)
    // =========================================================================
    let mut rhs1_base = vec![0.0; total_dofs];
    for &(na, nb_opt, ai) in &bolt_pairs {
        let fi = f_pre_sector * (ai / total_bolt_area_a);
        rhs1_base[na * 3 + 2] -= fi;
        if let Some(nb) = nb_opt {
            rhs1_base[nb * 3 + 2] += fi;
        }
    }

    let mut active_g1 = vec![true; gasket_pairs.len()];
    let mut active_m1 = vec![g_mmc_init <= 1e-9; mmc_pairs.len()];
    let mut u1 = vec![0.0; total_dofs];
    let mut s1_iters = 0usize;
    let mut s1_conv = false;

    for iter in 1..=max_iter {
        s1_iters = iter;
        let mut extra = Vec::new();
        let mut rhs1 = rhs1_base.clone();
        if is_two_body {
            // Pin mean axial rigid-body drift softly on Body B gasket nodes
            for &(_, nb_opt, ai) in &gasket_pairs {
                if let Some(nb) = nb_opt {
                    extra.push(Triplet::new(nb * 3 + 2, nb * 3 + 2, soft_stab_z * (ai / total_gasket_area)));
                }
            }
        } else {
            for &(na, _, ai) in &bolt_pairs {
                extra.push(Triplet::new(na * 3 + 2, na * 3 + 2, 1e-8 * k_bolt_sector * (ai / total_bolt_area_a)));
            }
        }

        for (i, &(na, nb_opt, ai)) in gasket_pairs.iter().enumerate() {
            if active_g1[i] {
                push_axial_spring(&mut extra, na, nb_opt, k_load * ai);
            }
        }
        for (i, &(na, nb_opt, ai)) in mmc_pairs.iter().enumerate() {
            if active_m1[i] {
                let km = k_mmc * ai;
                push_axial_spring(&mut extra, na, nb_opt, km);
                // Force offset for initial gap g_mmc_init: F_mmc = km * (closure - g0)
                rhs1[na * 3 + 2] -= km * g_mmc_init;
                if let Some(nb) = nb_opt {
                    rhs1[nb * 3 + 2] += km * g_mmc_init;
                }
            }
        }

        u1 = solve_sparse_state(&extra, &rhs1)?;

        let mut changed = 0usize;
        for (i, &(na, nb_opt, _)) in gasket_pairs.iter().enumerate() {
            let ub = nb_opt.map_or(0.0, |nb| u1[nb * 3 + 2]);
            let cl = ub - u1[na * 3 + 2];
            if (cl > 0.0) != active_g1[i] {
                active_g1[i] = cl > 0.0;
                changed += 1;
            }
        }
        for (i, &(na, nb_opt, _)) in mmc_pairs.iter().enumerate() {
            let ub = nb_opt.map_or(0.0, |nb| u1[nb * 3 + 2]);
            let cl = (ub - u1[na * 3 + 2]) - g_mmc_init;
            if (cl > 0.0) != active_m1[i] {
                active_m1[i] = cl > 0.0;
                changed += 1;
            }
        }
        if changed == 0 {
            s1_conv = true;
            break;
        }
    }

    // Record Step 1 gasket crush, node-specific unloading slopes, and MMC state
    let mut g_max = vec![0.0; gasket_pairs.len()];
    let mut g_lift = vec![0.0; gasket_pairs.len()];
    let mut k_un_node = vec![0.0; gasket_pairs.len()];
    let mut sig_g1 = vec![0.0; gasket_pairs.len()];
    for (i, &(na, nb_opt, _)) in gasket_pairs.iter().enumerate() {
        let ub = nb_opt.map_or(0.0, |nb| u1[nb * 3 + 2]);
        let cl = (ub - u1[na * 3 + 2]).max(0.0);
        g_max[i] = cl;
        sig_g1[i] = k_load * cl;
        let e_un = config.gasket_law.effective_unloading_modulus_pa(sig_g1[i]);
        let k_un = e_un / gasket_depth_m;
        k_un_node[i] = k_un;
        g_lift[i] = cl * (1.0 - k_load / k_un);
    }

    let sig_m1: Vec<f64> = mmc_pairs
        .iter()
        .map(|&(na, nb_opt, _)| {
            let ub = nb_opt.map_or(0.0, |nb| u1[nb * 3 + 2]);
            let pen = ((ub - u1[na * 3 + 2]) - g_mmc_init).max(0.0);
            k_mmc * pen
        })
        .collect();

    let (vm_a1, vm_vec_a1, zz_a1) = recover_thermo_elastic_stresses(body_a, &u1[..n_nodes_a * 3], e_a, nu_a, 0.0);
    let b1_rec = body_b_mating.map(|b| {
        recover_thermo_elastic_stresses(b, &u1[n_nodes_a * 3..], e_b, nu_b, 0.0)
    });
    let vm_b1 = b1_rec.as_ref().map(|r| r.0);
    let vm_vec_b1 = b1_rec.map(|r| r.1);
    let rot_a1 = measure_rotation_deg(body_a, &u1[..n_nodes_a * 3]);
    let rot_b1 = body_b_mating.map(|b| measure_rotation_deg(b, &u1[n_nodes_a * 3..]));
    let blind_def1 = detect_blind_center_deflection(body_a, &u1[..n_nodes_a * 3])
        .or_else(|| body_b_mating.and_then(|b| detect_blind_center_deflection(b, &u1[n_nodes_a * 3..])));

    let step1_res = SpecialAssemblyStepResult {
        step_name: "Step 1: Bolt-Up Seating (Gasket + MMC)".into(),
        contact_iterations: s1_iters,
        converged: s1_conv,
        body_a_max_von_mises_pa: vm_a1,
        body_b_max_von_mises_pa: vm_b1,
        body_a_rotation_deg: rot_a1,
        body_b_rotation_deg: rot_b1,
        blind_center_deflection_m: blind_def1,
        full_360_bolt_load_n: config.total_bolt_preload_n,
        bolt_prying_and_thermal_ratio: 1.0,
        gasket: summarize_gasket_pairs(&gasket_pairs, total_gasket_area, &sig_g1, config.gasket_law.min_seating_stress_y_pa),
        outer_mmc: summarize_mmc_pairs(&mmc_pairs, total_mmc_area, &sig_m1),
        body_a_zz_audit: zz_a1,
        body_a_nodal_displacement_f32: u1[..n_nodes_a * 3].iter().map(|&v| v as f32).collect(),
        body_a_nodal_von_mises_pa_f32: vm_vec_a1,
        body_b_nodal_displacement_f32: body_b_mating.map(|_| u1[n_nodes_a * 3..].iter().map(|&v| v as f32).collect()),
        body_b_nodal_von_mises_pa_f32: vm_vec_b1,
    };

    // =========================================================================
    // STEP 2: OPERATING (Locked Bolts + Differential Thermal Expansion
    //         + Internal Pressure + Axial Force + Unilateral Gasket + Outer MMC)
    // =========================================================================
    let mut rhs2_base = f_thermal_glob;
    add_wetted_pressure_for_body(body_a, 0, config.internal_pressure_pa, &mut rhs2_base);
    if let Some(b) = body_b_mating {
        add_wetted_pressure_for_body(b, n_nodes_a, config.internal_pressure_pa, &mut rhs2_base);
    }

    // Hydrostatic end thrust + external F_A on each `pipe_cut_face` (none on a blind cover)
    add_end_thrust_for_body(body_a, 0, 1.0, config, sec_frac, &mut rhs2_base);
    if let Some(b) = body_b_mating {
        add_end_thrust_for_body(b, n_nodes_a, -1.0, config, sec_frac, &mut rhs2_base);
    }
    // Internal thermal loads sum to zero, so the rest is what only the soft stabilizer would carry.
    if is_two_body {
        let net_axial_n = rhs2_base.iter().skip(2).step_by(3).sum::<f64>() / sec_frac;
        if net_axial_n.abs() > MAX_AXIAL_IMBALANCE_FRACTION * config.total_bolt_preload_n {
            return Err(SpecialAssemblyError::InvalidInput(format!(
                "The axial loads on the two bodies differ by {:.1} kN. Both need the same gasket inside diameter, and an external axial force needs a pipe on each side.",
                net_axial_n * 1e-3
            )));
        }
    }

    // Locked-bolt constitutive law with bolt free thermal growth `dL_bolt_th = L_b * eps_th_bolt`:
    //   F_bolt = F_pre + k_b * ((u_A - u_B) - (u1_A - u1_B) - dL_bolt_th)
    //   Acting on A as -F_bolt and on B as +F_bolt -> LHS gets +k_b spring between A and B,
    //   RHS_A += -F_pre + k_b * ((u1_A - u1_B) + dL_bolt_th), RHS_B -= same!
    let dl_bolt_th = config.effective_bolt_length_m * eps_th_bolt;
    let mut bolt_s2_data = Vec::with_capacity(bolt_pairs.len());
    for &(na, nb_opt, ai) in &bolt_pairs {
        let frac = ai / total_bolt_area_a;
        let ki = k_bolt_sector * frac;
        let f_pre_i = f_pre_sector * frac;
        let du1 = u1[na * 3 + 2] - nb_opt.map_or(0.0, |nb| u1[nb * 3 + 2]);
        let rhs_shift = -f_pre_i + ki * (du1 + dl_bolt_th);
        rhs2_base[na * 3 + 2] += rhs_shift;
        if let Some(nb) = nb_opt {
            rhs2_base[nb * 3 + 2] -= rhs_shift;
        }
        bolt_s2_data.push((na, nb_opt, ki, f_pre_i, du1));
    }

    let mut regime_g = vec![1u8; gasket_pairs.len()];
    for i in 0..gasket_pairs.len() {
        if g_max[i] <= 1e-12 {
            regime_g[i] = 0;
        }
    }
    let mut active_m2 = active_m1.clone();
    let mut u2 = u1.clone();
    let mut s2_iters = 0usize;
    let mut s2_conv = false;

    for iter in 1..=max_iter {
        s2_iters = iter;
        let mut extra = Vec::new();
        let mut rhs2 = rhs2_base.clone();

        if is_two_body {
            for &(_, nb_opt, ai) in &gasket_pairs {
                if let Some(nb) = nb_opt {
                    extra.push(Triplet::new(nb * 3 + 2, nb * 3 + 2, soft_stab_z * (ai / total_gasket_area)));
                }
            }
        }
        // Locked elastic bolts
        for &(na, nb_opt, ki, _, _) in &bolt_s2_data {
            push_axial_spring(&mut extra, na, nb_opt, ki);
        }
        // Asymmetric unloading gasket contact
        for (i, &(na, nb_opt, ai)) in gasket_pairs.iter().enumerate() {
            match regime_g[i] {
                2 => push_axial_spring(&mut extra, na, nb_opt, k_load * ai),
                1 => {
                    let ku = k_un_node[i] * ai;
                    push_axial_spring(&mut extra, na, nb_opt, ku);
                    rhs2[na * 3 + 2] -= ku * g_lift[i];
                    if let Some(nb) = nb_opt {
                        rhs2[nb * 3 + 2] += ku * g_lift[i];
                    }
                }
                _ => {}
            }
        }
        // Outer-ring Metal-to-Metal Contact (MMC)
        for (i, &(na, nb_opt, ai)) in mmc_pairs.iter().enumerate() {
            if active_m2[i] {
                let km = k_mmc * ai;
                push_axial_spring(&mut extra, na, nb_opt, km);
                rhs2[na * 3 + 2] -= km * g_mmc_init;
                if let Some(nb) = nb_opt {
                    rhs2[nb * 3 + 2] += km * g_mmc_init;
                }
            }
        }

        u2 = solve_sparse_state(&extra, &rhs2)?;

        let mut changed = 0usize;
        for (i, &(na, nb_opt, _)) in gasket_pairs.iter().enumerate() {
            let ub = nb_opt.map_or(0.0, |nb| u2[nb * 3 + 2]);
            let cl = ub - u2[na * 3 + 2];
            let next_r = if cl >= g_max[i] && cl > 0.0 {
                2u8
            } else if cl > g_lift[i] {
                1u8
            } else {
                0u8
            };
            if next_r != regime_g[i] {
                regime_g[i] = next_r;
                changed += 1;
            }
        }
        for (i, &(na, nb_opt, _)) in mmc_pairs.iter().enumerate() {
            let ub = nb_opt.map_or(0.0, |nb| u2[nb * 3 + 2]);
            let cl = (ub - u2[na * 3 + 2]) - g_mmc_init;
            if (cl > 0.0) != active_m2[i] {
                active_m2[i] = cl > 0.0;
                changed += 1;
            }
        }
        if changed == 0 {
            s2_conv = true;
            break;
        }
    }

    let sig_g2: Vec<f64> = gasket_pairs
        .iter()
        .enumerate()
        .map(|(i, &(na, nb_opt, _))| {
            let ub = nb_opt.map_or(0.0, |nb| u2[nb * 3 + 2]);
            let cl = ub - u2[na * 3 + 2];
            if cl >= g_max[i] && cl > 0.0 {
                k_load * cl
            } else if cl > g_lift[i] {
                k_un_node[i] * (cl - g_lift[i])
            } else {
                0.0
            }
        })
        .collect();

    let sig_m2: Vec<f64> = mmc_pairs
        .iter()
        .map(|&(na, nb_opt, _)| {
            let ub = nb_opt.map_or(0.0, |nb| u2[nb * 3 + 2]);
            let pen = ((ub - u2[na * 3 + 2]) - g_mmc_init).max(0.0);
            k_mmc * pen
        })
        .collect();

    let mut bolt_s2_sector = 0.0;
    for &(na, nb_opt, ki, f_pre_i, du1) in &bolt_s2_data {
        let du2 = u2[na * 3 + 2] - nb_opt.map_or(0.0, |nb| u2[nb * 3 + 2]);
        bolt_s2_sector += (f_pre_i + ki * (du2 - du1 - dl_bolt_th)).max(0.0);
    }
    let full_bolt_s2 = bolt_s2_sector / sec_frac.max(1e-9);
    let bolt_ratio = full_bolt_s2 / config.total_bolt_preload_n.max(1e-9);

    let (vm_a2, vm_vec_a2, zz_a2) = recover_thermo_elastic_stresses(body_a, &u2[..n_nodes_a * 3], e_a, nu_a, eps_th_a);
    let b2_rec = body_b_mating.map(|b| {
        recover_thermo_elastic_stresses(b, &u2[n_nodes_a * 3..], e_b, nu_b, eps_th_b)
    });
    let vm_b2 = b2_rec.as_ref().map(|r| r.0);
    let vm_vec_b2 = b2_rec.map(|r| r.1);
    let rot_a2 = measure_rotation_deg(body_a, &u2[..n_nodes_a * 3]);
    let rot_b2 = body_b_mating.map(|b| measure_rotation_deg(b, &u2[n_nodes_a * 3..]));
    let blind_def2 = detect_blind_center_deflection(body_a, &u2[..n_nodes_a * 3])
        .or_else(|| body_b_mating.and_then(|b| detect_blind_center_deflection(b, &u2[n_nodes_a * 3..])));

    let req_op_p = config.gasket_law.gasket_factor_m * config.internal_pressure_pa.max(0.0);
    let step2_res = SpecialAssemblyStepResult {
        step_name: "Step 2: Operating (Thermal + Pressure + Gasket + Outer MMC)".into(),
        contact_iterations: s2_iters,
        converged: s2_conv,
        body_a_max_von_mises_pa: vm_a2,
        body_b_max_von_mises_pa: vm_b2,
        body_a_rotation_deg: rot_a2,
        body_b_rotation_deg: rot_b2,
        blind_center_deflection_m: blind_def2,
        full_360_bolt_load_n: full_bolt_s2,
        bolt_prying_and_thermal_ratio: bolt_ratio,
        gasket: summarize_gasket_pairs(&gasket_pairs, total_gasket_area, &sig_g2, req_op_p),
        outer_mmc: summarize_mmc_pairs(&mmc_pairs, total_mmc_area, &sig_m2),
        body_a_zz_audit: zz_a2,
        body_a_nodal_displacement_f32: u2[..n_nodes_a * 3].iter().map(|&v| v as f32).collect(),
        body_a_nodal_von_mises_pa_f32: vm_vec_a2,
        body_b_nodal_displacement_f32: body_b_mating.map(|_| u2[n_nodes_a * 3..].iter().map(|&v| v as f32).collect()),
        body_b_nodal_von_mises_pa_f32: vm_vec_b2,
    };

    let mut advisories = Vec::new();
    if config.outer_mmc.enabled && mmc_pairs.is_empty() {
        advisories.push(
            "Outer metal-to-metal contact was requested, but Body A has no outer contact face; it was not modelled."
                .into(),
        );
    }
    if step2_res.outer_mmc.active_mmc_node_count > 0 && config.outer_mmc.initial_gap_m > 1e-5 {
        advisories.push(format!(
            "Raised-face outer-ring heel contact (MMC) engaged across {:.1}% of outer face (F_mmc = {:.1} kN); bolt prying leverage active.",
            step2_res.outer_mmc.contact_area_fraction * 100.0,
            step2_res.outer_mmc.total_mmc_reaction_n * 1e-3 / sec_frac.max(1e-9)
        ));
    }
    if bolt_ratio > 1.20 {
        advisories.push(format!(
            "Operating bolt load reached {:.1}% of Step 1 preload (thermal + prying); check bolt yield and gasket crushing.",
            bolt_ratio * 100.0
        ));
    } else if bolt_ratio < 0.85 {
        advisories.push(format!(
            "Operating bolt load relaxed to {:.1}% of Step 1 preload; check hot-service leakage margin.",
            bolt_ratio * 100.0
        ));
    }

    Ok(SpecialFlangeAssemblyReport {
        is_two_body_assembly: is_two_body,
        total_dof_count: total_dofs,
        step1_bolt_seating: step1_res,
        step2_operating: step2_res,
        bolt_load_delta_n: full_bolt_s2 - config.total_bolt_preload_n,
        advisories,
    })
}

fn summarize_gasket_pairs(
    pairs: &[(usize, Option<usize>, f64)],
    total_area: f64,
    sigmas: &[f64],
    req_p: f64,
) -> GasketContactSummary {
    let mut active = 0usize;
    let mut lifted = 0usize;
    let mut lifted_area = 0.0;
    let mut min_p = f64::INFINITY;
    let mut max_p = 0.0_f64;
    let mut react = 0.0;
    for (i, &(_, _, ai)) in pairs.iter().enumerate() {
        let p = sigmas[i];
        if p > 1.0 {
            active += 1;
        } else {
            lifted += 1;
            lifted_area += ai;
        }
        min_p = min_p.min(p);
        max_p = max_p.max(p);
        react += p * ai;
    }
    let mean_p = react / total_area.max(1e-18);
    GasketContactSummary {
        active_contact_node_count: active,
        lifted_off_node_count: lifted,
        total_gasket_node_count: pairs.len(),
        lifted_area_fraction: (lifted_area / total_area.max(1e-18)).clamp(0.0, 1.0),
        min_contact_pressure_pa: if min_p.is_finite() { min_p } else { 0.0 },
        mean_contact_pressure_pa: mean_p,
        max_contact_pressure_pa: max_p,
        total_gasket_reaction_n: react,
        meets_min_pressure_criterion: mean_p >= req_p && lifted == 0,
        required_pressure_pa: req_p,
    }
}

fn summarize_mmc_pairs(
    pairs: &[(usize, Option<usize>, f64)],
    total_area: f64,
    sigmas: &[f64],
) -> OuterMmcContactSummary {
    let mut active = 0usize;
    let mut active_area = 0.0;
    let mut react = 0.0;
    let mut max_p = 0.0_f64;
    for (i, &(_, _, ai)) in pairs.iter().enumerate() {
        let p = sigmas[i];
        if p > 1.0 {
            active += 1;
            active_area += ai;
        }
        max_p = max_p.max(p);
        react += p * ai;
    }
    OuterMmcContactSummary {
        active_mmc_node_count: active,
        total_mmc_node_count: pairs.len(),
        contact_area_fraction: if total_area > 1e-18 {
            (active_area / total_area).clamp(0.0, 1.0)
        } else {
            0.0
        },
        total_mmc_reaction_n: react,
        max_mmc_pressure_pa: max_p,
    }
}

/// Emits a CalculiX deck of the same model [`solve_special_flange_assembly`] solves, plus material
/// plasticity. Pressure and external force are multiplied by the collapse load factor of `method`.
/// Elastic constants come from `config`, strength from `mat_a` (for both bodies).
pub fn export_special_assembly_calculix_deck(
    job_name: &str,
    body_a: &FlangeTet10Mesh,
    body_b_mating: Option<&FlangeTet10Mesh>,
    mat_a: &Annex3dPlasticitySpec,
    method: AsmePart5CollapseMethod,
    config: &SpecialFlangeAssemblyConfig,
) -> Result<String, SpecialAssemblyError> {
    let invalid = |e: String| SpecialAssemblyError::InvalidInput(e);
    if config.total_bolt_preload_n <= 0.0
        || config.bolt_youngs_modulus_pa <= 0.0
        || config.effective_bolt_length_m <= 0.0
    {
        return Err(invalid("Positive bolt preload, modulus and length are required.".into()));
    }
    let lambda = method.default_load_factor();
    let bodies: Vec<(&FlangeTet10Mesh, usize, usize, &str, f64)> = {
        let n_a = body_a.node_coords_f64.len() / 3;
        let t_a = body_a.tet10_conn.len() / 10;
        std::iter::once((body_a, 0, 0, "A", 1.0))
            .chain(body_b_mating.map(|b| (b, n_a, t_a, "B", -1.0)))
            .collect()
    };
    let n_a = body_a.node_coords_f64.len() / 3;
    let total_nodes: usize = bodies.iter().map(|b| b.0.node_coords_f64.len() / 3).sum();
    let total_tets: usize = bodies.iter().map(|b| b.0.tet10_conn.len() / 10).sum();
    let sec_frac = body_a.beam_to_solid_coupling.sector_fraction;

    let mut out = String::with_capacity(total_nodes * 48 + total_tets * 64 + 65536);
    let _ = writeln!(out, "** CalculiX special flange assembly: {job_name}");
    let _ = writeln!(out, "** Two-body: {} | Outer metal contact: {}", body_b_mating.is_some(), config.outer_mmc.enabled);
    let _ = writeln!(out, "** Method: {method:?}, load factor on pressure and external force = {lambda:.3}");
    let _ = writeln!(out, "** Material: {} | Citation: {}", mat_a.material_name, mat_a.source_citation);
    if body_b_mating.is_some() {
        let _ = writeln!(out, "** Body B uses the strength of body A; edit FLANGE_B_MAT if the grades differ.");
    }
    let _ = writeln!(out, "** Units: SI (m, N, Pa). Gasket unloading hysteresis is not represented.");
    for &(mesh, n_off, _, tag, _) in &bodies {
        write_mesh_nodes(&mut out, &format!("N_BODY_{tag}"), mesh, n_off);
    }
    for &(mesh, n_off, t_off, tag, _) in &bodies {
        write_mesh_c3d10(&mut out, &format!("E_BODY_{tag}"), mesh, n_off, t_off);
    }

    // Contact and bolt node pairs, paired exactly as in the kernel
    let region_nodes = |mesh: &FlangeTet10Mesh, name: &str| -> Result<Vec<(usize, f64)>, SpecialAssemblyError> {
        Ok(compute_tri6_nodal_areas(&mesh.node_coords_f64, find_reg(mesh, name, "flange")?).0)
    };
    let pairs_for = |name: &str| -> Result<Vec<(usize, Option<usize>, f64)>, SpecialAssemblyError> {
        let a = region_nodes(body_a, name)?;
        let b = body_b_mating.map(|m| region_nodes(m, name)).transpose()?;
        Ok(pair_interface_nodes(body_a, &a, body_b_mating, b.as_deref(), n_a))
    };
    let gasket_pairs = pairs_for("gasket_contact_band")?;
    let bolt_pairs = pairs_for("bolt_bearing_spots")?;
    let has_mmc = config.outer_mmc.enabled
        && body_a.named_regions.iter().any(|r| r.name == "outer_mmc_contact_face");
    let mmc_pairs = if has_mmc { pairs_for("outer_mmc_contact_face")? } else { Vec::new() };

    let mut springs = CcxSpringWriter::new(total_nodes, total_tets);
    let k_gasket =
        config.gasket_law.loading_modulus_pa / gasket_depth_m(&config.gasket_law, body_b_mating.is_some());
    for &(a, b, area) in &gasket_pairs {
        springs.add_compression_only("E_GASKET", a, b, k_gasket * area, 0.0);
    }
    for &(a, b, area) in &mmc_pairs {
        springs.add_compression_only(
            "E_OUTER_MMC", a, b,
            config.outer_mmc.contact_stiffness_pa_per_m * area,
            config.outer_mmc.initial_gap_m.max(0.0),
        );
    }
    let bolt_area: f64 = bolt_pairs.iter().map(|p| p.2).sum();
    let k_bolt = config.bolt_youngs_modulus_pa * config.bolt_count as f64 * config.single_bolt_root_area_m2
        * sec_frac / config.effective_bolt_length_m;
    let f_pre = config.total_bolt_preload_n * sec_frac;
    for &(a, b, area) in &bolt_pairs {
        let frac = area / bolt_area;
        springs.add_bolt(a, b, k_bolt * frac, f_pre * frac, None);
    }
    if body_b_mating.is_some() {
        let gasket_area: f64 = gasket_pairs.iter().map(|p| p.2).sum();
        for &(_, b, area) in &gasket_pairs {
            if let Some(b) = b {
                springs.add_grounded_linear("E_AXIAL_STABILIZER", b, 1e-6 * k_bolt * area / gasket_area);
            }
        }
    }
    springs.write_model(&mut out);
    for &(mesh, n_off, ..) in &bodies {
        let gasket = region_nodes(mesh, "gasket_contact_band")?;
        write_symmetry_constraints(&mut out, mesh, n_off, &gasket.iter().map(|g| g.0).collect::<Vec<_>>()).map_err(|e| invalid(e.to_string()))?;
    }
    springs.write_model_boundary(&mut out);

    for &(_, _, _, tag, _) in &bodies {
        let is_b = tag == "B";
        let mut mat = mat_a.clone();
        mat.youngs_modulus_pa = config.body_a_youngs_modulus_pa;
        mat.poissons_ratio = config.body_a_poissons_ratio;
        if is_b {
            mat.youngs_modulus_pa = config.body_b_youngs_modulus_pa.unwrap_or(mat.youngs_modulus_pa);
            mat.poissons_ratio = config.body_b_poissons_ratio.unwrap_or(mat.poissons_ratio);
        }
        let curve = build_asme_annex_3d_plastic_curve(&mat, method).map_err(|e| invalid(e.to_string()))?;
        let _ = writeln!(out, "*MATERIAL, NAME=FLANGE_{tag}_MAT\n*ELASTIC");
        let _ = writeln!(out, "{:.6E}, {:.4}", mat.youngs_modulus_pa, mat.poissons_ratio);
        if let Some(th) = &config.thermal {
            let alpha = if is_b { th.body_b_alpha_per_c.unwrap_or(th.body_a_alpha_per_c) } else { th.body_a_alpha_per_c };
            let _ = writeln!(out, "*EXPANSION, ZERO={:.2}\n{alpha:.6E}", th.ambient_temp_c);
        }
        let _ = writeln!(out, "*PLASTIC");
        for [sig, ep] in curve {
            let _ = writeln!(out, "{sig:.6E}, {ep:.8E}");
        }
        let _ = writeln!(out, "*SOLID SECTION, ELSET=E_BODY_{tag}, MATERIAL=FLANGE_{tag}_MAT");
    }
    if let Some(th) = &config.thermal {
        let _ = writeln!(out, "*INITIAL CONDITIONS, TYPE=TEMPERATURE");
        for &(_, _, _, tag, _) in &bodies {
            let _ = writeln!(out, "N_BODY_{tag}, {:.2}", th.ambient_temp_c);
        }
        let _ = writeln!(out, "N_GROUND, {0:.2}\nN_BOLT_AUX, {0:.2}", th.ambient_temp_c);
    }

    write_step_header(&mut out, method, true);
    if let Some(th) = &config.thermal {
        // CalculiX requires a temperature in every step of a thermo-elastic model.
        let _ = writeln!(out, "*TEMPERATURE");
        for &(_, _, _, tag, _) in &bodies {
            let _ = writeln!(out, "N_BODY_{tag}, {:.2}", th.ambient_temp_c);
        }
        let _ = writeln!(out, "N_GROUND, {0:.2}\nN_BOLT_AUX, {0:.2}", th.ambient_temp_c);
    }
    springs.write_preload_step(&mut out);
    write_step_outputs(&mut out, "N_BODY_A");

    write_step_header(&mut out, method, false);
    let bolt_growth = config.thermal.as_ref().map_or(0.0, |th| {
        config.effective_bolt_length_m * th.bolt_alpha_per_c * (th.bolt_operating_temp_c - th.ambient_temp_c)
    });
    springs.write_locked_bolts(&mut out, bolt_growth);
    if let Some(th) = &config.thermal {
        let _ = writeln!(out, "*TEMPERATURE");
        for &(_, _, _, tag, _) in &bodies {
            let t = if tag == "B" { th.body_b_operating_temp_c.unwrap_or(th.body_a_operating_temp_c) } else { th.body_a_operating_temp_c };
            let _ = writeln!(out, "N_BODY_{tag}, {t:.2}");
        }
    }
    let mut thrust = vec![0.0; total_nodes * 3];
    for &(mesh, n_off, _, _, axis) in &bodies {
        add_end_thrust_for_body(mesh, n_off, axis, config, sec_frac, &mut thrust);
    }
    write_nodal_loads(&mut out, &thrust, lambda);
    if config.internal_pressure_pa != 0.0 {
        let _ = writeln!(out, "*DLOAD");
        for &(mesh, _, t_off, ..) in &bodies {
            write_pressure_faces(&mut out, mesh, t_off, config.internal_pressure_pa * lambda);
        }
    }
    write_step_outputs(&mut out, "N_BODY_A");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, FlangeType, PipeSchedule};
    use crate::flange_viii2_416::{GasketFacingColumn, GasketSpec416};
    use crate::flange_mesh::{
        generate_flange_tet10_mesh, FlangeLoadSymmetryHint, FlangeMeshConfig, FlangeMeshDensity,
        FlangeSectorMode,
    };
    use crate::flange_special_profile::{
        build_blind_flange_spec, build_flat_face_mmc_spec, build_reverse_flange_spec, generate_special_flange_tet10_mesh,
        mirror_flange_mesh_to_mating_side,
    };

    #[test]
    fn flat_face_appendix_y_engages_outer_ring_mmc_and_thermal_expansion_shifts_bolt_load() {
        let ff_spec = build_flat_face_mmc_spec(
            "4in Flat-Face App Y MMC",
            0.1023,
            0.2002,
            0.2540,
            0.0302,
            0.00602,
            0.0219,
            0.055,
            0.1207,
            0.1492,
            8,
            0.01905,
            194.84e-6,
        )
        .unwrap();

        let mesh = generate_special_flange_tet10_mesh(
            &ff_spec,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .unwrap();

        // Austenitic 316L flange (alpha = 16.5e-6) + SA-193 B7 bolt (alpha = 12.0e-6) heated +200 C
        let cfg_hot = SpecialFlangeAssemblyConfig {
            body_a_youngs_modulus_pa: 190.0e9,
            body_a_poissons_ratio: 0.30,
            body_b_youngs_modulus_pa: None,
            body_b_poissons_ratio: None,
            bolt_youngs_modulus_pa: 195.0e9,
            bolt_count: 8,
            single_bolt_root_area_m2: 194.84e-6,
            effective_bolt_length_m: 0.0325,
            total_bolt_preload_n: 300_000.0,
            internal_pressure_pa: 2.5e6,
            external_axial_force_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            outer_mmc: OuterRingMmcSpec {
                enabled: true,
                initial_gap_m: 0.0,
                contact_stiffness_pa_per_m: 5.0e13,
            },
            thermal: Some(FlangeThermalLoadSpec {
                ambient_temp_c: 20.0,
                body_a_operating_temp_c: 220.0,
                body_a_alpha_per_c: 16.5e-6,
                body_b_operating_temp_c: None,
                body_b_alpha_per_c: None,
                bolt_operating_temp_c: 200.0,
                bolt_alpha_per_c: 12.0e-6,
            }),
            max_contact_iterations: Some(25),
        };

        let mut cfg_cold = cfg_hot.clone();
        cfg_cold.thermal = None;

        let rep_cold = solve_special_flange_assembly(&mesh, None, &cfg_cold).unwrap();
        let rep_hot = solve_special_flange_assembly(&mesh, None, &cfg_hot).unwrap();

        assert!(rep_cold.step1_bolt_seating.converged);
        assert!(rep_hot.step2_operating.converged);

        // Flat-Face Appendix Y MUST engage outer-ring metal-to-metal contact!
        assert!(
            rep_cold.step1_bolt_seating.outer_mmc.active_mmc_node_count > 0,
            "Flat-face MMC outer face should engage in Step 1"
        );
        assert!(rep_cold.step1_bolt_seating.outer_mmc.total_mmc_reaction_n > 0.0);

        let deck = export_special_assembly_calculix_deck(
            "ff_mmc",
            &mesh,
            None,
            &Annex3dPlasticitySpec {
                material_name: "SA-105".into(),
                youngs_modulus_pa: 190.0e9,
                poissons_ratio: 0.30,
                basic_allowable_sm_pa: 138.0e6,
                yield_strength_sy_pa: 214.0e6,
                ultimate_tensile_su_pa: 485.0e6,
                source_citation: "ASME II-D (2023)".into(),
            },
            AsmePart5CollapseMethod::LimitLoadPara523,
            &cfg_hot,
        )
        .unwrap();
        assert!(deck.contains("ELSET=E_OUTER_MMC_"));
        assert_eq!(deck.matches("*TEMPERATURE\n").count(), 2, "both steps need temperatures");

        // Differential thermal expansion (316L expanding faster than B7 bolt) MUST increase Step 2 bolt load!
        assert!(
            rep_hot.step2_operating.full_360_bolt_load_n
                > rep_cold.step2_operating.full_360_bolt_load_n,
            "Hot 316L/B7 bolt load ({:.1} N) must exceed isothermal load ({:.1} N)",
            rep_hot.step2_operating.full_360_bolt_load_n,
            rep_cold.step2_operating.full_360_bolt_load_n
        );
    }

    #[test]
    fn two_equal_flanges_match_one_flange_on_the_symmetry_plane() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "4", 300, PipeSchedule::Sch40Std, None,
        )
        .unwrap();
        let body_a = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec.clone(),
            gasket: None,
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .unwrap();
        let body_b = mirror_flange_mesh_to_mating_side(&body_a);
        let half_bolt_m = spec.ring_thickness_t_m + 0.004;
        let config = |bolt_length_m: f64| SpecialFlangeAssemblyConfig {
            body_a_youngs_modulus_pa: 200.0e9,
            body_a_poissons_ratio: 0.3,
            body_b_youngs_modulus_pa: None,
            body_b_poissons_ratio: None,
            bolt_youngs_modulus_pa: 200.0e9,
            bolt_count: spec.bolt_count,
            single_bolt_root_area_m2: spec.single_bolt_root_area_m2,
            effective_bolt_length_m: bolt_length_m,
            total_bolt_preload_n: 360_000.0,
            internal_pressure_pa: 4.0e6,
            external_axial_force_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            outer_mmc: OuterRingMmcSpec { enabled: false, initial_gap_m: 1.0, contact_stiffness_pa_per_m: 5.0e13 },
            thermal: None,
            max_contact_iterations: Some(25),
        };
        let pair = solve_special_flange_assembly(&body_a, Some(&body_b), &config(2.0 * half_bolt_m)).unwrap();
        let one = solve_special_flange_assembly(&body_a, None, &config(half_bolt_m)).unwrap();
        let same = |a: f64, b: f64, what: &str| assert!((a / b - 1.0).abs() < 2e-3, "{what}: pair {a}, one {b}");
        let (p, o) = (&pair.step2_operating, &one.step2_operating);
        same(p.full_360_bolt_load_n, o.full_360_bolt_load_n, "bolt load");
        same(p.body_a_max_von_mises_pa, o.body_a_max_von_mises_pa, "highest stress");
        same(p.gasket.max_contact_pressure_pa, o.gasket.max_contact_pressure_pa, "gasket pressure");
    }

    #[test]
    fn asymmetric_two_body_wn_flange_to_blind_cover_assembly_solves_and_exports_ccx() {
        let wn_spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "4",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();

        let body_a = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: wn_spec.clone(),
            gasket: Some(GasketSpec416 {
                description: "Spiral wound".into(),
                gasket_od_m: 0.1492,
                gasket_id_m: 0.1207,
                facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
                custom_b0_m: None,
                gasket_factor_m: 3.0,
                seating_stress_y_pa: 68.95e6,
                self_energizing: false,
            }),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .unwrap();

        let blind_spec = build_blind_flange_spec(
            "4in Cl 300 Blind Cover",
            wn_spec.outside_diameter_a_m,
            wn_spec.bolt_circle_c_m,
            wn_spec.ring_thickness_t_m,
            0.1207,
            0.1492,
            wn_spec.raised_face_height_m,
            wn_spec.bolt_count,
            wn_spec.bolt_nominal_dia_m,
            wn_spec.single_bolt_root_area_m2,
        )
        .unwrap();

        let blind_pos = generate_special_flange_tet10_mesh(
            &blind_spec,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .unwrap();
        let body_b = mirror_flange_mesh_to_mating_side(&blind_pos);

        let cfg = SpecialFlangeAssemblyConfig {
            body_a_youngs_modulus_pa: 195.0e9,
            body_a_poissons_ratio: 0.30,
            body_b_youngs_modulus_pa: Some(195.0e9),
            body_b_poissons_ratio: Some(0.30),
            bolt_youngs_modulus_pa: 195.0e9,
            bolt_count: wn_spec.bolt_count,
            single_bolt_root_area_m2: wn_spec.single_bolt_root_area_m2,
            effective_bolt_length_m: 2.0 * wn_spec.ring_thickness_t_m + 0.008,
            total_bolt_preload_n: 360_000.0,
            internal_pressure_pa: 3.5e6,
            external_axial_force_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            outer_mmc: OuterRingMmcSpec {
                enabled: true,
                initial_gap_m: 2.0 * wn_spec.raised_face_height_m,
                contact_stiffness_pa_per_m: 5.0e13,
            },
            thermal: None,
            max_contact_iterations: Some(25),
        };

        let report = solve_special_flange_assembly(&body_a, Some(&body_b), &cfg)
            .expect("2-body WN-to-Blind assembly should converge");
        assert!(report.is_two_body_assembly);
        assert!(report.step1_bolt_seating.converged);
        assert!(report.step2_operating.converged);
        assert!(report.step2_operating.body_b_max_von_mises_pa.unwrap() > 1.0e6);
        assert!(
            report.step2_operating.blind_center_deflection_m.unwrap()
                > report.step1_bolt_seating.blind_center_deflection_m.unwrap(),
            "Internal pressure should dish the blind cover outward"
        );

        let inp = export_special_assembly_calculix_deck(
            "wn_to_blind_4in_cl300",
            &body_a,
            Some(&body_b),
            &Annex3dPlasticitySpec {
                material_name: "SA-105".into(),
                youngs_modulus_pa: 195.0e9,
                poissons_ratio: 0.30,
                basic_allowable_sm_pa: 138.0e6,
                yield_strength_sy_pa: 214.0e6,
                ultimate_tensile_su_pa: 485.0e6,
                source_citation: "ASME II-D (2023)".into(),
            },
            AsmePart5CollapseMethod::ElasticPlasticPara524,
            &cfg,
        )
        .unwrap();
        assert!(inp.contains("*ELEMENT, TYPE=C3D10, ELSET=E_BODY_A"));
        assert!(inp.contains("*ELEMENT, TYPE=C3D10, ELSET=E_BODY_B"));
        // The deck must carry the whole load path, not just the mesh.
        for card in [
            "ELSET=E_GASKET_", "ELSET=E_BOLT_", "*EQUATION", "*CLOAD", "*DLOAD",
            "*BOUNDARY, FIXED", "MATERIAL=FLANGE_B_MAT",
        ] {
            assert!(inp.contains(card), "special-assembly deck lacks {card}");
        }
        assert!(report.advisories.iter().any(|a| a.contains("no outer contact face")));
    }

    #[test]
    fn reverse_flange_balances_pressure_on_shell_and_ring_back() {
        let spec = build_reverse_flange_spec(
            "Reverse", 0.300, 0.420, 0.560, 0.010, 0.022, 0.055, 0.050, 16, 0.02222, 270.0e-6,
        )
        .unwrap();
        let mesh = generate_special_flange_tet10_mesh(
            &spec,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .unwrap();
        let pressure = 1.0e6;
        let report = solve_special_flange_assembly(&mesh, None, &SpecialFlangeAssemblyConfig {
            body_a_youngs_modulus_pa: 190.0e9,
            body_a_poissons_ratio: 0.30,
            body_b_youngs_modulus_pa: None,
            body_b_poissons_ratio: None,
            bolt_youngs_modulus_pa: 195.0e9,
            bolt_count: 16,
            single_bolt_root_area_m2: 270.0e-6,
            effective_bolt_length_m: 0.055,
            total_bolt_preload_n: 600_000.0,
            internal_pressure_pa: pressure,
            external_axial_force_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            outer_mmc: OuterRingMmcSpec { enabled: false, ..Default::default() },
            thermal: None,
            max_contact_iterations: Some(25),
        })
        .unwrap();
        let step = &report.step2_operating;
        let sector = mesh.beam_to_solid_coupling.sector_fraction;
        let end_force = step.full_360_bolt_load_n - step.gasket.total_gasket_reaction_n / sector;
        let expected = pressure * PI * spec.gasket_band_radius_m[0].powi(2);
        assert!((end_force / expected - 1.0).abs() < 1e-3, "{end_force:.1} vs {expected:.1} N");
    }
}
