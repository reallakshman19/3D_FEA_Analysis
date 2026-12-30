use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::f64::consts::PI;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_db::{
    validate_flange_geometry, FlangeGeometrySpec, FlangeType, SOCKET_WELD_MANDATORY_GAP_M,
    SOCKET_WELD_MIN_FILLET_FLOOR_M,
};
use crate::flange_contact::{SCHUR_MAX_DOFS, SCHUR_MAX_GASKET_NODES};
use crate::flange_viii2_416::GasketSpec416;

/// Default browser 32-bit WASM linear-memory soft ceiling (1.2 GiB).
pub const DEFAULT_WASM_MEMORY_BUDGET_BYTES: u64 = 1_288_490_189;

/// Minimum through-thickness quadratic Tet10 layers enforced in pipe/hub wall & flange ring.
pub const MIN_THROUGH_WALL_LAYERS: usize = 2;

mod blind_cover;
mod ring_joint;
mod slip_on;
pub use blind_cover::BlindCoverBody;
use blind_cover::RingLines;
pub(crate) use blind_cover::{COVER_BOLT_REGION, COVER_GASKET_REGION, COVER_WETTED_REGION};
use slip_on::{build_slip_on_mesh, SlipOnMeta};

/// Kuhn 6-tetrahedra decomposition of a unit hexahedron [0..8] ensuring identical face diagonals
/// across all adjacent bricks (including periodic 360-degree wraparound).
/// Vertex order: 0=(0,0,0), 1=(1,0,0), 2=(1,1,0), 3=(0,1,0),
///               4=(0,0,1), 5=(1,0,1), 6=(1,1,1), 7=(0,1,1).
const KUHN_HEX_TETS: [[usize; 4]; 6] = [
    [0, 1, 2, 6],
    [0, 5, 1, 6],
    [0, 2, 3, 6],
    [0, 3, 7, 6],
    [0, 4, 5, 6],
    [0, 7, 4, 6],
];

/// Conformal 3-tetrahedra decomposition of a triangular prism (wedge) [0..6] whose two
/// orthogonal rectangular faces match `KUHN_HEX_TETS` diagonals identically.
/// Vertex order: 0=a0, 1=b0, 2=c0 (theta_0), 3=a1, 4=b1, 5=c1 (theta_1).
const CONFORMAL_WEDGE_TETS: [[usize; 4]; 3] = [
    [0, 1, 2, 5],
    [0, 1, 5, 4],
    [0, 4, 5, 3],
];

/// Outward local corner-face vertex triples for a positively oriented Tet4/Tet10.
const TET_LOCAL_FACES: [[usize; 3]; 4] = [
    [0, 2, 1],
    [0, 1, 3],
    [1, 2, 3],
    [2, 0, 3],
];

/// Region of faces the contained pressure acts on in addition to `wetted_bore`: the front face from
/// the bore to the gasket ID, the socket-weld crevice, and the ring back inside the shell of a
/// reverse flange.
pub const WETTED_FACE_REGION: &str = "wetted_face";

/// Gmsh Tet10 local mid-edge slot lookup between corner pair `(a, b)`:
/// 4=(0,1), 5=(1,2), 6=(2,0), 7=(0,3), 8=(2,3), 9=(1,3).
#[inline]
fn gmsh_tet10_mid_slot(a: usize, b: usize) -> usize {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    match (lo, hi) {
        (0, 1) => 4,
        (1, 2) => 5,
        (0, 2) => 6,
        (0, 3) => 7,
        (2, 3) => 8,
        (1, 3) => 9,
        _ => unreachable!("Invalid tetrahedron corner edge ({a}, {b})"),
    }
}

#[derive(Debug, Error)]
pub enum FlangeMeshError {
    #[error("Invalid flange geometry: {0}")]
    InvalidGeometry(String),
    #[error("Mesh generation failed: {0}")]
    BuildFailed(String),
    #[error("Mesh quality audit failed: {0}")]
    QualityAuditFailed(String),
}

/// Active load summary used to automatically pick the smallest valid symmetry sector.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeLoadSymmetryHint {
    pub internal_pressure_pa: f64,
    pub bolt_preload_n: f64,
    pub axial_force_n: f64,
    pub in_plane_bending_my_nm: f64,
    pub out_of_plane_bending_mz_nm: f64,
    pub torsion_tx_nm: f64,
    #[serde(default)]
    pub shear_x_n: f64,
    #[serde(default)]
    pub shear_y_n: f64,
}

/// Symmetry sector mode for mesh economy inside browser WASM memory limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeSectorMode {
    /// Automatically chooses `SingleBoltHalfSector`, `HalfModel180`, or `FullModel360` from loads.
    Auto,
    /// `pi / n` single-bolt half-sector (axisymmetric pressure + bolt preload + axial F_A).
    SingleBoltHalfSector,
    /// 180-degree half model (pressure + preload + F_A + single-plane bending moment M_y).
    HalfModel180,
    /// 360-degree full model (biaxial bending M_y + M_z and/or piping torsion T).
    FullModel360,
}

/// Concrete resolved sector span after evaluating `Auto`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ResolvedSectorMode {
    SingleBoltHalfSector,
    HalfModel180,
    FullModel360,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(tag = "preset", rename_all = "camelCase")]
pub enum FlangeMeshDensity {
    Coarse,
    Standard,
    Fine,
    Custom {
        radial_wall_layers: usize,
        ring_axial_layers: usize,
        hub_axial_layers: usize,
        angular_steps_per_half_bolt_pitch: usize,
        pipe_stub_axial_layers: usize,
    },
}

impl Default for FlangeMeshDensity {
    fn default() -> Self {
        Self::Standard
    }
}

/// Element sizes at the places where stress changes fast, on top of the overall density.
/// A size of 0 leaves that place at the overall density.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct LocalMeshRefinement {
    /// First element beside the hub-to-ring corner (m).
    pub hub_corner_m: f64,
    /// First element beside the gasket ID and OD, and the edge of a tall raised face (m).
    pub gasket_edge_m: f64,
    /// First element beside the inner and outer edge of the bolt seat (m).
    pub bolt_seat_m: f64,
    /// Size of each element over the one before it, going away from a refined place.
    pub growth_ratio: f64,
    /// Meshes `hub_fillet_radius_m` instead of a sharp hub-to-ring corner (weld neck only).
    pub mesh_hub_fillet: bool,
}

/// Smallest local element size (m). Below this the thin elements no longer solve reliably.
pub const MIN_LOCAL_ELEMENT_M: f64 = 0.0005;

/// Fewest elements round the arc of a meshed hub fillet.
const MIN_FILLET_ELEMENTS: usize = 3;

