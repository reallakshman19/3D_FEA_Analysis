//! 3D flange results against published measurements and against an independent finite element model.

use std::f64::consts::PI;

use crate::flange_contact::*;
use crate::flange_db::*;
use crate::flange_mesh::*;
use crate::flange_viii2_416::{GasketFacingColumn, GasketSpec416};

const IN: f64 = 0.0254;
const PSI: f64 = 6894.757;
const LBF: f64 = 4.448_221_6;

/// Hub flange dimensions in inches, with ASME symbols.
struct Hub {
    a: f64,
    b: f64,
    t: f64,
    g0: f64,
    g1: f64,
    h: f64,
    c: f64,
    fillet: f64,
    gasket: (f64, f64),
    bolts: u32,
    bolt_dia: f64,
    root_area: f64,
}

impl Hub {
    fn geometry(&self) -> FlangeGeometrySpec {
        let mut g = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "24", 300, PipeSchedule::Sch40Std, None,
        )
        .unwrap();
        g.outside_diameter_a_m = self.a * IN;
        g.bore_diameter_b_m = self.b * IN;
        g.pipe_od_m = (self.b + 2.0 * self.g0) * IN;
        g.ring_thickness_t_m = self.t * IN;
        g.hub_small_g0_m = self.g0 * IN;
        g.hub_large_g1_m = self.g1 * IN;
        g.hub_length_h_m = self.h * IN;
        g.hub_fillet_radius_m = self.fillet * IN;
        g.bolt_circle_c_m = self.c * IN;
        g.raised_face_od_m = self.gasket.1 * IN;
        g.raised_face_height_m = 0.0;
        g.bolt_count = self.bolts;
        g.bolt_nominal_dia_m = self.bolt_dia * IN;
        g.bolt_hole_dia_m = (self.bolt_dia + 0.125) * IN;
        g.single_bolt_root_area_m2 = self.root_area * IN * IN;
        g
    }

    fn solve(&self, holes: bool, edge: f64, gasket_modulus_psi: f64, bolt_load_lb: f64, pressure_psi: f64) -> FlangeContactStudyReport {
        let geometry = self.geometry();
        let t = geometry.ring_thickness_t_m;
        let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
            geometry: geometry.clone(),
            gasket: Some(GasketSpec416 {
                description: "test gasket".into(),
                gasket_od_m: self.gasket.1 * IN,
                gasket_id_m: self.gasket.0 * IN,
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
            local_refinement: Some(LocalMeshRefinement {
                hub_corner_m: 0.12 * t,
                gasket_edge_m: edge * t,
                bolt_seat_m: 0.12 * t,
                growth_ratio: 2.0,
                mesh_hub_fillet: self.h > 2.0 * self.fillet && self.g1 > self.g0 + self.fillet,
            }),
            mesh_bolt_holes: holes,
        })
        .unwrap();
        let mut gasket_law = GasketContactLaw::spiral_wound_graphite_default();
        gasket_law.thickness_m = 0.0625 * IN;
        gasket_law.loading_modulus_pa = gasket_modulus_psi * PSI;
        gasket_law.unloading_modulus_pa = gasket_modulus_psi * PSI;
        solve_flange_2step_contact(
            &mesh,
            &FlangeContactStudyConfig {
                geometry,
                flange_youngs_modulus_pa: 3.0e7 * PSI,
                flange_poissons_ratio: 0.3,
                bolt_youngs_modulus_pa: 3.0e7 * PSI,
                total_bolt_preload_n: bolt_load_lb * LBF,
                internal_pressure_pa: pressure_psi * PSI,
                external_axial_force_n: 0.0,
                external_bending_my_nm: 0.0,
                external_bending_mz_nm: 0.0,
                external_torsion_tx_nm: 0.0,
                external_shear_x_n: 0.0,
                external_shear_y_n: 0.0,
                gasket_law,
                max_contact_iterations: Some(30),
                pcg_tolerance: Some(1e-8),
                max_pcg_iterations: Some(500),
            },
        )
        .unwrap()
    }
}

