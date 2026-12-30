use std::collections::{BTreeMap, HashMap};
use std::f64::consts::PI;

use faer::linalg::solvers::Solve;
use faer::sparse::linalg::solvers::Llt;
use faer::sparse::{SparseColMat, Triplet};
use faer::{Mat, Side};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_db::{FlangeFacing, FlangeGeometrySpec, FlangeType};
use crate::flange_mesh::{
    FlangeNamedRegion, FlangeTet10Mesh, Part5SclPath, ResolvedSectorMode, SclClassification,
    WETTED_FACE_REGION,
};

mod blind_cover;
mod gasket_points;
pub(crate) use blind_cover::check_blind_cover;
use blind_cover::{add_cover_pressure, cover_result, highest, put_joint_in_the_middle};
pub(crate) use gasket_points::{cover_seat_nodes, gasket_points, GasketPoint};

/// 4-point Hammer Gauss quadrature on the reference tetrahedron (exact for quadratic Tet10 stiffness).
/// Ordering:
/// - GP 0: (a, b, b) -> L = (b, a, b, b) [nearest corner 1]
/// - GP 1: (b, a, b) -> L = (b, b, a, b) [nearest corner 2]
/// - GP 2: (b, b, a) -> L = (b, b, b, a) [nearest corner 3]
/// - GP 3: (b, b, b) -> L = (a, b, b, b) [nearest corner 0]
const TET_GAUSS_A: f64 = 0.5854101966249685; // (5 + 3*sqrt(5)) / 20
const TET_GAUSS_B: f64 = 0.1381966011250105; // (5 - sqrt(5)) / 20
const TET_GAUSS_W: f64 = 1.0 / 24.0;
const TET_GAUSS_PTS: [[f64; 3]; 4] = [
    [TET_GAUSS_A, TET_GAUSS_B, TET_GAUSS_B],
    [TET_GAUSS_B, TET_GAUSS_A, TET_GAUSS_B],
    [TET_GAUSS_B, TET_GAUSS_B, TET_GAUSS_A],
    [TET_GAUSS_B, TET_GAUSS_B, TET_GAUSS_B],
];

/// 6-point degree-4 Dunavant quadrature on the reference triangle (weights sum to 0.5).
const DUNAVANT6_A1: f64 = 0.816847572980459;
const DUNAVANT6_B1: f64 = 0.091576213509771;
const DUNAVANT6_W1: f64 = 0.5 * 0.109951743655322;
const DUNAVANT6_A2: f64 = 0.108103018168070;
const DUNAVANT6_B2: f64 = 0.445948490915965;
const DUNAVANT6_W2: f64 = 0.5 * 0.223381589678011;
const TRI_DUNAVANT6: [[f64; 3]; 6] = [
    [DUNAVANT6_A1, DUNAVANT6_B1, DUNAVANT6_W1],
    [DUNAVANT6_B1, DUNAVANT6_A1, DUNAVANT6_W1],
    [DUNAVANT6_B1, DUNAVANT6_B1, DUNAVANT6_W1],
    [DUNAVANT6_A2, DUNAVANT6_B2, DUNAVANT6_W2],
    [DUNAVANT6_B2, DUNAVANT6_A2, DUNAVANT6_W2],
    [DUNAVANT6_B2, DUNAVANT6_B2, DUNAVANT6_W2],
];

/// Gmsh Tet10 mid-edge corner pairs for slots 4..9 (`8 = edge 2-3`, `9 = edge 1-3`).
const GMSH_TET10_EDGES: [(usize, usize); 6] = [
    (0, 1), // 4
    (1, 2), // 5
    (2, 0), // 6
    (0, 3), // 7
    (2, 3), // 8 (Gmsh exact order)
    (1, 3), // 9 (Gmsh exact order)
];

/// Maximum gasket nodes and DOFs for direct `faer` sparse Cholesky + Schur-complement condensation.
pub(crate) const SCHUR_MAX_GASKET_NODES: usize = 600;
pub(crate) const SCHUR_MAX_DOFS: usize = 130_000;

/// Maximum allowable full-3D equilibrium residual before failing hard.
const HARD_EQUILIBRIUM_RESIDUAL_LIMIT: f64 = 1e-3;

#[derive(Debug, Error)]
pub enum FlangeContactError {
    #[error("Invalid contact solver input: {0}")]
    InvalidInput(String),
    #[error("Missing mandatory mesh region '{0}'")]
    MissingRegion(String),
    #[error("Solver failed to converge: {0}")]
    ConvergenceFailure(String),
}

/// Linear solver backend selected for a contact solve.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ContactSolverBackend {
    /// Exact `faer` supernodal sparse Cholesky + dense gasket Schur-complement condensation.
    DirectSchurLdlt,
    /// Projected 3x3 block-Jacobi PCG fallback for very large 360-degree models.
    ProjectedPcgFallback,
}

/// Asymmetric compression-only gasket constitutive law capturing crush loading vs. stiffer unloading,
/// optional EN 13555 stress-dependent unloading table `E_G(Q_A)`, and zero-tension lift-off.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GasketContactLaw {
    /// Uncompressed gasket thickness t_g (m) (typical spiral-wound = 4.5 mm = 0.0045 m).
    pub thickness_m: f64,
    /// Compression loading modulus E_load (Pa) used during Step 1 bolt-up and further crushing.
    pub loading_modulus_pa: f64,
    /// Base unloading modulus E_unload (Pa) (>= E_load) used during Step 2 pressure/moment unloading.
    pub unloading_modulus_pa: f64,
    /// Optional EN 13555 / ROTT stress-dependent unloading modulus table `[(Q_A_pa, E_G_pa), ...]`
    /// sorted by seating stress `Q_A_pa`. When provided, each gasket node interpolates its own
    /// unloading slope `E_G(sigma_1)` from its Step 1 peak seating stress.
    #[serde(default)]
    pub en13555_unloading_table: Option<Vec<[f64; 2]>>,
    /// Gasket maintenance factor m for operating leakage margin check (sigma_g >= m * P).
    pub gasket_factor_m: f64,
    /// Minimum design seating stress y (Pa) for Step 1 seating verification.
    pub min_seating_stress_y_pa: f64,
}

impl GasketContactLaw {
    /// Standard ASME B16.20 spiral-wound 316L/graphite gasket preset (4.5 mm thick).
    pub fn spiral_wound_graphite_default() -> Self {
        Self {
            thickness_m: 0.0045,
            loading_modulus_pa: 450.0e6,
            unloading_modulus_pa: 2_250.0e6,
            en13555_unloading_table: None,
            gasket_factor_m: 3.0,
            min_seating_stress_y_pa: 68.95e6,
        }
    }

    /// Interpolates the node-specific unloading modulus `E_G(Q_A)` (Pa), guaranteed >= `loading_modulus_pa`.
    pub fn effective_unloading_modulus_pa(&self, peak_seating_stress_pa: f64) -> f64 {
        let Some(tbl) = &self.en13555_unloading_table else {
            return self.unloading_modulus_pa.max(self.loading_modulus_pa);
        };
        if tbl.is_empty() {
            return self.unloading_modulus_pa.max(self.loading_modulus_pa);
        }
        let q = peak_seating_stress_pa.max(0.0);
        if q <= tbl[0][0] {
            return tbl[0][1].max(self.loading_modulus_pa);
        }
        let last = tbl[tbl.len() - 1];
        if q >= last[0] {
            return last[1].max(self.loading_modulus_pa);
        }
        for w in tbl.windows(2) {
            if q >= w[0][0] && q <= w[1][0] {
                let span = (w[1][0] - w[0][0]).max(1e-12);
                let frac = (q - w[0][0]) / span;
                let eg = w[0][1] + frac * (w[1][1] - w[0][1]);
                return eg.max(self.loading_modulus_pa);
            }
        }
        self.unloading_modulus_pa.max(self.loading_modulus_pa)
    }
}

/// Input specification for the 2-step browser WASM bolt-pretension & unilateral gasket contact solver.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeContactStudyConfig {
    pub geometry: FlangeGeometrySpec,
    pub flange_youngs_modulus_pa: f64,
    pub flange_poissons_ratio: f64,
    pub bolt_youngs_modulus_pa: f64,
    pub total_bolt_preload_n: f64,
    pub internal_pressure_pa: f64,
    pub external_axial_force_n: f64,
    pub external_bending_my_nm: f64,
    pub external_bending_mz_nm: f64,
    pub external_torsion_tx_nm: f64,
    /// Shear force across the pipe. All piping loads act at the middle of the gasket face.
    #[serde(default)]
    pub external_shear_x_n: f64,
    #[serde(default)]
    pub external_shear_y_n: f64,
    pub gasket_law: GasketContactLaw,
    pub max_contact_iterations: Option<usize>,
    pub pcg_tolerance: Option<f64>,
    pub max_pcg_iterations: Option<usize>,
}

/// Gasket sealing & lift-off state summary for a solved load step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GasketContactSummary {
    pub active_contact_node_count: usize,
    pub lifted_off_node_count: usize,
    pub total_gasket_node_count: usize,
    pub lifted_area_fraction: f64,
    pub min_contact_pressure_pa: f64,
    pub mean_contact_pressure_pa: f64,
    pub max_contact_pressure_pa: f64,
    pub total_gasket_reaction_n: f64,
    pub meets_min_pressure_criterion: bool,
    pub required_pressure_pa: f64,
}

/// Zienkiewicz–Zhu (ZZ) global strain-energy discretization error audit for mesh-convergence sign-off.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ZzMeshErrorAudit {
    /// Global relative strain-energy error norm `eta_ZZ = ||e||_E / sqrt(||u||_E^2 + ||e||_E^2)`.
    pub global_energy_error_ratio: f64,
    pub global_energy_error_percent: f64,
    pub max_nodal_stress_jump_ratio: f64,
    /// True when global ZZ energy error <= 5.0% (standard ASME VIII-2 Part 5 mesh adequacy target).
    pub meets_5pct_signoff_target: bool,
}

/// ASME VIII-2 Part 5 Para. 5.2.2 Stress Classification Line linearized result with full
/// cylindrical directional components `(sigma_rr, sigma_tt, sigma_zz)` for direct 1-to-1 comparison
/// against ASME VIII-2 Para. 4.16 `(S_R, S_T, S_H)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Part5SclLinearizedResult {
    pub scl_id: String,
    pub classification: SclClassification,
    pub thickness_m: f64,
    pub samples_inside_solid: usize,
    pub membrane_von_mises_pa: f64,
    pub bending_von_mises_pa: f64,
    pub membrane_plus_bending_start_pa: f64,
    pub membrane_plus_bending_end_pa: f64,
    pub peak_start_pa: f64,
    pub peak_end_pa: f64,
    /// Linearized cylindrical membrane stresses `[sigma_rr, sigma_tt, sigma_zz]` (Pa).
    pub cyl_membrane_rr_tt_zz_pa: [f64; 3],
    /// Linearized cylindrical surface bending stresses `[sigma_rr, sigma_tt, sigma_zz]` (Pa).
    pub cyl_bending_rr_tt_zz_pa: [f64; 3],
    /// Linearized membrane + bending at SCL start (inner bore) `[sigma_rr, sigma_tt, sigma_zz]` (Pa).
    pub cyl_mb_start_rr_tt_zz_pa: [f64; 3],
    /// Linearized membrane + bending at SCL end (outer surface) `[sigma_rr, sigma_tt, sigma_zz]` (Pa).
    pub cyl_mb_end_rr_tt_zz_pa: [f64; 3],
    /// Local ZZ stress-jump error ratio along this SCL (`||sigma* - sigma_h|| / ||sigma*||`).
    pub local_zz_error_ratio: f64,
}

/// Per-step solved kinematics, bolt prying, flange rotation, gasket profile, ZZ error, and stress fields.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeContactStepResult {
    pub step_name: String,
    pub solver_backend: ContactSolverBackend,
    pub contact_iterations: usize,
    pub converged: bool,
    /// Verified full-3D free-DOF equilibrium residual `||K*u + f_springs(u) - f_ext|| / ||f_ext||`.
    pub equilibrium_residual: f64,
    pub max_displacement_m: f64,
    pub flange_rotation_rad: f64,
    pub flange_rotation_deg: f64,
    pub sector_bolt_force_n: f64,
    pub full_360_bolt_load_n: f64,
    pub bolt_prying_ratio: f64,
    pub average_bolt_stress_pa: f64,
    pub gasket: GasketContactSummary,
    pub max_von_mises_pa: f64,
    pub zz_error_audit: ZzMeshErrorAudit,
    pub nodal_displacement_f32: Vec<f32>,
    pub nodal_von_mises_pa_f32: Vec<f32>,
    pub nodal_zz_error_ratio_f32: Vec<f32>,
    pub part5_scl_results: Vec<Part5SclLinearizedResult>,
    /// The blind cover, if the flange is bolted to one. `max_von_mises_pa` is then the flange alone.
    #[serde(default)]
    pub blind_cover: Option<BlindCoverStepResult>,
}

/// What a load step does to the blind cover.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BlindCoverStepResult {
    pub max_von_mises_pa: f64,
    /// How far the middle of the front face moves away from the flange, relative to the face under the gasket (m).
    pub center_deflection_m: f64,
    /// Slope of the rim outside the gasket; positive where the rim bends towards the flange.
    pub rim_rotation_deg: f64,
}

/// Complete 2-step nonlinear bolt-up + operating unilateral gasket contact report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeContactStudyReport {
    pub resolved_sector: ResolvedSectorMode,
    pub sector_fraction: f64,
    pub dof_count: usize,
    pub step1_bolt_seating: FlangeContactStepResult,
    pub step2_operating: FlangeContactStepResult,
    pub advisories: Vec<String>,
}

// ---------- Sparse CSR Matrix + Orthogonal Rotation + Dense Cholesky ----------

struct CsrMatrix {
    n: usize,
    row_ptr: Vec<usize>,
    col_idx: Vec<usize>,
    values: Vec<f64>,
    diag_blocks: Vec<[f64; 9]>,
}

impl CsrMatrix {
    fn from_coo(n: usize, entries: Vec<(usize, usize, f64)>) -> Self {
        let mut rows: Vec<BTreeMap<usize, f64>> = vec![BTreeMap::new(); n];
        for (r, c, v) in entries {
            if v.abs() > 0.0 {
                *rows[r].entry(c).or_insert(0.0) += v;
            }
        }
        let mut row_ptr = Vec::with_capacity(n + 1);
        let mut col_idx = Vec::new();
        let mut values = Vec::new();
        row_ptr.push(0);
        for row in rows {
            for (c, v) in row {
                col_idx.push(c);
                values.push(v);
            }
            row_ptr.push(col_idx.len());
        }
        let n_nodes = n / 3;
        Self {
            n,
            row_ptr,
            col_idx,
            values,
            diag_blocks: vec![[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]; n_nodes],
        }
    }

    fn matvec(&self, x: &[f64], extra_z_diag: &[f64], y: &mut [f64]) {
        for r in 0..self.n {
            let mut sum = extra_z_diag[r] * x[r];
            for idx in self.row_ptr[r]..self.row_ptr[r + 1] {
                sum += self.values[idx] * x[self.col_idx[idx]];
            }
            y[r] = sum;
        }
    }

    fn update_block_jacobi(&mut self, extra_z_diag: &[f64]) {
        let n_nodes = self.n / 3;
        for nid in 0..n_nodes {
            let mut b = [0.0; 9];
            for lr in 0..3 {
                let r = nid * 3 + lr;
                b[lr * 3 + lr] += extra_z_diag[r];
                for idx in self.row_ptr[r]..self.row_ptr[r + 1] {
                    let c = self.col_idx[idx];
                    if c >= nid * 3 && c < nid * 3 + 3 {
                        let lc = c - nid * 3;
                        b[lr * 3 + lc] += self.values[idx];
                    }
                }
            }
            self.diag_blocks[nid] = invert_3x3_safe(b);
        }
    }

    fn apply_precond(&self, r: &[f64], z: &mut [f64]) {
        let n_nodes = self.n / 3;
        for nid in 0..n_nodes {
            let inv = &self.diag_blocks[nid];
            let i = nid * 3;
            let (r0, r1, r2) = (r[i], r[i + 1], r[i + 2]);
            z[i] = inv[0] * r0 + inv[1] * r1 + inv[2] * r2;
            z[i + 1] = inv[3] * r0 + inv[4] * r1 + inv[5] * r2;
            z[i + 2] = inv[6] * r0 + inv[7] * r1 + inv[8] * r2;
        }
    }
}