impl LocalMeshRefinement {
    fn validate(&self) -> Result<(), FlangeMeshError> {
        for (name, size) in [
            ("hub corner", self.hub_corner_m),
            ("gasket edge", self.gasket_edge_m),
            ("bolt seat", self.bolt_seat_m),
        ] {
            if size != 0.0 && !(MIN_LOCAL_ELEMENT_M - 1e-12..=1.0).contains(&size) {
                return Err(FlangeMeshError::InvalidGeometry(format!(
                    "The {name} element size must be 0 (off) or at least {:.1} mm.",
                    MIN_LOCAL_ELEMENT_M * 1e3
                )));
            }
        }
        if !(1.1..=3.0).contains(&self.growth_ratio) {
            return Err(FlangeMeshError::InvalidGeometry(
                "The element growth ratio must be between 1.1 and 3.".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeMeshConfig {
    pub geometry: FlangeGeometrySpec,
    /// Optional gasket spec to align `gasket_contact_band` radial mesh lines to exact gasket ID/OD.
    pub gasket: Option<GasketSpec416>,
    pub sector_mode: FlangeSectorMode,
    pub load_hint: FlangeLoadSymmetryHint,
    pub density: FlangeMeshDensity,
    /// Optional explicit pipe stub length (m). Automatically clamped to >= 2.5*sqrt(R_m * t_pipe).
    pub pipe_stub_length_m: Option<f64>,
    /// Optional browser WASM memory budget in bytes (defaults to 1.2 GiB).
    pub wasm_memory_budget_bytes: Option<u64>,
    /// Smaller elements at the hub corner, gasket edges and bolt seats. `None` meshes evenly.
    #[serde(default)]
    pub local_refinement: Option<LocalMeshRefinement>,
    /// Meshes the bolt holes and loads the ring on the nut seats. `false` meshes a solid ring and
    /// spreads the bolt load round the bolt circle.
    #[serde(default)]
    pub mesh_bolt_holes: bool,
}

/// ASME VIII-2 Part 5 Stress Classification Line (SCL) purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SclClassification {
    /// Primary membrane + bending (P_m, P_L + P_b) linearization path.
    PrimaryMembraneBending,
    /// Local geometric notch / fatigue peak site ONLY (excluded from primary membrane linearization).
    LocalNotchPeakOnly,
}

/// Pre-placed 3D ASME VIII-2 Part 5 Stress Classification Line ready for `post.rs`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Part5SclPath {
    pub id: String,
    pub description: String,
    pub start_xyz_m: [f64; 3],
    pub end_xyz_m: [f64; 3],
    pub thickness_m: f64,
    pub classification: SclClassification,
}

/// Persistent topological boundary region tagged with nodes AND outward-oriented Tri6 faces
/// ready for `solver.rs` consistent surface integration (`SurfaceOrBodyLoad` / `BoundaryConstraint`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeNamedRegion {
    pub name: String,
    pub node_indices: Vec<u32>,
    /// Flat outward-oriented Tri6 connectivity: 6 node indices `[n0, n1, n2, m01, m12, m20]` per face.
    pub tri6_indices: Vec<u32>,
    pub face_count: usize,
    pub area_m2: f64,
    pub outward_normal_hint: Option<[f64; 3]>,
}

/// Non-restrictive pipe-run load transfer descriptor for `beam_to_solid.rs`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BeamToSolidCouplingSpec {
    pub region_name: String,
    pub reference_point_xyz_m: [f64; 3],
    pub pipe_axis_dir: [f64; 3],
    pub pipe_stub_length_m: f64,
    pub required_decay_length_m: f64,
    pub cross_section_area_m2: f64,
    pub section_ix_iy_m4: f64,
    pub polar_j_m4: f64,
    pub sector_fraction: f64,
    /// True: distributed MPC leaves radial Poisson expansion free on `pipe_cut_face`.
    pub allow_radial_poisson_expansion: bool,
    pub node_indices: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum MemoryBudgetRecommendation {
    RunInBrowserWasm,
    SwitchToSectorSymmetry,
    ExportNativeCalculix,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeMeshMemoryEstimate {
    pub resolved_sector: ResolvedSectorMode,
    pub estimated_node_count: usize,
    pub estimated_tet10_count: usize,
    pub estimated_dof_count: usize,
    pub estimated_peak_ram_bytes: u64,
    pub budget_bytes: u64,
    pub fits_browser_wasm_budget: bool,
    pub estimated_gasket_node_count: usize,
    /// Above either size the contact solver has to iterate, which thin elements mostly defeat.
    pub direct_solver_max_dofs: usize,
    pub direct_solver_max_gasket_nodes: usize,
    pub fits_direct_solver: bool,
    pub recommendation: MemoryBudgetRecommendation,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeMeshQualityAudit {
    pub node_count: usize,
    pub tet10_count: usize,
    pub dof_count: usize,
    pub boundary_tri_count: usize,
    pub min_scaled_jacobian: f64,
    pub inverted_tet_count: usize,
    pub non_conforming_interior_face_count: usize,
    pub radial_wall_layers: usize,
    pub ring_axial_layers: usize,
    pub sw_gap_verified_unfused: Option<bool>,
    pub sw_axial_gap_measured_m: Option<f64>,
    pub all_required_regions_non_empty: bool,
}

/// Complete parametric quadratic Tet10 mesh output ready for `solver.rs`, `post.rs`, `flange_contact.rs`,
/// Three.js exterior skin rendering, and CalculiX export.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeTet10Mesh {
    pub flange_type: FlangeType,
    pub resolved_sector: ResolvedSectorMode,
    pub sector_angle_rad: f64,
    /// Flat f64 nodal coordinates `[x0, y0, z0, ...]` in meters.
    pub node_coords_f64: Vec<f64>,
    /// Flat u32 Gmsh-ordered Tet10 connectivity (10 indices per tet: 8=edge 2-3, 9=edge 1-3).
    pub tet10_conn: Vec<u32>,
    /// Exterior boundary corner triangles (3 indices per tri) for GPU skin display.
    pub boundary_tri_indices: Vec<u32>,
    pub named_regions: Vec<FlangeNamedRegion>,
    pub part5_scls: Vec<Part5SclPath>,
    pub beam_to_solid_coupling: BeamToSolidCouplingSpec,
    pub quality_audit: FlangeMeshQualityAudit,
    pub memory_estimate: FlangeMeshMemoryEstimate,
    /// The blind cover, when the flange is bolted to one. `None`: the mating flange is the same flange.
    #[serde(default)]
    pub blind_cover: Option<BlindCoverBody>,
}

// ---------- Auto-Sector Selection & Decay Length ----------

/// Auto-selects the smallest valid flange mesh symmetry sector from active piping loads.
pub fn select_flange_sector_mode(
    requested: FlangeSectorMode,
    hint: &FlangeLoadSymmetryHint,
) -> ResolvedSectorMode {
    match requested {
        FlangeSectorMode::SingleBoltHalfSector => ResolvedSectorMode::SingleBoltHalfSector,
        FlangeSectorMode::HalfModel180 => ResolvedSectorMode::HalfModel180,
        FlangeSectorMode::FullModel360 => ResolvedSectorMode::FullModel360,
        FlangeSectorMode::Auto => {
            let tol_m = 1e-3; // 0.001 N·m
            let has_my = hint.in_plane_bending_my_nm.abs() > tol_m;
            let has_mz = hint.out_of_plane_bending_mz_nm.abs() > tol_m;
            let has_t = hint.torsion_tx_nm.abs() > tol_m;
            // The half model is symmetric about y = 0, so it carries bending My and shear along x only.
            if has_t || has_mz || hint.shear_y_n.abs() > tol_m {
                ResolvedSectorMode::FullModel360
            } else if has_my || hint.shear_x_n.abs() > tol_m {
                ResolvedSectorMode::HalfModel180
            } else {
                ResolvedSectorMode::SingleBoltHalfSector
            }
        }
    }
}

/// Computes the mandatory ASME VIII-2 Part 5 decay length `2.5 * sqrt(R_m * t_pipe)` so end
/// boundary conditions on `pipe_cut_face` do not pollute hub/weld junction stresses.
pub fn compute_pipe_decay_length_m(spec: &FlangeGeometrySpec) -> f64 {
    let r_m = 0.5 * (spec.bore_diameter_b_m + spec.hub_small_g0_m);
    let decay = 2.5 * (r_m * spec.hub_small_g0_m).sqrt();
    decay.max(0.05)
}

fn resolve_density_params(density: FlangeMeshDensity) -> (usize, usize, usize, usize, usize) {
    let (rw, ra, ha, ang, stub) = match density {
        FlangeMeshDensity::Coarse => (2, 2, 3, 2, 4),
        FlangeMeshDensity::Standard => (2, 3, 4, 3, 6),
        FlangeMeshDensity::Fine => (3, 4, 6, 4, 8),
        FlangeMeshDensity::Custom {
            radial_wall_layers,
            ring_axial_layers,
            hub_axial_layers,
            angular_steps_per_half_bolt_pitch,
            pipe_stub_axial_layers,
        } => (
            radial_wall_layers,
            ring_axial_layers,
            hub_axial_layers,
            angular_steps_per_half_bolt_pitch,
            pipe_stub_axial_layers,
        ),
    };
    (
        rw.max(MIN_THROUGH_WALL_LAYERS),
        ra.max(MIN_THROUGH_WALL_LAYERS),
        ha.max(2),
        ang.max(2),
        stub.max(3),
    )
}

/// Steps per half bolt pitch that give at least `least` steps in all.
fn least_steps(least: usize, pitches: usize) -> usize {
    least.div_ceil(pitches).max(2)
}

fn resolve_angular_grid(
    spec: &FlangeGeometrySpec,
    sector: ResolvedSectorMode,
    steps_per_half_bolt: usize,
    bolt_holes: bool,
) -> (f64, usize, bool) {
    let n_bolts = spec.bolt_count.max(4) as usize;
    if bolt_holes {
        // Every half bolt pitch gets the same steps, so that each hole sits on a mesh line.
        let (span, pitches, least) = match sector {
            ResolvedSectorMode::SingleBoltHalfSector => (PI / n_bolts as f64, 1, 2),
            ResolvedSectorMode::HalfModel180 => (PI, n_bolts, 12),
            ResolvedSectorMode::FullModel360 => (2.0 * PI, 2 * n_bolts, 24),
        };
        // Elements round the hole need an edge about as long as the seat is wide.
        let arc = 0.5 * spec.bolt_circle_c_m * PI / n_bolts as f64;
        let by_shape = (arc / (0.8 * bolt_seat_radius(spec))).ceil().min(6.0) as usize;
        let steps = by_shape.max(if pitches == 1 { steps_per_half_bolt } else { 2 });
        return (span, pitches * steps.max(least_steps(least, pitches)), sector == ResolvedSectorMode::FullModel360);
    }
    match sector {
        ResolvedSectorMode::SingleBoltHalfSector => {
            let span = PI / (n_bolts as f64);
            (span, steps_per_half_bolt.max(2), false)
        }
        ResolvedSectorMode::HalfModel180 => {
            // Keep angular step <= 10 deg and aligned to half-bolt pitch
            let half_sectors = n_bolts;
            let per_half = if n_bolts >= 16 {
                1
            } else {
                steps_per_half_bolt.min(2)
            };
            (PI, (half_sectors * per_half).max(12), false)
        }
        ResolvedSectorMode::FullModel360 => {
            let half_sectors = 2 * n_bolts;
            let per_half = if n_bolts >= 16 {
                1
            } else {
                steps_per_half_bolt.min(2)
            };
            (2.0 * PI, (half_sectors * per_half).max(24), true)
        }
    }
}

/// Exact number of elements, nodes and gasket nodes, from the first one and two angular steps of the mesh.
fn count_mesh(config: &FlangeMeshConfig, sector: ResolvedSectorMode) -> Option<(usize, usize, usize)> {
    let ang = resolve_density_params(config.density).3;
    let groove = ring_joint::groove_of(&config.geometry);
    let (angle, n_theta, periodic) = resolve_angular_grid(&config.geometry, sector, ang, config.mesh_bolt_holes);
    let (r_in, r_out) = config.gasket.as_ref().map_or((0.0, 0.0), |g| (0.5 * g.gasket_id_m, 0.5 * g.gasket_od_m));
    let count = |steps: usize| {
        let mut b = Tet10Builder::new();
        build_joint_bodies(&mut b, config, steps, angle * steps as f64 / n_theta as f64, false).ok()?;
        // The gasket edges are the front mesh lines nearest to them, as in the named region.
        let front_line = |target: f64| {
            b.tets
                .iter()
                .flat_map(|t| t[..4].iter().map(|&n| b.cyl_coords[n as usize]))
                .filter(|c| c[2].abs() < 1e-6)
                .map(|c| c[0])
                .min_by(|a, b| (a - target).abs().total_cmp(&(b - target).abs()))
        };
        let (from, to) = (front_line(r_in)? - 1e-6, front_line(r_out)? + 1e-6);
        // The gasket acts on the mid-side nodes.
        let corners: HashSet<u32> = b.tets.iter().flat_map(|t| t[..4].iter().copied()).collect();
        // In a ring joint one spring stands on both flanks.
        let on_ring = |c: &[f64; 3]| groove.map(|g| ring_joint::touches_ring(g, c[0], c[2]) == Some(ring_joint::Flank::Inner));
        let on_gasket = b
            .cyl_coords
            .iter()
            .enumerate()
            .filter(|(i, c)| on_ring(c).unwrap_or(c[2].abs() < 1e-6 && c[0] > from && c[0] < to) && !corners.contains(&(*i as u32)))
            .count();
        Some((b.tets.len(), b.cyl_coords.len(), on_gasket))
    };
    let total = |n1: usize, n2: usize, units: usize| (n2 - n1) * units + if periodic { 0 } else { 2 * n1 - n2 };
    if !config.mesh_bolt_holes {
        let (one, two) = (count(1)?, count(2)?);
        return Some((one.0 * n_theta, total(one.1, two.1, n_theta), total(one.2, two.2, n_theta)));
    }
    // With holes the pattern repeats every half bolt pitch, and the planes through a bolt and
    // between two bolts have different numbers of nodes.
    let pitches = (angle * config.geometry.bolt_count.max(4) as f64 / PI).round() as usize;
    let steps = n_theta / pitches;
    let one = count(steps)?;
    if pitches == 1 {
        return Some(one);
    }
    let (two, three) = (count(2 * steps)?, count(3 * steps)?);
    let nodes = |n1: usize, n2: usize, n3: usize| {
        let (with_bolt_plane, with_mid_plane) = (n2 - n1, n3 - n2);
        let inside = with_bolt_plane + with_mid_plane - n1;
        let (bolt_plane, mid_plane) = (with_bolt_plane - inside, with_mid_plane - inside);
        let bolt_planes = pitches / 2 + usize::from(!periodic);
        pitches * inside + bolt_planes * bolt_plane + pitches.div_ceil(2) * mid_plane
    };
    Some((one.0 * pitches, nodes(one.1, two.1, three.1), nodes(one.2, two.2, three.2)))
}

/// Pre-flight browser WASM peak memory estimator for a flange Tet10 static/contact solve.
pub fn estimate_flange_tet10_memory(config: &FlangeMeshConfig) -> FlangeMeshMemoryEstimate {
    let resolved = select_flange_sector_mode(config.sector_mode, &config.load_hint);
    let (rw, ra, ha, ang, stub) = resolve_density_params(config.density);
    let (_, n_theta, _) = resolve_angular_grid(&config.geometry, resolved, ang, config.mesh_bolt_holes);
    let budget = config
        .wasm_memory_budget_bytes
        .unwrap_or(DEFAULT_WASM_MEMORY_BUDGET_BYTES);

    // Approximate 2D cross-section cell count (ring + hub + pipe stub + optional RF/fillet)
    let r_ring_cells = rw + 5;
    let ring_cells = r_ring_cells * (ra + 1);
    let neck_cells = rw * (ha + stub + 2);
    let cells_2d = ring_cells + neck_cells;
    let tet10_est = cells_2d * n_theta * 6;
    // Structured Tet10 vertex+mid-edge count ~ 1.45 * tet10_count / 6 * 8 ~ 1.65 * tet10_count
    let node_est = ((tet10_est as f64) * 1.55) as usize;
    // The formula is only for a configuration that cannot be meshed.
    let (tet10_est, node_est, gasket_nodes) =
        count_mesh(config, resolved).unwrap_or((tet10_est, node_est, 0));
    let dof_est = node_est * 3;

    // Empirical faer sparse supernodal Cholesky + assembly peak bytes for 3D Tet10 (~22 KB/DOF for moderate fill)
    let fill_factor = match resolved {
        ResolvedSectorMode::SingleBoltHalfSector => 12_000.0,
        ResolvedSectorMode::HalfModel180 => 19_000.0,
        ResolvedSectorMode::FullModel360 => 26_000.0,
    };
    let peak_bytes = ((dof_est as f64) * fill_factor) as u64;
    let fits = peak_bytes <= budget;
    let recommendation = if fits {
        MemoryBudgetRecommendation::RunInBrowserWasm
    } else if resolved != ResolvedSectorMode::SingleBoltHalfSector {
        MemoryBudgetRecommendation::SwitchToSectorSymmetry
    } else {
        MemoryBudgetRecommendation::ExportNativeCalculix
    };

    FlangeMeshMemoryEstimate {
        resolved_sector: resolved,
        estimated_node_count: node_est,
        estimated_tet10_count: tet10_est,
        estimated_dof_count: dof_est,
        estimated_peak_ram_bytes: peak_bytes,
        budget_bytes: budget,
        fits_browser_wasm_budget: fits,
        estimated_gasket_node_count: gasket_nodes,
        direct_solver_max_dofs: SCHUR_MAX_DOFS,
        direct_solver_max_gasket_nodes: SCHUR_MAX_GASKET_NODES,
        fits_direct_solver: dof_est <= SCHUR_MAX_DOFS && gasket_nodes <= SCHUR_MAX_GASKET_NODES,
        recommendation,
    }
}

// ---------- Core Cylindrical Tet10 Mesh Builder ----------

struct Tet10Builder {
    /// Stored cylindrical metadata `(r, theta, z)` per vertex so quadratic mid-edge nodes
    /// lie on exact curved cylindrical surfaces instead of flat chords.
    cyl_coords: Vec<[f64; 3]>,
    xyz_coords: Vec<f64>,
    edge_mid_map: HashMap<(u32, u32), u32>,
    tets: Vec<[u32; 10]>,
}

impl Tet10Builder {
    fn new() -> Self {
        Self {
            cyl_coords: Vec::new(),
            xyz_coords: Vec::new(),
            edge_mid_map: HashMap::new(),
            tets: Vec::new(),
        }
    }

    /// Sets the mid-edge node of `a` and `b`, unless the edge already has one.
    fn set_mid_node(&mut self, a: u32, b: u32, x: f64, y: f64) {
        let key = (a.min(b), a.max(b));
        if !self.edge_mid_map.contains_key(&key) {
            let z = 0.5 * (self.xyz(a)[2] + self.xyz(b)[2]);
            let id = self.add_xyz_node(x, y, z);
            self.edge_mid_map.insert(key, id);
        }
    }

    fn add_xyz_node(&mut self, x: f64, y: f64, z: f64) -> u32 {
        let id = self.cyl_coords.len() as u32;
        self.cyl_coords.push([x.hypot(y), y.atan2(x), z]);
        self.xyz_coords.extend([x, y, z]);
        id
    }

    fn add_cyl_node(&mut self, r: f64, theta: f64, z: f64) -> u32 {
        let id = self.cyl_coords.len() as u32;
        self.cyl_coords.push([r, theta, z]);
        self.xyz_coords.push(r * theta.cos());
        self.xyz_coords.push(r * theta.sin());
        self.xyz_coords.push(z);
        id
    }

    fn alloc_grid_layer(&mut self, radii: &[f64], thetas: &[f64], z: f64) -> Vec<Vec<u32>> {
        self.alloc_ring_layer(radii, thetas, z, None, 0)
    }

    /// `radii` starts at radial line `from`. Lines inside the bolt hole zones get `NO_NODE`.
    fn alloc_ring_layer(
        &mut self,
        radii: &[f64],
        thetas: &[f64],
        z: f64,
        holes: Option<&BoltHoleZone>,
        from: usize,
    ) -> Vec<Vec<u32>> {
        let mut grid = vec![vec![NO_NODE; thetas.len()]; radii.len()];
        for (ir, &r) in radii.iter().enumerate() {
            for (it, &th) in thetas.iter().enumerate() {
                if !holes.is_some_and(|h| h.hides(from + ir, it)) {
                    grid[ir][it] = self.add_cyl_node(r, th, z);
                }
            }
        }
        grid
    }

    fn get_or_create_mid_node(&mut self, a: u32, b: u32) -> u32 {
        let key = if a < b { (a, b) } else { (b, a) };
        if let Some(&mid) = self.edge_mid_map.get(&key) {
            return mid;
        }
        let ca = self.cyl_coords[a as usize];
        let cb = self.cyl_coords[b as usize];
        let r_mid = 0.5 * (ca[0] + cb[0]);
        let z_mid = 0.5 * (ca[2] + cb[2]);
        // Shortest angular arc midpoint handles 360-degree wraparound seamlessly
        let mut dth = cb[1] - ca[1];
        if dth > PI {
            dth -= 2.0 * PI;
        } else if dth < -PI {
            dth += 2.0 * PI;
        }
        let th_mid = ca[1] + 0.5 * dth;
        let mid = self.add_cyl_node(r_mid, th_mid, z_mid);
        self.edge_mid_map.insert(key, mid);
        mid
    }

    #[inline]
    fn xyz(&self, n: u32) -> [f64; 3] {
        let i = (n as usize) * 3;
        [self.xyz_coords[i], self.xyz_coords[i + 1], self.xyz_coords[i + 2]]
    }

    fn emit_tet(&mut self, n0: u32, mut n1: u32, mut n2: u32, n3: u32) {
        let d = det6v(self.xyz(n0), self.xyz(n1), self.xyz(n2), self.xyz(n3));
        if d < 0.0 {
            std::mem::swap(&mut n1, &mut n2);
        }
        let m4 = self.get_or_create_mid_node(n0, n1); // 4: (0,1)
        let m5 = self.get_or_create_mid_node(n1, n2); // 5: (1,2)
        let m6 = self.get_or_create_mid_node(n2, n0); // 6: (2,0)
        let m7 = self.get_or_create_mid_node(n0, n3); // 7: (0,3)
        let m8 = self.get_or_create_mid_node(n2, n3); // 8: (2,3) Gmsh exact order!
        let m9 = self.get_or_create_mid_node(n1, n3); // 9: (1,3) Gmsh exact order!
        self.tets.push([n0, n1, n2, n3, m4, m5, m6, m7, m8, m9]);
    }

    fn emit_hex(&mut self, h: [u32; 8]) {
        for &[a, b, c, d] in &KUHN_HEX_TETS {
            self.emit_tet(h[a], h[b], h[c], h[d]);
        }
    }

    fn emit_wedge(&mut self, w: [u32; 6]) {
        for &[a, b, c, d] in &CONFORMAL_WEDGE_TETS {
            self.emit_tet(w[a], w[b], w[c], w[d]);
        }
    }
}

#[inline]
fn det6v(p0: [f64; 3], p1: [f64; 3], p2: [f64; 3], p3: [f64; 3]) -> f64 {
    let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    let e3 = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
    e1[0] * (e2[1] * e3[2] - e2[2] * e3[1])
        - e1[1] * (e2[0] * e3[2] - e2[2] * e3[0])
        + e1[2] * (e2[0] * e3[1] - e2[1] * e3[0])
}

#[inline]
fn dist3(a: [f64; 3], b: [f64; 3]) -> f64 {
    ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt()
}

#[inline]
fn tri_area_normal(a: [f64; 3], b: [f64; 3], c: [f64; 3]) -> (f64, [f64; 3]) {
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let cr = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ];
    let mag = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
    if mag > 1e-24 {
        (0.5 * mag, [cr[0] / mag, cr[1] / mag, cr[2] / mag])
    } else {
        (0.0, [0.0, 0.0, 0.0])
    }
}

fn scaled_jacobian_tet(p0: [f64; 3], p1: [f64; 3], p2: [f64; 3], p3: [f64; 3]) -> f64 {
    let d = det6v(p0, p1, p2, p3);
    let l01 = dist3(p0, p1);
    let l02 = dist3(p0, p2);
    let l03 = dist3(p0, p3);
    let l12 = dist3(p1, p2);
    let l13 = dist3(p1, p3);
    let l23 = dist3(p2, p3);
    let max_prod = (l01 * l02 * l03)
        .max(l01 * l12 * l13)
        .max(l02 * l12 * l23)
        .max(l03 * l13 * l23);
    if max_prod > 1e-24 {
        (std::f64::consts::SQRT_2 * d) / max_prod
    } else {
        0.0
    }
}

/// What a radial mesh line stands for, in the order lines win when two lie too close together.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum StationRank {
    /// Only improves element shapes.
    Filler,
    /// Subdivides a wall, or marks an edge that may move a little (raised face, bolt circle).
    Layer,
    /// Ends a pressure, gasket or wall thickness, so moving it changes loads or stiffness.
    Edge,
    /// Stays where it is, whatever else is near.
    Fixed,
}

/// Two edges closer than this share a line, because a thinner ring would only add sliver elements.
pub(crate) const EDGE_MERGE_M: f64 = 0.0005;

/// `EDGE_MERGE_M`, raised to 5% of the element's arc length where that is coarse. The gasket edge
/// error this allows vanishes as the mesh is refined.
fn edge_merge_m(r: f64, angle_step_rad: f64) -> f64 {
    (0.05 * r * angle_step_rad).clamp(EDGE_MERGE_M, 0.002)
}

/// Sorted radial mesh lines. Edges keep their exact radius unless `edge_merge` apart, layers stay `min_sep` away from edges and
/// from each other, and fillers stay `filler_clear` away from both.
pub(crate) fn build_sorted_stations(
    anchors: &[(f64, StationRank)],
    edge_merge: f64,
    min_sep: f64,
    filler_clear: f64,
) -> Vec<f64> {
    let mut by_rank = anchors.to_vec();
    by_rank.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.total_cmp(&b.0)));
    let mut out: Vec<f64> = Vec::new();
    for (r, rank) in by_rank {
        let sep = match rank {
            StationRank::Fixed => 1e-6,
            StationRank::Edge => edge_merge,
            StationRank::Layer => min_sep,
            StationRank::Filler => filler_clear,
        };
        if out.iter().all(|&v| (v - r).abs() >= sep) {
            out.push(r);
        }
    }
    out.sort_by(f64::total_cmp);
    out
}

/// Mesh lines from `a` to `b`: both ends are edges, the lines between them layers.
pub(crate) fn wall_stations(a: f64, b: f64, layers: usize) -> Vec<(f64, StationRank)> {
    let radii = subdivide_span(a, b, layers);
    let last = radii.len() - 1;
    radii
        .into_iter()
        .enumerate()
        .map(|(i, r)| (r, if i == 0 || i == last { StationRank::Edge } else { StationRank::Layer }))
        .collect()
}

fn find_station_idx(stations: &[f64], target: f64) -> usize {
    stations
        .iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| ((*a - target).abs()).total_cmp(&((*b - target).abs())))
        .map(|(i, _)| i)
        .unwrap_or(0)
}

fn subdivide_span(start: f64, end: f64, count: usize) -> Vec<f64> {
    let n = count.max(1);
    (0..=n)
        .map(|i| start + (end - start) * (i as f64 / n as f64))
        .collect()
}

/// Element size along one axis: small at the refined places, growing by a fixed ratio away from them.
struct SizeField {
    /// `(from, to, size)`; the size holds between `from` and `to`.
    places: Vec<(f64, f64, f64)>,
    growth: f64,
}

impl SizeField {
    /// Places with a size of 0 are left out.
    fn new(places: &[(f64, f64, f64)], growth: f64) -> Self {
        Self { places: places.iter().copied().filter(|p| p.2 > 0.0).collect(), growth }
    }

    /// Elements per metre at `x`. Next to a place of size `s` this gives cells `s, s*q, s*q^2, ...`.
    fn density(&self, x: f64) -> f64 {
        let q = self.growth;
        self.places
            .iter()
            .map(|&(from, to, s)| {
                let d = (from - x).max(x - to).max(0.0);
                if d > 0.0 { (q - 1.0) / (q.ln() * (s + (q - 1.0) * d)) } else { 1.0 / s }
            })
            .fold(0.0, f64::max)
    }