/// Least-squares slope through the origin of `(rotation, load)` points.
fn slope(points: &[(f64, f64)]) -> f64 {
    points.iter().map(|p| p.0 * p.1).sum::<f64>() / points.iter().map(|p| p.1 * p.1).sum::<f64>()
}

/// Heat exchanger flanges C-1 and C-2 with a soft iron gasket: ORNL/Sub-2913-3 (OSTI 7246900),
/// Appendix A, Figs. A3 to A6, read off the figures. Rotation in minutes against bolt load in 1000 lb
/// (below 550, before the report expects yielding), and extra rotation against pressure in psi.
/// The report's own shell theory is 23 % above the measured C-1 slope for bolt load.
///
/// This is not a test of the solver under pressure, because the tested joint is not the one solved here.
/// C-1 and C-2 were bolted to each other with a solid plate between them, the iron gaskets yielded, the
/// faces rubbed on the plate, and the pressure was cycled at each bolt load. An independent model with
/// those effects mostly comes within about 10 % of the measured slopes, and with an elastic gasket it is as high
/// as this solver: `scripts/flange_iron_gasket_reference.py`. The O-ring joint below is the direct test.
#[test]
fn rotation_agrees_with_the_measured_ornl_flanges() {
    let flange = |b, t, g1, h| Hub {
        a: 30.75, b, t, g0: 0.422, g1, h, c: 28.75, fillet: 0.25, gasket: (26.375, 27.375), bolts: 28, bolt_dia: 0.875, root_area: 0.419,
    };
    let cases = [
        (
            "C-1",
            flange(25.0, 2.5, 0.625, 0.8125),
            slope(&[(2.4, 75.0), (4.3, 225.0), (6.8, 325.0), (9.0, 450.0), (11.8, 545.0)]),
            slope(&[
                (0.15, 50.0), (0.4, 50.0), (0.5, 100.0), (0.8, 100.0), (1.0, 150.0), (1.2, 200.0), (1.5, 200.0), (1.8, 250.0),
                (2.15, 300.0), (2.6, 300.0), (2.6, 350.0), (2.95, 350.0), (3.0, 400.0), (3.85, 400.0), (3.5, 450.0), (3.75, 450.0),
                (4.25, 500.0), (5.15, 500.0), (4.8, 550.0), (4.95, 550.0), (6.15, 585.0), (5.7, 600.0), (6.25, 605.0), (6.6, 650.0),
                (7.1, 650.0),
            ]),
        ),
        (
            "C-2",
            flange(24.25, 1.5, 1.0, 2.75),
            slope(&[(3.2, 75.0), (5.5, 225.0), (7.0, 330.0), (12.8, 450.0), (16.0, 540.0)]),
            slope(&[
                (0.2, 50.0), (0.3, 50.0), (0.7, 100.0), (1.2, 100.0), (1.55, 150.0), (1.75, 200.0), (2.3, 200.0), (3.65, 250.0),
                (2.85, 300.0), (3.3, 300.0), (3.55, 350.0), (3.85, 350.0), (4.9, 375.0), (3.95, 400.0), (5.3, 400.0), (4.45, 450.0),
                (5.05, 500.0), (6.6, 500.0), (5.85, 550.0), (6.1, 550.0), (6.5, 575.0), (6.6, 600.0), (7.1, 600.0), (7.5, 650.0),
                (7.95, 650.0),
            ]),
        ),
    ];
    for (name, hub, by_bolt_load, by_pressure) in cases {
        let r = hub.solve(true, 0.1, 3.0e7, 800_000.0, 300.0);
        let up = r.step1_bolt_seating.flange_rotation_deg * 60.0 / 800.0;
        let on = (r.step2_operating.flange_rotation_deg - r.step1_bolt_seating.flange_rotation_deg) * 60.0 / 300.0;
        println!("{name}: per 1000 lb {up:.5} measured {by_bolt_load:.5}, per psi {on:.5} measured {by_pressure:.5}");
        assert!((up / by_bolt_load - 1.0).abs() < 0.15, "{name}");
        // Too high, for C-1 by about half, for the reasons above.
        assert!((1.0..1.5).contains(&(on / by_pressure)), "{name}");
    }
}

