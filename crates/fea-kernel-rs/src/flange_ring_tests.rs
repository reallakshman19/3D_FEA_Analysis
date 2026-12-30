//! Ring joint flanges from the catalog through the mesh and the contact solver.
use std::f64::consts::PI;

use crate::flange_contact::{gasket_points, solve_flange_2step_contact, FlangeContactStudyConfig, FlangeContactStudyReport, GasketContactLaw};
use crate::flange_db::{
    list_catalog_presets, resolve_catalog_flange, FlangeCustomOverrides, FlangeFacing, FlangeGeometrySpec, FlangeStandard, FlangeType,
    PipeSchedule,
};
use crate::flange_mesh::{
    estimate_flange_tet10_memory, generate_flange_tet10_mesh, FlangeLoadSymmetryHint, FlangeMeshConfig, FlangeMeshDensity, FlangeSectorMode,
    FlangeTet10Mesh, LocalMeshRefinement,
};
use crate::flange_viii2_416::{GasketFacingColumn, GasketSpec416};

fn ring_flange(standard: FlangeStandard, nps: &str, class: u16) -> FlangeGeometrySpec {
    let ov = FlangeCustomOverrides { facing: Some(FlangeFacing::RingTypeJoint), ..Default::default() };
    resolve_catalog_flange(standard, FlangeType::WeldNeck, nps, class, PipeSchedule::Sch160, Some(&ov)).unwrap()
}

fn mesh_config(geometry: FlangeGeometrySpec, sector: FlangeSectorMode, preset: FlangeMeshDensity, local: bool, holes: bool) -> FlangeMeshConfig {
    let g = geometry.rtj_groove.clone().unwrap();
    FlangeMeshConfig {
        gasket: Some(GasketSpec416 {
            description: "ring".into(),
            gasket_od_m: g.pitch_diameter_p_m + g.ring_width_a_m,
            gasket_id_m: g.pitch_diameter_p_m - g.ring_width_a_m,
            facing_column: GasketFacingColumn::RingJointOctagonalOrOval,
            custom_b0_m: None,
            gasket_factor_m: 5.5,
            seating_stress_y_pa: 124.1e6,
            self_energizing: false,
        }),
        geometry,
        sector_mode: sector,
        load_hint: FlangeLoadSymmetryHint::default(),
        density: preset,
        pipe_stub_length_m: None,
        wasm_memory_budget_bytes: None,
        local_refinement: local.then_some(LocalMeshRefinement {
            hub_corner_m: 0.003, gasket_edge_m: 0.002, bolt_seat_m: 0.0, growth_ratio: 2.0, mesh_hub_fillet: false,
        }),
        mesh_bolt_holes: holes,
    }
}

fn ring_law(ring_width_m: f64) -> GasketContactLaw {
    GasketContactLaw {
        thickness_m: ring_width_m,
        loading_modulus_pa: 5.0e9,
        unloading_modulus_pa: 25.0e9,
        en13555_unloading_table: None,
        gasket_factor_m: 5.5,
        min_seating_stress_y_pa: 124.1e6,
    }
}

fn study(geometry: &FlangeGeometrySpec, pressure_pa: f64, moment_nm: f64) -> FlangeContactStudyConfig {
    let bolts = geometry.bolt_count as f64 * geometry.single_bolt_root_area_m2;
    FlangeContactStudyConfig {
        geometry: geometry.clone(),
        flange_youngs_modulus_pa: 200.0e9,
        flange_poissons_ratio: 0.3,
        bolt_youngs_modulus_pa: 200.0e9,
        total_bolt_preload_n: 362.0e6 * bolts,
        internal_pressure_pa: pressure_pa,
        external_axial_force_n: 0.0,
        external_bending_my_nm: moment_nm,
        external_bending_mz_nm: 0.0,
        external_torsion_tx_nm: 0.0,
        external_shear_x_n: 0.0,
        external_shear_y_n: 0.0,
        gasket_law: ring_law(geometry.rtj_groove.as_ref().unwrap().ring_width_a_m),
        max_contact_iterations: None,
        pcg_tolerance: None,
        max_pcg_iterations: None,
    }
}