fn invert_3x3_safe(m: [f64; 9]) -> [f64; 9] {
    let (a, b, c) = (m[0], m[1], m[2]);
    let (d, e, f) = (m[3], m[4], m[5]);
    let (g, h, i) = (m[6], m[7], m[8]);
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if !det.is_finite() || det.abs() < 1e-24 {
        let d0 = if a.abs() > 1e-18 { 1.0 / a } else { 1.0 };
        let d1 = if e.abs() > 1e-18 { 1.0 / e } else { 1.0 };
        let d2 = if i.abs() > 1e-18 { 1.0 / i } else { 1.0 };
        return [d0, 0.0, 0.0, 0.0, d1, 0.0, 0.0, 0.0, d2];
    }
    let inv_d = 1.0 / det;
    [
        (e * i - f * h) * inv_d,
        (c * h - b * i) * inv_d,
        (b * f - c * e) * inv_d,
        (f * g - d * i) * inv_d,
        (a * i - c * g) * inv_d,
        (c * d - a * f) * inv_d,
        (d * h - e * g) * inv_d,
        (b * g - a * h) * inv_d,
        (a * e - b * d) * inv_d,
    ]
}

/// Pure-Rust dense SPD Cholesky factorization `L * L^T = A` (row-major `m x m`).
fn dense_cholesky_factor(a: &[f64], m: usize) -> Option<Vec<f64>> {
    let mut l = vec![0.0; m * m];
    for i in 0..m {
        for j in 0..=i {
            let mut sum = a[i * m + j];
            for k in 0..j {
                sum -= l[i * m + k] * l[j * m + k];
            }
            if i == j {
                if !sum.is_finite() || sum <= 1e-24 {
                    return None;
                }
                l[i * m + j] = sum.sqrt();
            } else {
                l[i * m + j] = sum / l[j * m + j];
            }
        }
    }
    Some(l)
}

fn dense_cholesky_solve_with_factor(l: &[f64], b: &[f64], m: usize) -> Vec<f64> {
    let mut y = vec![0.0; m];
    for i in 0..m {
        let mut s = b[i];
        for k in 0..i {
            s -= l[i * m + k] * y[k];
        }
        y[i] = s / l[i * m + i];
    }
    let mut x = vec![0.0; m];
    for i in (0..m).rev() {
        let mut s = y[i];
        for k in (i + 1)..m {
            s -= l[k * m + i] * x[k];
        }
        x[i] = s / l[i * m + i];
    }
    x
}

fn dense_spd_inverse(a: &[f64], m: usize) -> Option<Vec<f64>> {
    let l = dense_cholesky_factor(a, m)?;
    let mut inv = vec![0.0; m * m];
    let mut e_col = vec![0.0; m];
    for j in 0..m {
        e_col.fill(0.0);
        e_col[j] = 1.0;
        let col = dense_cholesky_solve_with_factor(&l, &e_col, m);
        for i in 0..m {
            inv[i * m + j] = col[i];
        }
    }
    Some(inv)
}

/// Exact orthogonal XY frame rotation for oblique symmetry planes (`u_n = 0` becomes a single
/// eliminated local DOF `1` with zero penalty ill-conditioning, while `u_z` stays invariant).
pub(crate) struct SymmetryFrame {
    /// Per-node in-plane rotation `(cos_theta, sin_theta)` mapping global -> local `(t, n, z)`.
    pub(crate) node_rot_cs: Vec<[f64; 2]>,
    /// True for each eliminated local DOF (`u_local[dof] == 0`).
    pub(crate) fixed_local_dof: Vec<bool>,
    /// Planar projector used by PCG fallback and global equilibrium residual checks.
    pub(crate) plane_normals: Vec<(usize, [f64; 2])>,
    pub(crate) xy_fixed_nodes: Vec<usize>,
    /// Nodes held along the axis; only a model without another hold has one.
    z_fixed_nodes: Vec<usize>,
}

impl SymmetryFrame {
    pub(crate) fn build(
        mesh: &FlangeTet10Mesh,
        gasket_nodes: &[usize],
    ) -> Result<Self, FlangeContactError> {
        let n_nodes = mesh.node_coords_f64.len() / 3;
        let mut node_rot_cs = vec![[1.0, 0.0]; n_nodes];
        let mut fixed_local_dof = vec![false; n_nodes * 3];
        let mut plane_normals = Vec::new();
        let mut xy_fixed_nodes = Vec::new();

        if mesh.resolved_sector != ResolvedSectorMode::FullModel360 {
            let sym_s = find_region(mesh, "symmetry_plane_start")?;
            let sym_e = find_region(mesh, "symmetry_plane_end")?;
            let mut s_set = HashMap::<usize, bool>::new();
            for &n in &sym_s.node_indices {
                s_set.insert(n as usize, true);
            }
            let c = mesh.sector_angle_rad.cos();
            let s = mesh.sector_angle_rad.sin();
            let end_n = [-s, c];
            // In a 180 deg model both planes are y = 0, so no node is held along x by them.
            let parallel_planes = s.abs() < 1e-9;

            let mut e_set = HashMap::<usize, bool>::new();
            for &n in &sym_e.node_indices {
                let nu = n as usize;
                e_set.insert(nu, true);
                if s_set.contains_key(&nu) && !parallel_planes {
                    xy_fixed_nodes.push(nu);
                    fixed_local_dof[nu * 3] = true;
                    fixed_local_dof[nu * 3 + 1] = true;
                } else {
                    node_rot_cs[nu] = [c, s];
                    fixed_local_dof[nu * 3 + 1] = true; // local y' is outward normal n!
                    plane_normals.push((nu, end_n));
                }
            }
            for &n in &sym_s.node_indices {
                let nu = n as usize;
                if !e_set.contains_key(&nu) {
                    fixed_local_dof[nu * 3 + 1] = true; // start plane is y = 0
                    plane_normals.push((nu, [0.0, -1.0]));
                }
            }
            // One node holds the 180 deg model along x. No load acts that way, so it takes no force.
            if parallel_planes {
                if let Some(&nid) = gasket_nodes
                    .iter()
                    .find(|n| mesh.node_coords_f64[*n * 3 + 1].abs() < 1e-9)
                {
                    fixed_local_dof[nid * 3] = true;
                    plane_normals.push((nid, [1.0, 0.0]));
                }
            }
        } else {
            let first = gasket_nodes[0];
            let opp = gasket_nodes[gasket_nodes.len() / 2];
            xy_fixed_nodes.push(first);
            fixed_local_dof[first * 3] = true;
            fixed_local_dof[first * 3 + 1] = true;
            if opp != first {
                fixed_local_dof[opp * 3 + 1] = true;
                plane_normals.push((opp, [0.0, 1.0]));
            }
        }

        Ok(Self {
            node_rot_cs,
            fixed_local_dof,
            plane_normals,
            xy_fixed_nodes,
            z_fixed_nodes: Vec::new(),
        })
    }

    /// Stops a free joint from drifting along the axis. Its loads balance, so the node takes no force.
    fn hold_along_axis(&mut self, node: usize) {
        self.fixed_local_dof[node * 3 + 2] = true;
        self.z_fixed_nodes.push(node);
    }

    fn global_to_local(&self, v_glob: &[f64]) -> Vec<f64> {
        let n_nodes = self.node_rot_cs.len();
        let mut out = vec![0.0; n_nodes * 3];
        for i in 0..n_nodes {
            let [c, s] = self.node_rot_cs[i];
            let gx = v_glob[i * 3];
            let gy = v_glob[i * 3 + 1];
            out[i * 3] = c * gx + s * gy;
            out[i * 3 + 1] = -s * gx + c * gy;
            out[i * 3 + 2] = v_glob[i * 3 + 2];
        }
        out
    }

    fn local_to_global(&self, v_loc: &[f64]) -> Vec<f64> {
        let n_nodes = self.node_rot_cs.len();
        let mut out = vec![0.0; n_nodes * 3];
        for i in 0..n_nodes {
            let [c, s] = self.node_rot_cs[i];
            let lx = v_loc[i * 3];
            let ly = v_loc[i * 3 + 1];
            out[i * 3] = c * lx - s * ly;
            out[i * 3 + 1] = s * lx + c * ly;
            out[i * 3 + 2] = v_loc[i * 3 + 2];
        }
        out
    }

    fn project_global(&self, v: &mut [f64]) {
        for &(nid, n) in &self.plane_normals {
            let i = nid * 3;
            let dot = v[i] * n[0] + v[i + 1] * n[1];
            v[i] -= dot * n[0];
            v[i + 1] -= dot * n[1];
        }
        for &nid in &self.xy_fixed_nodes {
            let i = nid * 3;
            v[i] = 0.0;
            v[i + 1] = 0.0;
        }
        for &nid in &self.z_fixed_nodes {
            v[nid * 3 + 2] = 0.0;
        }
    }
}

/// Builds the exact rotated, constrained sparse lower-triangular matrix `K_ref = R*K*R^T + diag(extra_z) + sum(d0 * c * c^T)`
/// factorized once with `faer` sparse Cholesky for Schur-complement contact condensation.
struct SchurContactWorkspace {
    /// Direction of each gasket spring in the nodes' own axes, without held directions.
    springs: Vec<Vec<(usize, f64)>>,
    d0_ref: Vec<f64>,
    /// Factorised `K_ref`, kept to solve once more for the full displacements.
    factor: Llt<usize, f64>,
    /// Exact condensed symmetric gasket stiffness `S_gg = C_gg^-1 - D0` (row-major `m x m`).
    s_gg: Vec<f64>,
    /// External load in the nodes' own axes.
    f_ref_loc: Vec<f64>,
    /// Effective condensed gasket force `f_g_eff = C_gg^-1 * u_g_ref`.
    f_g_eff: Vec<f64>,
}

impl SchurContactWorkspace {
    fn build(
        k_csr_glob: &CsrMatrix,
        frame: &SymmetryFrame,
        fixed_extra_z: &[f64],
        points: &[GasketPoint],
        d0_ref: Vec<f64>,
        links: &[(GasketPoint, f64)],
        rhs_glob: &[f64],
    ) -> Result<Self, String> {
        let n_dofs = k_csr_glob.n;
        let m = points.len();
        let in_own_axes = |points: &mut dyn Iterator<Item = &GasketPoint>| -> Vec<Vec<(usize, f64)>> {
            points.map(|p| {
                p.terms
                    .iter()
                    .flat_map(|&(n, [x, y, z])| {
                        let [c, s] = frame.node_rot_cs[n];
                        [(n * 3, c * x + s * y), (n * 3 + 1, c * y - s * x), (n * 3 + 2, z)]
                    })
                    .filter(|&(dof, v)| v.abs() > 1e-14 && !frame.fixed_local_dof[dof])
                    .collect()
            })
            .collect()
        };
        let springs = in_own_axes(&mut points.iter());
        let bolts = in_own_axes(&mut links.iter().map(|l| &l.0));

        // Build rotated triplets R * K * R^T with eliminated fixed DOFs
        let mut trips: Vec<Triplet<usize, usize, f64>> = Vec::with_capacity(k_csr_glob.values.len() / 2 + 2 * n_dofs);
        let n_nodes = n_dofs / 3;

        // One node row at a time: gather its 3x3 blocks K_ij and apply R_i * K_ij * R_j^T.
        let mut row_blocks: BTreeMap<usize, [f64; 9]> = BTreeMap::new();
        for ni in 0..n_nodes {
            row_blocks.clear();
            for lr in 0..3 {
                for idx in k_csr_glob.row_ptr[ni * 3 + lr]..k_csr_glob.row_ptr[ni * 3 + lr + 1] {
                    let c = k_csr_glob.col_idx[idx];
                    if c / 3 <= ni {
                        // The upper triangle mirrors the lower.
                        row_blocks.entry(c / 3).or_insert([0.0; 9])[lr * 3 + c % 3] += k_csr_glob.values[idx];
                    }
                }
            }
            for (&nj, blk) in &row_blocks {
                let [ci, si] = frame.node_rot_cs[ni];
                let [cj, sj] = frame.node_rot_cs[nj];
                let ri = [ci, si, 0.0, -si, ci, 0.0, 0.0, 0.0, 1.0];
                let rj = [cj, sj, 0.0, -sj, cj, 0.0, 0.0, 0.0, 1.0];

                // tmp = R_i * blk
                let mut tmp = [0.0; 9];
                for r in 0..3 {
                    for c in 0..3 {
                        tmp[r * 3 + c] = ri[r * 3] * blk[c]
                            + ri[r * 3 + 1] * blk[3 + c]
                            + ri[r * 3 + 2] * blk[6 + c];
                    }
                }
                // rot = tmp * R_j^T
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
                    if frame.fixed_local_dof[gr] {
                        continue;
                    }
                    for lc in 0..3 {
                        let gc = nj * 3 + lc;
                        if frame.fixed_local_dof[gc] || gr < gc {
                            continue;
                        }
                        let v = rot[lr * 3 + lc];
                        if v.abs() > 1e-24 {
                            trips.push(Triplet::new(gr, gc, v));
                        }
                    }
                }
            }
        }

        for d in 0..n_dofs {
            if frame.fixed_local_dof[d] {
                trips.push(Triplet::new(d, d, 1.0));
            } else if fixed_extra_z[d].abs() > 0.0 {
                trips.push(Triplet::new(d, d, fixed_extra_z[d]));
            }
        }
        for (spring, &k) in springs.iter().zip(&d0_ref).chain(bolts.iter().zip(links.iter().map(|l| &l.1))) {
            for &(r, a) in spring {
                for &(c, b) in spring.iter().filter(|&&(c, _)| c <= r) {
                    trips.push(Triplet::new(r, c, k * a * b));
                }
            }
        }

        let k_sp = SparseColMat::<usize, f64>::try_new_from_triplets(n_dofs, n_dofs, &trips)
            .map_err(|e| format!("faer sparse K_ref build failed: {e:?}"))?;
        drop(trips);
        let llt = k_sp
            .sp_cholesky(Side::Lower)
            .map_err(|e| format!("faer sparse Cholesky failed: {e:?}"))?;

        // Solve for unit loads on the gasket nodes in batches; only the rows of those nodes are kept.
        const BATCH: usize = 128;
        let mut c_gg = vec![0.0; m * m];
        for from in (0..m).step_by(BATCH) {
            let count = BATCH.min(m - from);
            let mut unit = Mat::<f64>::zeros(n_dofs, count);
            for col in 0..count {
                for &(dof, a) in &springs[from + col] {
                    unit[(dof, col)] = a;
                }
            }
            llt.solve_in_place(&mut unit);
            for col in 0..count {
                for (row, spring) in springs.iter().enumerate() {
                    c_gg[row * m + from + col] = spring.iter().map(|&(dof, a)| a * unit[(dof, col)]).sum();
                }
            }
        }
        let mut f_ref_loc = frame.global_to_local(rhs_glob);
        for (f, &fixed) in f_ref_loc.iter_mut().zip(&frame.fixed_local_dof) {
            if fixed {
                *f = 0.0;
            }
        }
        let u_ref_loc = solve_one(&llt, &f_ref_loc);
        // Symmetrize C_gg to eliminate 1e-16 numerical asymmetry
        for i in 0..m {
            for j in (i + 1)..m {
                let avg = 0.5 * (c_gg[i * m + j] + c_gg[j * m + i]);
                c_gg[i * m + j] = avg;
                c_gg[j * m + i] = avg;
            }
        }

        let c_gg_inv = dense_spd_inverse(&c_gg, m)
            .ok_or_else(|| "Condensed gasket flexibility matrix C_gg is not SPD.".to_string())?;

        let mut s_gg = c_gg_inv.clone();
        for i in 0..m {
            s_gg[i * m + i] -= d0_ref[i];
        }

        let mut u_g_ref = vec![0.0; m];
        for i in 0..m {
            u_g_ref[i] = springs[i].iter().map(|&(dof, a)| a * u_ref_loc[dof]).sum();
        }
        let mut f_g_eff = vec![0.0; m];
        for i in 0..m {
            let mut s = 0.0;
            for j in 0..m {
                s += c_gg_inv[i * m + j] * u_g_ref[j];
            }
            f_g_eff[i] = s;
        }

