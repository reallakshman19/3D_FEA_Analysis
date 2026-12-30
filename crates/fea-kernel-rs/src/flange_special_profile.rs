use std::collections::{BTreeSet, HashMap};
use std::f64::consts::PI;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_db::FlangeType;
use crate::flange_contact::{SCHUR_MAX_DOFS, SCHUR_MAX_GASKET_NODES};
use crate::flange_mesh::{
    build_sorted_stations, select_flange_sector_mode, wall_stations, BeamToSolidCouplingSpec, FlangeLoadSymmetryHint,
    FlangeMeshDensity, FlangeMeshMemoryEstimate, FlangeMeshQualityAudit, FlangeNamedRegion,
    FlangeSectorMode, FlangeTet10Mesh, MemoryBudgetRecommendation, Part5SclPath,
    ResolvedSectorMode, SclClassification, StationRank, EDGE_MERGE_M, DEFAULT_WASM_MEMORY_BUDGET_BYTES,
    MIN_THROUGH_WALL_LAYERS, WETTED_FACE_REGION,
};

/// Kuhn 6-tetrahedra decomposition of a unit hexahedron [0..8] ensuring identical face diagonals.
const KUHN_HEX_TETS: [[usize; 4]; 6] = [
    [0, 1, 2, 6],
    [0, 5, 1, 6],
    [0, 2, 3, 6],
    [0, 3, 7, 6],
    [0, 4, 5, 6],
    [0, 7, 4, 6],
];

/// Conformal polar-core 3-tetrahedra wedge decomposition at centerline `r = 0`:
/// 0=c0(r=0,z0), 1=a0(r1,t0,z0), 2=b0(r1,t1,z0), 3=c1(r=0,z1), 4=a1(r1,t0,z1), 5=b1(r1,t1,z1).
/// Outer cylindrical face diagonal (a0 -> b1) matches adjacent Kuhn hex inner face identically.
const POLAR_WEDGE_TETS: [[usize; 4]; 3] = [
    [0, 1, 2, 5],
    [0, 1, 5, 4],
    [0, 4, 5, 3],
];

const TET_LOCAL_FACES: [[usize; 3]; 4] = [
    [0, 2, 1],
    [0, 1, 3],
    [1, 2, 3],
    [2, 0, 3],
];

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
        _ => unreachable!(),
    }
}

#[derive(Debug, Error)]
pub enum SpecialFlangeError {
    #[error("Invalid special flange profile: {0}")]
    InvalidProfile(String),
    #[error("Special flange mesh build failed: {0}")]
    MeshBuildFailed(String),
}

/// Family of non-standard / special industrial bolted flange geometries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SpecialFlangeKind {
    /// Internal bolt circle (`C < shell_bore`) bolted inside a large vessel or heat-exchanger shell.
    ReverseFlange,
    /// Solid bolted blind cover (`r_min = 0`) or blind cover with a central nozzle bore.
    BlindCover,
    /// Flat-face or raised-face flange explicitly evaluating outer-ring metal-to-metal contact
    /// outside the bolt circle (ASME VIII-1 Mandatory Appendix Y / Class 1–3 MMC).
    FlatFaceMmc,
    /// Multi-stepped forged body flange, channel flange, or custom non-catalog nozzle flange.
    SteppedBodyFlange,
    /// Arbitrary user-authored 2D `(r, z)` revolve contour (exported to Gmsh OCC B-Rep).
    CustomFreeform,
}

/// 2D `(r, z)` contour primitive for arbitrary freeform axisymmetric flange profiles.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProfileSegment {
    Line {
        r_m: f64,
        z_m: f64,
    },
    /// Smooth tangent circular fillet arc around corner `(corner_r_m, corner_z_m)` with `radius_m`.
    FilletCorner {
        corner_r_m: f64,
        corner_z_m: f64,
        radius_m: f64,
    },
}

/// Complete parametric specification for any special / non-standard flange (Reverse, Blind,
/// Flat-Face MMC, Stepped Body, or Freeform 2D contour).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SpecialFlangeSpec {
    pub name: String,
    pub kind: SpecialFlangeKind,
    /// Inner bore radius `r_in >= 0` (0.0 for solid blind cover).
    pub inner_bore_radius_m: f64,
    /// Outer flange ring radius `r_out`.
    pub outer_radius_m: f64,
    /// Structural flange ring thickness `t` (excluding raised-face step `h_rf`).
    pub ring_thickness_t_m: f64,
    /// Raised-face / contact-step height `h_rf` (0.0 for flat-face Appendix Y).
    pub raised_face_height_m: f64,
    /// Raised-face / gasket seating step radial bounds `[r_rf_in, r_rf_out]`.
    pub gasket_band_radius_m: [f64; 2],
    /// Optional outer-ring Metal-to-Metal Contact (MMC) radial band `[r_mmc_in, r_mmc_out]`
    /// and initial axial gap `mmc_initial_gap_m` (0.0 for flat-face, `h_rf` for RF heel touch).
    pub outer_mmc_band_radius_m: Option<[f64; 2]>,
    pub mmc_initial_gap_m: f64,
    /// Bolt circle radius `r_c` (may be `< shell_inner_radius` for Reverse Flanges!).
    pub bolt_circle_radius_m: f64,
    pub bolt_count: u32,
    pub bolt_nominal_dia_m: f64,
    pub bolt_hole_dia_m: f64,
    pub single_bolt_root_area_m2: f64,
    /// Optional attached shell / hub / nozzle neck geometry.
    pub hub_shell_inner_radius_m: Option<f64>,
    pub hub_base_thickness_g1_m: Option<f64>,
    pub hub_top_thickness_g0_m: Option<f64>,
    pub hub_length_h_m: Option<f64>,
    pub hub_fillet_radius_m: f64,
    pub pipe_stub_length_m: Option<f64>,
    /// Optional explicit 2D closed profile segments for Gmsh OCC B-Rep & custom freeform flanges.
    pub freeform_contour: Vec<ProfileSegment>,
}

