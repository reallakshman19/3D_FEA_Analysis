//! Flanges bolted to a blind cover, through the mesh, the contact solver and the code check.
use crate::flange_contact::{solve_flange_2step_contact, FlangeContactStudyConfig, FlangeContactStudyReport, GasketContactLaw};
use crate::flange_ccx_export::{export_flange_calculix_deck, Annex3dPlasticitySpec, AsmePart5CollapseMethod, FlangeCcxExportConfig};
use crate::flange_db::*;
use crate::flange_mesh::*;
use crate::flange_viii2_416::{GasketFacingColumn, GasketSpec416};

const GAP: f64 = 0.0045;

fn flange(kind: FlangeType, nps: &str, class: u16, cover_m: Option<f64>) -> (FlangeGeometrySpec, GasketSpec416) {
    let p = list_catalog_presets()
        .into_iter()
        .find(|p| p.standard != FlangeStandard::Api6aType6b && p.flange_type == kind && p.nps_inch == nps && p.pressure_class == class)
        .unwrap();
    let mut g = resolve_catalog_flange(p.standard, kind, nps, class, PipeSchedule::Sch40Std, None).unwrap();
    g.blind_cover = cover_m.map(|thickness_m| BlindCoverSpec { thickness_m, gap_m: GAP });
    (g, gasket(p.gasket_id_mm, p.gasket_od_mm))
}

fn gasket(id_mm: f64, od_mm: f64) -> GasketSpec416 {
    GasketSpec416 {
        description: "database gasket".into(),
        gasket_od_m: od_mm * 1e-3,
        gasket_id_m: id_mm * 1e-3,
        facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
        custom_b0_m: None,
        gasket_factor_m: 3.0,
        seating_stress_y_pa: 68.95e6,
        self_energizing: false,
    }
}

fn mesh_config(geometry: &FlangeGeometrySpec, gasket: &GasketSpec416, share: Option<f64>, holes: bool) -> FlangeMeshConfig {
    let t = geometry.ring_thickness_t_m;
    FlangeMeshConfig {
        geometry: geometry.clone(),
        gasket: Some(gasket.clone()),
        sector_mode: FlangeSectorMode::SingleBoltHalfSector,
        load_hint: FlangeLoadSymmetryHint::default(),
        density: FlangeMeshDensity::Coarse,
        pipe_stub_length_m: None,
        wasm_memory_budget_bytes: None,
        local_refinement: share.map(|s| LocalMeshRefinement {
            hub_corner_m: s * t, gasket_edge_m: s * t, bolt_seat_m: s * t, growth_ratio: 2.0, mesh_hub_fillet: false,
        }),
        mesh_bolt_holes: holes,
    }
}

fn study(geometry: &FlangeGeometrySpec, pressure_pa: f64) -> FlangeContactStudyConfig {
    let mut gasket_law = GasketContactLaw::spiral_wound_graphite_default();
    gasket_law.thickness_m = GAP;
    gasket_law.unloading_modulus_pa = gasket_law.loading_modulus_pa;
    FlangeContactStudyConfig {
        geometry: geometry.clone(),
        flange_youngs_modulus_pa: 200.0e9,
        flange_poissons_ratio: 0.3,
        bolt_youngs_modulus_pa: 200.0e9,
        total_bolt_preload_n: 300.0e6 * geometry.bolt_count as f64 * geometry.single_bolt_root_area_m2,
        internal_pressure_pa: pressure_pa,
        external_axial_force_n: 0.0,
        external_bending_my_nm: 0.0,
        external_bending_mz_nm: 0.0,
        external_torsion_tx_nm: 0.0,
        external_shear_x_n: 0.0,
        external_shear_y_n: 0.0,
        gasket_law,
        max_contact_iterations: Some(30),
        pcg_tolerance: None,
        max_pcg_iterations: None,
    }
}

fn solve(cfg: &FlangeMeshConfig, pressure_pa: f64) -> (FlangeTet10Mesh, FlangeContactStudyReport) {
    let mesh = generate_flange_tet10_mesh(cfg).unwrap();
    let report = solve_flange_2step_contact(&mesh, &study(&cfg.geometry, pressure_pa)).unwrap();
    (mesh, report)
}