        Ok(Self {
            springs,
            d0_ref,
            factor: llt,
            s_gg,
            f_ref_loc,
            f_g_eff,
        })
    }

    /// Solves the exact condensed `m x m` contact state `(S_gg + D_act) * u_g = f_g_eff + r_g`.
    fn solve_gasket_state(&self, d_act: &[f64], r_g: &[f64]) -> Option<Vec<f64>> {
        let m = self.springs.len();
        let mut a = self.s_gg.clone();
        let mut rhs = vec![0.0; m];
        for i in 0..m {
            a[i * m + i] += d_act[i];
            rhs[i] = self.f_g_eff[i] + r_g[i];
        }
        let l = dense_cholesky_factor(&a, m)?;
        Some(dense_cholesky_solve_with_factor(&l, &rhs, m))
    }

    /// The full displacements `u_loc = K_ref^-1 * (f + E_g * (r_g - (D_act - D0) * u_g))`, turned back to x, y, z.
    fn reconstruct_global_u(&self, frame: &SymmetryFrame, d_act: &[f64], r_g: &[f64], u_g: &[f64]) -> Vec<f64> {
        let mut load = self.f_ref_loc.clone();
        for (j, spring) in self.springs.iter().enumerate() {
            let force = r_g[j] - (d_act[j] - self.d0_ref[j]) * u_g[j];
            for &(dof, a) in spring {
                load[dof] += a * force;
            }
        }
        frame.local_to_global(&solve_one(&self.factor, &load))
    }
}

fn solve_one(factor: &Llt<usize, f64>, load: &[f64]) -> Vec<f64> {
    let mut x = Mat::<f64>::zeros(load.len(), 1);
    for (r, &v) in load.iter().enumerate() {
        x[(r, 0)] = v;
    }
    factor.solve_in_place(&mut x);
    (0..load.len()).map(|r| x[(r, 0)]).collect()
}

fn solve_projected_pcg(
    k_mat: &CsrMatrix,
    extra_z_diag: &[f64],
    rhs: &[f64],
    frame: &SymmetryFrame,
    x: &mut [f64],
    tol: f64,
    max_iter: usize,
) -> (usize, f64) {
    let n = k_mat.n;
    frame.project_global(x);

    let mut b_proj = rhs.to_vec();
    frame.project_global(&mut b_proj);
    let b_norm = dot(&b_proj, &b_proj).sqrt().max(1e-18);

    let mut ax = vec![0.0; n];
    k_mat.matvec(x, extra_z_diag, &mut ax);
    let mut r = vec![0.0; n];
    for i in 0..n {
        r[i] = b_proj[i] - ax[i];
    }
    frame.project_global(&mut r);

    let mut r_norm = dot(&r, &r).sqrt();
    if r_norm / b_norm <= tol {
        return (0, r_norm / b_norm);
    }

    let mut z = vec![0.0; n];
    k_mat.apply_precond(&r, &mut z);
    frame.project_global(&mut z);

    let mut p = z.clone();
    let mut rz = dot(&r, &z);
    let mut ap = vec![0.0; n];

    for iter in 1..=max_iter {
        k_mat.matvec(&p, extra_z_diag, &mut ap);
        frame.project_global(&mut ap);
        let pap = dot(&p, &ap);
        if !pap.is_finite() || pap <= 1e-24 {
            return (iter, r_norm / b_norm);
        }
        let alpha = rz / pap;
        for i in 0..n {
            x[i] += alpha * p[i];
            r[i] -= alpha * ap[i];
        }
        frame.project_global(&mut r);
        r_norm = dot(&r, &r).sqrt();
        let rel = r_norm / b_norm;
        if rel <= tol {
            return (iter, rel);
        }

        k_mat.apply_precond(&r, &mut z);
        frame.project_global(&mut z);
        let rz_new = dot(&r, &z);
        if !rz_new.is_finite() || rz.abs() < 1e-30 {
            return (iter, rel);
        }
        let beta = rz_new / rz;
        for i in 0..n {
            p[i] = z[i] + beta * p[i];
        }
        frame.project_global(&mut p);
        rz = rz_new;
    }

    (max_iter, r_norm / b_norm)
}

/// `springs`: stiffness and preload of each gasket spring, which pushes with `preload - stiffness * opening`.
fn compute_equilibrium_residual(
    k_mat: &CsrMatrix,
    extra_z_diag: &[f64],
    points: &[GasketPoint],
    springs: &[(f64, f64)],
    links: &[(GasketPoint, f64)],
    rhs: &[f64],
    frame: &SymmetryFrame,
    u: &[f64],
) -> f64 {
    let mut ku = vec![0.0; k_mat.n];
    k_mat.matvec(u, extra_z_diag, &mut ku);
    let mut res = vec![0.0; k_mat.n];
    let mut b_proj = rhs.to_vec();
    for (p, &(k, preload)) in points.iter().zip(springs) {
        p.add_force(preload, &mut b_proj);
        p.add_force(k * p.opening(u), &mut ku);
    }
    for (link, k) in links {
        link.add_force(k * link.opening(u), &mut ku);
    }
    for i in 0..k_mat.n {
        res[i] = b_proj[i] - ku[i];
    }
    frame.project_global(&mut res);
    frame.project_global(&mut b_proj);
    let b_norm = dot(&b_proj, &b_proj).sqrt().max(1e-18);
    dot(&res, &res).sqrt() / b_norm
}

#[inline]
fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

// ---------- Gmsh Tet10 Shape Functions, Stiffness & Elastic Compliance ----------

fn isotropic_d_matrix(e: f64, nu: f64) -> [[f64; 6]; 6] {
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

/// Evaluates elastic strain energy density `s^T * D^-1 * s` for Zienkiewicz–Zhu error norm.
#[inline]
fn stress_energy_norm_sq(s: [f64; 6], e: f64, nu: f64) -> f64 {
    let inv_e = 1.0 / e;
    let inv_g = 2.0 * (1.0 + nu) / e;
    let e0 = (s[0] - nu * (s[1] + s[2])) * inv_e;
    let e1 = (s[1] - nu * (s[0] + s[2])) * inv_e;
    let e2 = (s[2] - nu * (s[0] + s[1])) * inv_e;
    let g3 = s[3] * inv_g;
    let g4 = s[4] * inv_g;
    let g5 = s[5] * inv_g;
    (s[0] * e0 + s[1] * e1 + s[2] * e2 + s[3] * g3 + s[4] * g4 + s[5] * g5).max(0.0)
}

fn tet10_shape_funcs(r: f64, s: f64, t: f64) -> [f64; 10] {
    let l = [1.0 - r - s - t, r, s, t];
    let mut n = [0.0; 10];
    for i in 0..4 {
        n[i] = l[i] * (2.0 * l[i] - 1.0);
    }
    for (idx, &(a, b)) in GMSH_TET10_EDGES.iter().enumerate() {
        n[idx + 4] = 4.0 * l[a] * l[b];
    }
    n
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
        let slot = idx + 4;
        for k in 0..3 {
            dn[slot][k] = 4.0 * (DL[a][k] * l[b] + l[a] * DL[b][k]);
        }
    }
    dn
}