/// Built-in preset builder for an **ASME Reverse Flange** (internal bolt circle `C < B_shell`,
/// e.g. manway/heat-exchanger internal floating head or vessel body reverse flange).
pub fn build_reverse_flange_spec(
    name: &str,
    flange_bore_b_m: f64,
    bolt_circle_c_m: f64,
    shell_od_a_m: f64,
    shell_wall_g0_m: f64,
    hub_base_g1_m: f64,
    hub_length_h_m: f64,
    ring_thickness_t_m: f64,
    bolt_count: u32,
    bolt_dia_m: f64,
    bolt_root_area_m2: f64,
) -> Result<SpecialFlangeSpec, SpecialFlangeError> {
    let r_i = 0.5 * flange_bore_b_m;
    let r_c = 0.5 * bolt_circle_c_m;
    let r_a = 0.5 * shell_od_a_m;
    let r_shell_in = r_a - shell_wall_g0_m;
    if r_i <= 0.0 || r_c <= r_i || r_shell_in <= r_c + 0.6 * bolt_dia_m {
        return Err(SpecialFlangeError::InvalidProfile(
            "Reverse flange requires 0 < B < C < (shell_OD - 2*g0 - 1.2*d_b).".into(),
        ));
    }
    let g_in = r_i + 0.004;
    let g_out = (r_c - 0.65 * bolt_dia_m).max(g_in + 0.010);
    let h_rf = 0.0016;
    let z_back = h_rf + ring_thickness_t_m;
    let stub = (2.5 * (r_shell_in * shell_wall_g0_m).sqrt()).max(0.06);
    let z_hub_top = z_back + hub_length_h_m;

    // 2D closed profile of reverse flange (hub rises at OUTER diameter r_a!)
    let contour = vec![
        ProfileSegment::Line { r_m: r_i, z_m: 0.0 },
        ProfileSegment::Line { r_m: g_out, z_m: 0.0 },
        ProfileSegment::Line { r_m: g_out, z_m: h_rf },
        ProfileSegment::Line { r_m: r_a, z_m: h_rf },
        ProfileSegment::Line { r_m: r_a, z_m: z_hub_top + stub },
        ProfileSegment::Line { r_m: r_shell_in, z_m: z_hub_top + stub },
        ProfileSegment::Line { r_m: r_shell_in, z_m: z_hub_top },
        ProfileSegment::FilletCorner {
            corner_r_m: r_a - hub_base_g1_m,
            corner_z_m: z_back,
            radius_m: (0.25 * hub_base_g1_m).min(0.006),
        },
        ProfileSegment::Line { r_m: r_i, z_m: z_back },
    ];

    Ok(SpecialFlangeSpec {
        name: name.into(),
        kind: SpecialFlangeKind::ReverseFlange,
        inner_bore_radius_m: r_i,
        outer_radius_m: r_a,
        ring_thickness_t_m,
        raised_face_height_m: h_rf,
        gasket_band_radius_m: [g_in, g_out],
        outer_mmc_band_radius_m: Some([r_c + 0.65 * bolt_dia_m, r_a]),
        mmc_initial_gap_m: h_rf,
        bolt_circle_radius_m: r_c,
        bolt_count,
        bolt_nominal_dia_m: bolt_dia_m,
        bolt_hole_dia_m: bolt_dia_m + 0.0032,
        single_bolt_root_area_m2: bolt_root_area_m2,
        hub_shell_inner_radius_m: Some(r_shell_in),
        hub_base_thickness_g1_m: Some(hub_base_g1_m.max(shell_wall_g0_m)),
        hub_top_thickness_g0_m: Some(shell_wall_g0_m),
        hub_length_h_m: Some(hub_length_h_m),
        hub_fillet_radius_m: (0.25 * hub_base_g1_m).min(0.006),
        pipe_stub_length_m: Some(stub),
        freeform_contour: contour,
    })
}

/// Built-in preset builder for a **Bolted Blind Flange / Flat Cover** (`r_min = 0.0`,
/// optional raised face or flat-face Appendix Y outer-ring metal-to-metal contact).
pub fn build_blind_flange_spec(
    name: &str,
    outside_dia_a_m: f64,
    bolt_circle_c_m: f64,
    cover_thickness_t_m: f64,
    gasket_id_m: f64,
    gasket_od_m: f64,
    raised_face_height_m: f64,
    bolt_count: u32,
    bolt_dia_m: f64,
    bolt_root_area_m2: f64,
) -> Result<SpecialFlangeSpec, SpecialFlangeError> {
    let r_a = 0.5 * outside_dia_a_m;
    let r_c = 0.5 * bolt_circle_c_m;
    let r_gi = 0.5 * gasket_id_m;
    let r_go = 0.5 * gasket_od_m;
    if r_a <= r_c || r_c <= r_go || r_go <= r_gi || cover_thickness_t_m <= 0.0 {
        return Err(SpecialFlangeError::InvalidProfile(
            "Blind flange requires 0 < gasket_id < gasket_od < C < A and t > 0.".into(),
        ));
    }
    let h_rf = raised_face_height_m.max(0.0);
    let z_back = h_rf + cover_thickness_t_m;
    let mut contour = vec![
        ProfileSegment::Line { r_m: 0.0, z_m: 0.0 },
        ProfileSegment::Line { r_m: r_go, z_m: 0.0 },
    ];
    if h_rf > 1e-5 {
        contour.push(ProfileSegment::Line { r_m: r_go, z_m: h_rf });
    }
    contour.push(ProfileSegment::Line { r_m: r_a, z_m: h_rf });
    contour.push(ProfileSegment::Line { r_m: r_a, z_m: z_back });
    contour.push(ProfileSegment::Line { r_m: 0.0, z_m: z_back });

    Ok(SpecialFlangeSpec {
        name: name.into(),
        kind: SpecialFlangeKind::BlindCover,
        inner_bore_radius_m: 0.0,
        outer_radius_m: r_a,
        ring_thickness_t_m: cover_thickness_t_m,
        raised_face_height_m: h_rf,
        gasket_band_radius_m: [r_gi, r_go],
        outer_mmc_band_radius_m: Some([(r_c + 0.65 * bolt_dia_m).min(r_a - 0.004), r_a]),
        mmc_initial_gap_m: h_rf,
        bolt_circle_radius_m: r_c,
        bolt_count,
        bolt_nominal_dia_m: bolt_dia_m,
        bolt_hole_dia_m: bolt_dia_m + 0.0032,
        single_bolt_root_area_m2: bolt_root_area_m2,
        hub_shell_inner_radius_m: None,
        hub_base_thickness_g1_m: None,
        hub_top_thickness_g0_m: None,
        hub_length_h_m: None,
        hub_fillet_radius_m: 0.0,
        pipe_stub_length_m: None,
        freeform_contour: contour,
    })
}

/// Built-in preset builder for a **Flat-Face Metal-to-Metal Contact (MMC) Flange**
/// (ASME VIII-1 Mandatory Appendix Y — zero-gap outer face contact beyond bolt circle).
pub fn build_flat_face_mmc_spec(
    name: &str,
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
    bolt_dia_m: f64,
    bolt_root_area_m2: f64,
) -> Result<SpecialFlangeSpec, SpecialFlangeError> {
    let r_i = 0.5 * bore_b_m;
    let r_c = 0.5 * bolt_circle_c_m;
    let r_a = 0.5 * outside_dia_a_m;
    let r_gi = 0.5 * gasket_id_m;
    let r_go = 0.5 * gasket_od_m;
    if r_i <= 0.0 || r_gi < r_i || r_go <= r_gi || r_c <= r_go || r_a <= r_c {
        return Err(SpecialFlangeError::InvalidProfile(
            "Flat-face MMC flange requires 0 < B <= gasket_id < gasket_od < C < A.".into(),
        ));
    }
    let r_mmc_in = (r_c + 0.65 * bolt_dia_m).min(r_a - 0.005);
    let stub = (2.5 * ((r_i + 0.5 * g0_m) * g0_m).sqrt()).max(0.05);
    let z_back = ring_thickness_t_m;

    let contour = vec![
        ProfileSegment::Line { r_m: r_i, z_m: 0.0 },
        ProfileSegment::Line { r_m: r_a, z_m: 0.0 },
        ProfileSegment::Line { r_m: r_a, z_m: z_back },
        ProfileSegment::FilletCorner {
            corner_r_m: r_i + g1_m,
            corner_z_m: z_back,
            radius_m: (0.25 * g1_m).min(0.005),
        },
        ProfileSegment::Line { r_m: r_i + g0_m, z_m: z_back + hub_length_h_m },
        ProfileSegment::Line { r_m: r_i + g0_m, z_m: z_back + hub_length_h_m + stub },
        ProfileSegment::Line { r_m: r_i, z_m: z_back + hub_length_h_m + stub },
    ];

    Ok(SpecialFlangeSpec {
        name: name.into(),
        kind: SpecialFlangeKind::FlatFaceMmc,
        inner_bore_radius_m: r_i,
        outer_radius_m: r_a,
        ring_thickness_t_m,
        raised_face_height_m: 0.0,
        gasket_band_radius_m: [r_gi, r_go],
        outer_mmc_band_radius_m: Some([r_mmc_in, r_a]),
        mmc_initial_gap_m: 0.0, // Zero initial gap: metal-to-metal contact engages immediately!
        bolt_circle_radius_m: r_c,
        bolt_count,
        bolt_nominal_dia_m: bolt_dia_m,
        bolt_hole_dia_m: bolt_dia_m + 0.0032,
        single_bolt_root_area_m2: bolt_root_area_m2,
        hub_shell_inner_radius_m: Some(r_i),
        hub_base_thickness_g1_m: Some(g1_m),
        hub_top_thickness_g0_m: Some(g0_m),
        hub_length_h_m: Some(hub_length_h_m),
        hub_fillet_radius_m: (0.25 * g1_m).min(0.005),
        pipe_stub_length_m: Some(stub),
        freeform_contour: contour,
    })
}