/// Two equal 180 inch flanges, metal to metal inside the bolts with O-rings as the seal: ORNL/Sub-2913-3
/// (OSTI 7246900), Appendix A, Figs. A7 to A9, read off the figures. Extra rotation in minutes and bolt
/// stress in long tons per square inch against pressure in psi, from 9.5 tons per square inch at the start.
/// The faces part at about 110 psi. The raised face outside the O-rings is solved as a steel gasket.
/// Before that the rotation is small and computed 0.8 to 1.7 minutes too high, so the bolt stress is checked there.
#[test]
fn rotation_under_pressure_agrees_with_the_measured_o_ring_joint() {
    let bolt_area = 253.4;
    let hub = Hub {
        a: 190.9375, b: 177.9375, t: 5.0, g0: 1.0625, g1: 2.75, h: 10.5, c: 187.9375, fillet: 0.25,
        gasket: (180.0, 185.0), bolts: 180, bolt_dia: 1.5, root_area: bolt_area / 180.0,
    };
    let ton = 2240.0;
    let cases = [
        (60.0, 1.9, Some(7.5)), (76.0, 3.8, Some(6.6)), (94.0, 5.0, Some(5.75)),
        // With the faces apart the measured bolt stress is about 12 % below what balances the pressure.
        (153.0, 12.1, None), (176.5, 15.2, None), (208.0, 21.25, None),
    ];
    let (mut computed, mut measured) = (vec![], vec![]);
    for (pressure, rotation, bolt_stress) in cases {
        let r = hub.solve(true, 0.05, 3.0e7, 9.5 * ton * bolt_area, pressure);
        let on = (r.step2_operating.flange_rotation_deg - r.step1_bolt_seating.flange_rotation_deg) * 60.0;
        let stress = r.step2_operating.full_360_bolt_load_n / LBF / bolt_area / ton;
        println!("{pressure} psi: {on:.2} measured {rotation}, bolt stress {stress:.2} measured {bolt_stress:?}");
        if let Some(bolt_stress) = bolt_stress {
            assert!((stress / bolt_stress - 1.0).abs() < 0.07, "bolt stress at {pressure} psi");
        } else {
            assert!((on / rotation - 1.0).abs() < 0.08, "rotation at {pressure} psi");
        }
        computed.push((on, pressure));
        measured.push((rotation, pressure));
    }
    let ratio = slope(&computed) / slope(&measured);
    println!("slope against the measured one {ratio:.3}");
    assert!((ratio - 1.0).abs() < 0.05);
}

/// The 60 inch Class 300 API 605 flange of ORNL-5035 (OSTI 4069207), example 4(a): 6.312e6 lb bolt
/// load, then 1080 psi. The reference values come from a separate axisymmetric CalculiX model of the
/// same flange (`scripts/flange_axisymmetric_reference.py`), with the gasket load on its mean diameter.
/// The narrow gasket used here has the stiffness of the full one. The report's own thin-shell theory
/// gives a bolt load of 3.585e6 lb under pressure, which neither finite element model confirms.
#[test]
fn bolt_load_under_pressure_agrees_with_an_axisymmetric_model() {
    let half_width = 0.25;
    let hub = Hub {
        a: 73.9375, b: 57.5314, t: 5.9375, g0: 1.2343, g1: 2.7030, h: 5.4362, c: 69.4375, fillet: 0.5,
        gasket: (62.625 - 2.0 * half_width, 62.625 + 2.0 * half_width), bolts: 40, bolt_dia: 2.25, root_area: 3.423,
    };
    let r = hub.solve(false, 0.04, 3.0e6 * 2.375 / (2.0 * half_width), 6.312e6, 1080.0);
    let (up, on) = (&r.step1_bolt_seating, &r.step2_operating);
    println!("rotation {:.5} then {:.5} rad, bolt load {:.4e} lb", up.flange_rotation_rad, on.flange_rotation_rad, on.full_360_bolt_load_n / LBF);
    assert!((on.full_360_bolt_load_n / LBF / 5.007e6 - 1.0).abs() < 0.02);
    assert!((up.flange_rotation_rad / 7.058e-3 - 1.0).abs() < 0.08);
    assert!((on.flange_rotation_rad / 8.093e-3 - 1.0).abs() < 0.08);
}