    /// Keeps every line in `stations` and adds lines between them where the field asks for more.
    fn refine(&self, stations: &[f64]) -> Vec<f64> {
        if self.places.is_empty() || stations.len() < 2 {
            return stations.to_vec();
        }
        const SAMPLES: usize = 400;
        let mut out = vec![stations[0]];
        for w in stations.windows(2) {
            let dx = (w[1] - w[0]) / SAMPLES as f64;
            let mut sum = vec![0.0];
            for i in 0..SAMPLES {
                sum.push(sum[i] + dx * self.density(w[0] + (i as f64 + 0.5) * dx));
            }
            // A tenth of an element too much is not worth another line.
            let n = (sum[SAMPLES] - 0.1).ceil().max(1.0) as usize;
            for k in 1..n {
                let want = sum[SAMPLES] * k as f64 / n as f64;
                let i = sum.partition_point(|&s| s < want).max(1);
                out.push(w[0] + dx * (i as f64 - (sum[i] - want) / (sum[i] - sum[i - 1])));
            }
            out.push(w[1]);
        }
        out
    }
}

/// Hub-to-ring fillet: an arc tangent to the ring back and to the hub taper.
#[derive(Debug, Clone, Copy)]
struct HubFillet {
    radius: f64,
    /// Radial distance from the sharp corner to where the arc meets the ring back.
    toe: f64,
    /// Height above the ring back where the arc meets the taper.
    height: f64,
    /// Arc angle (rad).
    angle: f64,
}

impl HubFillet {
    fn new(spec: &FlangeGeometrySpec) -> Self {
        let radius = spec.hub_fillet_radius_m;
        let taper = ((spec.hub_large_g1_m - spec.hub_small_g0_m) / spec.hub_length_h_m).atan();
        Self {
            radius,
            toe: radius * (1.0 - taper.sin()) / taper.cos(),
            height: radius * (1.0 - taper.sin()),
            angle: 0.5 * PI - taper,
        }
    }

    /// The fillet to mesh, if asked for, or why it does not fit.
    fn for_mesh(config: &FlangeMeshConfig) -> Result<Option<Self>, FlangeMeshError> {
        let spec = &config.geometry;
        if matches!(spec.flange_type, FlangeType::SocketWeld | FlangeType::SlipOn)
            || !config.local_refinement.is_some_and(|l| l.mesh_hub_fillet)
        {
            return Ok(None);
        }
        let fillet = Self::new(spec);
        let r_hub = 0.5 * spec.bore_diameter_b_m + spec.hub_large_g1_m;
        let room = 0.5 * spec.bolt_circle_c_m - bolt_seat_radius(spec) - r_hub;
        let per_m = fillet.toe / fillet.radius;
        let largest = (0.25 * spec.hub_length_h_m * fillet.radius / fillet.height).min(room / per_m);
        if !(fillet.radius > 1e-4 && fillet.radius <= largest + 1e-9) {
            return Err(FlangeMeshError::InvalidGeometry(format!(
                "A hub fillet radius of {:.1} mm does not fit. The largest between the hub and the bolt seats is {:.1} mm.",
                fillet.radius * 1e3,
                largest.max(0.0) * 1e3
            )));
        }
        Ok(Some(fillet))
    }
}

/// Raised faces higher than this (Class 400 and up) get small elements at their edge.
const TALL_RAISED_FACE_M: f64 = 0.004;

/// Radius of the face each bolt bears on.
fn bolt_seat_radius(spec: &FlangeGeometrySpec) -> f64 {
    (0.75 * spec.bolt_nominal_dia_m).max(0.55 * spec.bolt_hole_dia_m)
}

/// Size fields of the ring across the radius, the ring and raised face through the thickness, and the hub.
struct LocalSizes {
    radial: SizeField,
    ring_axial: SizeField,
    hub_axial: SizeField,
    /// Bolt seat edges, which get their own mesh lines when refined.
    seat_edges: Vec<f64>,
    hub_size: f64,
}

impl LocalSizes {
    /// `corner` is the radial extent of the hub corner, `z_back` the ring back and `z_hub` where the hub mesh starts.
    fn new(config: &FlangeMeshConfig, corner: (f64, f64), fillet: Option<HubFillet>, z_back: f64, z_hub: f64) -> Self {
        let spec = &config.geometry;
        let Some(l) = config.local_refinement else {
            let none = || SizeField::new(&[], 1.5);
            return Self { radial: none(), ring_axial: none(), hub_axial: none(), seat_edges: vec![], hub_size: 0.0 };
        };
        // A fillet needs at least three elements round its arc, also when the corner is not refined.
        let hub_size = match fillet.map(|f| f.radius * f.angle / MIN_FILLET_ELEMENTS as f64) {
            Some(third) if l.hub_corner_m > 0.0 => l.hub_corner_m.min(third),
            Some(third) => third,
            None => l.hub_corner_m,
        };
        let (r_c, r_a) = (0.5 * spec.bolt_circle_c_m, 0.5 * spec.outside_diameter_a_m);
        let seat = bolt_seat_radius(spec);
        let seat_edges: Vec<f64> = [r_c - seat, r_c + seat]
            .into_iter()
            .filter(|&r| l.bolt_seat_m > 0.0 && !config.mesh_bolt_holes && r > corner.1 + 1e-3 && r < r_a - 1e-3)
            .collect();
        let mut radial = vec![(corner.0, corner.1, hub_size)];
        radial.extend(seat_edges.iter().map(|&r| (r, r, l.bolt_seat_m)));
        let mut on_face = (0.0, 0.0, l.gasket_edge_m);
        if let Some(groove) = ring_joint::groove_of(spec) {
            let (floor, contact) = ring_joint::refined_places(spec, groove, l.gasket_edge_m);
            radial.extend(floor);
            on_face = contact;
        } else if let Some(g) = &config.gasket {
            radial.extend([g.gasket_id_m, g.gasket_od_m].map(|d| (0.5 * d, 0.5 * d, l.gasket_edge_m)));
        }
        let mut ring_axial = vec![on_face, (z_back, z_back, hub_size), (z_back, z_back, l.bolt_seat_m)];
        // Behind a tall raised face the ring front has a sharp inside corner.
        let h_rf = spec.raised_face_height_m;
        if h_rf > TALL_RAISED_FACE_M {
            let r_rf = raised_face_edge_m(config);
            radial.push((r_rf, r_rf, l.gasket_edge_m));
            ring_axial.push((h_rf, h_rf, l.gasket_edge_m));
        }
        let q = l.growth_ratio;
        Self {
            radial: SizeField::new(&radial, q),
            ring_axial: SizeField::new(&ring_axial, q),
            hub_axial: SizeField::new(&[(z_hub, z_hub, hub_size)], q),
            seat_edges,
            hub_size,
        }
    }
}

/// No node: the inside of the bolt hole zones, which have their own mesh.
const NO_NODE: u32 = u32::MAX;

/// The zone of the ring round each bolt hole. In plan it is a ring sector between two radial and two
/// angular mesh lines, meshed from its edge inwards to the nut seat and the hole.
#[derive(Debug, Clone, Copy)]
struct BoltHoleZone {
    bolt_circle_r: f64,
    hole_r: f64,
    seat_r: f64,
    /// Innermost and outermost radial mesh line.
    first: usize,
    last: usize,
    /// Angular steps of half a bolt pitch, and from the bolt to the side of the zone.
    steps: usize,
    side: usize,
    /// Radial size of the elements beside the nut seat edge; 0 follows the size along the edge.
    seat_size: f64,
}

/// How far the zone's edge stays from the bolt axis, in nut seat radii: wanted, and at least.
const HOLE_ZONE_WANTED: f64 = 1.6;
const HOLE_ZONE_LEAST: f64 = 1.15;
/// Narrowest nut seat, in hole radii. The seat is made smaller where the raised face or the hub is close.
const NARROWEST_SEAT: f64 = 1.12;

impl BoltHoleZone {
    /// Radial mesh lines that make room for the zones.
    fn stations(spec: &FlangeGeometrySpec) -> Vec<(f64, StationRank)> {
        let (r_c, reach) = (0.5 * spec.bolt_circle_c_m, HOLE_ZONE_WANTED * bolt_seat_radius(spec));
        [-1.0, -0.5, 0.0, 0.5, 1.0].map(|share| (r_c + share * reach, StationRank::Filler)).to_vec()
    }

    /// `inner_limit` is the largest radius of the hub, raised face and gasket.
    fn new(config: &FlangeMeshConfig, radii: &[f64], inner_limit: f64, half_pitch: f64, steps: usize) -> Result<Self, FlangeMeshError> {
        let spec = &config.geometry;
        let r_c = 0.5 * spec.bolt_circle_c_m;
        let hole_r = 0.5 * spec.bolt_hole_dia_m;
        let r_a = radii[radii.len() - 1];
        let room = (r_c - inner_limit).min(r_a - r_c).min(r_c * half_pitch.sin());
        let seat_r = bolt_seat_radius(spec).min(room / HOLE_ZONE_LEAST);
        if !(hole_r > 1e-3 && seat_r >= NARROWEST_SEAT * hole_r) {
            return Err(FlangeMeshError::InvalidGeometry(
                "The bolt holes are too close to each other, the raised face, the gasket, the hub or the outside edge \
                 to be meshed. Turn off the bolt holes in the mesh settings."
                    .into(),
            ));
        }
        let pick = |lines: Vec<usize>| {
            let fits = |factor: f64| move |&i: &usize| (radii[i] - r_c).abs() >= factor * seat_r - 1e-6;
            // The nearest line that is far enough, else the farthest there is.
            lines.iter().copied().find(fits(HOLE_ZONE_WANTED - 0.05)).or(lines.iter().copied().rfind(fits(HOLE_ZONE_LEAST)))
        };
        let first = pick((0..radii.len()).rev().filter(|&i| radii[i] < r_c && radii[i] >= inner_limit - 1e-6).collect());
        let last = pick((0..radii.len()).filter(|&i| radii[i] > r_c).collect());
        let (Some(first), Some(mut last)) = (first, last) else {
            return Err(FlangeMeshError::BuildFailed("No mesh lines beside the bolt holes.".into()));
        };
        // A thin strip outside the zone would only add flat elements.
        if radii[radii.len() - 1] - radii[last] < 0.5 * seat_r {
            last = radii.len() - 1;
        }
        let seat_size = config.local_refinement.map_or(0.0, |l| l.bolt_seat_m);
        let step = r_c * half_pitch / steps as f64;
        let side = ((HOLE_ZONE_WANTED * seat_r / step - 0.1).ceil() as usize).clamp(1, steps);
        Ok(Self { bolt_circle_r: r_c, hole_r, seat_r, first, last, steps, side, seat_size })
    }

    /// Whether the cell from radial line `ir` and angular line `it` to the next ones is in a zone.
    fn covers_cell(&self, ir: usize, it: usize) -> bool {
        let from_bolt = it % (2 * self.steps);
        (self.first..self.last).contains(&ir) && from_bolt.min(2 * self.steps - 1 - from_bolt) < self.side
    }

    /// Whether the node on radial line `ir` and angular line `it` lies inside a zone.
    fn hides(&self, ir: usize, it: usize) -> bool {
        let from_bolt = it % (2 * self.steps);
        ir > self.first && ir < self.last && from_bolt.min(2 * self.steps - from_bolt) < self.side
    }

    /// Meshes the zones through the ring. `layers[iz][ir][it]` are the ring nodes at height `z[iz]`.
    fn emit(&self, builder: &mut Tet10Builder, layers: &[Vec<Vec<u32>>], z: &[f64], n_theta: usize) {
        let s = self.steps;
        let n_verts = layers[0][self.first].len();
        let mut on_bolt_plane: HashMap<(usize, usize, usize, usize), u32> = HashMap::new();
        for half in 0..n_theta / s {
            // The bolts are at the even half pitches; every other zone runs back from its bolt.
            let forward = half % 2 == 0;
            let at = |step: usize| if forward { half * s + step } else { (half + 1) * s - step };
            let bolt_line = at(0);
            // `(radial line, angular line)` round the edge, from the bolt plane inside to the one outside.
            let mut edge: Vec<(usize, usize)> = (0..=self.side).map(|m| (self.first, at(m))).collect();
            edge.extend((self.first + 1..=self.last).map(|ir| (ir, at(self.side))));
            edge.extend((0..self.side).rev().map(|m| (self.last, at(m))));
            let n = edge.len() - 1;
            let bolt_node = builder.xyz(layers[0][self.first][bolt_line % n_verts]);
            let angle = bolt_node[1].atan2(bolt_node[0]);
            let (sin, cos) = angle.sin_cos();
            let side = if forward { 1.0 } else { -1.0 };
            let axis = [self.bolt_circle_r * cos, self.bolt_circle_r * sin];
            // Edge points relative to the bolt axis: towards the bore, and away from the bolt plane.
            let local: Vec<[f64; 2]> = edge
                .iter()
                .map(|&(ir, it)| {
                    let p = builder.xyz(layers[0][ir][it % n_verts]);
                    let (dx, dy) = (p[0] - axis[0], p[1] - axis[1]);
                    [-(dx * cos + dy * sin), side * (dy * cos - dx * sin)]
                })
                .collect();
            let phi: Vec<f64> = local
                .iter()
                .enumerate()
                .map(|(k, p)| match k {
                    0 => 0.0,
                    k if k == n => PI,
                    k => 0.5 * (p[1].atan2(p[0]) + PI * k as f64 / n as f64),
                })
                .collect();

            // Rings of nodes, as `(radius if it is a circle, share of the way from the edge to the seat)`.
            let arc = PI * self.seat_r / n as f64;
            let size = if self.seat_size > 0.0 { self.seat_size } else { arc };
            let gap = local.iter().map(|p| p[0].hypot(p[1]) - self.seat_r).sum::<f64>() / (n + 1) as f64;
            let growth = config_growth(self.seat_size);
            let outside = graded_shares(gap, size, growth);
            let mut rings: Vec<(Option<f64>, f64)> = outside.iter().rev().map(|&f| (None, 1.0 - f)).collect();
            rings.push((Some(self.seat_r), 1.0));
            let seat_width = self.seat_r - self.hole_r;
            let across = ((seat_width / size.min(arc)) - 0.4).ceil().max(1.0) as usize;
            rings.extend((1..=across).map(|i| (Some(self.seat_r - seat_width * i as f64 / across as f64), 1.0)));

            let spot = |ring: usize, k: usize| -> [f64; 2] {
                let (radius, share) = rings[ring];
                let rho = radius.unwrap_or(self.seat_r);
                let on_circle = [rho * phi[k].cos(), rho * phi[k].sin()];
                [0, 1].map(|c| local[k][c] + share * (on_circle[c] - local[k][c]))
            };
            // `nodes[iz][ring][k]`; ring 0 is the edge.
            let mut nodes: Vec<Vec<Vec<u32>>> = Vec::with_capacity(z.len());
            for (iz, &zi) in z.iter().enumerate() {
                let mut layer = vec![edge.iter().map(|&(ir, it)| layers[iz][ir][it % n_verts]).collect::<Vec<u32>>()];
                for ring in 0..rings.len() {
                    let row = (0..=n)
                        .map(|k| {
                            let shared = (bolt_line % n_verts, iz, ring, k);
                            let on_plane = k == 0 || k == n;
                            if let Some(&id) = on_plane.then(|| on_bolt_plane.get(&shared)).flatten() {
                                return id;
                            }
                            let [inward, off] = spot(ring, k);
                            let (radial, tangent) = (-inward, if on_plane { 0.0 } else { side * off });
                            let id = builder.add_xyz_node(
                                axis[0] + radial * cos - tangent * sin,
                                axis[1] + radial * sin + tangent * cos,
                                zi,
                            );
                            if on_plane {
                                on_bolt_plane.insert(shared, id);
                            }
                            id
                        })
                        .collect();
                    layer.push(row);
                }
                nodes.push(layer);
            }

            // Any order of the nodes in plan that agrees with the neighbours gives matching diagonals:
            // the edge in the order of the mesh lines, then ring by ring.
            let order = |ring: usize, k: usize| if ring == 0 { (0, edge[k].0, edge[k].1) } else { (ring, k, 0) };
            let place = |ring: usize, k: usize| if ring == 0 { local[k] } else { spot(ring - 1, k) };
            // Middle of the side from `k` to `k + 1`: on the mesh line at the edge, on the circle at a circle,
            // and in proportion between them.
            let side_mid = |ring: usize, k: usize| -> [f64; 2] {
                let on_edge = {
                    let [p, q] = [k, k + 1].map(|k| {
                        let (ir, it) = edge[k];
                        builder.cyl_coords[layers[0][ir][it % n_verts] as usize]
                    });
                    let turn = (q[1] - p[1] + 3.0 * PI).rem_euclid(2.0 * PI) - PI;
                    let (rho, theta) = (0.5 * (p[0] + q[0]), p[1] + 0.5 * turn - angle);
                    [self.bolt_circle_r - rho * theta.cos(), side * rho * theta.sin()]
                };
                let (radius, share) = if ring == 0 { (None, 0.0) } else { rings[ring - 1] };
                let (rho, half) = (radius.unwrap_or(self.seat_r), 0.5 * (phi[k] + phi[k + 1]));
                let on_circle = [rho * half.cos(), rho * half.sin()];
                [0, 1].map(|c| on_edge[c] + share * (on_circle[c] - on_edge[c]))
            };
            let average = |a: [f64; 2], b: [f64; 2]| [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
            let mut curved: Vec<([(usize, usize); 2], [f64; 2])> = Vec::new();
            for ring in 0..rings.len() {
                for k in 0..=n {
                    curved.push(([(ring, k), (ring + 1, k)], average(place(ring, k), place(ring + 1, k))));
                    if k < n {
                        let (inner, outer) = (side_mid(ring + 1, k), side_mid(ring, k));
                        curved.push(([(ring + 1, k), (ring + 1, k + 1)], inner));
                        curved.push(([(ring, k), (ring + 1, k + 1)], average(inner, outer)));
                        curved.push(([(ring, k + 1), (ring + 1, k)], average(inner, outer)));
                    }
                }
            }
            let apart = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]);
            let mut mids: HashMap<[(usize, usize); 2], [f64; 2]> = HashMap::new();
            for (mut ends, [inward, off]) in curved {
                ends.sort_by_key(|&(ring, k)| order(ring, k));
                let (radial, tangent) = (-inward, side * off);
                mids.insert(ends, [axis[0] + radial * cos - tangent * sin, axis[1] + radial * sin + tangent * cos]);
            }
            for ring in 0..rings.len() {
                for k in 0..n {
                    let (a, b, c, d) = ((ring, k), (ring, k + 1), (ring + 1, k + 1), (ring + 1, k));
                    let shorter = apart(place(a.0, a.1), place(c.0, c.1)) <= apart(place(b.0, b.1), place(d.0, d.1));
                    let triangles = if shorter { [[a, b, c], [a, c, d]] } else { [[a, b, d], [b, c, d]] };
                    for mut tri in triangles {
                        tri.sort_by_key(|&(ring, k)| order(ring, k));
                        for iz in 0..z.len() - 1 {
                            let low = tri.map(|(ring, k)| nodes[iz][ring][k]);
                            let high = tri.map(|(ring, k)| nodes[iz + 1][ring][k]);
                            for (i, j) in [(0, 1), (0, 2), (1, 2)] {
                                if let Some(&[x, y]) = mids.get(&[tri[i], tri[j]]) {
                                    builder.set_mid_node(low[i], low[j], x, y);
                                    builder.set_mid_node(high[i], high[j], x, y);
                                    builder.set_mid_node(low[i], high[j], x, y);
                                }
                            }
                            builder.emit_tet(low[0], low[1], low[2], high[2]);
                            builder.emit_tet(low[0], low[1], high[1], high[2]);
                            builder.emit_tet(low[0], high[0], high[1], high[2]);
                        }
                    }
                }
            }
        }
    }
}