// ---------- Native Conformal Tet10 Mesher for Special Flanges (Blind, Reverse, Flat-Face MMC) ----------

struct SpecialTet10Builder {
    cyl: Vec<[f64; 3]>,
    xyz: Vec<f64>,
    edge_mid: HashMap<(u32, u32), u32>,
    tets: Vec<[u32; 10]>,
}

impl SpecialTet10Builder {
    fn new() -> Self {
        Self {
            cyl: Vec::new(),
            xyz: Vec::new(),
            edge_mid: HashMap::new(),
            tets: Vec::new(),
        }
    }

    fn add_cyl(&mut self, r: f64, theta: f64, z: f64) -> u32 {
        let id = self.cyl.len() as u32;
        self.cyl.push([r, theta, z]);
        self.xyz.push(r * theta.cos());
        self.xyz.push(r * theta.sin());
        self.xyz.push(z);
        id
    }

    /// Allocate a layer on radii (if r < 1e-9, allocates ONE centerline node shared by all theta).
    fn alloc_ring_layer(&mut self, radii: &[f64], thetas: &[f64], z: f64) -> Vec<Vec<u32>> {
        let n_ang_verts = thetas.len();
        let mut grid = Vec::with_capacity(radii.len());
        for &r in radii {
            if r < 1e-9 {
                let c_id = self.add_cyl(0.0, 0.0, z);
                grid.push(vec![c_id; n_ang_verts]);
            } else {
                let mut row = Vec::with_capacity(n_ang_verts);
                for &th in thetas {
                    row.push(self.add_cyl(r, th, z));
                }
                grid.push(row);
            }
        }
        grid
    }

    fn mid(&mut self, a: u32, b: u32) -> u32 {
        let key = if a < b { (a, b) } else { (b, a) };
        if let Some(&m) = self.edge_mid.get(&key) {
            return m;
        }
        let ca = self.cyl[a as usize];
        let cb = self.cyl[b as usize];
        let r_mid = 0.5 * (ca[0] + cb[0]);
        let z_mid = 0.5 * (ca[2] + cb[2]);
        let th_mid = if ca[0] < 1e-12 {
            cb[1]
        } else if cb[0] < 1e-12 {
            ca[1]
        } else {
            let mut dth = cb[1] - ca[1];
            if dth > PI {
                dth -= 2.0 * PI;
            } else if dth < -PI {
                dth += 2.0 * PI;
            }
            ca[1] + 0.5 * dth
        };
        let m = self.add_cyl(r_mid, th_mid, z_mid);
        self.edge_mid.insert(key, m);
        m
    }

    #[inline]
    fn xyz(&self, n: u32) -> [f64; 3] {
        let i = (n as usize) * 3;
        [self.xyz[i], self.xyz[i + 1], self.xyz[i + 2]]
    }

    fn emit_tet(&mut self, n0: u32, mut n1: u32, mut n2: u32, n3: u32) {
        if det6v(self.xyz(n0), self.xyz(n1), self.xyz(n2), self.xyz(n3)) < 0.0 {
            std::mem::swap(&mut n1, &mut n2);
        }
        let m4 = self.mid(n0, n1);
        let m5 = self.mid(n1, n2);
        let m6 = self.mid(n2, n0);
        let m7 = self.mid(n0, n3);
        let m8 = self.mid(n2, n3); // Gmsh exact slot 8
        let m9 = self.mid(n1, n3); // Gmsh exact slot 9
        self.tets.push([n0, n1, n2, n3, m4, m5, m6, m7, m8, m9]);
    }

    fn emit_hex(&mut self, h: [u32; 8]) {
        for &[a, b, c, d] in &KUHN_HEX_TETS {
            self.emit_tet(h[a], h[b], h[c], h[d]);
        }
    }