fn tet10_physical_grads(
    coords: &[[f64; 3]; 10],
    r: f64,
    s: f64,
    t: f64,
) -> Option<(f64, [[f64; 3]; 10])> {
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

#[inline]
fn eval_tet10_stress_at_nat(
    coords: &[[f64; 3]; 10],
    ue: &[[f64; 3]; 10],
    d_mat: &[[f64; 6]; 6],
    r: f64,
    s: f64,
    t: f64,
) -> Option<(f64, [f64; 6])> {
    let (det, grad) = tet10_physical_grads(coords, r, s, t)?;
    let mut eps = [0.0; 6];
    for i in 0..10 {
        eps[0] += grad[i][0] * ue[i][0];
        eps[1] += grad[i][1] * ue[i][1];
        eps[2] += grad[i][2] * ue[i][2];
        eps[3] += grad[i][1] * ue[i][0] + grad[i][0] * ue[i][1];
        eps[4] += grad[i][2] * ue[i][1] + grad[i][1] * ue[i][2];
        eps[5] += grad[i][2] * ue[i][0] + grad[i][0] * ue[i][2];
    }
    let mut sig = [0.0; 6];
    for row in 0..6 {
        for col in 0..6 {
            sig[row] += d_mat[row][col] * eps[col];
        }
    }
    Some((det, sig))
}

fn assemble_tet10_stiffness(
    mesh: &FlangeTet10Mesh,
    e: f64,
    nu: f64,
) -> Result<CsrMatrix, FlangeContactError> {
    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_dofs = n_nodes * 3;
    let n_tets = mesh.tet10_conn.len() / 10;
    let d_mat = isotropic_d_matrix(e, nu);
    let mut coo: Vec<(usize, usize, f64)> = Vec::with_capacity(n_tets * 450);

    for te in 0..n_tets {
        let base = te * 10;
        let mut nodes = [0usize; 10];
        let mut coords = [[0.0; 3]; 10];
        for i in 0..10 {
            let nid = mesh.tet10_conn[base + i] as usize;
            nodes[i] = nid;
            coords[i] = [
                mesh.node_coords_f64[nid * 3],
                mesh.node_coords_f64[nid * 3 + 1],
                mesh.node_coords_f64[nid * 3 + 2],
            ];
        }

        let mut ke = [[0.0; 30]; 30];
        for &[r, s, t] in &TET_GAUSS_PTS {
            let (det, grad) = tet10_physical_grads(&coords, r, s, t).ok_or_else(|| {
                FlangeContactError::InvalidInput(format!(
                    "Degenerate/inverted Tet10 element #{te} during stiffness assembly."
                ))
            })?;
            let wj = TET_GAUSS_W * det;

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
                for a in 0..3 {
                    for b in 0..3 {
                        let val = ke[i * 3 + a][j * 3 + b];
                        if val.abs() > 1e-22 {
                            let gr = nodes[i] * 3 + a;
                            let gc = nodes[j] * 3 + b;
                            coo.push((gr, gc, val));
                            if i != j {
                                coo.push((gc, gr, val));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(CsrMatrix::from_coo(n_dofs, coo))
}

// ---------- Exact 6-Point Dunavant Curved-Tri6 Surface Integration ----------

fn find_region<'a>(
    mesh: &'a FlangeTet10Mesh,
    name: &str,
) -> Result<&'a FlangeNamedRegion, FlangeContactError> {
    mesh.named_regions
        .iter()
        .find(|r| r.name == name)
        .ok_or_else(|| FlangeContactError::MissingRegion(name.to_string()))
}

#[inline]
fn eval_tri6_shape_and_derivs(r: f64, s: f64) -> ([f64; 6], [f64; 6], [f64; 6]) {
    let l0 = 1.0 - r - s;
    let l1 = r;
    let l2 = s;
    let n = [
        l0 * (2.0 * l0 - 1.0),
        l1 * (2.0 * l1 - 1.0),
        l2 * (2.0 * l2 - 1.0),
        4.0 * l0 * l1,
        4.0 * l1 * l2,
        4.0 * l2 * l0,
    ];
    let dnr = [
        -(4.0 * l0 - 1.0),
        4.0 * l1 - 1.0,
        0.0,
        4.0 * (l0 - l1),
        4.0 * l2,
        -4.0 * l2,
    ];
    let dns = [
        -(4.0 * l0 - 1.0),
        0.0,
        4.0 * l2 - 1.0,
        -4.0 * l1,
        4.0 * l1,
        4.0 * (l0 - l2),
    ];
    (n, dnr, dns)
}

/// Computes exact curved surface area of a 6-node Tri6 element via 6-point degree-4 Dunavant quadrature.
pub fn compute_curved_tri6_area(pts: &[[f64; 3]; 6]) -> f64 {
    let mut area = 0.0;
    for &[r, s, w] in &TRI_DUNAVANT6 {
        let (_, dnr, dns) = eval_tri6_shape_and_derivs(r, s);
        let mut d_r = [0.0; 3];
        let mut d_s = [0.0; 3];
        for i in 0..6 {
            for k in 0..3 {
                d_r[k] += dnr[i] * pts[i][k];
                d_s[k] += dns[i] * pts[i][k];
            }
        }
        let cr = [
            d_r[1] * d_s[2] - d_r[2] * d_s[1],
            d_r[2] * d_s[0] - d_r[0] * d_s[2],
            d_r[0] * d_s[1] - d_r[1] * d_s[0],
        ];
        area += w * (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
    }
    area
}

/// The area each node of a Tri6 surface carries: a third of the triangle at each mid-side node and
/// none at the corners. This is the mid-side quadrature rule, so an even pressure gives exactly its
/// consistent nodal forces and a foundation on the surface has a diagonal stiffness. Any share at the
/// corners would put a false stress under the surface that no mesh refinement removes.
pub(crate) fn compute_tri6_nodal_areas(
    coords: &[f64],
    region: &FlangeNamedRegion,
) -> (Vec<(usize, f64)>, f64) {
    let mut area_map: BTreeMap<usize, f64> = BTreeMap::new();
    let mut total_area = 0.0;
    let n_faces = region.tri6_indices.len() / 6;

    for fi in 0..n_faces {
        let base = fi * 6;
        let mut n = [0usize; 6];
        let mut pts = [[0.0; 3]; 6];
        for k in 0..6 {
            let id = region.tri6_indices[base + k] as usize;
            n[k] = id;
            pts[k] = [coords[id * 3], coords[id * 3 + 1], coords[id * 3 + 2]];
        }
        let area = compute_curved_tri6_area(&pts);
        total_area += area;
        for &mid in &n[3..6] {
            *area_map.entry(mid).or_insert(0.0) += area / 3.0;
        }
    }

    (area_map.into_iter().collect(), total_area)
}

/// Assembles exact consistent 6-point Dunavant curved-Tri6 internal pressure loads on `wetted_bore`.
fn add_wetted_bore_pressure_load(
    coords: &[f64],
    bore_region: &FlangeNamedRegion,
    pressure_pa: f64,
    rhs: &mut [f64],
) {
    if pressure_pa.abs() < 1e-12 {
        return;
    }
    let n_faces = bore_region.tri6_indices.len() / 6;
    for fi in 0..n_faces {
        let base = fi * 6;
        let mut n = [0usize; 6];
        let mut pts = [[0.0; 3]; 6];
        for k in 0..6 {
            let id = bore_region.tri6_indices[base + k] as usize;
            n[k] = id;
            pts[k] = [coords[id * 3], coords[id * 3 + 1], coords[id * 3 + 2]];
        }
        for &[r, s, w] in &TRI_DUNAVANT6 {
            let (sh, dnr, dns) = eval_tri6_shape_and_derivs(r, s);
            let mut x_gp = [0.0; 3];
            let mut d_r = [0.0; 3];
            let mut d_s = [0.0; 3];
            for i in 0..6 {
                for k in 0..3 {
                    x_gp[k] += sh[i] * pts[i][k];
                    d_r[k] += dnr[i] * pts[i][k];
                    d_s[k] += dns[i] * pts[i][k];
                }
            }
            let cr = [
                d_r[1] * d_s[2] - d_r[2] * d_s[1],
                d_r[2] * d_s[0] - d_r[0] * d_s[2],
                d_r[0] * d_s[1] - d_r[1] * d_s[0],
            ];
            let j_mag = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
            if j_mag < 1e-22 {
                continue;
            }
            // Internal pressure acts radially outward (+e_r) at the exact curved Gauss point
            let r_gp = x_gp[0].hypot(x_gp[1]).max(1e-12);
            let er = [x_gp[0] / r_gp, x_gp[1] / r_gp];
            let scale = w * j_mag * pressure_pa;
            for i in 0..6 {
                rhs[n[i] * 3] += sh[i] * scale * er[0];
                rhs[n[i] * 3 + 1] += sh[i] * scale * er[1];
            }
        }
    }
}

/// Adds pressure along the inward face normal of one named region (nothing if it is absent).
pub(crate) fn add_region_normal_pressure(
    mesh: &FlangeTet10Mesh,
    region_name: &str,
    node_offset: usize,
    pressure_pa: f64,
    rhs: &mut [f64],
) {
    let Some(region) = mesh.named_regions.iter().find(|r| r.name == region_name) else {
        return;
    };
    let coords = &mesh.node_coords_f64;
    for tri in region.tri6_indices.chunks_exact(6) {
        let pts: [[f64; 3]; 6] = std::array::from_fn(|k| {
            let i = tri[k] as usize * 3;
            [coords[i], coords[i + 1], coords[i + 2]]
        });
        for &[r, s, w] in &TRI_DUNAVANT6 {
            let (sh, dnr, dns) = eval_tri6_shape_and_derivs(r, s);
            let mut d_r = [0.0; 3];
            let mut d_s = [0.0; 3];
            for i in 0..6 {
                for k in 0..3 {
                    d_r[k] += dnr[i] * pts[i][k];
                    d_s[k] += dns[i] * pts[i][k];
                }
            }
            // Region triangles are wound with their normal pointing out of the metal.
            let normal_da = [
                d_r[1] * d_s[2] - d_r[2] * d_s[1],
                d_r[2] * d_s[0] - d_r[0] * d_s[2],
                d_r[0] * d_s[1] - d_r[1] * d_s[0],
            ];
            for i in 0..6 {
                let g = (tri[i] as usize + node_offset) * 3;
                for k in 0..3 {
                    rhs[g + k] -= pressure_pa * w * sh[i] * normal_da[k];
                }
            }
        }
    }
}

/// Refuses loads that the symmetry of the model would drop without a trace.
pub(crate) fn check_sector_carries_loads(
    sector: ResolvedSectorMode,
    config: &FlangeContactStudyConfig,
) -> Result<(), FlangeContactError> {
    let on = |m: f64| m.abs() > 1e-3; // N·m or N
    let in_plane = on(config.external_bending_my_nm) || on(config.external_shear_x_n);
    let others = on(config.external_bending_mz_nm) || on(config.external_torsion_tx_nm) || on(config.external_shear_y_n);
    let reason = match sector {
        ResolvedSectorMode::SingleBoltHalfSector if in_plane || others => {
            "Half a bolt pitch cannot carry a bending moment, a shear force or torsion. Use the half or full flange model."
        }
        ResolvedSectorMode::HalfModel180 if others => {
            "The half flange model carries bending and shear in its symmetry plane only. Use the full flange model."
        }
        _ => return Ok(()),
    };
    Err(FlangeContactError::InvalidInput(reason.into()))
}

pub(crate) fn add_pipe_cut_face_loads(
    coords: &[f64],
    mesh: &FlangeTet10Mesh,
    config: &FlangeContactStudyConfig,
    rhs: &mut [f64],
) -> Result<(), FlangeContactError> {
    let pipe_region = find_region(mesh, "pipe_cut_face")?;
    let (nodal_areas, total_area) = compute_tri6_nodal_areas(coords, pipe_region);
    if total_area <= 1e-14 {
        return Err(FlangeContactError::InvalidInput(
            "pipe_cut_face has zero surface area.".into(),
        ));
    }
    check_sector_carries_loads(mesh.resolved_sector, config)?;
    let sec_frac = mesh.beam_to_solid_coupling.sector_fraction;
    let b = config.geometry.bore_diameter_b_m;
    let hydrostatic_full_n = 0.25 * PI * b * b * config.internal_pressure_pa;
    let total_axial_sector_n = (hydrostatic_full_n + config.external_axial_force_n) * sec_frac;
    let sigma_axial = total_axial_sector_n / total_area;

    let ix_full = (mesh.beam_to_solid_coupling.section_ix_iy_m4 / sec_frac.max(1e-9)).max(1e-12);

    // The gasket holds the shear force and the torsion by friction. Spread over its face they balance
    // those on the pipe, so the nodes that only stop the model from drifting take no force.
    let (gasket_areas, _) = compute_tri6_nodal_areas(coords, find_region(mesh, "gasket_contact_band")?);
    let (shear_x, shear_y) = (config.external_shear_x_n, config.external_shear_y_n);
    let mean_z = |nodes: &[(usize, f64)]| {
        let (sum, area) = nodes.iter().fold((0.0, 0.0), |(s, a), &(n, ai)| (s + coords[n * 3 + 2] * ai, a + ai));
        sum / area
    };
    let arm = mean_z(&nodal_areas) - mean_z(&gasket_areas);
    // Shear at the end of the pipe bends it; this leaves the given moments at the gasket face.
    let (my, mz) = (
        config.external_bending_my_nm + shear_x * arm,
        config.external_bending_mz_nm + shear_y * arm,
    );
    for &(nid, ai) in &nodal_areas {
        let (x, y) = (coords[nid * 3], coords[nid * 3 + 1]);
        rhs[nid * 3 + 2] += (sigma_axial + (my * x + mz * y) / ix_full) * ai;
    }

    let torsion = config.external_torsion_tx_nm;
    if shear_x == 0.0 && shear_y == 0.0 && torsion == 0.0 {
        return Ok(());
    }
    for (nodes, sign) in [(&nodal_areas, 1.0), (&gasket_areas, -1.0)] {
        let (area, polar) = nodes.iter().fold((0.0, 0.0), |(a, j), &(n, ai)| {
            (a + ai, j + ai * (coords[n * 3].powi(2) + coords[n * 3 + 1].powi(2)))
        });
        // Half a flange carries half the shear; torsion only comes here with the full flange.
        let (tx, ty, twist) = (shear_x * sec_frac / area, shear_y * sec_frac / area, torsion / polar);
        for &(nid, ai) in nodes {
            rhs[nid * 3] += sign * (tx - twist * coords[nid * 3 + 1]) * ai;
            rhs[nid * 3 + 1] += sign * (ty + twist * coords[nid * 3]) * ai;
        }
    }
    Ok(())
}

// ---------- 4-Point Hammer Gauss-to-Node Stress Extrapolation & ZZ Error Audit ----------

/// Exact linear extrapolation from the 4 Hammer Gauss points (`gp_sig[0..4]`) to the 10 Gmsh
/// Tet10 nodes: exact for any linear bending stress gradient inside a quadratic Tet10 element.
pub fn extrapolate_hammer_gp_stresses_to_tet10(gp_sig: &[[f64; 6]; 4]) -> [[f64; 6]; 10] {
    // Align Gauss points with corners 0, 1, 2, 3:
    // corner 0 <- GP 3 (b,b,b), corner 1 <- GP 0 (a,b,b), corner 2 <- GP 1 (b,a,b), corner 3 <- GP 2 (b,b,a)
    let aligned = [gp_sig[3], gp_sig[0], gp_sig[1], gp_sig[2]];
    let inv_ab = 1.0 / (TET_GAUSS_A - TET_GAUSS_B);

    let mut out = [[0.0; 6]; 10];
    for c in 0..6 {
        let sum = aligned[0][c] + aligned[1][c] + aligned[2][c] + aligned[3][c];
        for i in 0..4 {
            out[i][c] = (aligned[i][c] - TET_GAUSS_B * sum) * inv_ab;
        }
        for (idx, &(a, b)) in GMSH_TET10_EDGES.iter().enumerate() {
            out[idx + 4][c] = 0.5 * (out[a][c] + out[b][c]);
        }
    }
    out
}

fn von_mises_from_voigt(s: [f64; 6]) -> f64 {
    let d01 = s[0] - s[1];
    let d12 = s[1] - s[2];
    let d20 = s[2] - s[0];
    (0.5 * (d01 * d01 + d12 * d12 + d20 * d20) + 3.0 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]))
        .max(0.0)
        .sqrt()
}

/// Rotates a 3D Cartesian Cauchy stress tensor `[sx, sy, sz, txy, tyz, tzx]` into local cylindrical
/// coordinates `[srr, stt, szz, trt, ttz, tzr]` at azimuth `theta = atan2(y, x)`.
pub fn rotate_voigt_xyz_to_cyl(s: [f64; 6], x: f64, y: f64) -> [f64; 6] {
    let r = x.hypot(y);
    let (c, sn) = if r > 1e-12 { (x / r, y / r) } else { (1.0, 0.0) };
    let c2 = c * c;
    let s2 = sn * sn;
    let cs = c * sn;

    let srr = c2 * s[0] + s2 * s[1] + 2.0 * cs * s[3];
    let stt = s2 * s[0] + c2 * s[1] - 2.0 * cs * s[3];
    let szz = s[2];
    let trt = -cs * s[0] + cs * s[1] + (c2 - s2) * s[3];
    let ttz = -sn * s[5] + c * s[4];
    let tzr = c * s[5] + sn * s[4];
    [srr, stt, szz, trt, ttz, tzr]
}

/// Recovers smoothed nodal stresses via 4-point Hammer Gauss-to-node extrapolation AND computes
/// the Zienkiewicz–Zhu (ZZ) global strain-energy error norm and per-node stress-jump indicator.
fn recover_nodal_stresses_and_zz_error(
    mesh: &FlangeTet10Mesh,
    u: &[f64],
    e: f64,
    nu: f64,
) -> (Vec<[f64; 6]>, Vec<f32>, f64, Vec<f32>, ZzMeshErrorAudit) {
    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_tets = mesh.tet10_conn.len() / 10;
    let d_mat = isotropic_d_matrix(e, nu);

    let mut nodal_sum = vec![[0.0; 6]; n_nodes];
    let mut nodal_wt = vec![0.0; n_nodes];
    let mut elem_gp_cache: Vec<([usize; 10], [[f64; 6]; 4], [f64; 4])> = Vec::with_capacity(n_tets);

    // Pass 1: Evaluate all 4 Hammer Gauss points per Tet10, extrapolate linearly to all 10 nodes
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
            ue[i] = [u[nid * 3], u[nid * 3 + 1], u[nid * 3 + 2]];
        }

        let mut gp_sig = [[0.0; 6]; 4];
        let mut gp_det = [0.0; 4];
        let mut vol_elem = 0.0;
        let mut valid = true;
        for (g_idx, &[r, s, t]) in TET_GAUSS_PTS.iter().enumerate() {
            if let Some((det, sig)) = eval_tet10_stress_at_nat(&coords, &ue, &d_mat, r, s, t) {
                gp_sig[g_idx] = sig;
                gp_det[g_idx] = det;
                vol_elem += TET_GAUSS_W * det;
            } else {
                valid = false;
                break;
            }
        }
        if !valid {
            continue;
        }
        let node_extrap = extrapolate_hammer_gp_stresses_to_tet10(&gp_sig);
        let w = vol_elem.max(1e-18);
        for i in 0..10 {
            let nid = nodes[i];
            for c in 0..6 {
                nodal_sum[nid][c] += node_extrap[i][c] * w;
            }
            nodal_wt[nid] += w;
        }
        elem_gp_cache.push((nodes, gp_sig, gp_det));
    }

    let mut nodal_sig = vec![[0.0; 6]; n_nodes];
    let mut nodal_vm = vec![0.0f32; n_nodes];
    let mut max_vm = 0.0_f64;
    for i in 0..n_nodes {
        if nodal_wt[i] > 1e-24 {
            for c in 0..6 {
                nodal_sig[i][c] = nodal_sum[i][c] / nodal_wt[i];
            }
            let vm = von_mises_from_voigt(nodal_sig[i]);
            nodal_vm[i] = vm as f32;
            if vm > max_vm {
                max_vm = vm;
            }
        }
    }

    // Pass 2: Zienkiewicz–Zhu strain-energy error norm ||sigma* - sigma_h||_E across all 4 Gauss points
    let mut err_energy_sq = 0.0_f64;
    let mut total_energy_sq = 0.0_f64;
    let mut nodal_jump_sum = vec![0.0_f64; n_nodes];
    let mut nodal_jump_wt = vec![0.0_f64; n_nodes];

    let gp_shapes: [[f64; 10]; 4] = std::array::from_fn(|g| {
        let [r, s, t] = TET_GAUSS_PTS[g];
        tet10_shape_funcs(r, s, t)
    });

    for (nodes, gp_sig, gp_det) in &elem_gp_cache {
        let mut elem_err_sq = 0.0;
        let mut elem_en_sq = 0.0;
        let mut elem_vol = 0.0;

        for g in 0..4 {
            let mut s_star = [0.0; 6];
            for i in 0..10 {
                let ni_val = gp_shapes[g][i];
                let ns = nodal_sig[nodes[i]];
                for c in 0..6 {
                    s_star[c] += ni_val * ns[c];
                }
            }
            let mut diff = [0.0; 6];
            for c in 0..6 {
                diff[c] = s_star[c] - gp_sig[g][c];
            }
            let wj = TET_GAUSS_W * gp_det[g];
            elem_vol += wj;
            elem_err_sq += wj * stress_energy_norm_sq(diff, e, nu);
            elem_en_sq += wj * stress_energy_norm_sq(gp_sig[g], e, nu);
        }

        err_energy_sq += elem_err_sq;
        total_energy_sq += elem_en_sq;

        let local_ratio = if elem_en_sq + elem_err_sq > 1e-24 {
            (elem_err_sq / (elem_en_sq + elem_err_sq)).sqrt()
        } else {
            0.0
        };
        let w = elem_vol.max(1e-18);
        for &nid in nodes {
            nodal_jump_sum[nid] += local_ratio * w;
            nodal_jump_wt[nid] += w;
        }
    }

    let mut nodal_zz_f32 = vec![0.0f32; n_nodes];
    let mut max_nodal_jump = 0.0_f64;
    for i in 0..n_nodes {
        if nodal_jump_wt[i] > 1e-24 {
            let r = (nodal_jump_sum[i] / nodal_jump_wt[i]).clamp(0.0, 1.0);
            nodal_zz_f32[i] = r as f32;
            if r > max_nodal_jump {
                max_nodal_jump = r;
            }
        }
    }

    let global_ratio = if total_energy_sq + err_energy_sq > 1e-24 {
        (err_energy_sq / (total_energy_sq + err_energy_sq)).sqrt()
    } else {
        0.0
    };
    let zz_audit = ZzMeshErrorAudit {
        global_energy_error_ratio: global_ratio,
        global_energy_error_percent: global_ratio * 100.0,
        max_nodal_stress_jump_ratio: max_nodal_jump,
        meets_5pct_signoff_target: global_ratio <= 0.05,
    };

    (nodal_sig, nodal_vm, max_vm, nodal_zz_f32, zz_audit)
}

// ---------- True Quadratic Tet10 SCL Sampling & Cylindrical (r, theta, z) Linearization ----------

/// Newton-Raphson inversion of the curved quadratic Tet10 mapping `x(r, s, t) = pt`
/// starting from the linear Tet4 barycentric estimate.
fn invert_tet10_nat_coords(
    pt: [f64; 3],
    coords: &[[f64; 3]; 10],
    init_rst: [f64; 3],
) -> [f64; 3] {
    let mut rst = init_rst;
    for _ in 0..5 {
        let sh = tet10_shape_funcs(rst[0], rst[1], rst[2]);
        let mut x_cur = [0.0; 3];
        for i in 0..10 {
            for k in 0..3 {
                x_cur[k] += sh[i] * coords[i][k];
            }
        }
        let res = [pt[0] - x_cur[0], pt[1] - x_cur[1], pt[2] - x_cur[2]];
        if res[0].abs() + res[1].abs() + res[2].abs() < 1e-10 {
            break;
        }
        let dn = tet10_dnat(rst[0], rst[1], rst[2]);
        let mut j = [0.0; 9];
        for i in 0..10 {
            for row in 0..3 {
                for col in 0..3 {
                    j[row * 3 + col] += dn[i][col] * coords[i][row];
                }
            }
        }
        let inv = invert_3x3_safe(j);
        for k in 0..3 {
            rst[k] += inv[k * 3] * res[0] + inv[k * 3 + 1] * res[1] + inv[k * 3 + 2] * res[2];
        }
    }
    rst
}

/// Evaluates ASME VIII-2 Part 5 directional cylindrical stress linearization along a `Part5SclPath`
/// using exact curved quadratic Tet10 sampling + local cylindrical rotation before integration.
fn linearize_scl_path_cylindrical(
    mesh: &FlangeTet10Mesh,
    u: &[f64],
    nodal_sig: &[[f64; 6]],
    d_mat: &[[f64; 6]; 6],
    scl: &Part5SclPath,
) -> Result<Part5SclLinearizedResult, FlangeContactError> {
    let n_samples = 21usize;
    let p_a = scl.start_xyz_m;
    let p_b = scl.end_xyz_m;
    let thickness = ((p_b[0] - p_a[0]).powi(2)
        + (p_b[1] - p_a[1]).powi(2)
        + (p_b[2] - p_a[2]).powi(2))
    .sqrt()
    .max(1e-9);

    let n_tets = mesh.tet10_conn.len() / 10;
    let coords_all = &mesh.node_coords_f64;

    let sample_cyl_stress = |pt: [f64; 3]| -> Option<([f64; 6], [f64; 6])> {
        for te in 0..n_tets {
            let base = te * 10;
            let mut nodes = [0usize; 10];
            let mut coords = [[0.0; 3]; 10];
            for i in 0..10 {
                let nid = mesh.tet10_conn[base + i] as usize;
                nodes[i] = nid;
                coords[i] = [
                    coords_all[nid * 3],
                    coords_all[nid * 3 + 1],
                    coords_all[nid * 3 + 2],
                ];
            }

            let min_x = coords[0][0].min(coords[1][0]).min(coords[2][0]).min(coords[3][0]) - 2e-3;
            let max_x = coords[0][0].max(coords[1][0]).max(coords[2][0]).max(coords[3][0]) + 2e-3;
            if pt[0] < min_x || pt[0] > max_x {
                continue;
            }
            let min_z = coords[0][2].min(coords[1][2]).min(coords[2][2]).min(coords[3][2]) - 2e-3;
            let max_z = coords[0][2].max(coords[1][2]).max(coords[2][2]).max(coords[3][2]) + 2e-3;
            if pt[2] < min_z || pt[2] > max_z {
                continue;
            }

            if let Some(bary) = barycentric_in_tet(pt, coords[0], coords[1], coords[2], coords[3]) {
                if bary.iter().all(|&w| w >= -0.05 && w <= 1.05) {
                    let rst = invert_tet10_nat_coords(pt, &coords, [bary[1], bary[2], bary[3]]);
                    let l0 = 1.0 - rst[0] - rst[1] - rst[2];
                    if [l0, rst[0], rst[1], rst[2]]
                        .iter()
                        .all(|&w| w >= -1e-2 && w <= 1.0 + 1e-2)
                    {
                        let sh = tet10_shape_funcs(rst[0], rst[1], rst[2]);
                        let mut sig_star_xyz = [0.0; 6];
                        let mut ue = [[0.0; 3]; 10];
                        for i in 0..10 {
                            ue[i] = [u[nodes[i] * 3], u[nodes[i] * 3 + 1], u[nodes[i] * 3 + 2]];
                            for c in 0..6 {
                                sig_star_xyz[c] += sh[i] * nodal_sig[nodes[i]][c];
                            }
                        }
                        let sig_raw_xyz = eval_tet10_stress_at_nat(
                            &coords, &ue, d_mat, rst[0], rst[1], rst[2],
                        )
                        .map(|(_, s)| s)
                        .unwrap_or(sig_star_xyz);

                        return Some((
                            rotate_voigt_xyz_to_cyl(sig_star_xyz, pt[0], pt[1]),
                            rotate_voigt_xyz_to_cyl(sig_raw_xyz, pt[0], pt[1]),
                        ));
                    }
                }
            }
        }
        None
    };

    let mut valid_pts: Vec<(f64, [f64; 6], [f64; 6])> = Vec::with_capacity(n_samples);
    for i in 0..n_samples {
        let xi = (i as f64) / ((n_samples - 1) as f64);
        let pt = [
            p_a[0] + xi * (p_b[0] - p_a[0]),
            p_a[1] + xi * (p_b[1] - p_a[1]),
            p_a[2] + xi * (p_b[2] - p_a[2]),
        ];
        if let Some((s_star, s_raw)) = sample_cyl_stress(pt) {
            valid_pts.push((xi * thickness, s_star, s_raw));
        }
    }

    // A line that is not in the mesh must not be reported as zero stress.
    if valid_pts.len() < 2 {
        return Err(FlangeContactError::InvalidInput(format!(
            "Stress line {} has {} of {n_samples} sample points inside the mesh.",
            scl.id,
            valid_pts.len()
        )));
    }

    let t_eff = (valid_pts.last().unwrap().0 - valid_pts.first().unwrap().0).max(1e-9);
    let x_mid = 0.5 * (valid_pts.first().unwrap().0 + valid_pts.last().unwrap().0);
    let mut mem = [0.0; 6];
    let mut mom = [0.0; 6];
    let mut jump_sq_sum = 0.0;
    let mut star_sq_sum = 0.0;

    for w in valid_pts.windows(2) {
        let (x0, s0, _) = w[0];
        let (x1, s1, _) = w[1];
        let dx = x1 - x0;
        let arm0 = x_mid - x0;
        let arm1 = x_mid - x1;
        for c in 0..6 {
            mem[c] += 0.5 * (s0[c] + s1[c]) * dx;
            mom[c] += 0.5 * (s0[c] * arm0 + s1[c] * arm1) * dx;
        }
    }
    for &(_, s_star, s_raw) in &valid_pts {
        for c in 0..6 {
            let d = s_star[c] - s_raw[c];
            jump_sq_sum += d * d;
            star_sq_sum += s_star[c] * s_star[c];
        }
    }

    let mut bend = [0.0; 6];
    let mut mb_start = [0.0; 6];
    let mut mb_end = [0.0; 6];
    let mut pk_start = [0.0; 6];
    let mut pk_end = [0.0; 6];
    let s_first = valid_pts.first().unwrap().1;
    let s_last = valid_pts.last().unwrap().1;

    for c in 0..6 {
        mem[c] /= t_eff;
        bend[c] = (6.0 / (t_eff * t_eff)) * mom[c];
        mb_start[c] = mem[c] + bend[c];
        mb_end[c] = mem[c] - bend[c];
        pk_start[c] = s_first[c] - mb_start[c];
        pk_end[c] = s_last[c] - mb_end[c];
    }

    let local_zz = if star_sq_sum > 1e-18 {
        (jump_sq_sum / star_sq_sum).sqrt().clamp(0.0, 1.0)
    } else {
        0.0
    };

    Ok(Part5SclLinearizedResult {
        scl_id: scl.id.clone(),
        classification: scl.classification,
        thickness_m: thickness,
        samples_inside_solid: valid_pts.len(),
        membrane_von_mises_pa: von_mises_from_voigt(mem),
        bending_von_mises_pa: von_mises_from_voigt(bend),
        membrane_plus_bending_start_pa: von_mises_from_voigt(mb_start),
        membrane_plus_bending_end_pa: von_mises_from_voigt(mb_end),
        peak_start_pa: von_mises_from_voigt(pk_start),
        peak_end_pa: von_mises_from_voigt(pk_end),
        cyl_membrane_rr_tt_zz_pa: [mem[0], mem[1], mem[2]],
        cyl_bending_rr_tt_zz_pa: [bend[0], bend[1], bend[2]],
        cyl_mb_start_rr_tt_zz_pa: [mb_start[0], mb_start[1], mb_start[2]],
        cyl_mb_end_rr_tt_zz_pa: [mb_end[0], mb_end[1], mb_end[2]],
        local_zz_error_ratio: local_zz,
    })
}

fn barycentric_in_tet(
    p: [f64; 3],
    a: [f64; 3],
    b: [f64; 3],
    c: [f64; 3],
    d: [f64; 3],
) -> Option<[f64; 4]> {
    let m = [
        b[0] - a[0], c[0] - a[0], d[0] - a[0],
        b[1] - a[1], c[1] - a[1], d[1] - a[1],
        b[2] - a[2], c[2] - a[2], d[2] - a[2],
    ];
    let det = m[0] * (m[4] * m[8] - m[5] * m[7])
        - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if det.abs() < 1e-22 {
        return None;
    }
    let inv = invert_3x3_safe(m);
    let rhs = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    let l1 = inv[0] * rhs[0] + inv[1] * rhs[1] + inv[2] * rhs[2];
    let l2 = inv[3] * rhs[0] + inv[4] * rhs[1] + inv[5] * rhs[2];
    let l3 = inv[6] * rhs[0] + inv[7] * rhs[1] + inv[8] * rhs[2];
    Some([1.0 - l1 - l2 - l3, l1, l2, l3])
}

/// Ring rotation: the chord of the ring back face from the hub OD to the flange OD, using the
/// circumferential mean of `u_z` at each radius. A chord does not depend on where nodes cluster.
fn compute_flange_ring_rotation_rad(
    mesh: &FlangeTet10Mesh,
    spec: &FlangeGeometrySpec,
    u: &[f64],
) -> Result<f64, FlangeContactError> {
    let z_ring_back = spec.raised_face_height_m.max(0.0) + spec.ring_thickness_t_m;
    let r_hub = spec.hub_outside_radius_m();
    let r_od = 0.5 * spec.outside_diameter_a_m;
    let back: Vec<(f64, f64)> = mesh
        .node_coords_f64
        .chunks_exact(3)
        .zip(u.chunks_exact(3))
        .filter(|(x, _)| (x[2] - z_ring_back).abs() < 2e-4)
        .map(|(x, d)| (x[0].hypot(x[1]), d[2]))
        .collect();
    // Snap the hub radius to the innermost ring-back mesh line at or outside it.
    let r_in = back
        .iter()
        .map(|p| p.0)
        .filter(|&r| r >= r_hub - 2.5e-4)
        .fold(f64::INFINITY, f64::min);
    let mean_uz = |radius: f64| {
        let at: Vec<f64> = back.iter().filter(|p| (p.0 - radius).abs() < 2.5e-4).map(|p| p.1).collect();
        (!at.is_empty()).then(|| at.iter().sum::<f64>() / at.len() as f64)
    };
    match (mean_uz(r_in), mean_uz(r_od)) {
        (Some(a), Some(b)) if r_od - r_in > 1e-3 => Ok(((b - a) / (r_od - r_in)).atan().abs()),
        _ => Err(FlangeContactError::InvalidInput(
            "Ring back face has no mesh nodes at the hub OD and flange OD; rotation cannot be measured.".into(),
        )),
    }
}

// ---------- Main 2-Step Bolt Pretension + Unilateral Gasket Contact Solver (v1.1.0) ----------

/// Runs a sign-off-grade 2-step nonlinear bolted flange contact analysis on a Module 2 `FlangeTet10Mesh`:
/// - Direct `faer` sparse Cholesky + Schur-complement exact gasket contact condensation (with PCG fallback)
/// - 6-point degree-4 Dunavant curved-Tri6 bore pressure & contact area integration
/// - 4-point Hammer Gauss-to-node stress extrapolation + Zienkiewicz–Zhu (ZZ) strain-energy error audit
/// - True quadratic Tet10 Newton-Raphson sampling + cylindrical `(S_R, S_T, S_H)` Part 5 SCL linearization.
pub fn solve_flange_2step_contact(
    mesh: &FlangeTet10Mesh,
    config: &FlangeContactStudyConfig,
) -> Result<FlangeContactStudyReport, FlangeContactError> {
    if config.flange_youngs_modulus_pa <= 0.0
        || config.bolt_youngs_modulus_pa <= 0.0
        || config.total_bolt_preload_n <= 0.0
        || config.gasket_law.thickness_m <= 0.0
        || config.gasket_law.loading_modulus_pa <= 0.0
        || config.gasket_law.unloading_modulus_pa < config.gasket_law.loading_modulus_pa
    {
        return Err(FlangeContactError::InvalidInput(
            "Positive moduli, preload, gasket thickness, and E_unload >= E_load are required.".into(),
        ));
    }
    check_sector_carries_loads(mesh.resolved_sector, config)?;
    check_blind_cover(mesh, config)?;

    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_dofs = n_nodes * 3;
    let max_contact_iter = config.max_contact_iterations.unwrap_or(25).max(3);
    let pcg_tol = config.pcg_tolerance.unwrap_or(1e-8);
    let max_pcg_iter = config.max_pcg_iterations.unwrap_or(3000);

    let bolt_reg = find_region(mesh, "bolt_bearing_spots")?;
    let bore_reg = find_region(mesh, "wetted_bore")?;

    let (points, total_gasket_area) = gasket_points(mesh, &config.geometry)?;
    let (bolt_nodes, total_bolt_area) = compute_tri6_nodal_areas(&mesh.node_coords_f64, bolt_reg);
    if points.is_empty() || total_gasket_area <= 1e-14 {
        return Err(FlangeContactError::InvalidInput(
            "gasket_contact_band has no active contact nodes.".into(),
        ));
    }
    if bolt_nodes.is_empty() || total_bolt_area <= 1e-14 {
        return Err(FlangeContactError::InvalidInput(
            "bolt_bearing_spots has no bearing nodes.".into(),
        ));
    }

    let gasket_nodes: Vec<usize> = points.iter().map(|p| p.terms[0].0).collect();
    let mut frame = SymmetryFrame::build(mesh, &gasket_nodes)?;
    let cover = mesh.blind_cover.as_ref();
    if let Some(c) = cover {
        frame.hold_along_axis(c.center_node);
    }
    let cover_seats = cover_seat_nodes(mesh, &bolt_nodes)?;
    let d_mat = isotropic_d_matrix(
        config.flange_youngs_modulus_pa,
        config.flange_poissons_ratio,
    );
    let mut k_mat = assemble_tet10_stiffness(
        mesh,
        config.flange_youngs_modulus_pa,
        config.flange_poissons_ratio,
    )?;

    let sec_frac = mesh.beam_to_solid_coupling.sector_fraction;
    let gasket_depth_m = modelled_gasket_depth_m(&config.geometry, &config.gasket_law);
    let k_load = config.gasket_law.loading_modulus_pa / gasket_depth_m;

    let l_bolt = modelled_bolt_length_m(&config.geometry, &config.gasket_law);
    let total_bolt_root_area_full =
        (config.geometry.bolt_count as f64) * config.geometry.single_bolt_root_area_m2;
    let k_bolt_sector =
        (config.bolt_youngs_modulus_pa * total_bolt_root_area_full * sec_frac) / l_bolt.max(1e-4);
    let f_pre_sector = config.total_bolt_preload_n * sec_frac;

    let try_schur = points.len() <= SCHUR_MAX_GASKET_NODES && n_dofs <= SCHUR_MAX_DOFS;
    let size_hint = if try_schur {
        String::new()
    } else {
        format!(
            " The mesh has {n_dofs} equations and {} gasket nodes. Above {SCHUR_MAX_DOFS} or {SCHUR_MAX_GASKET_NODES} \
             the solver has to iterate, which often fails. Use larger elements or a smaller model.",
            points.len()
        )
    };
    // The iterative solver knows only springs along the axis.
    let flat = points.iter().all(|p| p.terms.len() == 1);
    let too_large = || FlangeContactError::ConvergenceFailure(format!("The model of this joint is too large for the direct solver.{size_hint}"));
    let m_g = points.len();
    let d0_gasket: Vec<f64> = points.iter().map(|p| k_load * p.area_m2).collect();

    // =========================================================================
    // STEP 1: BOLT-UP SEATING (Prescribed Bolt Preload + Compression-Only Gasket)
    // =========================================================================
    let mut rhs1 = vec![0.0; n_dofs];
    let mut s1_stab_z = vec![0.0; n_dofs];
    for &(nid, ai) in &bolt_nodes {
        let frac = ai / total_bolt_area;
        rhs1[nid * 3 + 2] -= f_pre_sector * frac;
        s1_stab_z[nid * 3 + 2] += 1e-8 * k_bolt_sector * frac;
    }
    for (&(_, ai), &nid) in bolt_nodes.iter().zip(cover_seats.iter().flatten()) {
        rhs1[nid * 3 + 2] += f_pre_sector * ai / total_bolt_area;
    }

    let mut active_s1 = vec![true; m_g];
    let mut u1 = vec![0.0; n_dofs];
    let mut s1_iters = 0usize;
    let mut s1_converged = false;
    let mut s1_backend = ContactSolverBackend::ProjectedPcgFallback;

    let schur_s1 = if try_schur {
        SchurContactWorkspace::build(&k_mat, &frame, &s1_stab_z, &points, d0_gasket.clone(), &[], &rhs1).ok()
    } else {
        None
    };

    if let Some(ws1) = schur_s1 {
        s1_backend = ContactSolverBackend::DirectSchurLdlt;
        let zeros_r = vec![0.0; m_g];
        let mut d_act = d0_gasket.clone();
        let mut u_g = vec![0.0; m_g];
        for iter in 1..=max_contact_iter {
            s1_iters = iter;
            for i in 0..m_g {
                d_act[i] = if active_s1[i] { d0_gasket[i] } else { 0.0 };
            }
            u_g = ws1.solve_gasket_state(&d_act, &zeros_r).ok_or_else(|| {
                FlangeContactError::ConvergenceFailure(
                    "Step 1 condensed Schur contact system became singular (total gasket lift-off).".into(),
                )
            })?;
            let mut changed = 0usize;
            for i in 0..m_g {
                let should_be_active = (-u_g[i]) > 0.0;
                if should_be_active != active_s1[i] {
                    active_s1[i] = should_be_active;
                    changed += 1;
                }
            }
            if changed == 0 {
                s1_converged = true;
                break;
            }
        }
        u1 = ws1.reconstruct_global_u(&frame, &d_act, &zeros_r, &u_g);
    } else if !flat {
        return Err(too_large());
    } else {
        let mut extra_z = vec![0.0; n_dofs];
        for iter in 1..=max_contact_iter {
            s1_iters = iter;
            extra_z.copy_from_slice(&s1_stab_z);
            for (idx, p) in points.iter().enumerate() {
                if active_s1[idx] {
                    extra_z[p.terms[0].0 * 3 + 2] += k_load * p.area_m2;
                }
            }
            k_mat.update_block_jacobi(&extra_z);
            let _ = solve_projected_pcg(&k_mat, &extra_z, &rhs1, &frame, &mut u1, pcg_tol, max_pcg_iter);
            let mut changed = 0usize;
            for (idx, p) in points.iter().enumerate() {
                let should_be_active = p.opening(&u1) < 0.0;
                if should_be_active != active_s1[idx] {
                    active_s1[idx] = should_be_active;
                    changed += 1;
                }
            }
            if changed == 0 {
                s1_converged = true;
                break;
            }
        }
    }

    // Verify true full-3D equilibrium residual for Step 1
    let s1_springs: Vec<(f64, f64)> = (0..m_g).map(|i| (if active_s1[i] { d0_gasket[i] } else { 0.0 }, 0.0)).collect();
    let s1_eq_res = compute_equilibrium_residual(&k_mat, &s1_stab_z, &points, &s1_springs, &[], &rhs1, &frame, &u1);
    if !s1_eq_res.is_finite() || s1_eq_res > HARD_EQUILIBRIUM_RESIDUAL_LIMIT {
        return Err(FlangeContactError::ConvergenceFailure(format!(
            "Step 1 bolt-up failed hard equilibrium gate (residual = {:.3e} > {:.1e}).{size_hint}",
            s1_eq_res, HARD_EQUILIBRIUM_RESIDUAL_LIMIT
        )));
    }

    if let Some(c) = cover {
        put_joint_in_the_middle(&points, c.first_node, &mut u1);
    }

    // Record Step 1 peak gasket crush closure g_max, node-specific EN 13555 k_unload_i, and g_lift_i
    let mut g_max = vec![0.0; m_g];
    let mut g_lift = vec![0.0; m_g];
    let mut k_unload_node = vec![0.0; m_g];
    let mut sigma_s1 = vec![0.0; m_g];
    for (idx, p) in points.iter().enumerate() {
        let cl = (-p.opening(&u1)).max(0.0);
        g_max[idx] = cl;
        let sig1 = k_load * cl;
        sigma_s1[idx] = sig1;
        let e_un = config.gasket_law.effective_unloading_modulus_pa(sig1);
        let k_un = e_un / gasket_depth_m;
        k_unload_node[idx] = k_un;
        g_lift[idx] = cl * (1.0 - k_load / k_un);
    }

    let step1_gasket = summarize_gasket(
        &points,
        total_gasket_area,
        &sigma_s1,
        config.gasket_law.min_seating_stress_y_pa,
    );
    let (sig1, vm1_f32, max_vm1, zz1_f32, zz1_audit) = recover_nodal_stresses_and_zz_error(
        mesh,
        &u1,
        config.flange_youngs_modulus_pa,
        config.flange_poissons_ratio,
    );
    let rot1 = compute_flange_ring_rotation_rad(mesh, &config.geometry, &u1)?;
    let s1_scls: Vec<Part5SclLinearizedResult> = mesh
        .part5_scls
        .iter()
        .map(|scl| linearize_scl_path_cylindrical(mesh, &u1, &sig1, &d_mat, scl))
        .collect::<Result<_, _>>()?;

    let cover_1 = cover.map(|c| cover_result(mesh, c, &points, &config.geometry, &u1, &vm1_f32)).transpose()?;
    let step1_res = FlangeContactStepResult {
        step_name: "Step 1: Bolt-Up Seating".into(),
        solver_backend: s1_backend,
        contact_iterations: s1_iters,
        converged: s1_converged,
        equilibrium_residual: s1_eq_res,
        max_displacement_m: max_disp_mag(&u1),
        flange_rotation_rad: rot1,
        flange_rotation_deg: rot1.to_degrees(),
        sector_bolt_force_n: f_pre_sector,
        full_360_bolt_load_n: config.total_bolt_preload_n,
        bolt_prying_ratio: 1.0,
        average_bolt_stress_pa: config.total_bolt_preload_n / total_bolt_root_area_full,
        gasket: step1_gasket,
        max_von_mises_pa: cover.map_or(max_vm1, |c| highest(&vm1_f32[..c.first_node])),
        zz_error_audit: zz1_audit,
        nodal_displacement_f32: u1.iter().map(|&v| v as f32).collect(),
        nodal_von_mises_pa_f32: vm1_f32,
        nodal_zz_error_ratio_f32: zz1_f32,
        part5_scl_results: s1_scls,
        blind_cover: cover_1,
    };

    // =========================================================================
    // STEP 2: OPERATING (Locked Bolt Elongation + Pressure + External F_A/M_E
    //         + Asymmetric Unloading Gasket Contact & Zero-Tension Lift-Off)
    // =========================================================================
    let mut rhs2_ext = vec![0.0; n_dofs];
    add_wetted_bore_pressure_load(
        &mesh.node_coords_f64,
        bore_reg,
        config.internal_pressure_pa,
        &mut rhs2_ext,
    );
    // Without the face load the hydrostatic force between bore and gasket ID would be missing.
    add_region_normal_pressure(mesh, WETTED_FACE_REGION, 0, config.internal_pressure_pa, &mut rhs2_ext);
    add_pipe_cut_face_loads(&mesh.node_coords_f64, mesh, config, &mut rhs2_ext)?;
    if cover.is_some() {
        add_cover_pressure(mesh, config.internal_pressure_pa, &mut rhs2_ext);
    }

    let mut bolt_diag_z = vec![0.0; n_dofs];
    let mut bolt_k_nodal = Vec::with_capacity(bolt_nodes.len());
    // Bolts to a cover: springs between the two nut seats.
    let mut bolt_links = Vec::new();
    for (i, &(nid, ai)) in bolt_nodes.iter().enumerate() {
        let frac = ai / total_bolt_area;
        let ki = k_bolt_sector * frac;
        if let Some(seats) = &cover_seats {
            let link = GasketPoint { area_m2: ai, terms: vec![(nid, [0.0, 0.0, 1.0]), (seats[i], [0.0, 0.0, -1.0])] };
            link.add_force(-f_pre_sector * frac + ki * link.opening(&u1), &mut rhs2_ext);
            bolt_links.push((link, ki));
            continue;
        }
        bolt_k_nodal.push((nid, ki, f_pre_sector * frac, u1[nid * 3 + 2]));
        bolt_diag_z[nid * 3 + 2] += ki;
        rhs2_ext[nid * 3 + 2] += -f_pre_sector * frac + ki * u1[nid * 3 + 2];
    }

    // Contact regime: 0 = LiftedOff, 1 = Unloading (k_unload_node), 2 = Further Loading (k_load)
    let mut regime = vec![1u8; m_g];
    for idx in 0..m_g {
        if g_max[idx] <= 1e-12 {
            regime[idx] = 0;
        }
    }

    let mut u2 = u1.clone();
    let mut s2_iters = 0usize;
    let mut s2_converged = false;
    let mut s2_backend = ContactSolverBackend::ProjectedPcgFallback;

    let d0_s2: Vec<f64> = points.iter().zip(&k_unload_node).map(|(p, k)| k * p.area_m2).collect();
    // Stiffness and preload of a gasket spring in a regime.
    let spring_in = |regime: u8, idx: usize| match regime {
        2 => (k_load * points[idx].area_m2, 0.0),
        1 => {
            let k = k_unload_node[idx] * points[idx].area_m2;
            (k, -k * g_lift[idx])
        }
        _ => (0.0, 0.0),
    };

    let schur_s2 = if try_schur {
        SchurContactWorkspace::build(&k_mat, &frame, &bolt_diag_z, &points, d0_s2, &bolt_links, &rhs2_ext).ok()
    } else {
        None
    };

    if let Some(ws2) = schur_s2 {
        s2_backend = ContactSolverBackend::DirectSchurLdlt;
        let mut d_act = vec![0.0; m_g];
        let mut r_g = vec![0.0; m_g];
        let mut u_g = vec![0.0; m_g];

        for iter in 1..=max_contact_iter {
            s2_iters = iter;
            for idx in 0..m_g {
                (d_act[idx], r_g[idx]) = spring_in(regime[idx], idx);
            }
            u_g = ws2.solve_gasket_state(&d_act, &r_g).ok_or_else(|| {
                FlangeContactError::ConvergenceFailure(
                    "Step 2 condensed Schur contact system failed dense Cholesky.".into(),
                )
            })?;
            let mut changed = 0usize;
            for idx in 0..m_g {
                let closure = -u_g[idx];
                let next_reg = if closure >= g_max[idx] && closure > 0.0 {
                    2u8
                } else if closure > g_lift[idx] {
                    1u8
                } else {
                    0u8
                };
                if next_reg != regime[idx] {
                    regime[idx] = next_reg;
                    changed += 1;
                }
            }
            if changed == 0 {
                s2_converged = true;
                break;
            }
        }
        u2 = ws2.reconstruct_global_u(&frame, &d_act, &r_g, &u_g);
    } else if !flat {
        return Err(too_large());
    } else {
        let mut extra_z = vec![0.0; n_dofs];
        let mut rhs2 = vec![0.0; n_dofs];
        for iter in 1..=max_contact_iter {
            s2_iters = iter;
            extra_z.copy_from_slice(&bolt_diag_z);
            rhs2.copy_from_slice(&rhs2_ext);
            for (idx, p) in points.iter().enumerate() {
                let (k, preload) = spring_in(regime[idx], idx);
                extra_z[p.terms[0].0 * 3 + 2] += k;
                rhs2[p.terms[0].0 * 3 + 2] += preload;
            }
            k_mat.update_block_jacobi(&extra_z);
            let _ = solve_projected_pcg(&k_mat, &extra_z, &rhs2, &frame, &mut u2, pcg_tol, max_pcg_iter);
            let mut changed = 0usize;
            for (idx, p) in points.iter().enumerate() {
                let closure = -p.opening(&u2);
                let next_reg = if closure >= g_max[idx] && closure > 0.0 {
                    2u8
                } else if closure > g_lift[idx] {
                    1u8
                } else {
                    0u8
                };
                if next_reg != regime[idx] {
                    regime[idx] = next_reg;
                    changed += 1;
                }
            }
            if changed == 0 {
                s2_converged = true;
                break;
            }
        }
    }

    // Verify true full-3D equilibrium residual for Step 2
    let s2_springs: Vec<(f64, f64)> = (0..m_g).map(|i| spring_in(regime[i], i)).collect();
    let s2_eq_res = compute_equilibrium_residual(&k_mat, &bolt_diag_z, &points, &s2_springs, &bolt_links, &rhs2_ext, &frame, &u2);
    if !s2_eq_res.is_finite() || s2_eq_res > HARD_EQUILIBRIUM_RESIDUAL_LIMIT {
        return Err(FlangeContactError::ConvergenceFailure(format!(
            "Step 2 operating failed hard equilibrium gate (residual = {:.3e} > {:.1e}).{size_hint}",
            s2_eq_res, HARD_EQUILIBRIUM_RESIDUAL_LIMIT
        )));
    }

    if let Some(c) = cover {
        put_joint_in_the_middle(&points, c.first_node, &mut u2);
    }

    // Evaluate operating gasket stress, bolt prying load, ring rotation, ZZ error & cylindrical Part 5 SCLs
    let mut sigma_s2 = vec![0.0; m_g];
    for (idx, p) in points.iter().enumerate() {
        let cl = -p.opening(&u2);
        sigma_s2[idx] = if cl >= g_max[idx] && cl > 0.0 {
            k_load * cl
        } else if cl > g_lift[idx] {
            k_unload_node[idx] * (cl - g_lift[idx])
        } else {
            0.0
        };
    }

    let req_op_gasket_p = config.gasket_law.gasket_factor_m * config.internal_pressure_pa.max(0.0);
    let step2_gasket = summarize_gasket(&points, total_gasket_area, &sigma_s2, req_op_gasket_p);

    let mut bolt_force_s2_sector = 0.0;
    for &(nid, ki, f_pre_i, uz1) in &bolt_k_nodal {
        let du = u2[nid * 3 + 2] - uz1;
        bolt_force_s2_sector += (f_pre_i + ki * du).max(0.0);
    }
    for (link, ki) in &bolt_links {
        let stretch = link.opening(&u2) - link.opening(&u1);
        bolt_force_s2_sector += (f_pre_sector * link.area_m2 / total_bolt_area + ki * stretch).max(0.0);
    }
    let full_bolt_s2 = bolt_force_s2_sector / sec_frac.max(1e-9);
    let prying_ratio = full_bolt_s2 / config.total_bolt_preload_n.max(1e-9);

    let (sig2, vm2_f32, max_vm2, zz2_f32, zz2_audit) = recover_nodal_stresses_and_zz_error(
        mesh,
        &u2,
        config.flange_youngs_modulus_pa,
        config.flange_poissons_ratio,
    );
    let rot2 = compute_flange_ring_rotation_rad(mesh, &config.geometry, &u2)?;
    let s2_scls: Vec<Part5SclLinearizedResult> = mesh
        .part5_scls
        .iter()
        .map(|scl| linearize_scl_path_cylindrical(mesh, &u2, &sig2, &d_mat, scl))
        .collect::<Result<_, _>>()?;

    let cover_2 = cover.map(|c| cover_result(mesh, c, &points, &config.geometry, &u2, &vm2_f32)).transpose()?;
    let step2_res = FlangeContactStepResult {
        step_name: "Step 2: Operating (Locked Bolts + Unilateral Gasket)".into(),
        solver_backend: s2_backend,
        contact_iterations: s2_iters,
        converged: s2_converged,
        equilibrium_residual: s2_eq_res,
        max_displacement_m: max_disp_mag(&u2),
        flange_rotation_rad: rot2,
        flange_rotation_deg: rot2.to_degrees(),
        sector_bolt_force_n: bolt_force_s2_sector,
        full_360_bolt_load_n: full_bolt_s2,
        bolt_prying_ratio: prying_ratio,
        average_bolt_stress_pa: full_bolt_s2 / total_bolt_root_area_full,
        gasket: step2_gasket,
        max_von_mises_pa: cover.map_or(max_vm2, |c| highest(&vm2_f32[..c.first_node])),
        zz_error_audit: zz2_audit.clone(),
        nodal_displacement_f32: u2.iter().map(|&v| v as f32).collect(),
        nodal_von_mises_pa_f32: vm2_f32,
        nodal_zz_error_ratio_f32: zz2_f32,
        part5_scl_results: s2_scls,
        blind_cover: cover_2,
    };

    let mut advisories = Vec::new();
    if !zz2_audit.meets_5pct_signoff_target {
        advisories.push(format!(
            "Global Zienkiewicz–Zhu mesh discretization error ({:.1}%) exceeds 5.0% sign-off guideline; refine mesh density to Standard/Fine before final ASME Part 5 sign-off.",
            zz2_audit.global_energy_error_percent
        ));
    }
    if step2_res.gasket.lifted_area_fraction > 0.05 {
        advisories.push(format!(
            "Operating gasket separation detected across {:.1}% of contact area; leakage risk — consider higher PCC-1 bolt preload or stiffer flange.",
            step2_res.gasket.lifted_area_fraction * 100.0
        ));
    }
    let (kind, most_deg) = if config.geometry.flange_type == FlangeType::SlipOn { ("loose", 0.20) } else { ("integral", 0.30) };
    if step2_res.flange_rotation_deg > most_deg {
        advisories.push(format!(
            "Operating flange ring rotation ({:.3} deg) exceeds ASME VIII-2 {kind} rigidity guideline ({most_deg:.2} deg).",
            step2_res.flange_rotation_deg
        ));
    }
    if step2_res.bolt_prying_ratio > 1.15 {
        advisories.push(format!(
            "Significant bolt prying load amplification ({:.1}% of Step 1 preload); verify bolt root stress and run CalculiX Part 5.2.4 nonlinear collapse check.",
            step2_res.bolt_prying_ratio * 100.0
        ));
    }

    Ok(FlangeContactStudyReport {
        resolved_sector: mesh.resolved_sector,
        sector_fraction: sec_frac,
        dof_count: n_dofs,
        step1_bolt_seating: step1_res,
        step2_operating: step2_res,
        advisories,
    })
}

/// Thickness of the gasket that the model squeezes: one flange stands against the middle of the gasket, a flange
/// and a blind cover have all of it between them.
pub(crate) fn modelled_gasket_depth_m(geometry: &FlangeGeometrySpec, law: &GasketContactLaw) -> f64 {
    if geometry.blind_cover.is_some() { law.thickness_m } else { 0.5 * law.thickness_m }
}

/// Length of the bolts in the model: half of it for one flange, all of it to a blind cover.
pub(crate) fn modelled_bolt_length_m(geometry: &FlangeGeometrySpec, law: &GasketContactLaw) -> f64 {
    let half = half_bolt_length_m(geometry, law);
    match &geometry.blind_cover {
        Some(c) => 2.0 * half + c.thickness_m - geometry.ring_thickness_t_m,
        None => half,
    }
}

/// Half the length of the bolts between the nuts, on one side of the joint.
fn half_bolt_length_m(geometry: &FlangeGeometrySpec, law: &GasketContactLaw) -> f64 {
    let gap = match (geometry.facing, &geometry.rtj_groove) {
        (FlangeFacing::RingTypeJoint, Some(g)) => g.flange_gap_m,
        _ => law.thickness_m,
    };
    geometry.ring_thickness_t_m + geometry.raised_face_height_m.max(0.0) + 0.5 * gap
}

fn max_disp_mag(u: &[f64]) -> f64 {
    let mut m = 0.0_f64;
    for chunk in u.chunks_exact(3) {
        let mag = (chunk[0] * chunk[0] + chunk[1] * chunk[1] + chunk[2] * chunk[2]).sqrt();
        if mag > m {
            m = mag;
        }
    }
    m
}

fn summarize_gasket(
    points: &[GasketPoint],
    total_area: f64,
    sigmas: &[f64],
    required_p: f64,
) -> GasketContactSummary {
    let mut active = 0usize;
    let mut lifted = 0usize;
    let mut lifted_area = 0.0;
    let mut min_p = f64::INFINITY;
    let mut max_p = 0.0_f64;
    let mut react = 0.0;

    for (idx, ai) in points.iter().map(|p| p.area_m2).enumerate() {
        let p = sigmas[idx];
        if p > 1.0 {
            active += 1;
        } else {
            lifted += 1;
            lifted_area += ai;
        }
        if p < min_p {
            min_p = p;
        }
        if p > max_p {
            max_p = p;
        }
        react += p * ai;
    }
    let mean_p = react / total_area.max(1e-18);
    let min_out = if min_p.is_finite() { min_p } else { 0.0 };
    GasketContactSummary {
        active_contact_node_count: active,
        lifted_off_node_count: lifted,
        total_gasket_node_count: points.len(),
        lifted_area_fraction: (lifted_area / total_area.max(1e-18)).clamp(0.0, 1.0),
        min_contact_pressure_pa: min_out,
        mean_contact_pressure_pa: mean_p,
        max_contact_pressure_pa: max_p,
        total_gasket_reaction_n: react,
        meets_min_pressure_criterion: mean_p >= required_p && lifted == 0,
        required_pressure_pa: required_p,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::code_checks::{AsmeViii2Edition, CitedAllowableRecord};
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, PipeSchedule};
    use crate::flange_mesh::{
        generate_flange_tet10_mesh, FlangeLoadSymmetryHint, FlangeMeshConfig, FlangeMeshDensity,
        FlangeSectorMode,
    };
    use crate::flange_viii2_416::{
        evaluate_flange_viii2_part4_416, ExternalMomentMethod, FlangeDesignClass,
        FlangeDesignLoads416, FlangeViii2416Input, GasketFacingColumn, GasketSpec416,
    };

    #[test]
    fn hammer_gauss_extrapolation_reconstructs_exact_linear_bending_gradient() {
        // Pure linear bending gradient across reference tet: sigma_zz(r,s,t) = -100 + 200*r + 50*s - 30*t MPa
        let f = |r: f64, s: f64, t: f64| -100.0e6 + 200.0e6 * r + 50.0e6 * s - 30.0e6 * t;
        let mut gp_sig = [[0.0; 6]; 4];
        for (i, &[r, s, t]) in TET_GAUSS_PTS.iter().enumerate() {
            gp_sig[i][2] = f(r, s, t);
        }
        let nodal = extrapolate_hammer_gp_stresses_to_tet10(&gp_sig);
        let exact_corners = [f(0.0, 0.0, 0.0), f(1.0, 0.0, 0.0), f(0.0, 1.0, 0.0), f(0.0, 0.0, 1.0)];
        for i in 0..4 {
            assert!(
                (nodal[i][2] - exact_corners[i]).abs() < 1e-4,
                "Corner {i}: got {}, expected {}",
                nodal[i][2],
                exact_corners[i]
            );
        }
        // Mid-edge 4 = (0,1) should equal exact midpoint
        assert!((nodal[4][2] - f(0.5, 0.0, 0.0)).abs() < 1e-4);
    }

    #[test]
    fn curved_tri6_dunavant6_integrates_cylindrical_bore_area_accurately() {
        let r = 0.15;
        let dth = 30.0_f64.to_radians();
        let dz = 0.05;
        let cyl = |th: f64, z: f64| [r * th.cos(), r * th.sin(), z];
        let pts = [
            cyl(0.0, 0.0),
            cyl(dth, 0.0),
            cyl(dth, dz),
            cyl(0.5 * dth, 0.0),
            cyl(dth, 0.5 * dz),
            cyl(0.5 * dth, 0.5 * dz),
        ];
        let area = compute_curved_tri6_area(&pts);
        let exact = 0.5 * r * dth * dz;
        let rel_err = (area - exact).abs() / exact;
        assert!(rel_err < 5e-4, "Curved Tri6 Dunavant-6 area rel err = {rel_err:.3e}");
    }

    fn nps4_cl300_study(sector_mode: FlangeSectorMode, my_nm: f64) -> (FlangeTet10Mesh, FlangeContactStudyConfig) {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "4",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();
        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec.clone(),
            gasket: Some(GasketSpec416 {
                description: "Spiral-wound 316L/Graphite".into(),
                gasket_od_m: 0.1492,
                gasket_id_m: 0.1207,
                facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
                custom_b0_m: None,
                gasket_factor_m: 3.0,
                seating_stress_y_pa: 68.95e6,
                self_energizing: false,
            }),
            sector_mode,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .unwrap();
        let cfg = FlangeContactStudyConfig {
            geometry: spec,
            flange_youngs_modulus_pa: 195.0e9,
            flange_poissons_ratio: 0.30,
            bolt_youngs_modulus_pa: 195.0e9,
            total_bolt_preload_n: 360_000.0,
            internal_pressure_pa: 4.0e6,
            external_axial_force_n: 0.0,
            external_bending_my_nm: my_nm,
            external_bending_mz_nm: 0.0,
            external_torsion_tx_nm: 0.0,
            external_shear_x_n: 0.0,
            external_shear_y_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            max_contact_iterations: Some(25),
            pcg_tolerance: Some(1e-8),
            max_pcg_iterations: Some(2000),
        };
        (mesh, cfg)
    }

    /// Without a moment the half flange and the half bolt pitch are the same joint, so every stress
    /// line must read the same. A cut face held along x fails this by a factor of two and more.
    #[test]
    fn half_flange_model_matches_the_bolt_pitch_model_and_carries_bending() {
        let solve = |mode, my| {
            let (mesh, cfg) = nps4_cl300_study(mode, my);
            (solve_flange_2step_contact(&mesh, &cfg).unwrap(), mesh)
        };
        let (pitch, _) = solve(FlangeSectorMode::SingleBoltHalfSector, 0.0);
        let (half, _) = solve(FlangeSectorMode::HalfModel180, 0.0);
        for (p, h) in [
            (&pitch.step1_bolt_seating, &half.step1_bolt_seating),
            (&pitch.step2_operating, &half.step2_operating),
        ] {
            assert_eq!(p.part5_scl_results.len(), h.part5_scl_results.len());
            for (a, b) in p.part5_scl_results.iter().zip(&h.part5_scl_results) {
                for (x, y) in [
                    (a.membrane_von_mises_pa, b.membrane_von_mises_pa),
                    (a.membrane_plus_bending_start_pa, b.membrane_plus_bending_start_pa),
                    (a.membrane_plus_bending_end_pa, b.membrane_plus_bending_end_pa),
                ] {
                    // The coarse meshes differ by up to 9 % here.
                    assert!((y - x).abs() < 0.10 * x + 1.0e6, "{}: {:.1} vs {:.1} MPa", a.scl_id, x / 1e6, y / 1e6);
                }
            }
        }

        // The moment adds M r / I to the axial membrane stress where the hub meets the pipe.
        let my = 4_000.0;
        let (bent, mesh) = solve(FlangeSectorMode::HalfModel180, my);
        let axial = |r: &FlangeContactStudyReport| {
            r.step2_operating
                .part5_scl_results
                .iter()
                .find(|s| s.scl_id == "SCL_WN_HUB_SMALL_END")
                .unwrap()
                .cyl_membrane_rr_tt_zz_pa[2]
        };
        let ri = 0.5 * mesh_bore(&mesh);
        let ro = ri + nps4_cl300_study(FlangeSectorMode::SingleBoltHalfSector, 0.0).1.geometry.hub_small_g0_m;
        let beam = my * 0.5 * (ri + ro) / (0.25 * PI * (ro.powi(4) - ri.powi(4)));
        let added = axial(&bent) - axial(&half);
        assert!((added / beam - 1.0).abs() < 0.15, "added {:.1} MPa, beam {:.1} MPa", added / 1e6, beam / 1e6);
    }

    fn mesh_bore(mesh: &FlangeTet10Mesh) -> f64 {
        let n = find_region(mesh, "wetted_bore").unwrap().node_indices[0] as usize;
        2.0 * mesh.node_coords_f64[n * 3].hypot(mesh.node_coords_f64[n * 3 + 1])
    }

    /// Forces and moments about the middle of the gasket face, for the whole flange.
    fn resultant(mesh: &FlangeTet10Mesh, rhs: &[f64]) -> ([f64; 3], [f64; 3]) {
        let gasket = find_region(mesh, "gasket_contact_band").unwrap();
        let z0 = mesh.node_coords_f64[gasket.node_indices[0] as usize * 3 + 2];
        let (mut f, mut m) = ([0.0; 3], [0.0; 3]);
        for (p, q) in mesh.node_coords_f64.chunks_exact(3).zip(rhs.chunks_exact(3)) {
            let r = [p[0], p[1], p[2] - z0];
            for k in 0..3 {
                f[k] += q[k];
                m[k] += r[(k + 1) % 3] * q[(k + 2) % 3] - r[(k + 2) % 3] * q[(k + 1) % 3];
            }
        }
        (f, m)
    }

    #[test]
    fn shear_and_torsion_balance_on_the_gasket_face_and_leave_the_given_moments_there() {
        for (mode, my, mz, vy, torsion) in [
            (FlangeSectorMode::HalfModel180, 3_000.0, 0.0, 0.0, 0.0),
            (FlangeSectorMode::FullModel360, 3_000.0, -1_000.0, 7_000.0, 2_000.0),
        ] {
            let (mesh, mut cfg) = nps4_cl300_study(mode, my);
            cfg.internal_pressure_pa = 0.0;
            cfg.external_bending_mz_nm = mz;
            cfg.external_shear_x_n = 20_000.0;
            cfg.external_shear_y_n = vy;
            cfg.external_torsion_tx_nm = torsion;
            let mut rhs = vec![0.0; mesh.node_coords_f64.len()];
            add_pipe_cut_face_loads(&mesh.node_coords_f64, &mesh, &cfg, &mut rhs).unwrap();
            let (f, m) = resultant(&mesh, &rhs);
            let share = mesh.beam_to_solid_coupling.sector_fraction;
            // Nothing is left for the nodes that stop the model from drifting.
            assert!(f[0].abs() < 1e-6 && f[1].abs() < 1e-6, "{f:?}");
            if mode == FlangeSectorMode::FullModel360 {
                assert!(m[2].abs() < 1e-6, "{m:?}");
                assert!((m[0] / mz - 1.0).abs() < 0.03, "{m:?}");
            }
            // The pull on the +x side is a negative moment about y. The faceted pipe is 2 % off the round one.
            assert!((-m[1] / (my * share) - 1.0).abs() < 0.05, "{m:?}");
        }
    }

    /// Shear at the gasket face bends the pipe with the distance from it; torsion adds T r / J.
    #[test]
    fn shear_and_torsion_reach_the_pipe_as_in_a_beam() {
        let solve = |mode, vx, torsion| {
            let (mesh, mut cfg) = nps4_cl300_study(mode, 0.0);
            cfg.external_shear_x_n = vx;
            cfg.external_torsion_tx_nm = torsion;
            let report = solve_flange_2step_contact(&mesh, &cfg).unwrap();
            let line = report.step2_operating.part5_scl_results.iter()
                .find(|s| s.scl_id == "SCL_WN_HUB_SMALL_END").unwrap().clone();
            (line, cfg.geometry)
        };
        let (none, g) = solve(FlangeSectorMode::HalfModel180, 0.0, 0.0);
        let (ri, ro) = (0.5 * g.bore_diameter_b_m, 0.5 * g.bore_diameter_b_m + g.hub_small_g0_m);
        let inertia = 0.25 * PI * (ro.powi(4) - ri.powi(4));
        let middle = 0.5 * (ri + ro);

        let shear = 60_000.0;
        let (sheared, _) = solve(FlangeSectorMode::HalfModel180, shear, 0.0);
        let distance = g.raised_face_height_m + g.ring_thickness_t_m + g.hub_length_h_m;
        let beam = shear * distance * middle / inertia;
        let added = sheared.cyl_membrane_rr_tt_zz_pa[2] - none.cyl_membrane_rr_tt_zz_pa[2];
        assert!((added / beam - 1.0).abs() < 0.15, "added {:.1} MPa, beam {:.1} MPa", added / 1e6, beam / 1e6);

        let torsion = 8_000.0;
        let (plain, _) = solve(FlangeSectorMode::FullModel360, 0.0, 0.0);
        let (twisted, _) = solve(FlangeSectorMode::FullModel360, 0.0, torsion);
        let beam = torsion * middle / (2.0 * inertia);
        let tau = ((twisted.membrane_von_mises_pa.powi(2) - plain.membrane_von_mises_pa.powi(2)) / 3.0).sqrt();
        assert!((tau / beam - 1.0).abs() < 0.15, "{:.1} MPa, beam {:.1} MPa", tau / 1e6, beam / 1e6);
    }

    #[test]
    fn a_model_refuses_loads_its_symmetry_would_drop() {
        let refused = |mode, my, mz| {
            let (mesh, mut cfg) = nps4_cl300_study(mode, my);
            cfg.external_bending_mz_nm = mz;
            matches!(solve_flange_2step_contact(&mesh, &cfg), Err(FlangeContactError::InvalidInput(m)) if m.contains("flange model"))
        };
        assert!(refused(FlangeSectorMode::SingleBoltHalfSector, 500.0, 0.0));
        assert!(refused(FlangeSectorMode::HalfModel180, 500.0, 500.0));
        let (mesh, mut cfg) = nps4_cl300_study(FlangeSectorMode::HalfModel180, 0.0);
        cfg.external_shear_y_n = 500.0;
        assert!(solve_flange_2step_contact(&mesh, &cfg).is_err());
    }

    #[test]
    fn schur_complement_direct_ldlt_achieves_machine_precision_and_cylindrical_scls() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "4",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();

        let gasket = GasketSpec416 {
            description: "Spiral-wound 316L/Graphite".into(),
            gasket_od_m: 0.1492,
            gasket_id_m: 0.1207,
            facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
            custom_b0_m: None,
            gasket_factor_m: 3.0,
            seating_stress_y_pa: 68.95e6,
            self_energizing: false,
        };

        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec.clone(),
            gasket: Some(gasket.clone()),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .unwrap();

        let cfg = FlangeContactStudyConfig {
            geometry: spec.clone(),
            flange_youngs_modulus_pa: 195.0e9,
            flange_poissons_ratio: 0.30,
            bolt_youngs_modulus_pa: 195.0e9,
            total_bolt_preload_n: 360_000.0,
            internal_pressure_pa: 4.0e6,
            external_axial_force_n: 10_000.0,
            external_bending_my_nm: 0.0,
            external_bending_mz_nm: 0.0,
            external_torsion_tx_nm: 0.0,
            external_shear_x_n: 0.0,
            external_shear_y_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            max_contact_iterations: Some(25),
            pcg_tolerance: Some(1e-8),
            max_pcg_iterations: Some(2000),
        };

        let report = solve_flange_2step_contact(&mesh, &cfg).expect("Schur contact solve should succeed");
        assert_eq!(
            report.step1_bolt_seating.solver_backend,
            ContactSolverBackend::DirectSchurLdlt
        );
        assert_eq!(
            report.step2_operating.solver_backend,
            ContactSolverBackend::DirectSchurLdlt
        );
        assert!(report.step1_bolt_seating.converged);
        assert!(report.step2_operating.converged);

        // Exact Schur-complement + faer LDL^T achieves machine-grade equilibrium residual (< 1e-9)!
        assert!(
            report.step1_bolt_seating.equilibrium_residual < 1e-9,
            "Step 1 residual = {:.3e}",
            report.step1_bolt_seating.equilibrium_residual
        );
        assert!(
            report.step2_operating.equilibrium_residual < 1e-9,
            "Step 2 residual = {:.3e}",
            report.step2_operating.equilibrium_residual
        );

        // Step 1 exact axial equilibrium (< 0.5%)
        let s1_f = report.step1_bolt_seating.sector_bolt_force_n;
        let s1_g = report.step1_bolt_seating.gasket.total_gasket_reaction_n;
        assert!(((s1_g - s1_f).abs() / s1_f) < 0.005);

        // Step 2 gasket unloading & bolt prying
        assert!(
            report.step2_operating.gasket.total_gasket_reaction_n
                < report.step1_bolt_seating.gasket.total_gasket_reaction_n
        );
        assert!(report.step2_operating.bolt_prying_ratio >= 1.0);

        // ZZ error audit populated and finite
        assert!(report.step2_operating.zz_error_audit.global_energy_error_ratio > 0.0);
        assert!(report.step2_operating.zz_error_audit.global_energy_error_ratio < 0.50);

        // Cross-check Part 5 directional cylindrical hub stress S_H (sigma_zz) against ASME VIII-2 Para. 4.16
        let hub_scl = report
            .step2_operating
            .part5_scl_results
            .iter()
            .find(|s| s.scl_id == "SCL_WN_HUB_RING_JUNCTION")
            .unwrap();
        assert!(hub_scl.samples_inside_solid >= 15);
        assert!(
            hub_scl.cyl_bending_rr_tt_zz_pa[2].abs() > 1.0e6,
            "4-pt Gauss extrapolation should capture non-trivial axial hub bending stress S_H"
        );

        let rec = |mat: &str, s_pa: f64| CitedAllowableRecord {
            material_spec: Some(mat.into()),
            grade: Some("Standard".into()),
            product_form: Some("Forging/Bolting".into()),
            temperature_c: Some(200.0),
            basic_allowable_pa: Some(s_pa),
            source_citation: Some("ASME BPVC Sec. II-D (2023)".into()),
        };
        let rep_416 = evaluate_flange_viii2_part4_416(&FlangeViii2416Input {
            edition: Some(AsmeViii2Edition::Ed2023),
            design_class: FlangeDesignClass::Integral,
            geometry: spec,
            gasket,
            loads: FlangeDesignLoads416 {
                design_pressure_pa: 4.0e6,
                design_temperature_c: 200.0,
                external_axial_force_n: 10_000.0,
                external_bending_moment_nm: 0.0,
                external_moment_method: ExternalMomentMethod::Viii2Eq41616TorsionalReduction,
            },
            flange_allowable_operating: rec("SA-105", 138.0e6),
            flange_allowable_seating: rec("SA-105", 138.0e6),
            bolt_allowable_operating: rec("SA-193 B7", 172.0e6),
            bolt_allowable_seating: rec("SA-193 B7", 172.0e6),
            neck_allowable_operating: None,
            flange_modulus_operating_pa: Some(195.0e9),
            flange_modulus_seating_pa: Some(202.0e9),
            attachment_weld_qualified: true,
            pcc1_target_bolt_stress_pa: None,
            pcc1_nut_factor_k: None,
            pt_material_group: None,
        });
        let sh_416 = rep_416.operating.unwrap().hub_stress_sh_pa;
        let sh_fea_max = hub_scl.cyl_mb_start_rr_tt_zz_pa[2]
            .abs()
            .max(hub_scl.cyl_mb_end_rr_tt_zz_pa[2].abs());
        assert!(sh_416 > 1.0e6 && sh_fea_max > 1.0e6);
    }

    #[test]
    fn en13555_stress_dependent_unloading_table_interpolates_monotonically() {
        let mut law = GasketContactLaw::spiral_wound_graphite_default();
        law.en13555_unloading_table = Some(vec![
            [20.0e6, 1_500.0e6],
            [60.0e6, 3_500.0e6],
            [120.0e6, 6_000.0e6],
        ]);
        assert!((law.effective_unloading_modulus_pa(20.0e6) - 1_500.0e6).abs() < 1.0);
        assert!((law.effective_unloading_modulus_pa(40.0e6) - 2_500.0e6).abs() < 1.0);
        assert!((law.effective_unloading_modulus_pa(150.0e6) - 6_000.0e6).abs() < 1.0);
    }

    #[test]
    fn lafea_wrc_nps18_cl300_wn_rf_benchmark_pipeline() {
        use crate::flange_ccx_export::{
            export_flange_calculix_deck, Annex3dPlasticitySpec, AsmePart5CollapseMethod,
            FlangeCcxExportConfig,
        };
        use crate::flange_db::FlangeCustomOverrides;

        // Exact LAFEA-Empirical-WRC (`public/calculix/results.json` id "flange") geometry:
        // WN-RF-NPS18-CL300 Sch STD: od=710mm, tf=58.8mm (2mm RF => t=56.8mm), hubX=533mm, Y=157mm,
        // C=628.6mm, 24 bolts 1-1/4", hole=34.925mm, bore=437.94mm, hubFillet=14.2mm, gasket=474.7..527.1mm.
        let overrides = FlangeCustomOverrides {
            outside_diameter_a_m: Some(0.710),
            bore_diameter_b_m: Some(0.43794),
            bolt_circle_c_m: Some(0.6286),
            ring_thickness_t_m: Some(0.0568),
            raised_face_od_m: Some(0.5334),
            raised_face_height_m: Some(0.002),
            hub_small_g0_m: Some(0.00953),
            hub_large_g1_m: Some(0.5 * (0.533 - 0.43794)),
            hub_length_h_m: Some(0.157 - 0.0588),
            hub_fillet_radius_m: Some(0.0142),
            bolt_hole_dia_m: Some(0.034925),
            ..Default::default()
        };
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "18",
            300,
            PipeSchedule::Sch40Std,
            Some(&overrides),
        )
        .unwrap();

        let gasket = GasketSpec416 {
            description: "LAFEA Benchmark Gasket (474.7..527.1 mm)".into(),
            gasket_od_m: 0.5271,
            gasket_id_m: 0.4747,
            facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
            custom_b0_m: None,
            gasket_factor_m: 3.0,
            seating_stress_y_pa: 68.95e6,
            self_energizing: false,
        };

        // 1. Module 1: ASME VIII-2 Para. 4.16 check at P = 1.0 MPa, E = 200 GPa
        let rec = |mat: &str, s_pa: f64| CitedAllowableRecord {
            material_spec: Some(mat.into()),
            grade: Some("Standard".into()),
            product_form: Some("Forging/Bolting".into()),
            temperature_c: Some(20.0),
            basic_allowable_pa: Some(s_pa),
            source_citation: Some("ASME BPVC Sec. II-D Table 2A (Benchmark E=200 GPa)".into()),
        };
        let rep_416 = evaluate_flange_viii2_part4_416(&FlangeViii2416Input {
            edition: Some(AsmeViii2Edition::Ed2023),
            design_class: FlangeDesignClass::Integral,
            geometry: spec.clone(),
            gasket: gasket.clone(),
            loads: FlangeDesignLoads416 {
                design_pressure_pa: 1.0e6,
                design_temperature_c: 20.0,
                external_axial_force_n: 0.0,
                external_bending_moment_nm: 0.0,
                external_moment_method: ExternalMomentMethod::Viii2Eq41616TorsionalReduction,
            },
            flange_allowable_operating: rec("SA-105", 138.0e6),
            flange_allowable_seating: rec("SA-105", 138.0e6),
            bolt_allowable_operating: rec("SA-193 B7", 172.0e6),
            bolt_allowable_seating: rec("SA-193 B7", 172.0e6),
            neck_allowable_operating: None,
            flange_modulus_operating_pa: Some(200.0e9),
            flange_modulus_seating_pa: Some(200.0e9),
            attachment_weld_qualified: true,
            pcc1_target_bolt_stress_pa: None,
            pcc1_nut_factor_k: None,
            pt_material_group: None,
        });
        assert!(matches!(rep_416.overall_verdict, crate::flange_viii2_416::FlangeRuleVerdict::Pass { .. }));

        // 2. Module 2: Conformal Tet10 mesh on single-bolt half sector
        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec.clone(),
            gasket: Some(gasket),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Standard,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .unwrap();
        assert_eq!(mesh.quality_audit.inverted_tet_count, 0);
        assert_eq!(mesh.quality_audit.non_conforming_interior_face_count, 0);

        // 3. Module 3/3.5: 2-step Schur contact solve with W = 2*pi*(0.5271/2)^2 N (~436,421 N)
        let r_g_out = 0.5 * 0.5271;
        let bolt_preload_n = 2.0 * PI * r_g_out * r_g_out * 1.0e6;
        let cfg = FlangeContactStudyConfig {
            geometry: spec.clone(),
            flange_youngs_modulus_pa: 200.0e9,
            flange_poissons_ratio: 0.30,
            bolt_youngs_modulus_pa: 200.0e9,
            total_bolt_preload_n: bolt_preload_n,
            internal_pressure_pa: 1.0e6,
            external_axial_force_n: 0.0,
            external_bending_my_nm: 0.0,
            external_bending_mz_nm: 0.0,
            external_torsion_tx_nm: 0.0,
            external_shear_x_n: 0.0,
            external_shear_y_n: 0.0,
            gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            max_contact_iterations: Some(30),
            pcg_tolerance: Some(1e-8),
            max_pcg_iterations: Some(2000),
        };
        let report = solve_flange_2step_contact(&mesh, &cfg).unwrap();
        assert!(report.step1_bolt_seating.converged);
        assert!(report.step2_operating.converged);
        assert!(report.step1_bolt_seating.equilibrium_residual < 1e-9);
        assert!(report.step2_operating.equilibrium_residual < 1e-9);
        assert!(report.step1_bolt_seating.flange_rotation_deg > 0.005);
        assert!(
            report.step2_operating.flange_rotation_deg >= report.step1_bolt_seating.flange_rotation_deg,
            "Operating pressure + end-cap thrust should increase flange rotation"
        );

        // 4. Module 3 CalculiX export check
        let bundle = export_flange_calculix_deck(
            &mesh,
            &FlangeCcxExportConfig {
                job_name: "lafea_nps18_cl300".into(),
                geometry: spec,
                method: AsmePart5CollapseMethod::LimitLoadPara523,
                flange_material: Annex3dPlasticitySpec {
                    material_name: "SA-105".into(),
                    youngs_modulus_pa: 200.0e9,
                    poissons_ratio: 0.30,
                    basic_allowable_sm_pa: 138.0e6,
                    yield_strength_sy_pa: 250.0e6,
                    ultimate_tensile_su_pa: 485.0e6,
                    source_citation: "ASME II-D SA-105".into(),
                },
                bolt_youngs_modulus_pa: 200.0e9,
                bolt_poissons_ratio: 0.30,
                bolt_yield_strength_pa: 725.0e6,
                total_bolt_preload_n: bolt_preload_n,
                design_pressure_pa: 1.0e6,
                external_axial_force_n: 0.0,
                external_bending_my_nm: 0.0,
                external_bending_mz_nm: 0.0,
                external_torsion_tx_nm: 0.0,
                external_shear_x_n: 0.0,
                external_shear_y_n: 0.0,
                collapse_load_factor: None,
                gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
            },
        )
        .unwrap();
        assert!(bundle.inp_content.contains("*ELEMENT, TYPE=C3D10"));
    }

    /// Bolt load minus gasket reaction must equal the pressure end force on the gasket ID circle.
    /// This fails if any wetted face between the bore and the gasket is left unloaded.
    #[test]
    fn operating_step_balances_hydrostatic_force_inside_gasket_id() {
        for (flange_type, nps, class, gasket_id_m, gasket_od_m) in [
            (FlangeType::WeldNeck, "4", 300, 0.1207, 0.1492),
            (FlangeType::SocketWeld, "2", 600, 0.0699, 0.0857),
            (FlangeType::SlipOn, "10", 150, 0.2873, 0.3175),
        ] {
            let spec = resolve_catalog_flange(
                FlangeStandard::AsmeB165Ed2020, flange_type, nps, class, PipeSchedule::Sch40Std, None,
            )
            .unwrap();
            let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
                geometry: spec.clone(),
                gasket: Some(GasketSpec416 {
                    description: "balance check".into(),
                    gasket_od_m,
                    gasket_id_m,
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
            let pressure = 4.0e6;
            let report = solve_flange_2step_contact(&mesh, &FlangeContactStudyConfig {
                geometry: spec,
                flange_youngs_modulus_pa: 200.0e9,
                flange_poissons_ratio: 0.30,
                bolt_youngs_modulus_pa: 200.0e9,
                total_bolt_preload_n: 2.0e5,
                internal_pressure_pa: pressure,
                external_axial_force_n: 0.0,
                external_bending_my_nm: 0.0,
                external_bending_mz_nm: 0.0,
                external_torsion_tx_nm: 0.0,
                external_shear_x_n: 0.0,
                external_shear_y_n: 0.0,
                gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
                max_contact_iterations: Some(30),
                pcg_tolerance: None,
                max_pcg_iterations: None,
            })
            .unwrap();
            let gasket = find_region(&mesh, "gasket_contact_band").unwrap();
            let r_gasket_id = gasket
                .node_indices
                .iter()
                .map(|&n| mesh.node_coords_f64[n as usize * 3].hypot(mesh.node_coords_f64[n as usize * 3 + 1]))
                .fold(f64::INFINITY, f64::min);
            let step = &report.step2_operating;
            let end_force = step.full_360_bolt_load_n - step.gasket.total_gasket_reaction_n / report.sector_fraction;
            let expected = pressure * PI * r_gasket_id * r_gasket_id;
            assert!((end_force / expected - 1.0).abs() < 1e-3, "{nps} in: {end_force:.1} vs {expected:.1} N");
        }
    }

    /// The peak stress at a sharp corner has no limit as elements shrink; at a meshed fillet it has one.
    #[test]
    fn peak_stress_settles_at_a_meshed_hub_fillet_but_not_at_a_sharp_corner() {
        let peak = |hub_corner_m: f64, mesh_hub_fillet: bool| {
            let geometry = resolve_catalog_flange(
                FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "4", 300, PipeSchedule::Sch40Std, None,
            )
            .unwrap();
            let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
                geometry: geometry.clone(),
                gasket: Some(GasketSpec416 {
                    description: "fillet check".into(),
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
                local_refinement: Some(crate::flange_mesh::LocalMeshRefinement {
                    hub_corner_m,
                    gasket_edge_m: 0.0,
                    bolt_seat_m: 0.0,
                    growth_ratio: 1.6,
                    mesh_hub_fillet,
                }),
                mesh_bolt_holes: false,
            })
            .unwrap();
            let report = solve_flange_2step_contact(&mesh, &FlangeContactStudyConfig {
                geometry,
                flange_youngs_modulus_pa: 200.0e9,
                flange_poissons_ratio: 0.30,
                bolt_youngs_modulus_pa: 200.0e9,
                total_bolt_preload_n: 5.6e5,
                internal_pressure_pa: 4.0e6,
                external_axial_force_n: 0.0,
                external_bending_my_nm: 0.0,
                external_bending_mz_nm: 0.0,
                external_torsion_tx_nm: 0.0,
                external_shear_x_n: 0.0,
                external_shear_y_n: 0.0,
                gasket_law: GasketContactLaw::spiral_wound_graphite_default(),
                max_contact_iterations: Some(30),
                pcg_tolerance: None,
                max_pcg_iterations: None,
            })
            .unwrap();
            let line = report.step2_operating.part5_scl_results.iter().find(|s| s.scl_id == "SCL_RING_AT_HUB_OD").unwrap();
            line.peak_start_pa.max(line.peak_end_pa)
        };
        let change = |fillet: bool| peak(0.0008, fillet) / peak(0.0016, fillet) - 1.0;
        let (at_fillet, at_corner) = (change(true), change(false));
        assert!(at_fillet.abs() < 0.10, "fillet: {at_fillet:.3}");
        assert!(at_corner > 0.20, "sharp corner: {at_corner:.3}");
    }

    #[test]
    fn stress_line_outside_the_mesh_is_an_error() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "4", 300, PipeSchedule::Sch40Std, None,
        )
        .unwrap();
        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec,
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
        let n = mesh.node_coords_f64.len() / 3;
        let mut scl = mesh.part5_scls[0].clone();
        scl.start_xyz_m[0] += 1.0;
        scl.end_xyz_m[0] += 1.0;
        let result = linearize_scl_path_cylindrical(
            &mesh, &vec![0.0; n * 3], &vec![[0.0; 6]; n], &isotropic_d_matrix(2.0e11, 0.3), &scl,
        );
        assert!(result.is_err());
    }
}