/// Growth of the elements away from the nut seat edge: gentle when it is refined, else even.
fn config_growth(seat_size: f64) -> f64 {
    if seat_size > 0.0 { 1.6 } else { 1.3 }
}

/// Where to put lines between 0 and `length` so that elements start at `size` and grow by `growth`:
/// the inner lines only, as shares of the length.
fn graded_shares(length: f64, size: f64, growth: f64) -> Vec<f64> {
    let mut n = 1;
    while size * (growth.powi(n) - 1.0) / (growth - 1.0) < 0.8 * length {
        n += 1;
    }
    let all = growth.powi(n) - 1.0;
    (1..n).map(|i| (growth.powi(i) - 1.0) / all).collect()
}

/// Meshes the space between two layers of nodes `[ir][it]`, over the radial cells both have.
fn emit_slab(builder: &mut Tet10Builder, lower: &[Vec<u32>], upper: &[Vec<u32>], n_theta: usize) {
    emit_ring_slab(builder, lower, upper, n_theta, None);
}

/// As `emit_slab`, leaving out the zones round the bolt holes.
fn emit_ring_slab(
    builder: &mut Tet10Builder,
    lower: &[Vec<u32>],
    upper: &[Vec<u32>],
    n_theta: usize,
    holes: Option<&BoltHoleZone>,
) {
    for ir in 0..lower.len().min(upper.len()) - 1 {
        for it in 0..n_theta {
            if holes.is_some_and(|h| h.covers_cell(ir, it)) {
                continue;
            }
            let it_next = (it + 1) % lower[ir].len();
            builder.emit_hex([
                lower[ir][it],
                lower[ir + 1][it],
                upper[ir + 1][it],
                upper[ir][it],
                lower[ir][it_next],
                lower[ir + 1][it_next],
                upper[ir + 1][it_next],
                upper[ir][it_next],
            ]);
        }
    }
}

/// Meshes the raised face, one layer unless the gasket edges are refined. `back` lies on the ring front.
fn emit_raised_face(
    builder: &mut Tet10Builder,
    radii: &[f64],
    thetas: &[f64],
    height: f64,
    back: &[Vec<u32>],
    sizes: &SizeField,
    n_theta: usize,
) {
    let z = sizes.refine(&[0.0, height]);
    let mut lower = builder.alloc_grid_layer(radii, thetas, 0.0);
    for &zi in &z[1..z.len() - 1] {
        let upper = builder.alloc_grid_layer(radii, thetas, zi);
        emit_slab(builder, &lower, &upper, n_theta);
        lower = upper;
    }
    emit_slab(builder, &lower, &back[..radii.len()], n_theta);
}

struct BuiltBody {
    /// Radius of the nut seats; smaller than the nut where they would not fit.
    seat_r: f64,
    socket: Option<SwGapMetadata>,
    slip_on: Option<SlipOnMeta>,
    /// Layers through the hub wall and through the ring thickness.
    wall_layers: usize,
    ring_layers: usize,
    lines: RingLines,
    cover: Option<BlindCoverBody>,
}

/// Builds any flange type over `n_theta` steps of the sector, and the blind cover if there is one.
fn build_joint_bodies(
    builder: &mut Tet10Builder,
    config: &FlangeMeshConfig,
    n_theta: usize,
    sector_angle_rad: f64,
    periodic: bool,
) -> Result<BuiltBody, FlangeMeshError> {
    if let Some(l) = &config.local_refinement {
        l.validate()?;
    }
    let (rw, ra, ha, _, stub_layers) = resolve_density_params(config.density);
    let req_decay = compute_pipe_decay_length_m(&config.geometry);
    let stub_len = config.pipe_stub_length_m.unwrap_or(req_decay).max(req_decay);
    let mut body = match config.geometry.flange_type {
        FlangeType::SocketWeld => build_socket_weld_mesh(
            builder, config, n_theta, sector_angle_rad, periodic, rw, ra, stub_layers, stub_len,
        ),
        FlangeType::SlipOn => build_slip_on_mesh(builder, config, n_theta, sector_angle_rad, periodic, (rw, ra, ha), stub_len),
        _ => build_weld_neck_mesh(
            builder, config, n_theta, sector_angle_rad, periodic, rw, ra, ha, stub_layers, stub_len,
        ),
    }?;
    body.cover = config
        .geometry
        .blind_cover
        .as_ref()
        .map(|cover| blind_cover::emit(builder, config, cover, &body.lines, n_theta, sector_angle_rad));
    Ok(body)
}

/// Outside radius of the meshed raised face. The rim outside the gasket carries no load, so where it
/// reaches under the nut seats it is cut back to make room for the elements round the bolt holes.
fn raised_face_edge_m(config: &FlangeMeshConfig) -> f64 {
    let spec = &config.geometry;
    let edge = 0.5 * spec.raised_face_od_m;
    let clear = 0.5 * spec.bolt_circle_c_m - 1.3 * bolt_seat_radius(spec);
    if let Some(groove) = ring_joint::groove_of(spec).filter(|_| config.mesh_bolt_holes) {
        let hole_room = 0.5 * spec.bolt_circle_c_m - 1.01 * HOLE_ZONE_LEAST * NARROWEST_SEAT * 0.5 * spec.bolt_hole_dia_m;
        return edge.min(clear.max(ring_joint::wanted_face_edge_m(spec, groove)).min(hole_room.max(ring_joint::least_face_edge_m(groove))));
    }
    match &config.gasket {
        Some(g) if config.mesh_bolt_holes => edge.min(clear.max(0.5 * g.gasket_od_m)),
        _ => edge,
    }
}

/// Adds the lines the size field asks for. The zones round the bolt holes have their own element sizes.
fn refine_radii(config: &FlangeMeshConfig, field: &SizeField, radii: &[f64]) -> Vec<f64> {
    if !config.mesh_bolt_holes {
        return field.refine(radii);
    }
    let inside = 0.5 * config.geometry.bolt_circle_c_m - HOLE_ZONE_WANTED * bolt_seat_radius(&config.geometry);
    let zone = radii.iter().position(|&r| r >= inside - 1e-6).unwrap_or(0);
    let mut out = field.refine(&radii[..=zone]);
    out.extend(&radii[zone + 1..]);
    out
}

/// The bolt hole zones, if they are to be meshed.
fn bolt_hole_zone(
    config: &FlangeMeshConfig,
    radii: &[f64],
    r_hub: f64,
    sector_angle_rad: f64,
    n_theta: usize,
) -> Result<Option<BoltHoleZone>, FlangeMeshError> {
    if !config.mesh_bolt_holes {
        return Ok(None);
    }
    let spec = &config.geometry;
    let half_pitch = PI / spec.bolt_count.max(4) as f64;
    let steps = (half_pitch / sector_angle_rad * n_theta as f64).round() as usize;
    let face = if spec.raised_face_height_m > 1e-5 { raised_face_edge_m(config) } else { 0.0 };
    let gasket = config.gasket.as_ref().map_or(0.0, |g| 0.5 * g.gasket_od_m);
    // Merged mesh lines may lie a little inside the edge they stand for.
    let line = |r: f64| radii[find_station_idx(radii, r)];
    let limit = [r_hub, face, gasket].map(line).into_iter().fold(0.0, f64::max);
    BoltHoleZone::new(config, radii, limit, half_pitch, steps).map(Some)
}

// ---------- Weld Neck (WN) Structured Conformal Builder ----------

fn build_weld_neck_mesh(
    builder: &mut Tet10Builder,
    config: &FlangeMeshConfig,
    n_theta: usize,
    sector_angle_rad: f64,
    periodic: bool,
    rw: usize,
    ra: usize,
    ha: usize,
    stub_layers: usize,
    stub_len: f64,
) -> Result<BuiltBody, FlangeMeshError> {
    let (spec, gasket) = (&config.geometry, config.gasket.as_ref());
    let fillet = HubFillet::for_mesh(config)?;
    let r_i = 0.5 * spec.bore_diameter_b_m;
    let r_hub_corner = r_i + spec.hub_large_g1_m;
    // The neck stands on the ring back up to the fillet toe.
    let r_hub_base = r_hub_corner + fillet.map_or(0.0, |f| f.toe);
    let r_pipe_od = r_i + spec.hub_small_g0_m;
    let r_rf = raised_face_edge_m(config).clamp(r_i + 1e-3, 0.5 * spec.outside_diameter_a_m);
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let r_a = 0.5 * spec.outside_diameter_a_m;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let t = spec.ring_thickness_t_m;

    let z_back = h_rf + t;
    let z_taper = z_back + fillet.map_or(0.0, |f| f.height);
    let sizes = LocalSizes::new(config, (r_hub_corner, r_hub_base), fillet, z_back, z_taper);

    // 1. Build ring radial stations ensuring >= `rw` layers across [r_i, r_hub_base]
    let mut r_anchors: Vec<(f64, StationRank)> = Vec::new();
    r_anchors.extend(wall_stations(r_i, r_hub_base, rw));
    if h_rf > 1e-5 {
        r_anchors.push((r_rf, StationRank::Layer));
    }
    let groove = ring_joint::groove_of(spec);
    if let Some(g) = groove {
        r_anchors.extend(ring_joint::stations(spec, g));
    } else if let Some(g) = gasket {
        let rg_in = 0.5 * g.gasket_id_m;
        let rg_out = 0.5 * g.gasket_od_m;
        if rg_in > r_i && rg_in < r_a - 1e-3 {
            r_anchors.push((rg_in, StationRank::Edge));
        }
        if rg_out > r_i + 1e-3 && rg_out < r_a - 1e-3 {
            r_anchors.push((rg_out, StationRank::Edge));
        }
    }
    let bolt_half = (0.65 * spec.bolt_nominal_dia_m).max(0.5 * spec.bolt_hole_dia_m);
    if config.mesh_bolt_holes {
        r_anchors.extend(BoltHoleZone::stations(spec).into_iter().filter(|s| s.0 > r_hub_base + 1e-3 && s.0 < r_a - 1e-3));
    } else {
        if r_c - bolt_half > r_hub_base + 1e-3 {
            r_anchors.push((r_c - bolt_half, StationRank::Filler));
        }
        r_anchors.push((r_c, StationRank::Filler));
        if r_c + bolt_half < r_a - 1e-3 {
            r_anchors.push((r_c + bolt_half, StationRank::Filler));
        }
    }
    r_anchors.push((r_a, StationRank::Edge));
    r_anchors.extend(sizes.seat_edges.iter().map(|&r| (r, StationRank::Edge)));

    let min_r_sep = (0.0015_f64).min(0.25 * spec.hub_small_g0_m);
    let r_ring = build_sorted_stations(&r_anchors, edge_merge_m(r_rf, sector_angle_rad / n_theta as f64), min_r_sep, 0.004);
    let r_ring = refine_radii(config, &sizes.radial, &r_ring);
    let idx_hub = find_station_idx(&r_ring, r_hub_base);
    if idx_hub < MIN_THROUGH_WALL_LAYERS {
        return Err(FlangeMeshError::BuildFailed(
            "Insufficient radial wall layers across hub base.".into(),
        ));
    }
    let idx_rf = find_station_idx(&r_ring, r_rf);
    let holes = bolt_hole_zone(config, &r_ring, r_hub_base, sector_angle_rad, n_theta)?;

    // 2. Axial stations: [optional RF] -> [Flange Ring] -> [Hub fillet] -> [Tapered Hub] -> [Pipe Stub]
    let z_top = z_back + spec.hub_length_h_m;
    let z_ring = sizes.ring_axial.refine(&subdivide_span(h_rf, z_back, ra));
    let z_hub = sizes.hub_axial.refine(&subdivide_span(z_taper, z_top, ha));
    let z_stub = subdivide_span(z_top, z_top + stub_len, stub_layers);

    let n_ang_verts = if periodic { n_theta } else { n_theta + 1 };
    let thetas: Vec<f64> = (0..n_ang_verts)
        .map(|k| sector_angle_rad * (k as f64 / n_theta as f64))
        .collect();

    // Allocate flange ring axial layers
    let mut ring_layers: Vec<Vec<Vec<u32>>> = Vec::with_capacity(z_ring.len());
    for &z in &z_ring {
        ring_layers.push(builder.alloc_ring_layer(&r_ring, &thetas, z, holes.as_ref(), 0));
    }

    // Optional Raised Face connecting conformally to ring_layers[0][0..=idx_rf]
    if let Some(g) = groove {
        ring_joint::emit_grooved_face(builder, spec, g, &r_ring[..=idx_rf], &thetas, &ring_layers[0], &sizes.ring_axial, n_theta);
    } else if h_rf > 1e-5 && idx_rf >= 1 {
        emit_raised_face(builder, &r_ring[..=idx_rf], &thetas, h_rf, &ring_layers[0], &sizes.ring_axial, n_theta);
    }
    for w in ring_layers.windows(2) {
        emit_ring_slab(builder, &w[0], &w[1], n_theta, holes.as_ref());
    }
    if let Some(h) = &holes {
        h.emit(builder, &ring_layers, &z_ring, n_theta);
    }

    // Hub and pipe share the base layer with the ring back; every layer keeps the same share of the wall.
    let wall_fracs: Vec<f64> = (0..=idx_hub)
        .map(|ir| (r_ring[ir] - r_i) / (r_ring[idx_hub] - r_i).max(1e-9))
        .collect();
    // The line under the hub edge may have moved to a near one; the hub itself keeps its size.
    let r_taper = |z: f64| {
        let xi = (z - z_back) / spec.hub_length_h_m;
        r_hub_corner * (1.0 - xi) + r_pipe_od * xi
    };
    // `(outer radius, z at the bore, z at the outside)` of each layer above the ring back.
    let mut neck: Vec<(f64, f64, f64)> = Vec::new();
    if let Some(f) = fillet {
        // Equal steps round the arc outside and up the bore inside.
        let n = ((f.radius * f.angle / sizes.hub_size - 0.1).ceil() as usize).max(MIN_FILLET_ELEMENTS);
        neck.extend((1..=n).map(|k| {
            let share = k as f64 / n as f64;
            let (sin, cos) = (f.angle * share).sin_cos();
            (r_hub_base - f.radius * sin, z_back + f.height * share, z_back + f.radius * (1.0 - cos))
        }));
    }
    neck.extend(z_hub[1..].iter().map(|&z| (r_taper(z), z, z)));
    neck.extend(z_stub[1..].iter().map(|&z| (r_pipe_od, z, z)));

    let mut neck_layers: Vec<Vec<Vec<u32>>> = vec![ring_layers[ring_layers.len() - 1][..=idx_hub].to_vec()];
    for (r_out, z_in, z_out) in neck {
        let layer = wall_fracs
            .iter()
            .map(|&f| {
                let (r, z) = (r_i + f * (r_out - r_i), z_in + f * (z_out - z_in));
                thetas.iter().map(|&th| builder.add_cyl_node(r, th, z)).collect()
            })
            .collect();
        neck_layers.push(layer);
    }
    for w in neck_layers.windows(2) {
        emit_slab(builder, &w[0], &w[1], n_theta);
    }

    let seat_r = holes.map_or(bolt_seat_radius(spec), |h| h.seat_r);
    Ok(BuiltBody { seat_r, socket: None, slip_on: None, wall_layers: idx_hub, ring_layers: z_ring.len() - 1, lines: RingLines { radii: r_ring, holes }, cover: None })
}

// ---------- Socket Weld (SW) Explicit Un-Fused Gap + External Fillet Collar Builder ----------