/// Reference: scripts/flange_blind_cover_reference.py, a separate axisymmetric model without bolt holes.
#[test]
fn flange_and_cover_agree_with_an_axisymmetric_model() {
    // Flange rotation (deg), bolt load (MN), dishing of the cover (mm), radial stress at its middle inside and outside (MPa).
    let cases = [
        ("12", 300, 0.0493, 5.0e6, [[0.23568, 2.254464, 0.35886, -166.55, 167.80], [0.27332, 2.501716, 0.50948, -247.76, 248.05]]),
        ("24", 150, 0.02766, 0.4e6, [[0.35381, 3.596100, 5.47862, -432.11, 428.99], [0.34597, 3.529101, 5.80561, -469.68, 466.32]]),
    ];
    for (nps, class, cover_m, pressure_pa, reference) in cases {
        let (geometry, gasket) = flange(FlangeType::WeldNeck, nps, class, Some(cover_m));
        let (_, r) = solve(&mesh_config(&geometry, &gasket, Some(0.1), false), pressure_pa);
        for (step, reference) in [&r.step1_bolt_seating, &r.step2_operating].into_iter().zip(reference) {
            let cover = step.blind_cover.as_ref().unwrap();
            let middle = step.part5_scl_results.iter().find(|l| l.scl_id == "SCL_COVER_CENTER").unwrap();
            let ours = [
                step.flange_rotation_deg,
                step.full_360_bolt_load_n / 1e6,
                cover.center_deflection_m * 1e3,
                middle.cyl_mb_start_rr_tt_zz_pa[0] / 1e6,
                middle.cyl_mb_end_rr_tt_zz_pa[0] / 1e6,
            ];
            println!("{nps} in: {ours:?} against {reference:?}");
            for (o, r) in ours.iter().zip(reference) {
                assert!((o / r - 1.0).abs() < 0.02, "{nps} in: {o} against {r}");
            }
            let on_gasket = step.gasket.total_gasket_reaction_n / r.sector_fraction;
            let g_wet = 0.25 * std::f64::consts::PI * gasket.gasket_id_m.powi(2);
            let end = if std::ptr::eq(step, &r.step2_operating) { pressure_pa * g_wet } else { 0.0 };
            assert!((on_gasket + end - step.full_360_bolt_load_n).abs() < 2e-3 * step.full_360_bolt_load_n);
            assert!(step.equilibrium_residual < 1e-8 && step.converged);
        }
    }
}

/// A cover that hardly bends holds the gasket like the stiff middle of a pair of equal flanges.
#[test]
fn a_very_thick_cover_acts_as_a_rigid_face() {
    let (mut geometry, gasket) = flange(FlangeType::WeldNeck, "12", 300, None);
    let (_, pair) = solve(&mesh_config(&geometry, &gasket, None, false), 0.0);
    geometry.blind_cover = Some(BlindCoverSpec { thickness_m: 0.45, gap_m: GAP });
    let (_, thick) = solve(&mesh_config(&geometry, &gasket, None, false), 0.0);
    let cover = thick.step1_bolt_seating.blind_cover.clone().unwrap();
    assert!((thick.step1_bolt_seating.flange_rotation_deg / pair.step1_bolt_seating.flange_rotation_deg - 1.0).abs() < 0.005);
    assert!(cover.rim_rotation_deg.abs() < 0.03 * pair.step1_bolt_seating.flange_rotation_deg);
    assert!(pair.step1_bolt_seating.blind_cover.is_none());
}

/// Every type of flange and facing: each node under the gasket and the nuts has its partner, and the loads balance.
#[test]
fn covers_fit_every_type_of_flange() {
    let ring = FlangeCustomOverrides { facing: Some(FlangeFacing::RingTypeJoint), ..Default::default() };
    let mut jobs = Vec::new();
    let flanges = list_catalog_presets();
    for (i, p) in flanges.iter().enumerate() {
        // A tenth of the database, spread over all types and sizes; rings on every other one that has them.
        if i % 10 != 3 {
            continue;
        }
        let facing = (p.ring.is_some() && (i / 10 % 2 == 0 || p.standard == FlangeStandard::Api6aType6b)).then_some(&ring);
        let Ok(mut g) = resolve_catalog_flange(p.standard, p.flange_type, &p.nps_inch, p.pressure_class, PipeSchedule::Sch80Xs, facing) else {
            continue;
        };
        let (gap_m, gasket) = match (&g.rtj_groove, g.facing) {
            (Some(r), FlangeFacing::RingTypeJoint) => (
                r.flange_gap_m,
                gasket((r.pitch_diameter_p_m - r.ring_width_a_m) * 1e3, (r.pitch_diameter_p_m + r.ring_width_a_m) * 1e3),
            ),
            _ => (GAP, gasket(p.gasket_id_mm, p.gasket_od_mm)),
        };
        g.blind_cover = Some(BlindCoverSpec { thickness_m: p.blind_thickness_mm * 1e-3, gap_m });
        jobs.push((format!("{:?} {:?} {} {} {:?}", p.standard, p.flange_type, p.nps_inch, p.pressure_class, g.facing), g, gasket));
    }
    assert!(jobs.len() > 25, "{}", jobs.len());
    assert!(jobs.iter().filter(|j| j.1.facing == FlangeFacing::RingTypeJoint).count() > 3);
    std::thread::scope(|scope| {
        for part in jobs.chunks(jobs.len() / 4 + 1) {
            scope.spawn(move || {
                for (name, g, gasket) in part {
                    let cfg = mesh_config(g, gasket, None, true);
                    let mesh = generate_flange_tet10_mesh(&cfg).unwrap_or_else(|e| panic!("{name}: {e}"));
                    assert_eq!(estimate_flange_tet10_memory(&cfg).estimated_dof_count, mesh.quality_audit.dof_count, "{name}");
                    let r = solve_flange_2step_contact(&mesh, &study(g, 1.0e6)).unwrap_or_else(|e| panic!("{name}: {e}"));
                    for s in [&r.step1_bolt_seating, &r.step2_operating] {
                        assert!(s.converged && s.equilibrium_residual < 1e-6, "{name}: {}", s.equilibrium_residual);
                        assert!(s.part5_scl_results.iter().filter(|l| l.scl_id.starts_with("SCL_COVER")).all(|l| l.samples_inside_solid >= 20), "{name}");
                    }
                    let (up, on) = (&r.step1_bolt_seating, &r.step2_operating);
                    assert!((up.gasket.total_gasket_reaction_n / up.sector_bolt_force_n - 1.0).abs() < 1e-3, "{name}");
                    assert!(on.blind_cover.as_ref().unwrap().center_deflection_m > up.blind_cover.as_ref().unwrap().center_deflection_m, "{name}");
                }
            });
        }
    });
}