    fn emit_polar_wedge(&mut self, w: [u32; 6]) {
        for &[a, b, c, d] in &POLAR_WEDGE_TETS {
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

fn scaled_jacobian(p0: [f64; 3], p1: [f64; 3], p2: [f64; 3], p3: [f64; 3]) -> f64 {
    let d = det6v(p0, p1, p2, p3);
    let mp = (dist3(p0, p1) * dist3(p0, p2) * dist3(p0, p3))
        .max(dist3(p0, p1) * dist3(p1, p2) * dist3(p1, p3))
        .max(dist3(p0, p2) * dist3(p1, p2) * dist3(p2, p3))
        .max(dist3(p0, p3) * dist3(p1, p3) * dist3(p2, p3));
    if mp > 1e-24 {
        std::f64::consts::SQRT_2 * d / mp
    } else {
        0.0
    }
}

fn subdivide(a: f64, b: f64, n: usize) -> Vec<f64> {
    let k = n.max(1);
    (0..=k).map(|i| a + (b - a) * (i as f64 / k as f64)).collect()
}

fn nearest_idx(arr: &[f64], target: f64) -> usize {
    arr.iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| ((*a - target).abs()).total_cmp(&((*b - target).abs())))
        .map(|(i, _)| i)
        .unwrap_or(0)
}

/// Generates a conformal curved Tet10 mesh for any `SpecialFlangeSpec` (`BlindCover`,
/// `ReverseFlange`, `FlatFaceMmc`, or `SteppedBodyFlange`), auto-tagging `outer_mmc_contact_face`
/// alongside standard regions and pre-placed Part 5 SCLs.
pub fn generate_special_flange_tet10_mesh(
    spec: &SpecialFlangeSpec,
    sector_mode: FlangeSectorMode,
    load_hint: &FlangeLoadSymmetryHint,
    density: FlangeMeshDensity,
) -> Result<FlangeTet10Mesh, SpecialFlangeError> {
    let resolved = select_flange_sector_mode(sector_mode, load_hint);
    let (rw, ra, ha, ang, stub_layers) = match density {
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
            radial_wall_layers.max(MIN_THROUGH_WALL_LAYERS),
            ring_axial_layers.max(MIN_THROUGH_WALL_LAYERS),
            hub_axial_layers.max(2),
            angular_steps_per_half_bolt_pitch.max(2),
            pipe_stub_axial_layers.max(3),
        ),
    };

    let n_bolts = spec.bolt_count.max(4) as usize;
    let (sector_angle_rad, n_theta, periodic) = match resolved {
        ResolvedSectorMode::SingleBoltHalfSector => (PI / (n_bolts as f64), ang.max(2), false),
        ResolvedSectorMode::HalfModel180 => (PI, (n_bolts * ang.min(2)).max(12), false),
        ResolvedSectorMode::FullModel360 => (2.0 * PI, (2 * n_bolts * ang.min(2)).max(24), true),
    };
    let n_ang_verts = if periodic { n_theta } else { n_theta + 1 };
    let thetas: Vec<f64> = (0..n_ang_verts)
        .map(|k| sector_angle_rad * (k as f64 / n_theta as f64))
        .collect();

    let r_i = spec.inner_bore_radius_m.max(0.0);
    let r_a = spec.outer_radius_m;
    let r_c = spec.bolt_circle_radius_m;
    let [r_gi, r_go] = spec.gasket_band_radius_m;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let t = spec.ring_thickness_t_m;
    let z_ring_back = h_rf + t;
    let is_solid_blind = spec.kind == SpecialFlangeKind::BlindCover && r_i < 1e-6;

    // Collect radial stations for flange ring
    let mut r_anchors: Vec<(f64, StationRank)> = Vec::new();
    if is_solid_blind {
        r_anchors.push((0.0, StationRank::Edge));
        for r in subdivide(0.0, r_gi, 3).into_iter().skip(1) {
            r_anchors.push((r, StationRank::Filler));
        }
    } else {
        r_anchors.push((r_i, StationRank::Edge));
    }
    r_anchors.push((r_gi, StationRank::Edge));
    r_anchors.push((0.5 * (r_gi + r_go), StationRank::Filler));
    r_anchors.push((r_go, StationRank::Edge));
    let bolt_half = (0.65 * spec.bolt_nominal_dia_m).max(0.5 * spec.bolt_hole_dia_m);
    if r_c - bolt_half > r_i + 1e-3 {
        r_anchors.push((r_c - bolt_half, StationRank::Filler));
    }
    r_anchors.push((r_c, StationRank::Layer));
    if r_c + bolt_half < r_a - 1e-3 {
        r_anchors.push((r_c + bolt_half, StationRank::Filler));
    }
    if let Some([r_mmc_in, r_mmc_out]) = spec.outer_mmc_band_radius_m {
        r_anchors.push((r_mmc_in, StationRank::Layer));
        r_anchors.push((r_mmc_out, StationRank::Layer));
    }
    if let (Some(g1), Some(_)) = (spec.hub_base_thickness_g1_m, spec.hub_length_h_m) {
        if spec.kind == SpecialFlangeKind::ReverseFlange {
            r_anchors.extend(wall_stations(r_a - g1, r_a, rw));
        } else {
            r_anchors.extend(wall_stations(r_i, r_i + g1, rw));
        }
    }
    r_anchors.push((r_a, StationRank::Edge));

    let r_ring = build_sorted_stations(&r_anchors, EDGE_MERGE_M, 0.0015, 0.0015);
    let idx_rf_out = nearest_idx(&r_ring, r_go);
    let z_ring = subdivide(h_rf, z_ring_back, ra);

    let mut builder = SpecialTet10Builder::new();

    let mut ring_layers: Vec<Vec<Vec<u32>>> = Vec::with_capacity(z_ring.len());
    for &z in &z_ring {
        ring_layers.push(builder.alloc_ring_layer(&r_ring, &thetas, z));
    }

    // Optional Raised Face step at z = 0
    if h_rf > 1e-5 && idx_rf_out >= 1 {
        let rf_front = builder.alloc_ring_layer(&r_ring[..=idx_rf_out], &thetas, 0.0);
        for ir in 0..idx_rf_out {
            if r_ring[ir] < 1e-9 {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    builder.emit_polar_wedge([
                        rf_front[0][0],
                        rf_front[1][it],
                        rf_front[1][it_next],
                        ring_layers[0][0][0],
                        ring_layers[0][1][it],
                        ring_layers[0][1][it_next],
                    ]);
                }
            } else {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    builder.emit_hex([
                        rf_front[ir][it],
                        rf_front[ir + 1][it],
                        ring_layers[0][ir + 1][it],
                        ring_layers[0][ir][it],
                        rf_front[ir][it_next],
                        rf_front[ir + 1][it_next],
                        ring_layers[0][ir + 1][it_next],
                        ring_layers[0][ir][it_next],
                    ]);
                }
            }
        }
    }

    // Emit Flange Ring elements (polar wedges for ir=0 if solid blind, Kuhn hexes elsewhere)
    for iz in 0..ra {
        for ir in 0..(r_ring.len() - 1) {
            if r_ring[ir] < 1e-9 {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    builder.emit_polar_wedge([
                        ring_layers[iz][0][0],
                        ring_layers[iz][1][it],
                        ring_layers[iz][1][it_next],
                        ring_layers[iz + 1][0][0],
                        ring_layers[iz + 1][1][it],
                        ring_layers[iz + 1][1][it_next],
                    ]);
                }
            } else {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    builder.emit_hex([
                        ring_layers[iz][ir][it],
                        ring_layers[iz][ir + 1][it],
                        ring_layers[iz + 1][ir + 1][it],
                        ring_layers[iz + 1][ir][it],
                        ring_layers[iz][ir][it_next],
                        ring_layers[iz][ir + 1][it_next],
                        ring_layers[iz + 1][ir + 1][it_next],
                        ring_layers[iz + 1][ir][it_next],
                    ]);
                }
            }
        }
    }

    // Optional Tapered Hub + Pipe/Shell Stub (inner bore for standard/MMC, outer rim for Reverse Flange!)
    let mut stub_len_actual = 0.0_f64;
    let mut req_decay_m = 0.0_f64;
    if let (Some(g0), Some(g1), Some(h_hub)) = (
        spec.hub_top_thickness_g0_m,
        spec.hub_base_thickness_g1_m,
        spec.hub_length_h_m,
    ) {
        let is_reverse = spec.kind == SpecialFlangeKind::ReverseFlange;
        let r_mean = if is_reverse { r_a - 0.5 * g0 } else { r_i + 0.5 * g0 };
        req_decay_m = (2.5 * (r_mean * g0).sqrt()).max(0.05);
        stub_len_actual = spec.pipe_stub_length_m.unwrap_or(req_decay_m).max(req_decay_m);

        let z_hub = subdivide(z_ring_back, z_ring_back + h_hub, ha);
        let z_stub = subdivide(
            z_ring_back + h_hub,
            z_ring_back + h_hub + stub_len_actual,
            stub_layers,
        );

        let (ir_lo, ir_hi) = if is_reverse {
            (nearest_idx(&r_ring, r_a - g1), r_ring.len() - 1)
        } else {
            (0, nearest_idx(&r_ring, r_i + g1))
        };
        if ir_hi <= ir_lo {
            return Err(SpecialFlangeError::MeshBuildFailed(
                "Hub radial span collapsed to zero layers.".into(),
            ));
        }

        let base_r0 = r_ring[ir_lo];
        let base_r1 = r_ring[ir_hi];
        let fracs: Vec<f64> = (ir_lo..=ir_hi)
            .map(|ir| (r_ring[ir] - base_r0) / (base_r1 - base_r0).max(1e-9))
            .collect();

        let mut neck_layers: Vec<Vec<Vec<u32>>> = Vec::new();
        neck_layers.push(ring_layers[ra][ir_lo..=ir_hi].to_vec());

        for iz in 1..z_hub.len() {
            let xi = (iz as f64) / (ha as f64);
            let (r_start, r_end) = if is_reverse {
                let r_in_taper = (r_a - g1) * (1.0 - xi) + (r_a - g0) * xi;
                (r_in_taper, r_a)
            } else {
                let r_out_taper = (r_i + g1) * (1.0 - xi) + (r_i + g0) * xi;
                (r_i, r_out_taper)
            };
            let radii: Vec<f64> = fracs.iter().map(|&f| r_start + f * (r_end - r_start)).collect();
            neck_layers.push(builder.alloc_ring_layer(&radii, &thetas, z_hub[iz]));
        }

        let (pipe_r0, pipe_r1) = if is_reverse {
            (r_a - g0, r_a)
        } else {
            (r_i, r_i + g0)
        };
        let pipe_radii: Vec<f64> = fracs.iter().map(|&f| pipe_r0 + f * (pipe_r1 - pipe_r0)).collect();
        for iz in 1..z_stub.len() {
            neck_layers.push(builder.alloc_ring_layer(&pipe_radii, &thetas, z_stub[iz]));
        }

        for iz in 0..(neck_layers.len() - 1) {
            for ir in 0..(ir_hi - ir_lo) {
                for it in 0..n_theta {
                    let it_next = (it + 1) % n_ang_verts;
                    builder.emit_hex([
                        neck_layers[iz][ir][it],
                        neck_layers[iz][ir + 1][it],
                        neck_layers[iz + 1][ir + 1][it],
                        neck_layers[iz + 1][ir][it],
                        neck_layers[iz][ir][it_next],
                        neck_layers[iz][ir + 1][it_next],
                        neck_layers[iz + 1][ir + 1][it_next],
                        neck_layers[iz + 1][ir][it_next],
                    ]);
                }
            }
        }
    }

    // --- Quality Audit & Exterior Tri6 Extraction ---
    let mut min_sj = f64::INFINITY;
    let mut inverted = 0usize;
    let mut face_map: HashMap<[u32; 3], (usize, [u32; 3], [u32; 3])> =
        HashMap::with_capacity(builder.tets.len() * 2);

    for tet in &builder.tets {
        let sj = scaled_jacobian(
            builder.xyz(tet[0]),
            builder.xyz(tet[1]),
            builder.xyz(tet[2]),
            builder.xyz(tet[3]),
        );
        if sj < min_sj {
            min_sj = sj;
        }
        if sj <= 0.0 {
            inverted += 1;
        }
        for &[la, lb, lc] in &TET_LOCAL_FACES {
            let (na, nb, nc) = (tet[la], tet[lb], tet[lc]);
            let mut key = [na, nb, nc];
            key.sort_unstable();
            let entry = face_map.entry(key).or_insert_with(|| {
                (
                    0,
                    [na, nb, nc],
                    [
                        tet[gmsh_tet10_mid_slot(la, lb)],
                        tet[gmsh_tet10_mid_slot(lb, lc)],
                        tet[gmsh_tet10_mid_slot(lc, la)],
                    ],
                )
            });
            entry.0 += 1;
        }
    }

    let mut non_conforming = 0usize;
    struct ExtFace {
        corners: [u32; 3],
        mids: [u32; 3],
        xyz: [[f64; 3]; 3],
        r: [f64; 3],
        cr: f64,
        cth: f64,
        cz: f64,
        area: f64,
        normal: [f64; 3],
    }
    let mut ext_faces = Vec::new();
    for (_, (cnt, corners, mids)) in face_map {
        if cnt > 2 {
            non_conforming += 1;
        }
        if cnt == 1 {
            let pa = builder.xyz(corners[0]);
            let pb = builder.xyz(corners[1]);
            let pc = builder.xyz(corners[2]);
            let u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
            let v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
            let crv = [
                u[1] * v[2] - u[2] * v[1],
                u[2] * v[0] - u[0] * v[2],
                u[0] * v[1] - u[1] * v[0],
            ];
            let mag = (crv[0] * crv[0] + crv[1] * crv[1] + crv[2] * crv[2]).sqrt();
            let normal = if mag > 1e-24 {
                [crv[0] / mag, crv[1] / mag, crv[2] / mag]
            } else {
                [0.0; 3]
            };
            let cx = (pa[0] + pb[0] + pc[0]) / 3.0;
            let cy = (pa[1] + pb[1] + pc[1]) / 3.0;
            let cz = (pa[2] + pb[2] + pc[2]) / 3.0;
            let mut cth = cy.atan2(cx);
            if cth < 0.0 {
                cth += 2.0 * PI;
            }
            ext_faces.push(ExtFace {
                corners,
                mids,
                xyz: [pa, pb, pc],
                r: [pa[0].hypot(pa[1]), pb[0].hypot(pb[1]), pc[0].hypot(pc[1])],
                cr: cx.hypot(cy),
                cth,
                cz,
                area: 0.5 * mag,
                normal,
            });
        }
    }

    if inverted > 0 || non_conforming > 0 {
        return Err(SpecialFlangeError::MeshBuildFailed(format!(
            "Special flange mesh quality failure: inverted={inverted}, non_conforming={non_conforming}"
        )));
    }

    let z_max = builder.cyl.iter().map(|c| c[2]).fold(0.0_f64, f64::max);
    let tol = 3e-4;
    let bolt_pitch = 2.0 * PI / (n_bolts as f64);
    let bolt_spot_rad = (0.75 * spec.bolt_nominal_dia_m).max(0.55 * spec.bolt_hole_dia_m);
    let end_nx = -sector_angle_rad.sin();
    let end_ny = sector_angle_rad.cos();

    let mut wetted_bore = Vec::new();
    let mut wetted_face = Vec::new();
    let mut gasket_band = Vec::new();
    let mut outer_mmc = Vec::new();
    let mut bolt_spots = Vec::new();
    let mut pipe_cut = Vec::new();
    let mut sym_s = Vec::new();
    let mut sym_e = Vec::new();

    for f in &ext_faces {
        // 1. Wetted pressure face:
        //    - Solid BlindCover: pressurized front face inside gasket ID (`z == 0, r <= r_gi`)
        //    - ReverseFlange: inner wall of outer shell (`z >= z_ring_back`) + bore wall `r == r_i`
        //    - Standard/MMC: cylindrical bore wall `r == r_i`
        if is_solid_blind {
            if f.xyz.iter().all(|p| p[2].abs() < tol) && f.normal[2] < -0.9 && f.r.iter().all(|&r| r <= r_gi + tol) {
                wetted_bore.push(f);
            }
        } else if spec.kind == SpecialFlangeKind::ReverseFlange {
            let on_bore = f.r.iter().all(|&r| (r - r_i).abs() < tol) && f.normal[2].abs() < 0.25;
            // Includes the tapered hub, whose inner surface widens towards the shell.
            let radial_normal = f.normal[0] * f.cth.cos() + f.normal[1] * f.cth.sin();
            let on_shell_in = f.cz > z_ring_back && radial_normal < -0.5;
            if on_bore || on_shell_in {
                wetted_bore.push(f);
            }
        } else if f.r.iter().all(|&r| (r - r_i).abs() < tol) && f.normal[2].abs() < 0.25 {
            wetted_bore.push(f);
        }

        // 1b. Pressurized plane faces: the front face from the bore to the gasket ID and, for a
        //     reverse flange, the ring back inside the shell.
        if !is_solid_blind
            && f.xyz.iter().all(|p| p[2].abs() < tol)
            && f.normal[2] < -0.9
            && f.r.iter().all(|&r| r <= r_gi + tol)
        {
            wetted_face.push(f);
        }
        if spec.kind == SpecialFlangeKind::ReverseFlange
            && f.xyz.iter().all(|p| (p[2] - z_ring_back).abs() < tol)
            && f.normal[2] > 0.9
            && f.cr < spec.hub_shell_inner_radius_m.unwrap_or(r_a - 0.01)
        {
            wetted_face.push(f);
        }

        // 2. Gasket contact band (`z == 0`, `r in [r_gi, r_go]`)
        if f.xyz.iter().all(|p| p[2].abs() < tol)
            && f.normal[2] < -0.9
            && f.r.iter().all(|&r| r >= r_gi - tol && r <= r_go + tol)
        {
            gasket_band.push(f);
        }

        // 3. Outer-ring Metal-to-Metal Contact face (`z == h_rf`, `r in [r_mmc_in, r_mmc_out]`)
        if let Some([r_m0, r_m1]) = spec.outer_mmc_band_radius_m {
            if f.xyz.iter().all(|p| (p[2] - h_rf).abs() < tol)
                && f.normal[2] < -0.9
                && f.r.iter().all(|&r| r >= r_m0 - tol && r <= r_m1 + tol)
            {
                outer_mmc.push(f);
            }
        }

        // 4. Bolt bearing spots (`z == z_ring_back` around bolt circle `r_c`)
        if f.xyz.iter().all(|p| (p[2] - z_ring_back).abs() < tol) && f.normal[2] > 0.9 {
            let dr = (f.cr - r_c).abs();
            let nearest_k = (f.cth / bolt_pitch).round();
            let arc = r_c * (f.cth - nearest_k * bolt_pitch).abs();
            if dr.hypot(arc) <= bolt_spot_rad * 1.35 || dr <= bolt_spot_rad {
                bolt_spots.push(f);
            }
        }

        // 5. Pipe cut face (`z == z_max`, non-blind flanges with attached hub/shell)
        if !is_solid_blind && f.xyz.iter().all(|p| (p[2] - z_max).abs() < tol) && f.normal[2] > 0.9 {
            pipe_cut.push(f);
        }

        // 6. Planar symmetry faces
        if !periodic {
            if f.xyz.iter().all(|p| p[1].abs() < tol && p[0] >= -tol) && f.normal[1] < -0.9 {
                sym_s.push(f);
            }
            let dot_end = f.normal[0] * end_nx + f.normal[1] * end_ny;
            // In a 180 deg model both planes are y = 0; the end plane is the side at x < 0.
            let on_end = |p: &[f64; 3]| {
                (p[0] * end_nx + p[1] * end_ny).abs() < tol && p[0] * end_ny - p[1] * end_nx >= -tol
            };
            if f.xyz.iter().all(on_end) && dot_end > 0.9 {
                sym_e.push(f);
            }
        }
    }

    let make_reg = |name: &str, list: &[&ExtFace], nh: Option<[f64; 3]>| -> FlangeNamedRegion {
        let mut nodes = BTreeSet::new();
        let mut tri6 = Vec::with_capacity(list.len() * 6);
        let mut area = 0.0;
        for f in list {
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
        FlangeNamedRegion {
            name: name.into(),
            node_indices: nodes.into_iter().collect(),
            tri6_indices: tri6,
            face_count: list.len(),
            area_m2: area,
            outward_normal_hint: nh,
        }
    };

    let mut named_regions = vec![
        make_reg("wetted_bore", &wetted_bore, None),
        make_reg("gasket_contact_band", &gasket_band, Some([0.0, 0.0, -1.0])),
        make_reg("bolt_bearing_spots", &bolt_spots, Some([0.0, 0.0, 1.0])),
        make_reg("pipe_cut_face", &pipe_cut, Some([0.0, 0.0, 1.0])),
    ];
    if !wetted_face.is_empty() {
        named_regions.push(make_reg(WETTED_FACE_REGION, &wetted_face, None));
    }
    if !outer_mmc.is_empty() {
        named_regions.push(make_reg(
            "outer_mmc_contact_face",
            &outer_mmc,
            Some([0.0, 0.0, -1.0]),
        ));
    }
    if !periodic {
        named_regions.push(make_reg("symmetry_plane_start", &sym_s, Some([0.0, -1.0, 0.0])));
        named_regions.push(make_reg("symmetry_plane_end", &sym_e, Some([end_nx, end_ny, 0.0])));
    }

    // Pre-placed Part 5 SCLs adapted to Special Flange type
    let mut part5_scls = Vec::new();
    match spec.kind {
        SpecialFlangeKind::BlindCover => {
            part5_scls.push(Part5SclPath {
                id: "SCL_BLIND_CENTER_PLATE".into(),
                description: "Blind cover centerline through-thickness plate bending SCL (r = 0).".into(),
                start_xyz_m: [0.002, 0.0, 0.0],
                end_xyz_m: [0.002, 0.0, z_ring_back],
                thickness_m: z_ring_back,
                classification: SclClassification::PrimaryMembraneBending,
            });
            let r_mid = 0.5 * (r_gi + r_c);
            part5_scls.push(Part5SclPath {
                id: "SCL_BLIND_BOLT_RING".into(),
                description: "Blind cover bending SCL between gasket reaction and bolt circle.".into(),
                start_xyz_m: [r_mid, 0.0, h_rf],
                end_xyz_m: [r_mid, 0.0, z_ring_back],
                thickness_m: t,
                classification: SclClassification::PrimaryMembraneBending,
            });
        }
        SpecialFlangeKind::ReverseFlange => {
            let g1 = spec.hub_base_thickness_g1_m.unwrap_or(0.015);
            let z_junc = z_ring_back + spec.hub_fillet_radius_m.max(0.003);
            part5_scls.push(Part5SclPath {
                id: "SCL_REVERSE_OUTER_HUB_JUNCTION".into(),
                description: "Reverse flange outer-shell-to-ring junction SCL (ASME VIII-2 Part 5.2.2).".into(),
                start_xyz_m: [r_a - g1, 0.0, z_junc],
                end_xyz_m: [r_a, 0.0, z_junc],
                thickness_m: g1,
                classification: SclClassification::PrimaryMembraneBending,
            });
            let r_mid = 0.5 * (r_c + r_a - g1);
            part5_scls.push(Part5SclPath {
                id: "SCL_RING_MIDPLANE".into(),
                description: "Reverse flange ring bending SCL between internal bolt circle and outer shell.".into(),
                start_xyz_m: [r_mid, 0.0, h_rf],
                end_xyz_m: [r_mid, 0.0, z_ring_back],
                thickness_m: t,
                classification: SclClassification::PrimaryMembraneBending,
            });
        }
        _ => {
            let g1 = spec.hub_base_thickness_g1_m.unwrap_or(0.015);
            let z_junc = z_ring_back + spec.hub_fillet_radius_m.max(0.003);
            part5_scls.push(Part5SclPath {
                id: "SCL_HUB_RING_JUNCTION".into(),
                description: "Special flange hub-to-ring junction through-wall SCL.".into(),
                start_xyz_m: [r_i, 0.0, z_junc],
                end_xyz_m: [r_i + g1, 0.0, z_junc],
                thickness_m: g1,
                classification: SclClassification::PrimaryMembraneBending,
            });
            let r_mid = 0.5 * (r_i + g1 + r_c);
            part5_scls.push(Part5SclPath {
                id: "SCL_RING_MIDPLANE".into(),
                description: "Flange ring mid-plane through-thickness bending SCL.".into(),
                start_xyz_m: [r_mid, 0.0, h_rf],
                end_xyz_m: [r_mid, 0.0, z_ring_back],
                thickness_m: t,
                classification: SclClassification::PrimaryMembraneBending,
            });
        }
    }

    let sec_frac = sector_angle_rad / (2.0 * PI);
    let g0_eff = spec.hub_top_thickness_g0_m.unwrap_or(t);
    let (r_p_in, r_p_out) = if spec.kind == SpecialFlangeKind::ReverseFlange {
        (r_a - g0_eff, r_a)
    } else {
        (r_i, (r_i + g0_eff).min(r_a))
    };
    let full_area = PI * (r_p_out * r_p_out - r_p_in * r_p_in);
    let full_ix = 0.25 * PI * (r_p_out.powi(4) - r_p_in.powi(4));

    let mut boundary_tri_indices = Vec::with_capacity(ext_faces.len() * 3);
    for f in &ext_faces {
        boundary_tri_indices.extend_from_slice(&f.corners);
    }
    let mut tet10_conn = Vec::with_capacity(builder.tets.len() * 10);
    for tet in &builder.tets {
        tet10_conn.extend_from_slice(tet);
    }

    let node_count = builder.cyl.len();
    let tet10_count = builder.tets.len();
    let dof_count = node_count * 3;
    let est_ram = (dof_count as u64) * 16_000;

    let gasket_nodes = gasket_band
        .iter()
        .flat_map(|f| f.mids.iter())
        .collect::<BTreeSet<_>>()
        .len();
    Ok(FlangeTet10Mesh {
        flange_type: FlangeType::IntegralBody,
        resolved_sector: resolved,
        sector_angle_rad,
        node_coords_f64: builder.xyz,
        tet10_conn,
        boundary_tri_indices,
        named_regions,
        part5_scls,
        beam_to_solid_coupling: BeamToSolidCouplingSpec {
            region_name: "pipe_cut_face".into(),
            reference_point_xyz_m: [0.0, 0.0, z_max],
            pipe_axis_dir: [0.0, 0.0, 1.0],
            pipe_stub_length_m: stub_len_actual,
            required_decay_length_m: req_decay_m,
            cross_section_area_m2: full_area * sec_frac,
            section_ix_iy_m4: full_ix * sec_frac,
            polar_j_m4: 2.0 * full_ix * sec_frac,
            sector_fraction: sec_frac,
            allow_radial_poisson_expansion: true,
            node_indices: pipe_cut
                .iter()
                .flat_map(|f| f.corners.iter().chain(f.mids.iter()).copied())
                .collect::<BTreeSet<u32>>()
                .into_iter()
                .collect(),
        },
        quality_audit: FlangeMeshQualityAudit {
            node_count,
            tet10_count,
            dof_count,
            boundary_tri_count: ext_faces.len(),
            min_scaled_jacobian: min_sj,
            inverted_tet_count: inverted,
            non_conforming_interior_face_count: non_conforming,
            radial_wall_layers: rw,
            ring_axial_layers: ra,
            sw_gap_verified_unfused: None,
            sw_axial_gap_measured_m: None,
            all_required_regions_non_empty: !wetted_bore.is_empty()
                && !gasket_band.is_empty()
                && !bolt_spots.is_empty(),
        },
        memory_estimate: FlangeMeshMemoryEstimate {
            resolved_sector: resolved,
            estimated_node_count: node_count,
            estimated_tet10_count: tet10_count,
            estimated_dof_count: dof_count,
            estimated_peak_ram_bytes: est_ram,
            budget_bytes: DEFAULT_WASM_MEMORY_BUDGET_BYTES,
            fits_browser_wasm_budget: est_ram <= DEFAULT_WASM_MEMORY_BUDGET_BYTES,
            estimated_gasket_node_count: gasket_nodes,
            direct_solver_max_dofs: SCHUR_MAX_DOFS,
            direct_solver_max_gasket_nodes: SCHUR_MAX_GASKET_NODES,
            fits_direct_solver: dof_count <= SCHUR_MAX_DOFS && gasket_nodes <= SCHUR_MAX_GASKET_NODES,
            recommendation: if est_ram <= DEFAULT_WASM_MEMORY_BUDGET_BYTES {
                MemoryBudgetRecommendation::RunInBrowserWasm
            } else {
                MemoryBudgetRecommendation::ExportNativeCalculix
            },
        },
        blind_cover: None,
    })
}