struct SwGapMetadata {
    z_cb_bottom: f64,
    z_pipe_end: f64,
    z_hub_end: f64,
    r_pipe_od: f64,
    r_sw: f64,
    r_weld_od: f64,
    w_leg: f64,
    pipe_end_nodes: HashSet<u32>,
    cb_bottom_nodes: HashSet<u32>,
    root_notch_nodes: HashSet<u32>,
}

fn build_socket_weld_mesh(
    builder: &mut Tet10Builder,
    config: &FlangeMeshConfig,
    n_theta: usize,
    sector_angle_rad: f64,
    periodic: bool,
    rw: usize,
    ra: usize,
    stub_layers: usize,
    stub_len: f64,
) -> Result<BuiltBody, FlangeMeshError> {
    let (spec, gasket) = (&config.geometry, config.gasket.as_ref());
    let r_i = 0.5 * spec.bore_diameter_b_m;
    let r_pipe_od = r_i + spec.hub_small_g0_m;
    let r_sw = 0.5 * spec.socket_bore_dia_m.unwrap_or(spec.pipe_od_m + 0.0012);
    if r_sw <= r_pipe_od + 1e-5 {
        return Err(FlangeMeshError::BuildFailed(
            "Socket Weld counterbore radius must strictly exceed pipe OD radius for radial clearance.".into(),
        ));
    }
    let r_hub_od = r_sw + spec.hub_large_g1_m;
    let r_rf = raised_face_edge_m(config).clamp(r_i + 1e-3, 0.5 * spec.outside_diameter_a_m);
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let r_a = 0.5 * spec.outside_diameter_a_m;

    let h_rf = spec.raised_face_height_m.max(0.0);
    let t = spec.ring_thickness_t_m;
    let z_ring_back = h_rf + t;
    let z_hub_end = z_ring_back + spec.hub_length_h_m;
    let sw_depth = spec.socket_depth_m.unwrap_or(0.013);
    let sw_gap = spec.socket_axial_gap_m.unwrap_or(SOCKET_WELD_MANDATORY_GAP_M);
    let w_leg = spec
        .socket_fillet_leg_m
        .unwrap_or((1.09 * spec.hub_small_g0_m).max(SOCKET_WELD_MIN_FILLET_FLOOR_M));

    // Counterbore bottom shoulder z_cb_bot sits inside the ring/hub with positive solid wall ahead of it
    let z_cb_bottom = (z_hub_end - sw_depth).clamp(h_rf + 0.30 * t, z_hub_end - sw_gap - 0.003);
    let z_pipe_end = z_cb_bottom + sw_gap;
    if z_pipe_end >= z_hub_end - 0.001 {
        return Err(FlangeMeshError::BuildFailed(
            "Socket Weld counterbore depth too shallow to accommodate mandatory axial root gap.".into(),
        ));
    }

    // Fillet outer radius along flange hub end face z = z_hub_end
    let r_weld_od = (r_pipe_od + w_leg).min(r_hub_od);
    if r_weld_od <= r_sw + 0.001 {
        return Err(FlangeMeshError::BuildFailed(
            "Socket Weld fillet leg does not extend radially beyond counterbore radius.".into(),
        ));
    }

    let n_ang_verts = if periodic { n_theta } else { n_theta + 1 };
    let thetas: Vec<f64> = (0..n_ang_verts)
        .map(|k| sector_angle_rad * (k as f64 / n_theta as f64))
        .collect();

    let sizes = LocalSizes::new(config, (r_hub_od, r_hub_od), None, z_ring_back, z_ring_back);

    // --- BODY A: Flange Body (RF + Solid Ring ahead of counterbore + Counterbored Ring/Hub) ---
    // Radial stations of flange body:
    //   [r_i .. r_sw] (solid bore shoulder), [r_sw .. r_weld_od .. r_hub_od] (hub wall >= 2 layers),
    //   [r_hub_od .. r_a] (outer ring)
    let mut r_anchors: Vec<(f64, StationRank)> = Vec::new();
    r_anchors.extend(wall_stations(r_i, r_sw, rw));
    // Fillet-to-hub fusion zone [r_sw, r_weld_od]: 2 radial layers if hub allows, else 1
    let hub_weld_spans = if (r_weld_od - r_sw) >= 0.003 { 2 } else { 1 };
    r_anchors.extend(wall_stations(r_sw, r_weld_od, hub_weld_spans));
    if r_hub_od > r_weld_od + 0.0015 {
        r_anchors.push((r_hub_od, StationRank::Edge));
    }
    if h_rf > 1e-5 {
        r_anchors.push((r_rf, StationRank::Layer));
    }
    if let Some(g) = gasket {
        let rg_in = 0.5 * g.gasket_id_m;
        let rg_out = 0.5 * g.gasket_od_m;
        if rg_in > r_i && rg_in < r_a - 1e-3 {
            r_anchors.push((rg_in, StationRank::Edge));
        }
        if rg_out > r_i + 1e-3 && rg_out < r_a - 1e-3 {
            r_anchors.push((rg_out, StationRank::Edge));
        }
    }
    let bolt_half = (0.65 * spec.bolt_nominal_dia_m).max(0.5 * spec.bolt_hole_dia_m);
    if config.mesh_bolt_holes {
        r_anchors.extend(BoltHoleZone::stations(spec).into_iter().filter(|s| s.0 > r_hub_od + 1e-3 && s.0 < r_a - 1e-3));
    } else {
        if r_c - bolt_half > r_hub_od + 1e-3 {
            r_anchors.push((r_c - bolt_half, StationRank::Filler));
        }
        r_anchors.push((r_c, StationRank::Filler));
        if r_c + bolt_half < r_a - 1e-3 {
            r_anchors.push((r_c + bolt_half, StationRank::Filler));
        }
    }
    r_anchors.push((r_a, StationRank::Edge));
    r_anchors.extend(sizes.seat_edges.iter().map(|&r| (r, StationRank::Edge)));

    let min_r_sep = (0.0010_f64).min(0.25 * spec.hub_small_g0_m);
    let r_flange = build_sorted_stations(&r_anchors, edge_merge_m(r_rf, sector_angle_rad / n_theta as f64), min_r_sep, 0.004);
    let r_flange = refine_radii(config, &sizes.radial, &r_flange);
    let idx_sw = find_station_idx(&r_flange, r_sw);
    let idx_weld_od = find_station_idx(&r_flange, r_weld_od);
    let idx_hub_od = find_station_idx(&r_flange, r_hub_od);
    let idx_rf = find_station_idx(&r_flange, r_rf);
    let holes = bolt_hole_zone(config, &r_flange, r_hub_od, sector_angle_rad, n_theta)?;

    // Axial stations in Flange Ring: split cleanly at z_cb_bottom if counterbore enters ring
    let cb_in_ring = z_cb_bottom < z_ring_back - 1e-4;
    let cb_in_hub = z_cb_bottom > z_ring_back + 1e-4;
    let mut z_ring_pts: Vec<f64> = Vec::new();
    if cb_in_ring {
        let n1 = (ra / 2).max(1);
        let n2 = (ra - n1).max(1);
        z_ring_pts.extend(subdivide_span(h_rf, z_cb_bottom, n1));
        z_ring_pts.extend(subdivide_span(z_cb_bottom, z_ring_back, n2).into_iter().skip(1));
    } else {
        z_ring_pts.extend(subdivide_span(h_rf, z_ring_back, ra));
    }
    let z_ring_pts = sizes.ring_axial.refine(&z_ring_pts);
    let idx_z_cb_ring = if cb_in_ring {
        find_station_idx(&z_ring_pts, z_cb_bottom)
    } else {
        z_ring_pts.len() - 1
    };

    // Allocate ring layers: full radial [0..r_flange.len()] up to z_cb_bottom,
    // counterbored [idx_sw..r_flange.len()] strictly beyond z_cb_bottom.
    let mut ring_layers: Vec<(usize, Vec<Vec<u32>>)> = Vec::with_capacity(z_ring_pts.len());
    for (iz, &z) in z_ring_pts.iter().enumerate() {
        let r_start = if cb_in_ring && iz > idx_z_cb_ring { idx_sw } else { 0 };
        ring_layers.push((r_start, builder.alloc_ring_layer(&r_flange[r_start..], &thetas, z, holes.as_ref(), r_start)));
    }
    if let Some(h) = &holes {
        // The zones lie outside the counterbore; pad the counterbored layers back to all radial lines.
        let full: Vec<Vec<Vec<u32>>> = ring_layers
            .iter()
            .map(|(start, grid)| {
                let mut lines = vec![vec![NO_NODE; n_ang_verts]; *start];
                lines.extend(grid.iter().cloned());
                lines
            })
            .collect();
        h.emit(builder, &full, &z_ring_pts, n_theta);
    }

    let mut cb_bottom_nodes = HashSet::new();
    if !cb_in_hub {
        for ir in 0..=idx_sw {
            for &nid in &ring_layers[idx_z_cb_ring].1[ir] {
                cb_bottom_nodes.insert(nid);
            }
        }
    }

    // Optional Raised Face at z = 0
    if h_rf > 1e-5 && idx_rf >= 1 {
        emit_raised_face(builder, &r_flange[..=idx_rf], &thetas, h_rf, &ring_layers[0].1, &sizes.ring_axial, n_theta);
    }

    // Emit Flange Ring hexes (skipping counterbore cavity where r_start == idx_sw)
    for iz in 0..(z_ring_pts.len() - 1) {
        let (s0, ref g0) = ring_layers[iz];
        let (s1, ref g1) = ring_layers[iz + 1];
        let r_lo = s0.max(s1);
        for ir_abs in r_lo..(r_flange.len() - 1) {
            let i0 = ir_abs - s0;
            let i1 = ir_abs - s1;
            for it in (0..n_theta).filter(|&it| !holes.is_some_and(|h| h.covers_cell(ir_abs, it))) {
                let it_next = (it + 1) % n_ang_verts;
                let h = [
                    g0[i0][it],
                    g0[i0 + 1][it],
                    g1[i1 + 1][it],
                    g1[i1][it],
                    g0[i0][it_next],
                    g0[i0 + 1][it_next],
                    g1[i1 + 1][it_next],
                    g1[i1][it_next],
                ];
                builder.emit_hex(h);
            }
        }
    }

    // Socket Hub Collar: from z_ring_back to z_hub_end (handles shallow Cl 1500 counterbore inside hub too)
    let mut z_hub_pts: Vec<f64> = Vec::new();
    if cb_in_hub {
        z_hub_pts.push(z_ring_back);
        z_hub_pts.push(z_cb_bottom);
        z_hub_pts.extend(subdivide_span(z_cb_bottom, z_hub_end, 2).into_iter().skip(1));
    } else {
        z_hub_pts.extend(subdivide_span(z_ring_back, z_hub_end, 2));
    }
    let z_hub_pts = sizes.hub_axial.refine(&z_hub_pts);
    let idx_z_cb_hub = if cb_in_hub { find_station_idx(&z_hub_pts, z_cb_bottom) } else { 0usize };
    let mut hub_layers: Vec<(usize, Vec<Vec<u32>>)> = Vec::with_capacity(z_hub_pts.len());
    {
        let (s_back, ref g_back) = ring_layers[z_ring_pts.len() - 1];
        let start_abs = if cb_in_hub { 0 } else { idx_sw };
        let slice_start = start_abs - s_back;
        let slice_end = idx_hub_od - s_back;
        hub_layers.push((start_abs, g_back[slice_start..=slice_end].to_vec()));
    }
    for iz in 1..z_hub_pts.len() {
        let r_start = if cb_in_hub && iz <= idx_z_cb_hub { 0 } else { idx_sw };
        hub_layers.push((r_start, builder.alloc_grid_layer(&r_flange[r_start..=idx_hub_od], &thetas, z_hub_pts[iz])));
    }
    if cb_in_hub {
        for ir in 0..=idx_sw {
            for &nid in &hub_layers[idx_z_cb_hub].1[ir] {
                cb_bottom_nodes.insert(nid);
            }
        }
    }
    for iz in 0..(z_hub_pts.len() - 1) {
        let (s0, ref g0) = hub_layers[iz];
        let (s1, ref g1) = hub_layers[iz + 1];
        let r_lo = s0.max(s1);
        for ir_abs in r_lo..idx_hub_od {
            let i0 = ir_abs - s0;
            let i1 = ir_abs - s1;
            for it in 0..n_theta {
                let it_next = (it + 1) % n_ang_verts;
                let h = [
                    g0[i0][it],
                    g0[i0 + 1][it],
                    g1[i1 + 1][it],
                    g1[i1][it],
                    g0[i0][it_next],
                    g0[i0 + 1][it_next],
                    g1[i1 + 1][it_next],
                    g1[i1][it_next],
                ];
                builder.emit_hex(h);
            }
        }
    }

    // --- BODY B: Inserted Pipe + Stub (Completely Disjoint inside Counterbore!) ---
    // Pipe runs from z_pipe_end (= z_cb_bottom + 1.6mm gap) -> z_hub_end -> z_hub_end + w_leg -> z_hub_end + w_leg + stub_len
    let r_pipe = subdivide_span(r_i, r_pipe_od, rw);
    let fillet_n = (idx_weld_od - idx_sw) + 1; // N = m + 1 so fillet matches every hub radial station!

    let mut z_pipe_pts: Vec<f64> = Vec::new();
    // Inside socket: 2 axial layers from z_pipe_end to z_hub_end
    z_pipe_pts.extend(subdivide_span(z_pipe_end, z_hub_end, 2));
    let idx_pipe_hub_end = z_pipe_pts.len() - 1;
    // Across external fillet weld collar: `fillet_n` axial layers from z_hub_end to z_hub_end + w_leg
    z_pipe_pts.extend(
        subdivide_span(z_hub_end, z_hub_end + w_leg, fillet_n)
            .into_iter()
            .skip(1),
    );
    let _idx_pipe_weld_toe = z_pipe_pts.len() - 1;
    // Pipe decay stub beyond fillet toe
    z_pipe_pts.extend(
        subdivide_span(z_hub_end + w_leg, z_hub_end + w_leg + stub_len, stub_layers)
            .into_iter()
            .skip(1),
    );

    let mut pipe_layers: Vec<Vec<Vec<u32>>> = Vec::with_capacity(z_pipe_pts.len());
    for &z in &z_pipe_pts {
        pipe_layers.push(builder.alloc_grid_layer(&r_pipe, &thetas, z));
    }

    let mut pipe_end_nodes = HashSet::new();
    for ir in 0..r_pipe.len() {
        for &nid in &pipe_layers[0][ir] {
            pipe_end_nodes.insert(nid);
        }
    }

    for iz in 0..(z_pipe_pts.len() - 1) {
        for ir in 0..(r_pipe.len() - 1) {
            for it in 0..n_theta {
                let it_next = (it + 1) % n_ang_verts;
                let h = [
                    pipe_layers[iz][ir][it],
                    pipe_layers[iz][ir + 1][it],
                    pipe_layers[iz + 1][ir + 1][it],
                    pipe_layers[iz + 1][ir][it],
                    pipe_layers[iz][ir][it_next],
                    pipe_layers[iz][ir + 1][it_next],
                    pipe_layers[iz + 1][ir + 1][it_next],
                    pipe_layers[iz + 1][ir][it_next],
                ];
                builder.emit_hex(h);
            }
        }
    }

    // --- BODY C: Conformal N x N External Fillet Weld Collar (ONLY Connection between A & B!) ---
    // Base row j = 0 (at z = z_hub_end):
    //   i = 0: pipe OD node at (r_pipe_od, z_hub_end)  [shared with Body B!]
    //   i = 1..=N: flange hub end nodes at r_flange[idx_sw..=idx_weld_od] [shared with Body A!]
    // Left col i = 0 (at r = r_pipe_od):
    //   j = 0..=N: pipe OD nodes at z_pipe_pts[idx_pipe_hub_end..=idx_pipe_weld_toe] [shared with Body B!]
    // Interior / hypotenuse nodes (i >= 1, j >= 1, i + j <= N): newly allocated smooth triangular grid!
    let mut fgrid: Vec<Vec<Option<Vec<u32>>>> = vec![vec![None; fillet_n + 1]; fillet_n + 1];

    // Row j = 0 (base at z = z_hub_end)
    fgrid[0][0] = Some(pipe_layers[idx_pipe_hub_end][rw].clone());
    let hub_end_layer = &hub_layers[hub_layers.len() - 1].1;
    for m in 0..=(idx_weld_od - idx_sw) {
        fgrid[m + 1][0] = Some(hub_end_layer[m].clone());
    }

    // Col i = 0 (pipe OD along z in [z_hub_end, z_hub_end + w_leg])
    for j in 1..=fillet_n {
        fgrid[0][j] = Some(pipe_layers[idx_pipe_hub_end + j][rw].clone());
    }

    // Interior & hypotenuse nodes of the N x N right triangle
    for j in 1..fillet_n {
        let z_j = z_pipe_pts[idx_pipe_hub_end + j];
        let frac_j = (j as f64) / (fillet_n as f64);
        let r_max_j = r_pipe_od + (r_weld_od - r_pipe_od) * (1.0 - frac_j);
        let max_i = fillet_n - j;
        for i in 1..=max_i {
            let frac_i = (i as f64) / (max_i as f64);
            let r_ij = r_pipe_od + (r_max_j - r_pipe_od) * frac_i;
            let mut ring_nodes = Vec::with_capacity(n_ang_verts);
            for &th in &thetas {
                ring_nodes.push(builder.add_cyl_node(r_ij, th, z_j));
            }
            fgrid[i][j] = Some(ring_nodes);
        }
    }

    // Emit conformal Quads (i + j <= N - 2) as Hexes and Hypotenuse Triangles (i + j == N - 1) as Wedges
    for j in 0..fillet_n {
        for i in 0..(fillet_n - j) {
            let n00 = fgrid[i][j].as_ref().unwrap();
            let n10 = fgrid[i + 1][j].as_ref().unwrap();
            let n01 = fgrid[i][j + 1].as_ref().unwrap();
            if i + j <= fillet_n - 2 {
                let n11 = fgrid[i + 1][j + 1].as_ref().unwrap();
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    let h = [
                        n00[it],
                        n10[it],
                        n11[it],
                        n01[it],
                        n00[it_next],
                        n10[it_next],
                        n11[it_next],
                        n01[it_next],
                    ];
                    builder.emit_hex(h);
                }
            } else {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    let w = [
                        n00[it],
                        n10[it],
                        n01[it],
                        n00[it_next],
                        n10[it_next],
                        n01[it_next],
                    ];
                    builder.emit_wedge(w);
                }
            }
        }
    }

    // Tag the root-gap notch ring at (r_pipe_od..r_sw, z = z_hub_end) so Part 5 flags it as peak-only
    let mut root_notch_nodes = HashSet::new();
    for &nid in fgrid[0][0].as_ref().unwrap() {
        root_notch_nodes.insert(nid);
    }
    for &nid in fgrid[1][0].as_ref().unwrap() {
        root_notch_nodes.insert(nid);
    }

    let socket = SwGapMetadata {
        z_cb_bottom,
        z_pipe_end,
        z_hub_end,
        r_pipe_od,
        r_sw,
        r_weld_od,
        w_leg,
        pipe_end_nodes,
        cb_bottom_nodes,
        root_notch_nodes,
    };
    let seat_r = holes.map_or(bolt_seat_radius(spec), |h| h.seat_r);
    Ok(BuiltBody { seat_r, socket: Some(socket), slip_on: None, wall_layers: idx_hub_od - idx_sw, ring_layers: z_ring_pts.len() - 1, lines: RingLines { radii: r_flange, holes }, cover: None })
}

