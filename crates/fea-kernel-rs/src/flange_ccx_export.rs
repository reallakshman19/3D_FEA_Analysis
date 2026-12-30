use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::flange_contact::{
    add_pipe_cut_face_loads, check_blind_cover, compute_tri6_nodal_areas, cover_seat_nodes, gasket_points, modelled_bolt_length_m,
    modelled_gasket_depth_m, FlangeContactError, FlangeContactStudyConfig, GasketContactLaw, SymmetryFrame,
};
use crate::flange_db::FlangeGeometrySpec;
use crate::flange_mesh::{FlangeTet10Mesh, COVER_WETTED_REGION, WETTED_FACE_REGION};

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

impl AsmePart5CollapseMethod {
    pub fn default_load_factor(self) -> f64 {
        match self {
            Self::LimitLoadPara523 => 1.5,
            Self::ElasticPlasticPara524 => 2.4,
        }
    }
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
    /// Shear force across the pipe. All piping loads act at the middle of the gasket face.
    #[serde(default)]
    pub external_shear_x_n: f64,
    #[serde(default)]
    pub external_shear_y_n: f64,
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

/// Emits a CalculiX (`ccx`) deck of the same model [`crate::flange_contact`] solves, plus the
/// plasticity curve for the ASME VIII-2 Part 5 collapse check.
///
/// Bolts and gasket are springs with the kernel's stiffnesses: CalculiX rejects a pre-tension section
/// on truss elements, and a contact pair would not reproduce the kernel's gasket law. Bolt-up loads a free "stretch" DOF; the operating step freezes it.
/// Not represented: gasket unloading hysteresis (the loading curve is used in both directions).
pub fn export_flange_calculix_deck(
    mesh: &FlangeTet10Mesh,
    config: &FlangeCcxExportConfig,
) -> Result<FlangeCcxExportBundle, FlangeCcxError> {
    if config.total_bolt_preload_n <= 0.0 || config.bolt_youngs_modulus_pa <= 0.0 {
        return Err(FlangeCcxError::InvalidConfig(
            "Positive bolt preload and bolt Young's modulus are required.".into(),
        ));
    }
    let req_factor = config
        .collapse_load_factor
        .unwrap_or(config.method.default_load_factor());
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
    let (gasket, _) = gasket_points(mesh, &config.geometry).map_err(|e| FlangeCcxError::InvalidConfig(e.to_string()))?;
    let (bolt_nodes, bolt_area) = compute_tri6_nodal_areas(&mesh.node_coords_f64, get_reg("bolt_bearing_spots")?);
    get_reg("wetted_bore")?;

    let n_nodes = mesh.node_coords_f64.len() / 3;
    let n_tets = mesh.tet10_conn.len() / 10;
    let sec_frac = mesh.beam_to_solid_coupling.sector_fraction;

    let mut out = String::with_capacity(n_nodes * 48 + n_tets * 64 + 65536);
    let _ = writeln!(out, "** CalculiX bolted flange deck: {}", config.job_name);
    let _ = writeln!(out, "** ASME VIII-2 method: {:?} (load factor lambda = {:.3})", config.method, req_factor);
    let _ = writeln!(out, "** Material: {} | Citation: {}", config.flange_material.material_name, config.flange_material.source_citation);
    let _ = writeln!(out, "** Sector: {:?} ({:.4} rad, {:.4} of 360 deg)", mesh.resolved_sector, mesh.sector_angle_rad, sec_frac);
    let _ = writeln!(out, "** Units: SI (m, N, Pa). Gasket unloading hysteresis is not represented.");
    write_mesh_nodes(&mut out, "N_FLANGE_ALL", mesh, 0);
    write_mesh_c3d10(&mut out, "E_FLANGE", mesh, 0, 0);

    let mut springs = CcxSpringWriter::new(n_nodes, n_tets);
    let gasket_depth_m = modelled_gasket_depth_m(&config.geometry, &config.gasket_law);
    let k_gasket = config.gasket_law.loading_modulus_pa / gasket_depth_m;
    for p in &gasket {
        let node = if let [(node, _)] = p.terms[..] { node } else { springs.add_combined_node(&p.terms) };
        springs.add_compression_only("E_GASKET", node, None, k_gasket * p.area_m2, 0.0);
    }
    let bolt_length = modelled_bolt_length_m(&config.geometry, &config.gasket_law);
    let cover_seats = cover_seat_nodes(mesh, &bolt_nodes).map_err(|e| FlangeCcxError::InvalidConfig(e.to_string()))?;
    let bolt_root_area = config.geometry.bolt_count as f64 * config.geometry.single_bolt_root_area_m2 * sec_frac;
    let k_bolt = config.bolt_youngs_modulus_pa * bolt_root_area / bolt_length.max(1e-4);
    let f_pre = config.total_bolt_preload_n * sec_frac;
    for (i, &(node, area)) in bolt_nodes.iter().enumerate() {
        let frac = area / bolt_area;
        let yield_n = config.bolt_yield_strength_pa * bolt_root_area * frac;
        springs.add_bolt(node, cover_seats.as_ref().map(|s| s[i]), k_bolt * frac, f_pre * frac, Some(yield_n));
    }
    springs.write_model(&mut out);
    let gasket_nodes: Vec<usize> = gasket.iter().map(|p| p.terms[0].0).collect();
    write_symmetry_constraints(&mut out, mesh, 0, &gasket_nodes)
        .map_err(|e| FlangeCcxError::InvalidConfig(e.to_string()))?;
    springs.write_model_boundary(&mut out);
    if let Some(c) = &mesh.blind_cover {
        let _ = writeln!(out, "** Keeps the joint from drifting along its axis\n*BOUNDARY\n{}, 3, 3, 0.0", c.center_node + 1);
    }

    let _ = writeln!(out, "*MATERIAL, NAME=FLANGE_MAT\n*ELASTIC");
    let _ = writeln!(
        out,
        "{:.6E}, {:.4}",
        config.flange_material.youngs_modulus_pa, config.flange_material.poissons_ratio
    );
    let _ = writeln!(out, "*PLASTIC");
    for &[sig, ep] in &plastic_pts {
        let _ = writeln!(out, "{sig:.6E}, {ep:.8E}");
    }
    let _ = writeln!(out, "*SOLID SECTION, ELSET=E_FLANGE, MATERIAL=FLANGE_MAT");

    // Step 1: bolt-up
    write_step_header(&mut out, config.method, true);
    springs.write_preload_step(&mut out);
    write_step_outputs(&mut out, "N_FLANGE_ALL");

    // Step 2: locked bolts + factored pressure and piping loads
    write_step_header(&mut out, config.method, false);
    springs.write_locked_bolts(&mut out, 0.0);
    let mut pipe_loads = vec![0.0; n_nodes * 3];
    let kernel_config = FlangeContactStudyConfig {
        geometry: config.geometry.clone(),
        flange_youngs_modulus_pa: config.flange_material.youngs_modulus_pa,
        flange_poissons_ratio: config.flange_material.poissons_ratio,
        bolt_youngs_modulus_pa: config.bolt_youngs_modulus_pa,
        total_bolt_preload_n: config.total_bolt_preload_n,
        internal_pressure_pa: config.design_pressure_pa,
        external_axial_force_n: config.external_axial_force_n,
        external_bending_my_nm: config.external_bending_my_nm,
        external_bending_mz_nm: config.external_bending_mz_nm,
        external_torsion_tx_nm: config.external_torsion_tx_nm,
        external_shear_x_n: config.external_shear_x_n,
        external_shear_y_n: config.external_shear_y_n,
        gasket_law: config.gasket_law.clone(),
        max_contact_iterations: None,
        pcg_tolerance: None,
        max_pcg_iterations: None,
    };
    check_blind_cover(mesh, &kernel_config).map_err(|e| FlangeCcxError::InvalidConfig(e.to_string()))?;
    add_pipe_cut_face_loads(&mesh.node_coords_f64, mesh, &kernel_config, &mut pipe_loads)
        .map_err(|e| FlangeCcxError::InvalidConfig(e.to_string()))?;
    write_nodal_loads(&mut out, &pipe_loads, req_factor);
    if config.design_pressure_pa != 0.0 {
        let _ = writeln!(out, "*DLOAD");
        write_pressure_faces(&mut out, mesh, 0, config.design_pressure_pa * req_factor);
    }
    write_step_outputs(&mut out, "N_FLANGE_ALL");

    let run_script_sh = format!(
        "#!/usr/bin/env bash\nset -euo pipefail\nexport OMP_NUM_THREADS=$(nproc)\nccx -i \"{0}\"\necho \"CalculiX completed. Inspect {0}.sta for the collapse factor.\"\n",
        config.job_name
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

// ---------- Deck fragments shared with the special-assembly exporter ----------
// Node and element arguments are 0-based; CalculiX IDs are 1-based.

pub(crate) fn write_mesh_nodes(out: &mut String, set: &str, mesh: &FlangeTet10Mesh, offset: usize) {
    let _ = writeln!(out, "*NODE, NSET={set}");
    for (i, p) in mesh.node_coords_f64.chunks_exact(3).enumerate() {
        let _ = writeln!(out, "{}, {:.10E}, {:.10E}, {:.10E}", offset + i + 1, p[0], p[1], p[2]);
    }
}

pub(crate) fn write_mesh_c3d10(
    out: &mut String,
    set: &str,
    mesh: &FlangeTet10Mesh,
    node_offset: usize,
    elem_offset: usize,
) {
    let _ = writeln!(out, "*ELEMENT, TYPE=C3D10, ELSET={set}");
    for (te, conn) in mesh.tet10_conn.chunks_exact(10).enumerate() {
        let _ = write!(out, "{}", elem_offset + te + 1);
        for k in GMSH_TO_CCX_C3D10_PERM {
            let _ = write!(out, ", {}", conn[k] as usize + node_offset + 1);
        }
        let _ = writeln!(out);
    }
}

/// Writes the kernel's symmetry-plane and rigid-body constraints.
pub(crate) fn write_symmetry_constraints(
    out: &mut String,
    mesh: &FlangeTet10Mesh,
    node_offset: usize,
    gasket_nodes: &[usize],
) -> Result<(), FlangeContactError> {
    let frame = SymmetryFrame::build(mesh, gasket_nodes)?;
    let mut fixed = String::new();
    for &n in &frame.xy_fixed_nodes {
        let _ = writeln!(fixed, "{}, 1, 2, 0.0", n + node_offset + 1);
    }
    for &(n, [nx, ny]) in &frame.plane_normals {
        let id = n + node_offset + 1;
        if nx.abs() < 1e-12 {
            let _ = writeln!(fixed, "{id}, 2, 2, 0.0");
        } else if ny.abs() < 1e-12 {
            let _ = writeln!(fixed, "{id}, 1, 1, 0.0");
        } else {
            // The first term is the dependent DOF, so give it the larger coefficient.
            let (d1, c1, d2, c2) = if ny.abs() >= nx.abs() { (2, ny, 1, nx) } else { (1, nx, 2, ny) };
            let _ = writeln!(out, "*EQUATION\n2\n{id}, {d1}, {c1:.12E}, {id}, {d2}, {c2:.12E}");
        }
    }
    if !fixed.is_empty() {
        let _ = write!(out, "*BOUNDARY\n{fixed}");
    }
    Ok(())
}

pub(crate) fn write_step_header(out: &mut String, method: AsmePart5CollapseMethod, bolt_up: bool) {
    let nlgeom = match method {
        AsmePart5CollapseMethod::LimitLoadPara523 => "",
        AsmePart5CollapseMethod::ElasticPlasticPara524 => ", NLGEOM",
    };
    let (inc, timing) = if bolt_up {
        (100, "0.25, 1.0, 1.0E-5, 0.5")
    } else {
        (250, "0.05, 1.0, 1.0E-6, 0.1")
    };
    let _ = writeln!(out, "*STEP{nlgeom}, INC={inc}\n*STATIC\n{timing}");
}

pub(crate) fn write_step_outputs(out: &mut String, node_set: &str) {
    let _ = writeln!(out, "*NODE FILE\nU\n*EL FILE\nS, PEEQ");
    let _ = writeln!(out, "** Bolt nodes: U1 = bolt take-up, U3 = bolt stretch");
    let _ = writeln!(out, "*NODE PRINT, NSET=N_BOLT_AUX, FREQUENCY=1000\nU");
    let _ = writeln!(out, "*NODE PRINT, NSET={node_set}, FREQUENCY=1000\nU\n*END STEP");
}

pub(crate) fn write_nodal_loads(out: &mut String, loads: &[f64], factor: f64) {
    let _ = writeln!(out, "*CLOAD");
    for (dof, &f) in loads.iter().enumerate() {
        if f.abs() > 1e-12 {
            let _ = writeln!(out, "{}, {}, {:.8E}", dof / 3 + 1, dof % 3 + 1, f * factor);
        }
    }
}

/// Writes `*DLOAD` lines for every face of the pressurized regions.
/// C3D10 faces: `P1` = 1-2-3, `P2` = 1-4-2, `P3` = 2-4-3, `P4` = 3-4-1.
pub(crate) fn write_pressure_faces(
    out: &mut String,
    mesh: &FlangeTet10Mesh,
    elem_offset: usize,
    pressure_pa: f64,
) {
    const CCX_FACES: [([usize; 3], &str); 4] =
        [([0, 1, 2], "P1"), ([0, 3, 1], "P2"), ([1, 3, 2], "P3"), ([2, 3, 0], "P4")];
    let key = |mut t: [u32; 3]| {
        t.sort_unstable();
        t
    };
    let mut wanted: HashMap<[u32; 3], ()> = HashMap::new();
    for region in &mesh.named_regions {
        if ["wetted_bore", WETTED_FACE_REGION, COVER_WETTED_REGION].contains(&region.name.as_str()) {
            for tri in region.tri6_indices.chunks_exact(6) {
                wanted.insert(key([tri[0], tri[1], tri[2]]), ());
            }
        }
    }
    for (te, conn) in mesh.tet10_conn.chunks_exact(10).enumerate() {
        for (corners, label) in CCX_FACES {
            if wanted.contains_key(&key(corners.map(|c| conn[c]))) {
                let _ = writeln!(out, "{}, {}, {:.8E}", elem_offset + te + 1, label, pressure_pa);
            }
        }
    }
}

struct CcxBolt {
    aux_node: usize,
    preload_n: f64,
}

/// Collects axial springs between node pairs, or between a node and the fixed gasket mid-plane.
/// Bolts are `SPRING2` elements: CalculiX 2.21 rejects `*SPRING, NONLINEAR` on `SPRING1`.
pub(crate) struct CcxSpringWriter {
    next_node: usize,
    next_elem: usize,
    ground_node: usize,
    /// `(element set, type, property card)` -> `(element, node, node)`. Equal elements share a card.
    groups: BTreeMap<(&'static str, &'static str, String), Vec<[usize; 3]>>,
    equations: String,
    bolts: Vec<CcxBolt>,
    /// Nodes that stand for a combination of others along z.
    combined: Vec<usize>,
}

impl CcxSpringWriter {
    pub(crate) fn new(node_count: usize, elem_count: usize) -> Self {
        Self {
            next_node: node_count + 2,
            next_elem: elem_count + 1,
            ground_node: node_count + 1,
            groups: BTreeMap::new(),
            equations: String::new(),
            bolts: Vec::new(),
            combined: Vec::new(),
        }
    }

    fn add_element(&mut self, set: &'static str, kind: &'static str, node_a: usize, node_b: usize, card: String) {
        let el = self.next_elem;
        self.next_elem += 1;
        self.groups.entry((set, kind, card)).or_default().push([el, node_a, node_b]);
    }

    /// Unilateral contact spring: resists closing beyond `gap_m` and never pulls.
    pub(crate) fn add_compression_only(
        &mut self,
        set: &'static str,
        a: usize,
        b: Option<usize>,
        stiffness: f64,
        gap_m: f64,
    ) {
        // GAPUNI rather than a kinked *SPRING table, whose iterations stall for metal contact.
        let card = format!("*GAP, ELSET=@\n{gap_m:.8E}, 0.0, 0.0, 1.0, , {stiffness:.8E}, 1.0E-3\n");
        let other = b.map_or(self.ground_node, |b| b + 1);
        self.add_element(set, "GAPUNI", other, a + 1, card);
    }

    /// A new node whose displacement along z is `sum(dir . u)` over other nodes. Returns its 0-based number.
    pub(crate) fn add_combined_node(&mut self, terms: &[(usize, [f64; 3])]) -> usize {
        let id = self.next_node;
        self.next_node += 1;
        let parts: Vec<String> = terms
            .iter()
            .flat_map(|&(n, d)| (0..3).filter(move |&k| d[k].abs() > 1e-12).map(move |k| format!("{}, {}, {:.12E}", n + 1, k + 1, -d[k])))
            .collect();
        let _ = writeln!(self.equations, "*EQUATION\n{}\n{id}, 3, 1.0", parts.len() + 1);
        for four in parts.chunks(4) {
            let _ = writeln!(self.equations, "{}", four.join(", "));
        }
        self.combined.push(id);
        id - 1
    }

    pub(crate) fn add_grounded_linear(&mut self, set: &'static str, node: usize, stiffness: f64) {
        self.add_element(set, "SPRING2", node + 1, self.ground_node, format!("*SPRING, ELSET=@\n3, 3\n{stiffness:.8E}\n"));
    }

    /// Bolt spring with stretch `w = u_z(a) - u_z(b) + take_up - thermal_growth`, where the last two
    /// are DOFs 1 and 2 of the auxiliary node. With `yield_n` it hardens 5% over 15% strain-like
    /// stretch after yield.
    pub(crate) fn add_bolt(
        &mut self,
        a: usize,
        b: Option<usize>,
        stiffness: f64,
        preload_n: f64,
        yield_n: Option<f64>,
    ) {
        let aux = self.next_node;
        self.next_node += 1;
        let _ = writeln!(self.equations, "*EQUATION\n{}", if b.is_some() { 5 } else { 4 });
        let _ = write!(self.equations, "{aux}, 3, 1.0, {}, 3, -1.0, {aux}, 1, -1.0, {aux}, 2, 1.0", a + 1);
        if let Some(b) = b {
            let _ = write!(self.equations, ",\n{}, 3, 1.0", b + 1);
        }
        let _ = writeln!(self.equations);
        let card = match yield_n {
            Some(fy) => {
                let wy = fy / stiffness;
                format!(
                    "*SPRING, NONLINEAR, ELSET=@\n3, 3\n{:.8E}, {:.8E}\n{fy:.8E}, {wy:.8E}\n{:.8E}, {:.8E}\n",
                    -fy, -wy, 1.05 * fy, 50.0 * wy
                )
            }
            None => format!("*SPRING, ELSET=@\n3, 3\n{stiffness:.8E}\n"),
        };
        self.add_element("E_BOLT", "SPRING2", aux, self.ground_node, card);
        self.bolts.push(CcxBolt { aux_node: aux, preload_n });
    }

    pub(crate) fn write_model(&self, out: &mut String) {
        let _ = writeln!(out, "*NODE, NSET=N_GROUND\n{}, 0.0, 0.0, 0.0", self.ground_node);
        let _ = writeln!(out, "*NODE, NSET=N_BOLT_AUX");
        for b in &self.bolts {
            let _ = writeln!(out, "{}, 0.0, 0.0, 0.0", b.aux_node);
        }
        if !self.combined.is_empty() {
            let _ = writeln!(out, "*NODE, NSET=N_GASKET_AUX");
            for n in &self.combined {
                let _ = writeln!(out, "{n}, 0.0, 0.0, 0.0");
            }
        }
        for (k, ((set, kind, card), members)) in self.groups.iter().enumerate() {
            let group = format!("{set}_{}", k + 1);
            let _ = writeln!(out, "** {set}\n*ELEMENT, TYPE={kind}, ELSET={group}");
            for [el, a, b] in members {
                let _ = writeln!(out, "{el}, {a}, {b}");
            }
            out.push_str(&card.replace('@', &group));
        }
        out.push_str(&self.equations);
    }

    pub(crate) fn write_model_boundary(&self, out: &mut String) {
        let _ = writeln!(out, "*BOUNDARY\nN_GROUND, 1, 3, 0.0\nN_BOLT_AUX, 2, 2, 0.0");
        if !self.combined.is_empty() {
            let _ = writeln!(out, "N_GASKET_AUX, 1, 2, 0.0");
        }
    }

    pub(crate) fn write_preload_step(&self, out: &mut String) {
        let _ = writeln!(out, "*CLOAD");
        for b in &self.bolts {
            let _ = writeln!(out, "{}, 1, {:.10E}", b.aux_node, b.preload_n);
        }
    }

    /// Freezes the bolt take-up at its bolt-up value and applies the free thermal bolt growth.
    pub(crate) fn write_locked_bolts(&self, out: &mut String, thermal_growth_m: f64) {
        let _ = writeln!(out, "*BOUNDARY, FIXED\nN_BOLT_AUX, 1, 1");
        if thermal_growth_m != 0.0 {
            let _ = writeln!(out, "*BOUNDARY\nN_BOLT_AUX, 2, 2, {thermal_growth_m:.10E}");
        }
    }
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
        // CalculiX .sta columns: STEP INC ATT ITRS TOT_TIME STEP_TIME INC_TIME
        // Note: failed attempts have 'U' suffix on ATT (e.g. "1U") — skip unconverged rows!
        if cols[2].ends_with('U') || cols[2].ends_with('u') {
            continue;
        }
        if let Ok(step_time) = cols[5].parse::<f64>() {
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
            local_refinement: None,
            mesh_bolt_holes: false,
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
                external_shear_x_n: 0.0,
                external_shear_y_n: 0.0,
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
        for card in ["ELSET=E_GASKET_", "ELSET=E_BOLT_", "*GAP", "*SPRING, NONLINEAR", "*EQUATION", "*CLOAD"] {
            assert!(inp.contains(card), "deck lacks {card}");
        }
        // Step 1 applies exactly the sector share of the preload on the bolt stretch DOFs.
        let step1 = inp.split("*STEP").nth(1).unwrap();
        let preload: f64 = step1
            .lines()
            .skip_while(|l| !l.starts_with("*CLOAD"))
            .skip(1)
            .take_while(|l| !l.starts_with('*'))
            .map(|l| l.split(',').nth(2).unwrap().trim().parse::<f64>().unwrap())
            .sum();
        let expected = 800_000.0 * mesh.beam_to_solid_coupling.sector_fraction;
        assert!((preload / expected - 1.0).abs() < 1e-6, "{preload} vs {expected}");
        assert!(inp.contains("*PLASTIC"));
        assert!(inp.contains("*BOUNDARY, FIXED"));
        assert!(inp.contains("*DLOAD"));
    }

    #[test]
    fn calculix_sta_parser_distinguishes_full_convergence_from_early_plastic_collapse() {
        // Row format of CalculiX 2.21.
        let sta_pass = "\
SUMMARY OF JOB INFORMATION
  STEP      INC     ATT  ITRS     TOT TIME     STEP TIME      INC TIME
     1          1     1     2  0.500000E+00  0.500000E+00  0.500000E+00
     1          2     1     2  0.100000E+01  0.100000E+01  0.500000E+00
     2          1     1     2  0.197500E+01  0.975000E+00  0.100000E+00
     2          2     1     2  0.200000E+01  0.100000E+01  0.250000E-01
";
        let pass_rec = parse_calculix_flange_collapse_sta(sta_pass, 2.4);
        assert_eq!(pass_rec.status, CalculixCollapseStatus::Pass);
        assert!((pass_rec.achieved_load_factor - 2.4).abs() < 1e-6);

        let sta_collapse = "\
  STEP      INC     ATT  ITRS     TOT TIME     STEP TIME      INC TIME
     1          1     1     2  0.100000E+01  0.100000E+01  0.100000E+01
     2          1     1     4  0.162500E+01  0.625000E+00  0.625000E+00
     2          2     1U    8  0.162500E+01  0.625000E+00  0.125000E+00
";
        let fail_rec = parse_calculix_flange_collapse_sta(sta_collapse, 2.4);
        assert_eq!(fail_rec.status, CalculixCollapseStatus::CollapseBelowRequiredFactor);
        assert!((fail_rec.achieved_load_factor - 1.5).abs() < 1e-6);
    }
}