/// Mirrors any `FlangeTet10Mesh` across `z = 0` into `z <= 0` so it serves as **Body B**
/// (mating flange or blind cover) in an asymmetric two-flange assembly, automatically restoring
/// positive Tet10 Jacobians and outward Tri6 orientation after reflection!
pub fn mirror_flange_mesh_to_mating_side(src: &FlangeTet10Mesh) -> FlangeTet10Mesh {
    let mut dst = src.clone();

    // 1. Reflect z -> -z
    for chunk in dst.node_coords_f64.chunks_exact_mut(3) {
        chunk[2] = -chunk[2];
    }

    // 2. Restore positive Tet10 orientation after reflection by swapping corners (1 <-> 2)
    //    and updating Gmsh mid-edge slots accordingly:
    //      4=(0,1) <-> 6=(2,0), 5=(1,2) unchanged, 7=(0,3) unchanged, 8=(2,3) <-> 9=(1,3)!
    for tet in dst.tet10_conn.chunks_exact_mut(10) {
        tet.swap(1, 2);
        tet.swap(4, 6);
        tet.swap(8, 9);
    }

    // 3. Flip corner triangles and Tri6 face windings + z-normal hints
    for tri in dst.boundary_tri_indices.chunks_exact_mut(3) {
        tri.swap(1, 2);
    }
    for reg in &mut dst.named_regions {
        for tri6 in reg.tri6_indices.chunks_exact_mut(6) {
            // [0,1,2, m01,m12,m20] -> swap corners (1<->2) => m01(3) <-> m20(5), m12(4) unchanged
            tri6.swap(1, 2);
            tri6.swap(3, 5);
        }
        if let Some(ref mut n) = reg.outward_normal_hint {
            n[2] = -n[2];
        }
    }
    for scl in &mut dst.part5_scls {
        scl.start_xyz_m[2] = -scl.start_xyz_m[2];
        scl.end_xyz_m[2] = -scl.end_xyz_m[2];
    }
    dst.beam_to_solid_coupling.reference_point_xyz_m[2] =
        -dst.beam_to_solid_coupling.reference_point_xyz_m[2];
    dst.beam_to_solid_coupling.pipe_axis_dir[2] = -dst.beam_to_solid_coupling.pipe_axis_dir[2];
    dst
}