#[test]
fn a_cover_takes_no_piping_loads_and_only_half_a_bolt_pitch() {
    let (geometry, gasket) = flange(FlangeType::WeldNeck, "6", 300, Some(0.035));
    let mut cfg = mesh_config(&geometry, &gasket, None, false);
    let mesh = generate_flange_tet10_mesh(&cfg).unwrap();
    let mut with_force = study(&geometry, 1.0e6);
    with_force.external_axial_force_n = 1000.0;
    assert!(solve_flange_2step_contact(&mesh, &with_force).unwrap_err().to_string().contains("no pipe"));
    let mut other = study(&geometry, 1.0e6);
    other.geometry.blind_cover = None;
    assert!(solve_flange_2step_contact(&mesh, &other).unwrap_err().to_string().contains("Make the mesh again"));
    cfg.sector_mode = FlangeSectorMode::FullModel360;
    assert!(generate_flange_tet10_mesh(&cfg).unwrap_err().to_string().contains("half a bolt pitch"));
    cfg.sector_mode = FlangeSectorMode::SingleBoltHalfSector;
    cfg.geometry.blind_cover.as_mut().unwrap().thickness_m = 0.001;
    assert!(generate_flange_tet10_mesh(&cfg).is_err());
}

/// The CalculiX deck holds the same joint: both bodies, bolts between them and pressure on both sides.
#[test]
fn the_calculix_deck_holds_flange_and_cover() {
    let (geometry, gasket) = flange(FlangeType::WeldNeck, "12", 300, Some(0.0493));
    let mesh = generate_flange_tet10_mesh(&mesh_config(&geometry, &gasket, None, true)).unwrap();
    let load = study(&geometry, 5.0e6);
    let mut config = FlangeCcxExportConfig {
        job_name: "cover".into(),
        geometry,
        method: AsmePart5CollapseMethod::LimitLoadPara523,
        flange_material: Annex3dPlasticitySpec {
            material_name: "elastic".into(),
            youngs_modulus_pa: 200.0e9,
            poissons_ratio: 0.3,
            basic_allowable_sm_pa: 1.0e12,
            yield_strength_sy_pa: 2.0e12,
            ultimate_tensile_su_pa: 3.0e12,
            source_citation: "none: a check of the deck".into(),
        },
        bolt_youngs_modulus_pa: 200.0e9,
        bolt_poissons_ratio: 0.3,
        bolt_yield_strength_pa: 1.0e12,
        total_bolt_preload_n: load.total_bolt_preload_n,
        design_pressure_pa: 5.0e6,
        external_axial_force_n: 0.0,
        external_bending_my_nm: 0.0,
        external_bending_mz_nm: 0.0,
        external_torsion_tx_nm: 0.0,
        external_shear_x_n: 0.0,
        external_shear_y_n: 0.0,
        collapse_load_factor: Some(1.0),
        gasket_law: load.gasket_law.clone(),
    };
    let deck = export_flange_calculix_deck(&mesh, &config).unwrap().inp_content;
    let faces = |name: &str| mesh.named_regions.iter().find(|r| r.name == name).map_or(0, |r| r.face_count);
    let pressed = deck.split("*DLOAD\n").nth(1).unwrap().lines().take_while(|l| !l.starts_with('*')).count();
    assert_eq!(pressed, faces("wetted_bore") + faces(WETTED_FACE_REGION) + faces("cover_wetted_face"));
    assert!(deck.contains("Keeps the joint from drifting"));
    if let Ok(folder) = std::env::var("FLANGE_COVER_DECK") {
        std::fs::write(format!("{folder}/cover.inp"), &deck).unwrap();
        let r = solve_flange_2step_contact(&mesh, &load).unwrap();
        for s in [&r.step1_bolt_seating, &r.step2_operating] {
            let b = mesh.blind_cover.as_ref().unwrap();
            let rel = |n: usize| s.nodal_displacement_f32[n * 3 + 2] - s.nodal_displacement_f32[b.center_node * 3 + 2];
            println!("deck check {} {:?}", b.center_node + 1, [0, 100, 1000, b.first_node, b.first_node + 500].map(|n| (n + 1, rel(n))));
        }
    }
    config.external_axial_force_n = 1000.0;
    assert!(export_flange_calculix_deck(&mesh, &config).unwrap_err().to_string().contains("no pipe"));
}