// ---------- Exterior Skin, Conformance Audit & NamedRegionSet Extraction ----------

struct BoundaryFaceTri6 {
    corners: [u32; 3],
    mids: [u32; 3],
    corner_xyz: [[f64; 3]; 3],
    corner_r: [f64; 3],
    area: f64,
    normal: [f64; 3],
    centroid_r: f64,
    centroid_theta: f64,
    centroid_z: f64,
}

fn extract_exterior_tri6_and_audit(
    builder: &Tet10Builder,
) -> (Vec<BoundaryFaceTri6>, usize, f64, usize) {
    let mut min_sj = f64::INFINITY;
    let mut inverted = 0usize;

    // Key = sorted 3 corner node IDs -> (count, outward_tri6_corners, mids)
    let mut face_map: HashMap<[u32; 3], (usize, [u32; 3], [u32; 3])> =
        HashMap::with_capacity(builder.tets.len() * 2);

    for tet in &builder.tets {
        let p0 = builder.xyz(tet[0]);
        let p1 = builder.xyz(tet[1]);
        let p2 = builder.xyz(tet[2]);
        let p3 = builder.xyz(tet[3]);
        let sj = scaled_jacobian_tet(p0, p1, p2, p3);
        if sj < min_sj {
            min_sj = sj;
        }
        if sj <= 0.0 {
            inverted += 1;
        }

        for &[la, lb, lc] in &TET_LOCAL_FACES {
            let na = tet[la];
            let nb = tet[lb];
            let nc = tet[lc];
            let mut key = [na, nb, nc];
            key.sort_unstable();
            let entry = face_map.entry(key).or_insert_with(|| {
                let mab = tet[gmsh_tet10_mid_slot(la, lb)];
                let mbc = tet[gmsh_tet10_mid_slot(lb, lc)];
                let mca = tet[gmsh_tet10_mid_slot(lc, la)];
                (0, [na, nb, nc], [mab, mbc, mca])
            });
            entry.0 += 1;
        }
    }

    let mut non_conforming = 0usize;
    let mut ext_faces = Vec::new();
    for (_, (count, corners, mids)) in face_map {
        if count > 2 {
            non_conforming += 1;
        }
        if count == 1 {
            let pa = builder.xyz(corners[0]);
            let pb = builder.xyz(corners[1]);
            let pc = builder.xyz(corners[2]);
            let (area, normal) = tri_area_normal(pa, pb, pc);
            let cx = (pa[0] + pb[0] + pc[0]) / 3.0;
            let cy = (pa[1] + pb[1] + pc[1]) / 3.0;
            let cz = (pa[2] + pb[2] + pc[2]) / 3.0;
            let cr = cx.hypot(cy);
            let mut cth = cy.atan2(cx);
            if cth < 0.0 {
                cth += 2.0 * PI;
            }
            ext_faces.push(BoundaryFaceTri6 {
                corners,
                mids,
                corner_xyz: [pa, pb, pc],
                corner_r: [pa[0].hypot(pa[1]), pb[0].hypot(pb[1]), pc[0].hypot(pc[1])],
                area,
                normal,
                centroid_r: cr,
                centroid_theta: cth,
                centroid_z: cz,
            });
        }
    }

    (
        ext_faces,
        non_conforming,
        if min_sj.is_finite() { min_sj } else { 0.0 },
        inverted,
    )
}

fn push_region(
    regions: &mut Vec<FlangeNamedRegion>,
    name: &str,
    faces: &[&BoundaryFaceTri6],
    normal_hint: Option<[f64; 3]>,
) {
    let mut nodes = BTreeSet::new();
    let mut tri6 = Vec::with_capacity(faces.len() * 6);
    let mut area = 0.0;
    for f in faces {
        for &n in &f.corners {
            nodes.insert(n);
        }
        for &m in &f.mids {
            nodes.insert(m);
        }
        tri6.extend_from_slice(&[
            f.corners[0],
            f.corners[1],
            f.corners[2],
            f.mids[0],
            f.mids[1],
            f.mids[2],
        ]);
        area += f.area;
    }
    regions.push(FlangeNamedRegion {
        name: name.to_string(),
        node_indices: nodes.into_iter().collect(),
        tri6_indices: tri6,
        face_count: faces.len(),
        area_m2: area,
        outward_normal_hint: normal_hint,
    });
}

/// Verifies via topological graph BFS that the Socket Weld pipe end face and counterbore
/// bottom shoulder share ZERO nodes and are connected ONLY through the external fillet weld collar.
fn verify_sw_gap_unfused(builder: &Tet10Builder, sw: &SwGapMetadata) -> bool {
    // 1. Direct node intersection must be empty
    if sw.pipe_end_nodes.iter().any(|n| sw.cb_bottom_nodes.contains(n)) {
        return false;
    }
    // 2. Minimum Euclidean distance between pipe_end_nodes and cb_bottom_nodes must be >= 0.9 * axial gap
    let mut min_dz = f64::INFINITY;
    for &pn in &sw.pipe_end_nodes {
        let pz = builder.xyz(pn)[2];
        for &cn in &sw.cb_bottom_nodes {
            let cz = builder.xyz(cn)[2];
            min_dz = min_dz.min((pz - cz).abs());
        }
    }
    let expected_gap = (sw.z_pipe_end - sw.z_cb_bottom).abs();
    if min_dz + 1e-6 < expected_gap {
        return false;
    }
    // 3. Removing all nodes at z >= z_hub_end - 1e-6 (the external fillet collar) must disconnect
    //    `pipe_end_nodes` from `cb_bottom_nodes` completely!
    let mut adj: HashMap<u32, Vec<u32>> = HashMap::new();
    for tet in &builder.tets {
        for i in 0..4 {
            for j in (i + 1)..4 {
                adj.entry(tet[i]).or_default().push(tet[j]);
                adj.entry(tet[j]).or_default().push(tet[i]);
            }
        }
    }
    let mut visited: HashSet<u32> = HashSet::new();
    let mut queue: VecDeque<u32> = VecDeque::new();
    for &start in &sw.pipe_end_nodes {
        if builder.xyz(start)[2] < sw.z_hub_end - 1e-6 {
            visited.insert(start);
            queue.push_back(start);
        }
    }
    while let Some(u) = queue.pop_front() {
        if sw.cb_bottom_nodes.contains(&u) {
            return false; // Short-circuited across the internal gap!
        }
        if let Some(nbrs) = adj.get(&u) {
            for &v in nbrs {
                if !visited.contains(&v) && builder.xyz(v)[2] < sw.z_hub_end - 1e-6 {
                    visited.insert(v);
                    queue.push_back(v);
                }
            }
        }
    }
    true
}