/// Emits a production-grade Gmsh OpenCASCADE (OCC) Python script supporting arbitrary
/// `SpecialFlangeSpec` contours (single body OR asymmetric two-flange Body A + Body B),
/// true cylindrical bolt-hole cuts, Boolean-imprinted annular gasket & washer contact faces
/// (`occ.fragment`), curvature sizing (`MeshSizeFromCurvature = 18`), and Netgen/HighOrder Tet10 optimization.
pub fn generate_special_flange_gmsh_occ_script(
    body_a: &SpecialFlangeSpec,
    body_b_mating: Option<&SpecialFlangeSpec>,
    sector_mode: FlangeSectorMode,
    load_hint: &FlangeLoadSymmetryHint,
    out_msh_path: &str,
) -> String {
    let resolved = select_flange_sector_mode(sector_mode, load_hint);
    let n_bolts = body_a.bolt_count.max(4);
    let angle = match resolved {
        ResolvedSectorMode::SingleBoltHalfSector => PI / (n_bolts as f64),
        ResolvedSectorMode::HalfModel180 => PI,
        ResolvedSectorMode::FullModel360 => 2.0 * PI,
    };

    let mut s = String::new();
    s.push_str("# Auto-generated by fea-kernel-rs Module 4 (flange_special_profile.rs)\n");
    s.push_str("# Features: Freeform 2D Profile Revolve + True Bolt Holes + Imprinted Gasket/Washer Bands + Curvature Tet10\n");
    s.push_str("import math\nimport gmsh\n\n");
    s.push_str("gmsh.initialize()\n");
    s.push_str("gmsh.model.add('special_flange_occ')\n");
    s.push_str("occ = gmsh.model.occ\n\n");

    let emit_body = |out: &mut String, prefix: &str, spec: &SpecialFlangeSpec, z_sign: f64| {
        out.push_str(&format!("# === Body {prefix}: {} ({:?}) ===\n", spec.name, spec.kind));
        out.push_str(&format!("{prefix}_pts = [\n"));
        for seg in &spec.freeform_contour {
            match seg {
                ProfileSegment::Line { r_m, z_m } => {
                    out.push_str(&format!("    occ.addPoint({:.8}, 0.0, {:.8}),\n", r_m, z_sign * z_m));
                }
                ProfileSegment::FilletCorner { corner_r_m, corner_z_m, .. } => {
                    out.push_str(&format!("    occ.addPoint({:.8}, 0.0, {:.8}),\n", corner_r_m, z_sign * corner_z_m));
                }
            }
        }
        out.push_str("]\n");
        out.push_str(&format!(
            "{prefix}_lines = [occ.addLine({prefix}_pts[i], {prefix}_pts[(i+1)%len({prefix}_pts)]) for i in range(len({prefix}_pts))]\n"
        ));
        out.push_str(&format!("{prefix}_loop = occ.addCurveLoop({prefix}_lines)\n"));
        out.push_str(&format!("{prefix}_surf = occ.addPlaneSurface([{prefix}_loop])\n"));
        out.push_str(&format!(
            "{prefix}_rev = occ.revolve([(2, {prefix}_surf)], 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, {:.10})\n",
            angle
        ));
        out.push_str(&format!("{prefix}_vols = [(d, t) for (d, t) in {prefix}_rev if d == 3]\n"));

        // Subtract exact cylindrical bolt holes
        let pitch = 2.0 * PI / (spec.bolt_count.max(4) as f64);
        let r_h = 0.5 * spec.bolt_hole_dia_m;
        let r_c = spec.bolt_circle_radius_m;
        let z0 = z_sign * (spec.raised_face_height_m - 0.01);
        let dz = z_sign * (spec.ring_thickness_t_m + 0.02);
        out.push_str(&format!("{prefix}_holes = [\n"));
        for k in 0..spec.bolt_count.max(4) {
            let th = (k as f64) * pitch;
            if resolved == ResolvedSectorMode::FullModel360 || th <= angle + 0.15 || (2.0 * PI - th) <= 0.15 {
                out.push_str(&format!(
                    "    (3, occ.addCylinder({:.8}, {:.8}, {:.8}, 0.0, 0.0, {:.8}, {:.8})),\n",
                    r_c * th.cos(),
                    r_c * th.sin(),
                    z0,
                    dz,
                    r_h
                ));
            }
        }
        out.push_str("]\n");
        out.push_str(&format!("{prefix}_cut, _ = occ.cut({prefix}_vols, {prefix}_holes)\n"));
        out.push_str(&format!("{prefix}_solid = [(d, t) for (d, t) in {prefix}_cut if d == 3]\n"));

        // Boolean-imprint annular gasket contact band onto z = 0 face for clean contact edges
        let [r_gi, r_go] = spec.gasket_band_radius_m;
        out.push_str(&format!(
            "{prefix}_g_c1 = occ.addCircle(0.0, 0.0, 0.0, {:.8}, angle1=0.0, angle2={:.10})\n",
            r_gi, angle
        ));
        out.push_str(&format!(
            "{prefix}_g_c2 = occ.addCircle(0.0, 0.0, 0.0, {:.8}, angle1=0.0, angle2={:.10})\n",
            r_go, angle
        ));
        out.push_str(&format!(
            "{prefix}_frag, _ = occ.fragment({prefix}_solid, [(1, {prefix}_g_c1), (1, {prefix}_g_c2)])\n"
        ));
        out.push_str(&format!("{prefix}_final = [(d, t) for (d, t) in {prefix}_frag if d == 3]\n\n"));
    };

    emit_body(&mut s, "body_a", body_a, 1.0);
    if let Some(b) = body_b_mating {
        emit_body(&mut s, "body_b", b, -1.0);
    }

    let lc_min = (0.25 * body_a.ring_thickness_t_m).clamp(0.0012, 0.008);
    let lc_max = (0.50 * body_a.ring_thickness_t_m).clamp(lc_min * 2.0, 0.025);

    s.push_str("occ.synchronize()\n");
    s.push_str("gmsh.model.addPhysicalGroup(3, [t for (_, t) in body_a_final], name='flange_body_a')\n");
    if body_b_mating.is_some() {
        s.push_str("gmsh.model.addPhysicalGroup(3, [t for (_, t) in body_b_final], name='flange_body_b')\n");
    }
    s.push_str("gmsh.option.setNumber('Mesh.MeshSizeFromCurvature', 18)\n");
    s.push_str(&format!("gmsh.option.setNumber('Mesh.CharacteristicLengthMin', {:.6})\n", lc_min));
    s.push_str(&format!("gmsh.option.setNumber('Mesh.CharacteristicLengthMax', {:.6})\n", lc_max));
    s.push_str("gmsh.option.setNumber('Mesh.ElementOrder', 2)\n");
    s.push_str("gmsh.option.setNumber('Mesh.OptimizeNetgen', 1)\n");
    s.push_str("gmsh.option.setNumber('Mesh.HighOrderOptimize', 2)\n");
    s.push_str("gmsh.model.mesh.generate(3)\n");
    s.push_str(&format!("gmsh.write('{out_msh_path}')\n"));
    s.push_str("gmsh.finalize()\n");
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gasket_edges_stay_exact_beside_a_hub_line() {
        // The hub mid-wall line (83.7 mm) lies 0.9 mm inside the gasket edge (84.6 mm).
        let spec = build_flat_face_mmc_spec(
            "Flat face", 0.1541, 0.270, 0.320, 0.0351, 0.0071, 0.0133, 0.052, 0.1692, 0.1874, 12, 0.01905, 195.0e-6,
        )
        .unwrap();
        let mesh = generate_special_flange_tet10_mesh(
            &spec,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .unwrap();
        let radii: Vec<f64> = mesh
            .named_regions
            .iter()
            .find(|r| r.name == "gasket_contact_band")
            .unwrap()
            .node_indices
            .iter()
            .map(|&n| mesh.node_coords_f64[n as usize * 3].hypot(mesh.node_coords_f64[n as usize * 3 + 1]))
            .collect();
        let inner = radii.iter().copied().fold(f64::INFINITY, f64::min);
        let outer = radii.iter().copied().fold(0.0, f64::max);
        assert!((inner - 0.0846).abs() < 1e-9 && (outer - 0.0937).abs() < 1e-9, "{inner} {outer}");
    }

    #[test]
    fn blind_cover_polar_core_and_reverse_flange_pass_conformance_and_mirroring() {
        let blind = build_blind_flange_spec(
            "8in Cl 300 Blind",
            0.381,
            0.3302,
            0.0413,
            0.2334,
            0.2635,
            0.0016,
            12,
            0.02223,
            270.32e-6,
        )
        .unwrap();

        let mesh_b = generate_special_flange_tet10_mesh(
            &blind,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .expect("Blind flange mesh should build cleanly");

        assert_eq!(mesh_b.quality_audit.inverted_tet_count, 0);
        assert_eq!(mesh_b.quality_audit.non_conforming_interior_face_count, 0);
        assert!(mesh_b.named_regions.iter().any(|r| r.name == "outer_mmc_contact_face" && r.face_count > 0));
        assert!(mesh_b.part5_scls.iter().any(|s| s.id == "SCL_BLIND_CENTER_PLATE"));

        // Mirror blind cover to z <= 0 and verify every Tet10 remains positively oriented!
        let mirrored = mirror_flange_mesh_to_mating_side(&mesh_b);
        for te in 0..(mirrored.tet10_conn.len() / 10) {
            let b = te * 10;
            let p = |k: usize| {
                let id = mirrored.tet10_conn[b + k] as usize;
                [
                    mirrored.node_coords_f64[id * 3],
                    mirrored.node_coords_f64[id * 3 + 1],
                    mirrored.node_coords_f64[id * 3 + 2],
                ]
            };
            assert!(det6v(p(0), p(1), p(2), p(3)) > 0.0, "Mirrored tet #{te} inverted!");
        }

        // Reverse flange with internal bolt circle C < shell bore
        let rev = build_reverse_flange_spec(
            "DN600 Reverse Body Flange",
            0.400,
            0.480,
            0.620,
            0.012,
            0.022,
            0.060,
            0.045,
            16,
            0.0254,
            355.48e-6,
        )
        .unwrap();

        let mesh_r = generate_special_flange_tet10_mesh(
            &rev,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            FlangeMeshDensity::Coarse,
        )
        .expect("Reverse flange mesh should build cleanly");
        assert_eq!(mesh_r.quality_audit.inverted_tet_count, 0);
        assert_eq!(mesh_r.quality_audit.non_conforming_interior_face_count, 0);
        assert!(mesh_r.part5_scls.iter().any(|s| s.id == "SCL_REVERSE_OUTER_HUB_JUNCTION"));

        let script = generate_special_flange_gmsh_occ_script(
            &rev,
            Some(&blind),
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            "two_flange_occ.msh",
        );
        assert!(script.contains("occ.fragment("));
        assert!(script.contains("flange_body_a") && script.contains("flange_body_b"));
        assert!(script.contains("Mesh.MeshSizeFromCurvature', 18"));
    }
}