fn solve(cfg: &FlangeMeshConfig, pressure_pa: f64, moment_nm: f64) -> (FlangeTet10Mesh, FlangeContactStudyReport) {
    let mesh = generate_flange_tet10_mesh(cfg).unwrap();
    let report = solve_flange_2step_contact(&mesh, &study(&cfg.geometry, pressure_pa, moment_nm)).unwrap();
    (mesh, report)
}

#[test]
fn every_ring_joint_meshes_with_paired_flanks() {
    let all: Vec<_> = list_catalog_presets().into_iter().filter(|p| p.ring.is_some()).collect();
    assert!(all.len() > 140);
    std::thread::scope(|scope| {
        for part in all.chunks(all.len() / 4 + 1) {
            scope.spawn(move || {
                for p in part {
                    let name = format!("{:?} {} {}", p.standard, p.nps_inch, p.pressure_class);
                    let spec = ring_flange(p.standard, &p.nps_inch, p.pressure_class);
                    for (local, holes) in [(false, false), (true, true)] {
                        let cfg = mesh_config(spec.clone(), FlangeSectorMode::SingleBoltHalfSector, FlangeMeshDensity::Standard, local, holes);
                        let mesh = match generate_flange_tet10_mesh(&cfg) {
                            Ok(mesh) => mesh,
                            Err(e) => {
                                // Two flanges have no room for elements between the face and the holes.
                                assert!(holes && p.pressure_class == 150 && ["1", "1-1/4"].contains(&p.nps_inch.as_str()), "{name}: {e}");
                                continue;
                            }
                        };
                        let (points, area) = gasket_points(&mesh, &spec).unwrap_or_else(|e| panic!("{name}: {e}"));
                        let g = spec.rtj_groove.as_ref().unwrap();
                        let share = mesh.beam_to_solid_coupling.sector_fraction;
                        assert!((points.iter().map(|q| q.area_m2).sum::<f64>() / area - 1.0).abs() < 1e-9);
                        assert!((area - PI * g.pitch_diameter_p_m * g.ring_width_a_m * share).abs() < 1e-12);
                        let est = estimate_flange_tet10_memory(&cfg);
                        assert_eq!(est.estimated_gasket_node_count, points.len(), "{name} holes {holes}");
                        assert!(mesh.quality_audit.min_scaled_jacobian > 0.0015, "{name}: {}", mesh.quality_audit.min_scaled_jacobian);
                    }
                }
            });
        }
    });
}

/// The bolts carry the ring force and the pressure on the pitch circle, for an even and for a bent joint.
#[test]
fn ring_joint_forces_balance() {
    let p = 34.5e6;
    let api = ring_flange(FlangeStandard::Api6aType6b, "7-1/16", 5000);
    let (_, sector) = solve(&mesh_config(api.clone(), FlangeSectorMode::SingleBoltHalfSector, FlangeMeshDensity::Standard, true, true), p, 0.0);
    let (_, half) = solve(&mesh_config(api.clone(), FlangeSectorMode::HalfModel180, FlangeMeshDensity::Coarse, false, false), p, 20.0e3);
    for r in [&sector, &half] {
        let (one, two) = (&r.step1_bolt_seating, &r.step2_operating);
        let seated = one.gasket.total_gasket_reaction_n / r.sector_fraction;
        assert!((seated / one.full_360_bolt_load_n - 1.0).abs() < 1e-6, "{seated}");
        let end_force = p * 0.25 * PI * 0.21115_f64.powi(2);
        let carried = two.gasket.total_gasket_reaction_n / r.sector_fraction + end_force;
        assert!((carried / two.full_360_bolt_load_n - 1.0).abs() < 4e-3, "{carried} against {}", two.full_360_bolt_load_n);
        assert!(two.equilibrium_residual < 1e-9 && two.converged);
        assert_eq!(two.gasket.lifted_off_node_count, 0);
    }
    let (even, bent) = (&sector.step2_operating.gasket, &half.step2_operating.gasket);
    assert!(bent.max_contact_pressure_pa - bent.min_contact_pressure_pa > even.max_contact_pressure_pa - even.min_contact_pressure_pa);
}