/// Generates a complete, conformal, positive-Jacobian quadratic Tet10 mesh for any Weld Neck,
/// Slip-On or Socket Weld `FlangeGeometrySpec` (catalog or custom-modified), complete with
/// `NamedRegionSet` Tri6 faces, pre-placed Part 5 SCLs, `beam_to_solid.rs` coupling metadata,
/// and quality/memory audits.
pub fn generate_flange_tet10_mesh(
    config: &FlangeMeshConfig,
) -> Result<FlangeTet10Mesh, FlangeMeshError> {
    validate_flange_geometry(&config.geometry)
        .map_err(|e| FlangeMeshError::InvalidGeometry(e.to_string()))?;

    let spec = &config.geometry;
    let resolved_sector = select_flange_sector_mode(config.sector_mode, &config.load_hint);
    if spec.blind_cover.is_some() && resolved_sector != ResolvedSectorMode::SingleBoltHalfSector {
        return Err(FlangeMeshError::InvalidGeometry(
            "A blind cover carries no piping loads, so every bolt pitch is alike: use the model of half a bolt pitch.".into(),
        ));
    }
    let ang = resolve_density_params(config.density).3;
    let (sector_angle_rad, n_theta, periodic) =
        resolve_angular_grid(spec, resolved_sector, ang, config.mesh_bolt_holes);

    let req_decay = compute_pipe_decay_length_m(spec);
    let stub_len = config.pipe_stub_length_m.unwrap_or(req_decay).max(req_decay);

    let mut builder = Tet10Builder::new();
    let BuiltBody { seat_r: bolt_spot_rad, socket: sw_meta, slip_on, wall_layers, ring_layers, cover, lines: _ } =
        build_joint_bodies(&mut builder, config, n_theta, sector_angle_rad, periodic)?;

    let (ext_faces, non_conforming, min_sj, inverted) = extract_exterior_tri6_and_audit(&builder);
    if inverted > 0 || min_sj <= 0.0 {
        return Err(FlangeMeshError::QualityAuditFailed(format!(
            "Generated mesh contains {inverted} inverted/degenerate Tet10 elements (min scaled Jacobian = {min_sj:.4})."
        )));
    }
    if non_conforming > 0 {
        return Err(FlangeMeshError::QualityAuditFailed(format!(
            "Detected {non_conforming} non-conforming interior faces."
        )));
    }

    // Extract exterior corner skin triangles for GPU rendering
    let mut boundary_tri_indices = Vec::with_capacity(ext_faces.len() * 3);
    for f in &ext_faces {
        boundary_tri_indices.extend_from_slice(&f.corners);
    }

    // --- Tag NamedRegionSets ---
    let r_i = 0.5 * spec.bore_diameter_b_m;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let z_ring_back = h_rf + spec.ring_thickness_t_m;
    let z_max = builder
        .cyl_coords
        .iter()
        .map(|c| c[2])
        .fold(0.0_f64, f64::max);

    let (gasket_r_min, gasket_r_max) = match &config.gasket {
        Some(g) => (0.5 * g.gasket_id_m, 0.5 * g.gasket_od_m),
        None => (
            (r_i + 0.002).min(0.5 * spec.raised_face_od_m - 0.002),
            0.5 * spec.raised_face_od_m,
        ),
    };
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let bolt_pitch_rad = 2.0 * PI / (spec.bolt_count.max(4) as f64);

    let mut wetted_bore = Vec::new();
    let mut wetted_face = Vec::new();
    let mut gasket_band = Vec::new();
    let mut bolt_spots = Vec::new();
    let mut pipe_cut = Vec::new();
    let mut sym_start = Vec::new();
    let mut sym_end = Vec::new();
    let mut sw_fillet_surf = Vec::new();
    let mut sw_gap_pipe_end = Vec::new();
    let mut sw_gap_cb_bot = Vec::new();

    let tol_z = 2e-4;
    let tol_r = 2.5e-4;
    let end_nx = -sector_angle_rad.sin();
    let end_ny = sector_angle_rad.cos();

    // Use the mesh lines that carry the gasket edges, so that both triangles of a quad strip fall on
    // the same side of an edge.
    let front_line = |target: f64| {
        ext_faces
            .iter()
            .filter(|f| f.corner_xyz.iter().all(|p| p[2].abs() < tol_z) && f.normal[2] < -0.9)
            .flat_map(|f| f.corner_r)
            .min_by(|a, b| (a - target).abs().total_cmp(&(b - target).abs()))
            .unwrap_or(target)
    };
    let (gasket_r_min, gasket_r_max) = (front_line(gasket_r_min), front_line(gasket_r_max));

    // Whether a face on the back of the ring belongs to a nut seat.
    let on_seat = |f: &BoundaryFaceTri6| {
        let dr = (f.centroid_r - r_c).abs();
        // Bolt #0 sits at theta = 0 (straddling the sector symmetry plane for SingleBoltHalfSector)
        let nearest_k = (f.centroid_theta / bolt_pitch_rad).round();
        let bolt_th = nearest_k * bolt_pitch_rad;
        let arc_dist = r_c * (f.centroid_theta - bolt_th).abs();
        if config.mesh_bolt_holes {
            let (sin, cos) = bolt_th.sin_cos();
            f.corner_xyz.iter().all(|p| (p[0] - r_c * cos).hypot(p[1] - r_c * sin) <= bolt_spot_rad + 1e-6)
        } else {
            dr.hypot(arc_dist) <= bolt_spot_rad * 1.35 || dr <= bolt_spot_rad
        }
    };

    let groove = ring_joint::groove_of(spec);
    let mut on_cover = Vec::new();
    for f in &ext_faces {
        // 0. Exact planar symmetry planes (non-periodic sectors)
        if !periodic {
            if f.corner_xyz.iter().all(|p| p[1].abs() < tol_r && p[0] >= -tol_r)
                && f.normal[1] < -0.9
            {
                sym_start.push(f);
            }
            let dot_end = f.normal[0] * end_nx + f.normal[1] * end_ny;
            if f.corner_xyz
                .iter()
                .all(|p| {
                    // In a 180 deg model both planes are y = 0; the end plane is the side at x < 0.
                    (p[0] * end_nx + p[1] * end_ny).abs() < tol_r && p[0] * end_ny - p[1] * end_nx >= -tol_r
                })
                && dot_end > 0.9
            {
                sym_end.push(f);
            }
        }
        if cover.as_ref().is_some_and(|c| f.centroid_z < 0.5 * c.front_z_m) {
            on_cover.push(f);
            continue;
        }
        if let Some(g) = groove {
            let corners = std::array::from_fn(|k| (f.corner_r[k], f.corner_xyz[k][2]));
            if ring_joint::is_contact(g, corners) {
                gasket_band.push(f);
            }
            if ring_joint::is_wet(spec, g, corners, f.normal[2]) {
                wetted_face.push(f);
            }
        }
        // 1. Wetted bore: all 3 corner vertices lie on exact inner bore radius r_i (immune to curved chord sag)
        if f.corner_r.iter().all(|&r| (r - r_i).abs() < tol_r) && f.normal[2].abs() < 0.25 {
            wetted_bore.push(f);
        }
        // 2. Gasket contact band: front face z == 0 within [gasket_r_min, gasket_r_max]
        if groove.is_none()
            && f.corner_xyz.iter().all(|p| p[2].abs() < tol_z)
            && f.normal[2] < -0.9
            && f.corner_r.iter().all(|&r| r >= gasket_r_min - tol_r && r <= gasket_r_max + tol_r)
        {
            gasket_band.push(f);
        }
        // 2b. Pressurized front face between the bore and the gasket ID (hydrostatic force H_T)
        if groove.is_none()
            && f.corner_xyz.iter().all(|p| p[2].abs() < tol_z)
            && f.normal[2] < -0.9
            && f.corner_r.iter().all(|&r| r <= gasket_r_min + tol_r)
        {
            wetted_face.push(f);
        }
        // 3. Bolt bearing spots: back of flange ring z == z_ring_back around each bolt center
        if f.corner_xyz.iter().all(|p| (p[2] - z_ring_back).abs() < 1e-6) && f.normal[2] > 0.9 && on_seat(f) {
            bolt_spots.push(f);
        }
        // 4. Pipe cut face: z == z_max facing +z
        if f.corner_xyz.iter().all(|p| (p[2] - z_max).abs() < tol_z) && f.normal[2] > 0.9 {
            pipe_cut.push(f);
        }
        if slip_on.as_ref().is_some_and(|so| so.wets(&f.corner_xyz, f.normal)) {
            wetted_face.push(f);
        }
        // 6. Socket Weld specialized regions
        if let Some(sw) = &sw_meta {
            if (f.centroid_z - sw.z_pipe_end).abs() < tol_z
                && f.normal[2] < -0.9
                && f.centroid_r <= sw.r_pipe_od + tol_r
            {
                sw_gap_pipe_end.push(f);
            }
            if (f.centroid_z - sw.z_cb_bottom).abs() < tol_z
                && f.normal[2] > 0.9
                && f.centroid_r <= sw.r_sw + tol_r
            {
                sw_gap_cb_bot.push(f);
            }
            if f.centroid_z > sw.z_hub_end + 1e-5
                && f.centroid_z < sw.z_hub_end + sw.w_leg - 1e-5
                && f.centroid_r > sw.r_pipe_od + 1e-5
                && f.normal[2] > 0.25
            {
                sw_fillet_surf.push(f);
            }
            // The socket crevice is open to the bore, so pressure also acts on the pipe end, the
            // counterbore bottom and the walls of the radial clearance up to the weld root.
            let in_plane_theta = [-f.centroid_theta.sin(), f.centroid_theta.cos()];
            let faces_theta = f.normal[0] * in_plane_theta[0] + f.normal[1] * in_plane_theta[1];
            if f.corner_xyz
                .iter()
                .all(|p| p[2] > sw.z_cb_bottom - tol_z && p[2] < sw.z_hub_end + tol_z)
                && f.corner_r.iter().all(|&r| r > r_i - tol_r && r < sw.r_sw + tol_r)
                && f.corner_r.iter().any(|&r| r > r_i + tol_r)
                && faces_theta.abs() < 0.3
            {
                wetted_face.push(f);
            }
        }
    }

    let mut named_regions = Vec::new();
    push_region(&mut named_regions, "wetted_bore", &wetted_bore, None);
    if !wetted_face.is_empty() {
        push_region(&mut named_regions, WETTED_FACE_REGION, &wetted_face, None);
    }
    push_region(
        &mut named_regions,
        "gasket_contact_band",
        &gasket_band,
        if groove.is_none() { Some([0.0, 0.0, -1.0]) } else { None },
    );
    push_region(
        &mut named_regions,
        "bolt_bearing_spots",
        &bolt_spots,
        Some([0.0, 0.0, 1.0]),
    );
    push_region(
        &mut named_regions,
        "pipe_cut_face",
        &pipe_cut,
        Some([0.0, 0.0, 1.0]),
    );
    if !periodic {
        push_region(
            &mut named_regions,
            "symmetry_plane_start",
            &sym_start,
            Some([0.0, -1.0, 0.0]),
        );
        push_region(
            &mut named_regions,
            "symmetry_plane_end",
            &sym_end,
            Some([-sector_angle_rad.sin(), sector_angle_rad.cos(), 0.0]),
        );
    }

    if let Some(c) = &cover {
        blind_cover::tag_regions(&mut named_regions, config, c, &on_cover, (gasket_r_min, gasket_r_max), on_seat);
    }

    let mut sw_gap_verified = None;
    let mut sw_gap_measured = None;
    if let Some(sw) = &sw_meta {
        let unfused = verify_sw_gap_unfused(&builder, sw);
        sw_gap_verified = Some(unfused);
        sw_gap_measured = Some(sw.z_pipe_end - sw.z_cb_bottom);
        if !unfused {
            return Err(FlangeMeshError::QualityAuditFailed(
                "Socket Weld internal 1.6 mm root gap failed topological un-fused audit.".into(),
            ));
        }
        push_region(&mut named_regions, "sw_fillet_weld_surface", &sw_fillet_surf, None);
        push_region(
            &mut named_regions,
            "sw_root_gap_pipe_end",
            &sw_gap_pipe_end,
            Some([0.0, 0.0, -1.0]),
        );
        push_region(
            &mut named_regions,
            "sw_root_gap_socket_bottom",
            &sw_gap_cb_bot,
            Some([0.0, 0.0, 1.0]),
        );
        let mut notch_sorted: Vec<u32> = sw.root_notch_nodes.iter().copied().collect();
        notch_sorted.sort_unstable();
        named_regions.push(FlangeNamedRegion {
            name: "sw_root_gap_notch_nodes".into(),
            node_indices: notch_sorted,
            tri6_indices: Vec::new(),
            face_count: 0,
            area_m2: 0.0,
            outward_normal_hint: None,
        });
    }

    // Verify all mandatory regions resolved non-empty
    let mut required_names = vec!["wetted_bore", "gasket_contact_band", "bolt_bearing_spots", "pipe_cut_face"];
    if cover.is_some() {
        required_names.extend([COVER_GASKET_REGION, COVER_WETTED_REGION, COVER_BOLT_REGION]);
    }
    let all_required_non_empty = required_names.iter().all(|req| {
        named_regions
            .iter()
            .find(|r| r.name == *req)
            .map_or(false, |r| !r.node_indices.is_empty() && r.face_count > 0)
    });
    if !all_required_non_empty {
        return Err(FlangeMeshError::QualityAuditFailed(
            "One or more mandatory NamedRegionSet physical groups resolved empty.".into(),
        ));
    }

    // --- Pre-Placed ASME VIII-2 Part 5 Stress Classification Lines (SCLs) ---
    let mut part5_scls = Vec::new();
    // Between the hub and the bolt circle, or the edge of the hole where there is one.
    let r_span = if config.mesh_bolt_holes { r_c - 0.5 * spec.bolt_hole_dia_m } else { r_c };
    let r_ring_mid = 0.5 * (spec.hub_outside_radius_m() + r_span);
    let ring_scl = Part5SclPath {
        id: "SCL_RING_MIDPLANE".into(),
        description: "Flange ring through-thickness bending/radial SCL at mid-span between hub and bolt circle.".into(),
        start_xyz_m: [r_ring_mid, 0.0, h_rf],
        end_xyz_m: [r_ring_mid, 0.0, z_ring_back],
        thickness_m: spec.ring_thickness_t_m,
        classification: SclClassification::PrimaryMembraneBending,
    };

    if let Some(sw) = &sw_meta {
        // SW Fillet Throat SCL: runs 45 deg from weld root corner out to hypotenuse midpoint,
        // strictly clear of the un-fused internal root gap cavity.
        let throat_len = (0.5 * (sw.r_weld_od - sw.r_pipe_od)).hypot(0.5 * sw.w_leg);
        let r_start = sw.r_sw;
        let z_start = sw.z_hub_end;
        let r_end = 0.5 * (sw.r_pipe_od + sw.r_weld_od);
        let z_end = sw.z_hub_end + 0.5 * sw.w_leg;
        part5_scls.push(Part5SclPath {
            id: "SCL_SW_FILLET_THROAT".into(),
            description: "Socket Weld external fillet throat SCL (clear of internal 1.6 mm gap singularity).".into(),
            start_xyz_m: [r_start, 0.0, z_start],
            end_xyz_m: [r_end, 0.0, z_end],
            thickness_m: throat_len,
            classification: SclClassification::PrimaryMembraneBending,
        });
        part5_scls.push(Part5SclPath {
            id: "SCL_SW_ADJACENT_PIPE_WALL".into(),
            description: "Pipe wall membrane + bending SCL immediately beyond external fillet weld toe.".into(),
            start_xyz_m: [r_i, 0.0, sw.z_hub_end + sw.w_leg + 0.002],
            end_xyz_m: [sw.r_pipe_od, 0.0, sw.z_hub_end + sw.w_leg + 0.002],
            thickness_m: spec.hub_small_g0_m,
            classification: SclClassification::PrimaryMembraneBending,
        });
        part5_scls.push(ring_scl);
        part5_scls.push(Part5SclPath {
            id: "NOTCH_SW_INTERNAL_ROOT_GAP".into(),
            description: "Internal 1.6 mm axial withdrawal gap root notch — Part 5 Para. 5.5 peak/fatigue evaluation ONLY.".into(),
            start_xyz_m: [sw.r_pipe_od, 0.0, sw.z_pipe_end],
            end_xyz_m: [sw.r_sw, 0.0, sw.z_cb_bottom],
            thickness_m: sw.z_pipe_end - sw.z_cb_bottom,
            classification: SclClassification::LocalNotchPeakOnly,
        });
    } else if let Some(so) = &slip_on {
        part5_scls.extend(so.stress_lines(spec));
        part5_scls.push(ring_scl);
    } else {
        // Top of the hub fillet: where an arc of radius rho is tangent to the straight taper.
        let taper_run = spec.hub_small_g0_m - spec.hub_large_g1_m;
        let dx = taper_run / taper_run.hypot(spec.hub_length_h_m);
        let dz_junc = (spec.hub_fillet_radius_m * (1.0 + dx)).min(0.25 * spec.hub_length_h_m);
        let z_hub_junc = z_ring_back + dz_junc;
        // The section ends on the tapered surface, not at the hub base radius outside the metal.
        let g_junc = spec.hub_large_g1_m + taper_run * dz_junc / spec.hub_length_h_m;
        let z_small_end = z_ring_back + spec.hub_length_h_m;
        part5_scls.push(Part5SclPath {
            id: "SCL_WN_HUB_RING_JUNCTION".into(),
            description: "Weld Neck large-end hub-to-ring junction through-wall SCL (ASME VIII-2 Part 5.2.2 vs. S_H).".into(),
            start_xyz_m: [r_i, 0.0, z_hub_junc],
            end_xyz_m: [r_i + g_junc, 0.0, z_hub_junc],
            thickness_m: g_junc,
            classification: SclClassification::PrimaryMembraneBending,
        });
        part5_scls.push(Part5SclPath {
            id: "SCL_WN_HUB_SMALL_END".into(),
            description: "Weld Neck small-end taper-to-pipe transition SCL.".into(),
            start_xyz_m: [r_i, 0.0, z_small_end],
            end_xyz_m: [r_i + spec.hub_small_g0_m, 0.0, z_small_end],
            thickness_m: spec.hub_small_g0_m,
            classification: SclClassification::PrimaryMembraneBending,
        });
        part5_scls.push(ring_scl);
        // Appendix 2 / Para. 4.16 locations of S_R (ring at the hub OD) and S_T (ring at the bore).
        // A meshed fillet moves the free surface of the ring back out to its toe.
        let r_hub = r_i + spec.hub_large_g1_m + HubFillet::for_mesh(config)?.map_or(0.0, |f| f.toe);
        // The line may not start in the ring groove.
        let over_groove = groove.map(|g| g.flank_radii_m(0.0)).is_some_and(|(a, b)| r_hub > a - 1e-4 && r_hub < b + 1e-4);
        let z_hub_start = if r_hub < 0.5 * spec.raised_face_od_m && !over_groove { 0.0 } else { h_rf };
        part5_scls.push(Part5SclPath {
            id: "SCL_RING_AT_HUB_OD".into(),
            description: "Ring through-thickness SCL at the hub outside radius (location of S_R).".into(),
            start_xyz_m: [r_hub, 0.0, z_hub_start],
            end_xyz_m: [r_hub, 0.0, z_ring_back],
            thickness_m: z_ring_back - z_hub_start,
            classification: SclClassification::PrimaryMembraneBending,
        });
        part5_scls.push(Part5SclPath {
            id: "SCL_RING_AT_BORE".into(),
            description: "Ring through-thickness SCL on the bore surface (location of S_T).".into(),
            start_xyz_m: [r_i, 0.0, 0.0],
            end_xyz_m: [r_i, 0.0, z_ring_back],
            thickness_m: z_ring_back,
            classification: SclClassification::PrimaryMembraneBending,
        });
    }

    if let Some(c) = &cover {
        part5_scls.extend(blind_cover::stress_lines(config, c, (gasket_r_min, gasket_r_max)));
    }

    // --- Beam-to-Solid Pipe-Run Coupling Metadata (`beam_to_solid.rs`) ---
    let r_o_pipe = r_i + spec.hub_small_g0_m;
    let sector_fraction = sector_angle_rad / (2.0 * PI);
    let full_area = PI * (r_o_pipe * r_o_pipe - r_i * r_i);
    let full_ix = 0.25 * PI * (r_o_pipe.powi(4) - r_i.powi(4));
    let pipe_cut_nodes = named_regions
        .iter()
        .find(|r| r.name == "pipe_cut_face")
        .map(|r| r.node_indices.clone())
        .unwrap_or_default();

    let beam_to_solid_coupling = BeamToSolidCouplingSpec {
        region_name: "pipe_cut_face".into(),
        reference_point_xyz_m: [0.0, 0.0, z_max],
        pipe_axis_dir: [0.0, 0.0, 1.0],
        pipe_stub_length_m: stub_len,
        required_decay_length_m: req_decay,
        cross_section_area_m2: full_area * sector_fraction,
        section_ix_iy_m4: full_ix * sector_fraction,
        polar_j_m4: 2.0 * full_ix * sector_fraction,
        sector_fraction,
        allow_radial_poisson_expansion: true,
        node_indices: pipe_cut_nodes,
    };

    // Flatten Tet10 connectivity
    let mut tet10_conn = Vec::with_capacity(builder.tets.len() * 10);
    for t in &builder.tets {
        tet10_conn.extend_from_slice(t);
    }

    let node_count = builder.cyl_coords.len();
    let tet10_count = builder.tets.len();
    let dof_count = node_count * 3;
    let mut mem_est = estimate_flange_tet10_memory(config);
    mem_est.estimated_node_count = node_count;
    mem_est.estimated_tet10_count = tet10_count;
    mem_est.estimated_dof_count = dof_count;

    let quality_audit = FlangeMeshQualityAudit {
        node_count,
        tet10_count,
        dof_count,
        boundary_tri_count: ext_faces.len(),
        min_scaled_jacobian: min_sj,
        inverted_tet_count: inverted,
        non_conforming_interior_face_count: non_conforming,
        radial_wall_layers: wall_layers,
        ring_axial_layers: ring_layers,
        sw_gap_verified_unfused: sw_gap_verified,
        sw_axial_gap_measured_m: sw_gap_measured,
        all_required_regions_non_empty: all_required_non_empty,
    };

    Ok(FlangeTet10Mesh {
        flange_type: spec.flange_type,
        resolved_sector,
        sector_angle_rad,
        node_coords_f64: builder.xyz_coords,
        tet10_conn,
        boundary_tri_indices,
        named_regions,
        part5_scls,
        beam_to_solid_coupling,
        quality_audit,
        memory_estimate: mem_est,
        blind_cover: cover,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, PipeSchedule};
    use crate::flange_viii2_416::GasketFacingColumn;

    fn sample_gasket(id_m: f64, od_m: f64) -> GasketSpec416 {
        GasketSpec416 {
            description: "Spiral-wound 316L/Graphite".into(),
            gasket_od_m: od_m,
            gasket_id_m: id_m,
            facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
            custom_b0_m: None,
            gasket_factor_m: 3.0,
            seating_stress_y_pa: 68.95e6,
            self_energizing: false,
        }
    }

    #[test]
    fn auto_sector_selector_picks_minimal_valid_symmetry_from_loads() {
        let axi = FlangeLoadSymmetryHint {
            internal_pressure_pa: 3.5e6,
            bolt_preload_n: 500_000.0,
            axial_force_n: 15_000.0,
            ..Default::default()
        };
        assert_eq!(
            select_flange_sector_mode(FlangeSectorMode::Auto, &axi),
            ResolvedSectorMode::SingleBoltHalfSector
        );

        let in_plane = FlangeLoadSymmetryHint {
            in_plane_bending_my_nm: 12_000.0,
            ..axi
        };
        assert_eq!(
            select_flange_sector_mode(FlangeSectorMode::Auto, &in_plane),
            ResolvedSectorMode::HalfModel180
        );

        let biaxial = FlangeLoadSymmetryHint {
            out_of_plane_bending_mz_nm: 8_000.0,
            ..in_plane
        };
        assert_eq!(
            select_flange_sector_mode(FlangeSectorMode::Auto, &biaxial),
            ResolvedSectorMode::FullModel360
        );

        let out_of_plane = FlangeLoadSymmetryHint {
            out_of_plane_bending_mz_nm: 8_000.0,
            ..axi
        };
        assert_eq!(
            select_flange_sector_mode(FlangeSectorMode::Auto, &out_of_plane),
            ResolvedSectorMode::FullModel360
        );

        let torsion = FlangeLoadSymmetryHint {
            torsion_tx_nm: 5_000.0,
            ..axi
        };
        assert_eq!(
            select_flange_sector_mode(FlangeSectorMode::Auto, &torsion),
            ResolvedSectorMode::FullModel360
        );

        for (shear_x_n, shear_y_n, expected) in
            [(500.0, 0.0, ResolvedSectorMode::HalfModel180), (0.0, 500.0, ResolvedSectorMode::FullModel360)]
        {
            let shear = FlangeLoadSymmetryHint { shear_x_n, shear_y_n, ..axi };
            assert_eq!(select_flange_sector_mode(FlangeSectorMode::Auto, &shear), expected);
        }
    }

    #[test]
    fn wn_12in_cl300_sector_half_and_full_meshes_pass_conformance_and_gmsh_tet10_order() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "12",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();

        for mode in [
            FlangeSectorMode::SingleBoltHalfSector,
            FlangeSectorMode::HalfModel180,
            FlangeSectorMode::FullModel360,
        ] {
            let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
                geometry: spec.clone(),
                gasket: Some(sample_gasket(0.3397, 0.3778)),
                sector_mode: mode,
                load_hint: FlangeLoadSymmetryHint::default(),
                density: FlangeMeshDensity::Coarse,
                pipe_stub_length_m: None,
                wasm_memory_budget_bytes: None,
                local_refinement: None,
                mesh_bolt_holes: false,
            })
            .expect("WN Tet10 mesh generation should succeed");

            assert_eq!(mesh.quality_audit.inverted_tet_count, 0);
            assert_eq!(mesh.quality_audit.non_conforming_interior_face_count, 0);
            // Coarse HalfModel180 / FullModel360 use 1 step per half bolt pitch (ds ~37 mm on 12" Cl 300)
            // across the 3.175 mm hub-to-RF step and 1.6 mm raised-face pancake (exact Kuhn SJ ~0.00514).
            assert!(
                mesh.quality_audit.min_scaled_jacobian > 0.004,
                "Mode {:?} min scaled Jacobian too low: {}",
                mode,
                mesh.quality_audit.min_scaled_jacobian
            );
            assert!(mesh.quality_audit.all_required_regions_non_empty);
            // The two cut faces are different faces of the same size, also when both lie in y = 0.
            if mode != FlangeSectorMode::FullModel360 {
                let face = |name: &str| mesh.named_regions.iter().find(|r| r.name == name).unwrap();
                let (start, end) = (face("symmetry_plane_start"), face("symmetry_plane_end"));
                assert!(start.node_indices.iter().all(|n| end.node_indices.binary_search(n).is_err()));
                assert!((start.area_m2 / end.area_m2 - 1.0).abs() < 1e-6);
            }
            assert!(
                mesh.beam_to_solid_coupling.pipe_stub_length_m
                    >= mesh.beam_to_solid_coupling.required_decay_length_m - 1e-9
            );
            assert!(mesh.part5_scls.len() >= 3);

            // Verify exact Gmsh Tet10 node ordering: slot 8 = edge(2,3), slot 9 = edge(1,3)
            let p = |nid: u32| {
                let i = (nid as usize) * 3;
                [
                    mesh.node_coords_f64[i],
                    mesh.node_coords_f64[i + 1],
                    mesh.node_coords_f64[i + 2],
                ]
            };
            let t0 = &mesh.tet10_conn[0..10];
            let mid23_lin = [
                0.5 * (p(t0[2])[0] + p(t0[3])[0]),
                0.5 * (p(t0[2])[1] + p(t0[3])[1]),
                0.5 * (p(t0[2])[2] + p(t0[3])[2]),
            ];
            let mid13_lin = [
                0.5 * (p(t0[1])[0] + p(t0[3])[0]),
                0.5 * (p(t0[1])[1] + p(t0[3])[1]),
                0.5 * (p(t0[1])[2] + p(t0[3])[2]),
            ];
            // Slot 8 must be closer to edge(2,3) than edge(1,3), and slot 9 vice-versa
            assert!(dist3(p(t0[8]), mid23_lin) < dist3(p(t0[8]), mid13_lin));
            assert!(dist3(p(t0[9]), mid13_lin) < dist3(p(t0[9]), mid23_lin));
        }
    }

    #[test]
    fn socket_weld_2in_cl600_preserves_unfused_16mm_root_gap_and_fillet_scl() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::SocketWeld,
            "2",
            600,
            PipeSchedule::Sch80Xs,
            None,
        )
        .unwrap();

        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec,
            gasket: Some(sample_gasket(0.0699, 0.0859)),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Standard,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .expect("SW Tet10 mesh generation should succeed");

        assert_eq!(mesh.quality_audit.inverted_tet_count, 0);
        assert_eq!(mesh.quality_audit.non_conforming_interior_face_count, 0);
        assert_eq!(mesh.quality_audit.sw_gap_verified_unfused, Some(true));
        let gap = mesh.quality_audit.sw_axial_gap_measured_m.unwrap();
        assert!((gap - SOCKET_WELD_MANDATORY_GAP_M).abs() < 1e-6);

        // Verify fillet weld surface, root gap regions, and peak-only notch classification
        assert!(mesh
            .named_regions
            .iter()
            .any(|r| r.name == "sw_fillet_weld_surface" && r.face_count > 0));
        assert!(mesh
            .named_regions
            .iter()
            .any(|r| r.name == "sw_root_gap_notch_nodes" && !r.node_indices.is_empty()));
        assert!(mesh.part5_scls.iter().any(|s| {
            s.id == "SCL_SW_FILLET_THROAT"
                && s.classification == SclClassification::PrimaryMembraneBending
        }));
        assert!(mesh.part5_scls.iter().any(|s| {
            s.id == "NOTCH_SW_INTERNAL_ROOT_GAP"
                && s.classification == SclClassification::LocalNotchPeakOnly
        }));
    }

    fn refined_config(flange_type: FlangeType, nps: &str, class: u16, local: Option<LocalMeshRefinement>) -> FlangeMeshConfig {
        let geometry = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020, flange_type, nps, class, PipeSchedule::Sch80Xs, None,
        )
        .unwrap();
        let gasket = sample_gasket(geometry.raised_face_od_m - 0.040, geometry.raised_face_od_m - 0.006);
        FlangeMeshConfig {
            geometry,
            gasket: Some(gasket),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: local,
            mesh_bolt_holes: false,
        }
    }

    fn local(size_m: f64, mesh_hub_fillet: bool) -> LocalMeshRefinement {
        LocalMeshRefinement {
            hub_corner_m: size_m,
            gasket_edge_m: size_m,
            bolt_seat_m: size_m,
            growth_ratio: 1.6,
            mesh_hub_fillet,
        }
    }

    #[test]
    fn local_refinement_puts_the_typed_size_at_each_place_and_is_counted_exactly() {
        for (flange_type, nps, class) in [
            (FlangeType::WeldNeck, "12", 300),
            (FlangeType::WeldNeck, "4", 900),
            (FlangeType::SlipOn, "10", 150),
            (FlangeType::SlipOn, "6", 600),
            (FlangeType::SocketWeld, "2", 600),
            (FlangeType::SocketWeld, "2", 1500),
        ] {
            for (sector_mode, size, fillet) in [
                (FlangeSectorMode::SingleBoltHalfSector, 0.001, false),
                (FlangeSectorMode::SingleBoltHalfSector, 0.002, true),
                (FlangeSectorMode::HalfModel180, 0.003, false),
                (FlangeSectorMode::FullModel360, 0.003, true),
            ] {
                let config = FlangeMeshConfig {
                    sector_mode,
                    ..refined_config(flange_type, nps, class, Some(local(size, fillet)))
                };
                let mesh = generate_flange_tet10_mesh(&config).unwrap();
                let q = &mesh.quality_audit;
                assert_eq!((q.inverted_tet_count, q.non_conforming_interior_face_count), (0, 0));
                let est = estimate_flange_tet10_memory(&config);
                assert_eq!((est.estimated_tet10_count, est.estimated_node_count), (q.tet10_count, q.node_count));
                let region = mesh.named_regions.iter().find(|r| r.name == "gasket_contact_band").unwrap();
                let mid_sides: HashSet<u32> = region.tri6_indices.chunks_exact(6).flat_map(|f| f[3..].iter().copied()).collect();
                assert_eq!(est.estimated_gasket_node_count, mid_sides.len());

                // Mesh lines on the front and back of the ring, theta = 0. Quadratic elements have a
                // node half way, so nodes are half an element apart.
                let spec = &config.geometry;
                let z_back = spec.raised_face_height_m + spec.ring_thickness_t_m;
                let gap = |z: f64, r: f64| {
                    let mut radii: Vec<f64> = mesh
                        .node_coords_f64
                        .chunks_exact(3)
                        .filter(|x| x[1].abs() < 1e-9 && x[0] > 0.0 && (x[2] - z).abs() < 1e-9)
                        .map(|x| x[0])
                        .collect();
                    radii.sort_by(f64::total_cmp);
                    radii.windows(2).filter(|w| w[0] < r + 1e-4 && w[1] > r - 1e-4).map(|w| 2.0 * (w[1] - w[0])).fold(0.0, f64::max)
                };
                let g = config.gasket.as_ref().unwrap();
                let seat = 0.5 * spec.bolt_circle_c_m + bolt_seat_radius(spec);
                for (place, found) in [
                    ("gasket ID", gap(0.0, 0.5 * g.gasket_id_m)),
                    ("gasket OD", gap(0.0, 0.5 * g.gasket_od_m)),
                    ("bolt seat", gap(z_back, seat)),
                ] {
                    assert!(found > 0.0 && found < 1.15 * size, "{nps}/{class} {place}: {found} for {size}");
                }
            }
        }
    }

    #[test]
    fn meshed_hub_fillet_has_the_volume_of_the_tangent_arc() {
        let volume = |fillet: bool| {
            let mut config = refined_config(FlangeType::WeldNeck, "12", 300, Some(local(0.0005, fillet)));
            // Keeps the raised-face edge clear of the fillet toe, so that both meshes have the same line for it.
            config.geometry.raised_face_od_m += 0.020;
            let mesh = generate_flange_tet10_mesh(&config).unwrap();
            let p = |n: u32| {
                let i = n as usize * 3;
                [mesh.node_coords_f64[i], mesh.node_coords_f64[i + 1], mesh.node_coords_f64[i + 2]]
            };
            let v: f64 = mesh.tet10_conn.chunks_exact(10).map(|t| det6v(p(t[0]), p(t[1]), p(t[2]), p(t[3])) / 6.0).sum();
            (v, mesh.sector_angle_rad)
        };
        let (with, angle) = volume(true);
        let (without, _) = volume(false);
        let spec = refined_config(FlangeType::WeldNeck, "12", 300, None).geometry;
        let f = HubFillet::new(&spec);
        // Kite between the corner, both tangent points and the arc centre, less the arc's sector.
        let area = f.radius * f.toe - 0.5 * f.radius * f.radius * f.angle;
        let r_corner = 0.5 * spec.bore_diameter_b_m + spec.hub_large_g1_m;
        let expected = area * angle * (r_corner + 0.2 * f.toe);
        assert!(((with - without) / expected - 1.0).abs() < 0.05, "{} vs {expected}", with - without);
    }

    #[test]
    fn local_refinement_refuses_sizes_that_do_not_work() {
        let message = |config: &FlangeMeshConfig| generate_flange_tet10_mesh(config).unwrap_err().to_string();
        let with = |l| refined_config(FlangeType::WeldNeck, "12", 300, Some(l));
        assert!(message(&with(local(0.0001, false))).contains("at least 0.5 mm"));
        assert!(message(&with(LocalMeshRefinement { growth_ratio: 1.0, ..local(0.002, false) })).contains("growth ratio"));
        let mut big = with(local(0.002, true));
        big.geometry.hub_fillet_radius_m = 0.080;
        assert!(message(&big).contains("80.0 mm does not fit"));
    }

    #[test]
    fn wasm_memory_guard_flags_oversized_dense_full360_model_for_calculix_or_sector() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB1647SeriesAEd2020,
            FlangeType::WeldNeck,
            "36",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();

        let est = estimate_flange_tet10_memory(&FlangeMeshConfig {
            geometry: spec,
            gasket: None,
            sector_mode: FlangeSectorMode::FullModel360,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Fine,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: Some(512 * 1024 * 1024), // tight 512 MiB cap
            local_refinement: None,
            mesh_bolt_holes: false,
        });

        assert!(!est.fits_browser_wasm_budget);
        assert_eq!(
            est.recommendation,
            MemoryBudgetRecommendation::SwitchToSectorSymmetry
        );
    }

    #[test]
    fn socket_weld_2in_cl1500_shallow_counterbore_inside_thick_hub_passes_gap_audit() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::SocketWeld,
            "2",
            1500,
            PipeSchedule::Sch160,
            None,
        )
        .unwrap();

        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: spec,
            gasket: Some(sample_gasket(0.0699, 0.0859)),
            sector_mode: FlangeSectorMode::SingleBoltHalfSector,
            load_hint: FlangeLoadSymmetryHint::default(),
            density: FlangeMeshDensity::Coarse,
            pipe_stub_length_m: None,
            wasm_memory_budget_bytes: None,
            local_refinement: None,
            mesh_bolt_holes: false,
        })
        .expect("2\" Cl 1500 SW thick-hub mesh should succeed");

        assert_eq!(mesh.quality_audit.inverted_tet_count, 0);
        assert_eq!(mesh.quality_audit.non_conforming_interior_face_count, 0);
        assert_eq!(mesh.quality_audit.sw_gap_verified_unfused, Some(true));
        assert!(mesh.quality_audit.all_required_regions_non_empty);
    }

    /// Every database flange with its standard gasket.
    fn catalog_configs(sector_mode: FlangeSectorMode, mesh_bolt_holes: bool) -> Vec<(String, FlangeMeshConfig)> {
        crate::flange_db::list_catalog_presets()
            .into_iter()
            .map(|p| {
                // API 6A limits the bore, so its flanges go on heavier pipe.
                let api = p.standard == crate::flange_db::FlangeStandard::Api6aType6b;
                let schedule = if api { PipeSchedule::Sch160 } else { PipeSchedule::Sch40Std };
                let geometry = resolve_catalog_flange(p.standard, p.flange_type, &p.nps_inch, p.pressure_class, schedule, None).unwrap();
                let config = FlangeMeshConfig {
                    geometry,
                    gasket: Some(sample_gasket(p.gasket_id_mm * 1e-3, p.gasket_od_mm * 1e-3)),
                    sector_mode,
                    load_hint: FlangeLoadSymmetryHint::default(),
                    density: FlangeMeshDensity::Coarse,
                    pipe_stub_length_m: None,
                    wasm_memory_budget_bytes: None,
                    local_refinement: None,
                    mesh_bolt_holes,
                };
                (format!("{:?} {:?} NPS {} Class {}", p.standard, p.flange_type, p.nps_inch, p.pressure_class), config)
            })
            .collect()
    }

    fn volume_m3(mesh: &FlangeTet10Mesh) -> f64 {
        // Exact for straight-edged elements; the mid-edge nodes add the curvature through the quadratic map.
        let node = |n: u32| {
            let i = 3 * n as usize;
            [mesh.node_coords_f64[i], mesh.node_coords_f64[i + 1], mesh.node_coords_f64[i + 2]]
        };
        mesh.tet10_conn
            .chunks_exact(10)
            .map(|t| {
                let p: Vec<[f64; 3]> = t.iter().map(|&n| node(n)).collect();
                // 4-point Gauss rule of the Jacobian determinant.
                let (a, b) = (0.585_410_196_624_968_5, 0.138_196_601_125_010_5);
                (0..4)
                    .map(|g| {
                        let l: [f64; 4] = std::array::from_fn(|i| if i == g { a } else { b });
                        0.25 / 6.0 * jacobian_tet10(&p, l)
                    })
                    .sum::<f64>()
            })
            .sum()
    }

    /// Elements whose curved sides fold over at a corner.
    fn folded(mesh: &FlangeTet10Mesh) -> usize {
        mesh.tet10_conn
            .chunks_exact(10)
            .filter(|t| {
                let p: Vec<[f64; 3]> =
                    t.iter().map(|&n| std::array::from_fn(|c| mesh.node_coords_f64[3 * n as usize + c])).collect();
                (0..4).any(|i| jacobian_tet10(&p, std::array::from_fn(|j| f64::from(i == j))) <= 0.0)
            })
            .count()
    }

    fn jacobian_tet10(p: &[[f64; 3]], l: [f64; 4]) -> f64 {
        // dN/dL for corners and mid-edges in the Gmsh order.
        let pairs = [(0, 1), (1, 2), (2, 0), (0, 3), (2, 3), (1, 3)];
        let mut d = [[0.0; 3]; 4];
        for i in 0..4 {
            for c in 0..3 {
                d[i][c] += (4.0 * l[i] - 1.0) * p[i][c];
            }
        }
        for (m, &(i, j)) in pairs.iter().enumerate() {
            for c in 0..3 {
                d[i][c] += 4.0 * l[j] * p[4 + m][c];
                d[j][c] += 4.0 * l[i] * p[4 + m][c];
            }
        }
        det6v(d[0], d[1], d[2], d[3])
    }

    #[test]
    fn bolt_holes_are_cut_out_of_every_database_flange() {
        for (name, config) in catalog_configs(FlangeSectorMode::SingleBoltHalfSector, true) {
            let holed = generate_flange_tet10_mesh(&config).unwrap_or_else(|e| panic!("{name}: {e}"));
            let q = &holed.quality_audit;
            assert_eq!((q.inverted_tet_count, q.non_conforming_interior_face_count), (0, 0), "{name}");
            let estimate = &holed.memory_estimate;
            assert_eq!((estimate.estimated_node_count, estimate.estimated_tet10_count), (q.node_count, q.tet10_count), "{name}");
            let solid = generate_flange_tet10_mesh(&FlangeMeshConfig { mesh_bolt_holes: false, ..config.clone() }).unwrap();
            assert_eq!(folded(&holed), 0, "{name}");
            let g = &config.geometry;
            let half_hole = 0.5 * PI * (0.5 * g.bolt_hole_dia_m).powi(2) * g.ring_thickness_t_m;
            let cut = volume_m3(&solid) - volume_m3(&holed);
            // The rim of the raised face makes way for the nut seat where it would come too near the hole.
            let half_pitch = PI / g.bolt_count as f64;
            let rim = 0.5 * half_pitch * ((0.5 * g.raised_face_od_m).powi(2) - raised_face_edge_m(&config).powi(2)) * g.raised_face_height_m;
            let hole = (cut - rim) / half_hole;
            // Beside a ring groove the line under the hub edge can be 1 mm away from it.
            let most = if g.rtj_groove.is_some() { 1.015 } else { 1.01 };
            assert!((0.97..most).contains(&hole), "{name}: cut {cut} less the rim {rim} for half a hole of {half_hole}");
            let seat = holed.named_regions.iter().find(|r| r.name == "bolt_bearing_spots").unwrap();
            let ring = 0.5 * PI * (bolt_seat_radius(g).powi(2) - (0.5 * g.bolt_hole_dia_m).powi(2));
            // The seat is smaller where the hub or the raised face leaves no room for a full nut.
            // Beside a ring groove it can be half as large, which only changes the stresses under the nut.
            let least = if g.rtj_groove.is_some() { 0.4 } else { 0.6 };
            assert!((least..1.12).contains(&(seat.area_m2 / ring)), "{name}: seat {} for {ring}", seat.area_m2);
        }
    }
}