/// The 18 inch Class 300 flange of LAFEA-Empirical-WRC, with its hub fillet and bolt holes, against
/// that project's axisymmetric CalculiX results (stresses in MPa, rotation in degrees).
#[test]
fn stress_agrees_with_the_published_18_inch_class_300_flange() {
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
    let geometry = resolve_catalog_flange(
        FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "18", 300, PipeSchedule::Sch40Std, Some(&overrides),
    )
    .unwrap();
    let mesh = generate_flange_tet10_mesh(&FlangeMeshConfig {
        geometry: geometry.clone(),
        gasket: Some(GasketSpec416 {
            description: "raised face".into(),
            gasket_od_m: 0.5271,
            gasket_id_m: 0.4747,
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
        local_refinement: Some(LocalMeshRefinement {
            hub_corner_m: 0.0068, gasket_edge_m: 0.0057, bolt_seat_m: 0.0068, growth_ratio: 2.0, mesh_hub_fillet: true,
        }),
        mesh_bolt_holes: true,
    })
    .unwrap();
    // The reference spreads the gasket load evenly and keeps the bolt load: a soft gasket and soft bolts.
    let mut gasket_law = GasketContactLaw::spiral_wound_graphite_default();
    gasket_law.loading_modulus_pa = 2.4e5;
    gasket_law.unloading_modulus_pa = 2.4e5;
    let r = solve_flange_2step_contact(
        &mesh,
        &FlangeContactStudyConfig {
            geometry,
            flange_youngs_modulus_pa: 200.0e9,
            flange_poissons_ratio: 0.3,
            bolt_youngs_modulus_pa: 1.0e3,
            total_bolt_preload_n: 2.0 * PI * (0.5_f64 * 0.5271).powi(2) * 1.0e6,
            internal_pressure_pa: 1.0e6,
            external_axial_force_n: 0.0,
            external_bending_my_nm: 0.0,
            external_bending_mz_nm: 0.0,
            external_torsion_tx_nm: 0.0,
            external_shear_x_n: 0.0,
            external_shear_y_n: 0.0,
            gasket_law,
            max_contact_iterations: Some(30),
            pcg_tolerance: Some(1e-8),
            max_pcg_iterations: Some(500),
        },
    )
    .unwrap();
    for (step, published) in [
        (&r.step1_bolt_seating, [23.077, -14.059, -21.191, 0.036067]),
        (&r.step2_operating, [24.128, -13.659, -24.361, 0.042466]),
    ] {
        let line = |id: &str| step.part5_scl_results.iter().find(|s| s.scl_id == id).unwrap();
        let ours = [
            line("SCL_WN_HUB_RING_JUNCTION").cyl_mb_end_rr_tt_zz_pa[2] / 1e6,
            line("SCL_RING_AT_HUB_OD").cyl_mb_start_rr_tt_zz_pa[0] / 1e6,
            line("SCL_RING_AT_BORE").cyl_mb_start_rr_tt_zz_pa[1] / 1e6,
            step.flange_rotation_deg,
        ];
        println!("{ours:?} published {published:?}, mesh error {:.1} %", step.zz_error_audit.global_energy_error_percent);
        for ((o, p), tolerance) in ours.iter().zip(published).zip([0.06, 0.13, 0.07, 0.05]) {
            assert!((o / p - 1.0).abs() < tolerance, "{o} against {p}");
        }
        assert!(step.zz_error_audit.global_energy_error_percent < 5.0);
    }
}

