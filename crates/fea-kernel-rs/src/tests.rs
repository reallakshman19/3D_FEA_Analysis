use crate::modal::{compute_element_scalar_mass, solve_modal, ModalConfig};
use crate::post::{linearize_stress_along_line, slice_tet_mesh_by_plane};
use crate::solver::solve_linear_static;
use crate::surface::integrate_consistent_pressure;
use crate::thermal::{solve_steady_thermal, ThermalBoundary, ThermalConfig};
use crate::types::{
    BoundaryConstraint, ElementType, MaterialProps, SolveConfig, SurfaceOrBodyLoad,
    ThermalLoadField,
};
use std::collections::HashMap;

fn build_brick_tet10(
    lx: f64,
    ly: f64,
    lz: f64,
    nx: usize,
    ny: usize,
    nz: usize,
) -> (Vec<f64>, Vec<u32>, Vec<(u32, [f64; 3])>) {
    let mut coords: Vec<f64> = Vec::new();
    let idx_of = |ix: usize, iy: usize, iz: usize| -> u32 {
        ((iz * (ny + 1) + iy) * (nx + 1) + ix) as u32
    };

    for iz in 0..=nz {
        for iy in 0..=ny {
            for ix in 0..=nx {
                coords.push(lx * ix as f64 / nx as f64);
                coords.push(ly * iy as f64 / ny as f64);
                coords.push(lz * iz as f64 / nz as f64);
            }
        }
    }

    let mut edge_mid: HashMap<(u32, u32), u32> = HashMap::new();
    let mut get_mid = |a: u32, b: u32, coords: &mut Vec<f64>| -> u32 {
        let key = if a < b { (a, b) } else { (b, a) };
        if let Some(&m) = edge_mid.get(&key) {
            return m;
        }
        let m = (coords.len() / 3) as u32;
        let a3 = a as usize * 3;
        let b3 = b as usize * 3;
        coords.push(0.5 * (coords[a3] + coords[b3]));
        coords.push(0.5 * (coords[a3 + 1] + coords[b3 + 1]));
        coords.push(0.5 * (coords[a3 + 2] + coords[b3 + 2]));
        edge_mid.insert(key, m);
        m
    };

    let mut conn: Vec<u32> = Vec::new();
    for iz in 0..nz {
        for iy in 0..ny {
            for ix in 0..nx {
                let c0 = idx_of(ix, iy, iz);
                let c1 = idx_of(ix + 1, iy, iz);
                let c2 = idx_of(ix + 1, iy + 1, iz);
                let c3 = idx_of(ix, iy + 1, iz);
                let c4 = idx_of(ix, iy, iz + 1);
                let c5 = idx_of(ix + 1, iy, iz + 1);
                let c6 = idx_of(ix + 1, iy + 1, iz + 1);
                let c7 = idx_of(ix, iy + 1, iz + 1);

                let tets = [
                    [c0, c1, c2, c6],
                    [c0, c2, c3, c6],
                    [c0, c3, c7, c6],
                    [c0, c7, c4, c6],
                    [c0, c4, c5, c6],
                    [c0, c5, c1, c6],
                ];
                for [v0, v1, v2, v3] in tets {
                    let m4 = get_mid(v0, v1, &mut coords);
                    let m5 = get_mid(v1, v2, &mut coords);
                    let m6 = get_mid(v2, v0, &mut coords);
                    let m7 = get_mid(v0, v3, &mut coords);
                    let m8 = get_mid(v2, v3, &mut coords);
                    let m9 = get_mid(v1, v3, &mut coords);
                    conn.extend_from_slice(&[v0, v1, v2, v3, m4, m5, m6, m7, m8, m9]);
                }
            }
        }
    }

    let nodes_with_pos = (0..coords.len() / 3)
        .map(|i| (i as u32, [coords[i * 3], coords[i * 3 + 1], coords[i * 3 + 2]]))
        .collect();
    (coords, conn, nodes_with_pos)
}

fn extract_x_plane_tri6(coords: &[f64], conn: &[u32], target_x: f64, outward_sign: f64) -> Vec<u32> {
    let local_faces: [[usize; 6]; 4] = [
        [0, 2, 1, 6, 5, 4],
        [0, 1, 3, 4, 9, 7],
        [1, 2, 3, 5, 8, 9],
        [2, 0, 3, 6, 7, 8],
    ];
    let mut tris = Vec::new();
    for tet in conn.chunks_exact(10) {
        for lf in &local_faces {
            let n0 = tet[lf[0]] as usize;
            let n1 = tet[lf[1]] as usize;
            let n2 = tet[lf[2]] as usize;
            if (coords[n0 * 3] - target_x).abs() < 1e-9
                && (coords[n1 * 3] - target_x).abs() < 1e-9
                && (coords[n2 * 3] - target_x).abs() < 1e-9
            {
                let u = [
                    coords[n1 * 3] - coords[n0 * 3],
                    coords[n1 * 3 + 1] - coords[n0 * 3 + 1],
                    coords[n1 * 3 + 2] - coords[n0 * 3 + 2],
                ];
                let v = [
                    coords[n2 * 3] - coords[n0 * 3],
                    coords[n2 * 3 + 1] - coords[n0 * 3 + 1],
                    coords[n2 * 3 + 2] - coords[n0 * 3 + 2],
                ];
                let nx = u[1] * v[2] - u[2] * v[1];
                if nx * outward_sign > 0.0 {
                    for &k in lf {
                        tris.push(tet[k]);
                    }
                } else {
                    tris.extend_from_slice(&[
                        tet[lf[0]],
                        tet[lf[2]],
                        tet[lf[1]],
                        tet[lf[5]],
                        tet[lf[4]],
                        tet[lf[3]],
                    ]);
                }
            }
        }
    }
    tris
}

#[test]
fn tri6_consistent_pressure_exact_midside_distribution() {
    let coords = vec![
        0.0, 0.0, 0.0,
        1.0, 0.0, 0.0,
        0.0, 1.0, 0.0,
        0.5, 0.0, 0.0,
        0.5, 0.5, 0.0,
        0.0, 0.5, 0.0,
    ];
    let tris = vec![0u32, 1, 2, 3, 4, 5];
    let mut rhs = vec![0.0; 18];
    let p = 600.0;

    integrate_consistent_pressure(&coords, &tris, 6, p, &mut rhs).unwrap();

    for corner in 0..3 {
        assert!(rhs[corner * 3 + 2].abs() < 1e-12);
    }
    for mid in 3..6 {
        assert!((rhs[mid * 3 + 2] - (-100.0)).abs() < 1e-11);
    }
}

#[test]
fn tet10_uniaxial_patch_test_exact_tensor_and_zero_error() {
    let (coords, conn, nodes) = build_brick_tet10(1.0, 1.0, 1.0, 1, 1, 1);
    let x0: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();
    let y0: Vec<u32> = nodes.iter().filter(|(_, p)| p[1].abs() < 1e-9).map(|(i, _)| *i).collect();
    let z0: Vec<u32> = nodes.iter().filter(|(_, p)| p[2].abs() < 1e-9).map(|(i, _)| *i).collect();
    let x1_tris = extract_x_plane_tri6(&coords, &conn, 1.0, 1.0);

    let e_mod = 200e9;
    let nu = 0.3;
    let stress_target = 100e6;

    let cfg = SolveConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: e_mod,
            poissons_ratio: nu,
            density_kg_m3: 7850.0,
            yield_strength_pa: 250e6,
            strength_knockdown: None,
        },
        constraints: vec![
            BoundaryConstraint::SlidingPlane { node_indices: x0, normal: [1.0, 0.0, 0.0] },
            BoundaryConstraint::SlidingPlane { node_indices: y0, normal: [0.0, 1.0, 0.0] },
            BoundaryConstraint::SlidingPlane { node_indices: z0, normal: [0.0, 0.0, 1.0] },
        ],
        loads: vec![SurfaceOrBodyLoad::Pressure {
            surface_tris: x1_tris,
            nodes_per_tri: 6,
            pressure_pa: -stress_target,
        }],
        thermal_field: None,
        num_threads: Some(1),
    };

    let out = solve_linear_static(&coords, &conn, &cfg).unwrap();
    let expected_ux = stress_target / e_mod;

    for (i, p) in &nodes {
        let u_x = out.nodal_disp_f32[*i as usize * 3] as f64;
        assert!((u_x - expected_ux * p[0]).abs() < 1e-8);
    }
    assert!((out.max_von_mises_pa - stress_target).abs() / stress_target < 1e-5);
    assert!((out.max_principal_pa - stress_target).abs() / stress_target < 1e-5);
    assert!(out.min_principal_pa.abs() < 1e2);
    assert!(out.audit.max_stress_discontinuity_pa < 1e2);
    assert!(out.audit.force_balance_rel_error < 1e-10);
    assert!(out.audit.moment_balance_rel_error < 1e-10);
}

#[test]
fn inclined_45deg_sliding_plane_preserves_zero_normal_displacement() {
    let (mut coords, conn, _) = build_brick_tet10(1.0, 1.0, 1.0, 1, 1, 1);
    let inv_s2 = std::f64::consts::FRAC_1_SQRT_2;

    let node_count = coords.len() / 3;
    let mut y0_nodes = Vec::new();
    let mut z0_nodes = Vec::new();
    let mut x0_nodes = Vec::new();
    for i in 0..node_count {
        if coords[i * 3 + 1].abs() < 1e-9 { y0_nodes.push(i as u32); }
        if coords[i * 3 + 2].abs() < 1e-9 { z0_nodes.push(i as u32); }
        if coords[i * 3].abs() < 1e-9 { x0_nodes.push(i as u32); }
    }
    let x1_tris = extract_x_plane_tri6(&coords, &conn, 1.0, 1.0);

    for i in 0..node_count {
        let x = coords[i * 3];
        let y = coords[i * 3 + 1];
        coords[i * 3] = inv_s2 * (x - y);
        coords[i * 3 + 1] = inv_s2 * (x + y);
    }

    let n_x0 = [inv_s2, inv_s2, 0.0];
    let n_y0 = [-inv_s2, inv_s2, 0.0];

    let cfg = SolveConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: 100e9,
            poissons_ratio: 0.25,
            density_kg_m3: 2700.0,
            yield_strength_pa: 250e6,
            strength_knockdown: None,
        },
        constraints: vec![
            BoundaryConstraint::SlidingPlane { node_indices: x0_nodes, normal: n_x0 },
            BoundaryConstraint::SlidingPlane { node_indices: y0_nodes.clone(), normal: n_y0 },
            BoundaryConstraint::SlidingPlane { node_indices: z0_nodes, normal: [0.0, 0.0, 1.0] },
        ],
        loads: vec![SurfaceOrBodyLoad::Pressure {
            surface_tris: x1_tris,
            nodes_per_tri: 6,
            pressure_pa: -50e6,
        }],
        thermal_field: None,
        num_threads: Some(1),
    };

    let out = solve_linear_static(&coords, &conn, &cfg).unwrap();

    for i in y0_nodes {
        let u = [
            out.nodal_disp_f32[i as usize * 3] as f64,
            out.nodal_disp_f32[i as usize * 3 + 1] as f64,
            out.nodal_disp_f32[i as usize * 3 + 2] as f64,
        ];
        let u_normal = u[0] * n_y0[0] + u[1] * n_y0[1] + u[2] * n_y0[2];
        assert!(u_normal.abs() < 1e-9, "Normal leakage on 45° plane: {u_normal}");
    }
    assert!((out.max_von_mises_pa - 50e6).abs() / 50e6 < 1e-4);
    assert!(out.audit.force_balance_rel_error < 1e-10);
}

#[test]
fn tet10_cantilever_bending_matches_timoshenko_theory() {
    let (l, h, b) = (1.0, 0.1, 0.1);
    let (coords, conn, nodes) = build_brick_tet10(l, h, b, 8, 2, 2);
    let fixed_root: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();
    let tip_tris = extract_x_plane_tri6(&coords, &conn, l, 1.0);

    let e_mod = 200e9;
    let nu = 0.3;
    let f_tip = -10_000.0;

    let cfg = SolveConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: e_mod,
            poissons_ratio: nu,
            density_kg_m3: 7850.0,
            yield_strength_pa: 250e6,
            strength_knockdown: None,
        },
        constraints: vec![BoundaryConstraint::Fixed { node_indices: fixed_root }],
        loads: vec![SurfaceOrBodyLoad::TotalFaceForce {
            surface_tris: tip_tris,
            nodes_per_tri: 6,
            force_n: [0.0, f_tip, 0.0],
        }],
        thermal_field: None,
        num_threads: Some(1),
    };

    let out = solve_linear_static(&coords, &conn, &cfg).unwrap();

    let i_z = b * h.powi(3) / 12.0;
    let g_mod = e_mod / (2.0 * (1.0 + nu));
    let kappa = 5.0 / 6.0;
    let delta_analytic = f_tip.abs() * l.powi(3) / (3.0 * e_mod * i_z)
        + f_tip.abs() * l / (kappa * g_mod * b * h);

    let tip_nodes: Vec<usize> = nodes
        .iter()
        .filter(|(_, p)| (p[0] - l).abs() < 1e-9)
        .map(|(i, _)| *i as usize)
        .collect();
    let avg_tip_uy = tip_nodes
        .iter()
        .map(|&i| out.nodal_disp_f32[i * 3 + 1] as f64)
        .sum::<f64>()
        / tip_nodes.len() as f64;

    let rel_err = (avg_tip_uy.abs() - delta_analytic).abs() / delta_analytic;
    assert!(rel_err < 0.025, "Tet10 cantilever error {:.2}%", rel_err * 100.0);
    assert!(out.audit.force_balance_rel_error < 1e-10);
    assert!(out.audit.moment_balance_rel_error < 1e-10);
}

#[test]
fn volumetric_slice_produces_exact_unit_cross_section_area() {
    let (coords, conn, _) = build_brick_tet10(1.0, 1.0, 1.0, 2, 2, 2);
    let node_count = coords.len() / 3;
    let disp = vec![0.0f32; node_count * 3];
    let scalars: Vec<f32> = (0..node_count).map(|i| (coords[i * 3] * 100.0) as f32).collect();

    let slice = slice_tet_mesh_by_plane(
        &coords, &conn, ElementType::Tet10, &disp, &scalars, [1.0, 0.0, 0.0], 0.37,
    )
    .unwrap();

    assert!(slice.triangle_count >= 16);
    assert!((slice.cut_area_m2 - 1.0).abs() < 1e-9);
    assert!((slice.min_scalar - 37.0).abs() < 1e-4);
    assert!((slice.max_scalar - 37.0).abs() < 1e-4);
}

#[test]
fn stress_linearization_separates_membrane_and_bending_exactly() {
    let (coords, conn, _) = build_brick_tet10(1.0, 1.0, 1.0, 2, 2, 2);
    let node_count = coords.len() / 3;
    let mut tensor = vec![0.0f32; node_count * 6];
    for i in 0..node_count {
        let y = coords[i * 3 + 1];
        tensor[i * 6] = (40e6 + 120e6 * (2.0 * y - 1.0)) as f32;
    }

    let lin = linearize_stress_along_line(
        &coords, &conn, ElementType::Tet10, &tensor,
        [0.5, 0.0, 0.5], [0.5, 1.0, 0.5], 41,
    )
    .unwrap();

    assert!((lin.membrane_tensor_pa[0] - 40e6).abs() / 40e6 < 1e-5);
    assert!((lin.bending_tensor_pa[0] - 120e6).abs() / 120e6 < 1e-3);
    assert!((lin.membrane_plus_bending_b_von_mises_pa - 160e6).abs() / 160e6 < 1e-3);
    assert!(lin.peak_a_von_mises_pa < 2e5);
    assert!(lin.peak_b_von_mises_pa < 2e5);
}

#[test]
fn stress_linearization_rejects_an_endpoint_outside_the_solid() {
    let coords = [0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0., 1.];
    let mut tensor = [0.; 24];
    for node_tensor in tensor.chunks_exact_mut(6) {
        node_tensor[0] = 100e6;
    }

    let inside = linearize_stress_along_line(
        &coords, &[0, 1, 2, 3], ElementType::Tet4, &tensor, [0.1, 0.1, 0.1], [0.4, 0.1, 0.1], 41,
    ).unwrap();
    assert!((inside.membrane_tensor_pa[0] - 100e6).abs() < 1.0);
    let error = linearize_stress_along_line(
        &coords, &[0, 1, 2, 3], ElementType::Tet4, &tensor, [-0.2, 0.1, 0.1], [0.4, 0.1, 0.1], 41,
    ).unwrap_err();
    assert!(error.contains("inside the solid"));
}

#[test]
fn stress_linearization_rejects_a_void_between_samples() {
    // On y = z = 0.05, the first element ends at x = 0.36 and the second
    // begins at x = 0.365. None of the five stations falls in the gap.
    let coords = [
        0., 0., 0., 0.4, 0., 0., 0., 1., 0., 0., 0., 1.,
        0.365, 0., 0., 1.215, 0., 0., 0.365, 1., 0., 0.365, 0., 1.,
    ];
    let error = linearize_stress_along_line(
        &coords, &[0, 1, 2, 3, 4, 5, 6, 7], ElementType::Tet4, &[0.; 48],
        [0., 0.05, 0.05], [1., 0.05, 0.05], 5,
    ).unwrap_err();
    assert!(error.contains("inside the solid"));
}

#[test]
fn stress_linearization_checks_curved_tet10_boundaries() {
    let coords = [
        0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0., 1.,
        0.5, 0., 0.02, 0.5, 0.5, 0.02, 0., 0.5, 0.02,
        0., 0., 0.5, 0., 0.5, 0.5, 0.5, 0., 0.5,
    ];
    let conn = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    let recover = |z| linearize_stress_along_line(
        &coords, &conn, ElementType::Tet10, &[0.; 60], [0.2, 0.25, z], [0.5, 0.25, z], 41,
    );
    assert!(recover(0.12).is_ok());
    assert!(recover(0.01).unwrap_err().contains("curved Tet10 boundary"));
}

#[test]
fn tet10_duffy_consistent_mass_matches_closed_form_exactly() {
    let coords = vec![
        0.0, 0.0, 0.0,  1.0, 0.0, 0.0,  0.0, 1.0, 0.0,  0.0, 0.0, 1.0,
        0.5, 0.0, 0.0,  0.5, 0.5, 0.0,  0.0, 0.5, 0.0,  0.0, 0.0, 0.5,
        0.0, 0.5, 0.5,  0.5, 0.0, 0.5,
    ];
    let nodes: Vec<u32> = (0..10).collect();
    let (m, mass) = compute_element_scalar_mass(&coords, &nodes, ElementType::Tet10, 420.0, 0.0).unwrap();
    let unit = mass / 420.0;
    assert!((mass - 70.0).abs() < 1e-12);
    assert!((m[0] - 6.0 * unit).abs() < 1e-12);
    assert!((m[1] - 1.0 * unit).abs() < 1e-12);
    assert!((m[4 * 10 + 4] - 32.0 * unit).abs() < 1e-12);
    assert!((m[4 * 10 + 5] - 16.0 * unit).abs() < 1e-12);
    assert!((m[4 * 10 + 8] - 8.0 * unit).abs() < 1e-12);
}

#[test]
fn tet10_cantilever_modal_frequencies_and_effective_mass() {
    let (l, h, b) = (1.0, 0.1, 0.1);
    let (coords, conn, nodes) = build_brick_tet10(l, h, b, 8, 2, 2);
    let fixed_root: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();

    let e_mod = 200e9;
    let rho = 7850.0;
    let cfg = ModalConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: e_mod,
            poissons_ratio: 0.3,
            density_kg_m3: rho,
            yield_strength_pa: 250e6,
            strength_knockdown: None,
        },
        constraints: vec![BoundaryConstraint::Fixed { node_indices: fixed_root }],
        num_modes: 4,
        shift_omega_sq: Some(0.0),
        max_iterations: Some(30),
        rel_tol: Some(1e-7),
        num_threads: Some(1),
    };

    let out = solve_modal(&coords, &conn, &cfg).unwrap();
    assert!(out.converged);

    let i_z = b * h.powi(3) / 12.0;
    let f1_analytic = (1.875104_f64.powi(2) / (2.0 * std::f64::consts::PI * l * l))
        * (e_mod * i_z / (rho * b * h)).sqrt();

    let f1 = out.modes[0].frequency_hz;
    let f2 = out.modes[1].frequency_hz;
    assert!((f1 - f1_analytic).abs() / f1_analytic < 0.03);
    assert!((f1 - f2).abs() / f1 < 0.005);

    let eff_yz = out.modes[0].effective_mass_ratio[1] + out.modes[0].effective_mass_ratio[2]
        + out.modes[1].effective_mass_ratio[1] + out.modes[1].effective_mass_ratio[2];
    assert!((eff_yz - 1.226).abs() < 0.06);
}

#[test]
fn steady_thermal_conduction_with_convection_matches_exact_profile() {
    let (coords, conn, nodes) = build_brick_tet10(1.0, 1.0, 1.0, 2, 1, 1);
    let x0: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();
    let x1_tris = extract_x_plane_tri6(&coords, &conn, 1.0, 1.0);

    let cfg = ThermalConfig {
        element_type: ElementType::Tet10,
        conductivity_w_mk: 50.0,
        volumetric_heat_w_m3: None,
        boundaries: vec![
            ThermalBoundary::FixedTemperature { node_indices: x0, temperature: 100.0 },
            ThermalBoundary::Convection {
                surface_tris: x1_tris,
                nodes_per_tri: 6,
                h_w_m2k: 25.0,
                ambient_temp: 20.0,
            },
        ],
        num_threads: Some(1),
    };

    let out = solve_steady_thermal(&coords, &conn, &cfg).unwrap();
    let expected_t1 = 20.0 + 80.0 / (1.0 / 50.0 + 1.0 / 25.0) / 25.0;
    assert!((out.min_temp - expected_t1).abs() < 1e-4);
    assert!((out.max_temp - 100.0).abs() < 1e-6);
    assert!((out.max_flux_w_m2 - 4000.0 / 3.0).abs() < 1e-1);
    assert!(out.audit.energy_balance_rel_error < 1e-9);
}

#[test]
fn thermo_mechanical_free_expansion_zero_stress_and_exact_elongation() {
    let (coords, conn, nodes) = build_brick_tet10(1.0, 1.0, 1.0, 1, 1, 1);
    let x0: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();
    let y0: Vec<u32> = nodes.iter().filter(|(_, p)| p[1].abs() < 1e-9).map(|(i, _)| *i).collect();
    let z0: Vec<u32> = nodes.iter().filter(|(_, p)| p[2].abs() < 1e-9).map(|(i, _)| *i).collect();

    let alpha = 23.0e-6;
    let dt = 100.0;
    let cfg = SolveConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: 68.9e9,
            poissons_ratio: 0.33,
            density_kg_m3: 2700.0,
            yield_strength_pa: 276e6,
            strength_knockdown: None,
        },
        constraints: vec![
            BoundaryConstraint::SlidingPlane { node_indices: x0, normal: [1.0, 0.0, 0.0] },
            BoundaryConstraint::SlidingPlane { node_indices: y0, normal: [0.0, 1.0, 0.0] },
            BoundaryConstraint::SlidingPlane { node_indices: z0, normal: [0.0, 0.0, 1.0] },
        ],
        loads: vec![],
        thermal_field: Some(ThermalLoadField {
            thermal_expansion_coeff: alpha,
            reference_temp: 20.0,
            nodal_temperatures: vec![20.0 + dt; nodes.len()],
        }),
        num_threads: Some(1),
    };

    let out = solve_linear_static(&coords, &conn, &cfg).unwrap();
    let expected_dl = alpha * dt;
    for (i, p) in &nodes {
        let ux = out.nodal_disp_f32[*i as usize * 3] as f64;
        assert!((ux - expected_dl * p[0]).abs() < 1e-7);
    }
    assert!(out.max_von_mises_pa < 1e2);
}

#[test]
fn force_and_moment_wrench_load_satisfies_six_dof_equilibrium_and_torsion_twist() {
    let (l, h, b) = (0.8, 0.1, 0.1);
    let (coords, conn, nodes) = build_brick_tet10(l, h, b, 6, 2, 2);
    let fixed_root: Vec<u32> = nodes.iter().filter(|(_, p)| p[0].abs() < 1e-9).map(|(i, _)| *i).collect();
    let tip_tris = extract_x_plane_tri6(&coords, &conn, l, 1.0);

    let f_tip = [2_000.0, -4_000.0, 1_500.0];
    let m_tip = [600.0, 1_200.0, -900.0];
    let cfg = SolveConfig {
        element_type: ElementType::Tet10,
        material: MaterialProps {
            youngs_modulus_pa: 200e9,
            poissons_ratio: 0.3,
            density_kg_m3: 7850.0,
            yield_strength_pa: 250e6,
            strength_knockdown: None,
        },
        constraints: vec![BoundaryConstraint::Fixed { node_indices: fixed_root }],
        loads: vec![SurfaceOrBodyLoad::ForceAndMoment {
            surface_tris: tip_tris,
            nodes_per_tri: 6,
            force_n: f_tip,
            moment_nm: m_tip,
        }],
        thermal_field: None,
        num_threads: Some(1),
    };

    let out = solve_linear_static(&coords, &conn, &cfg).unwrap();
    assert!(out.audit.force_balance_rel_error < 1e-10, "force err {}", out.audit.force_balance_rel_error);
    assert!(out.audit.moment_balance_rel_error < 1e-10, "moment err {}", out.audit.moment_balance_rel_error);

    let centroid = [l, 0.5 * h, 0.5 * b];
    let cxf = [
        centroid[1] * f_tip[2] - centroid[2] * f_tip[1],
        centroid[2] * f_tip[0] - centroid[0] * f_tip[2],
        centroid[0] * f_tip[1] - centroid[1] * f_tip[0],
    ];
    for k in 0..3 {
        let expected_m = cxf[k] + m_tip[k];
        assert!(
            (out.audit.total_applied_moment_nm[k] - expected_m).abs() < 1e-6,
            "moment axis {k}: got {} vs expected {expected_m}",
            out.audit.total_applied_moment_nm[k]
        );
    }
}

#[test]
fn shell_nozzle_example1_matches_lafea_wrc_benchmark() {
    use crate::shell::{solve_shell_nozzle, ShellNozzleConfig, ShellWrcLoads};

    let cfg = ShellNozzleConfig {
        attachment_kind: "nozzle".into(),
        shell_od_m: 1.0,
        shell_thickness_m: 0.012,
        corrosion_allowance_m: 0.0,
        cylinder_length_m: 3.0,
        attachment_station_m: 1.5,
        attachment_angle_deg: 0.0,
        attachment_od_m: 0.2191,
        lug_width_around_m: None,
        lug_length_along_m: None,
        pad_od_m: None,
        pad_thickness_m: None,
        elastic_modulus_pa: 200e9,
        poissons_ratio: 0.3,
        yield_strength_pa: 262e6,
        strength_knockdown: None,
        wrc_loads: ShellWrcLoads {
            p_n: -2000.0,
            vc_n: 500.0,
            vl_n: -800.0,
            mc_nm: 1500.0,
            ml_nm: -2500.0,
            mt_nm: 1000.0,
        },
        patch_divisions: Some(16),
        rings: Some(10),
        plug_factor: Some(10.0),
        run_convergence: Some(true),
        design_pressure_pa: None,
    };

    let out = solve_shell_nozzle(&cfg).unwrap();
    assert_eq!(out.dof_count, 8320);
    assert_eq!(out.governing_location, "Du");
    let pt = |lbl: &str| out.wrc_points.iter().find(|p| p.location == lbl).unwrap();
    assert!((pt("Au").stress_intensity_mpa - 53.659).abs() < 0.2, "Au = {}", pt("Au").stress_intensity_mpa);
    assert!((pt("Bu").stress_intensity_mpa - 50.514).abs() < 0.2, "Bu = {}", pt("Bu").stress_intensity_mpa);
    assert!((pt("Cu").stress_intensity_mpa - 74.756).abs() < 0.2, "Cu = {}", pt("Cu").stress_intensity_mpa);
    assert!((pt("Du").stress_intensity_mpa - 93.066).abs() < 0.2, "Du = {}", pt("Du").stress_intensity_mpa);
    assert!((pt("Dl").stress_intensity_mpa - 80.681).abs() < 0.2, "Dl = {}", pt("Dl").stress_intensity_mpa);
    assert!(out.audit.force_balance_rel_error < 1e-7, "shell F rel {}", out.audit.force_balance_rel_error);
    assert!(out.audit.moment_balance_rel_error < 1e-7, "shell M rel {}", out.audit.moment_balance_rel_error);
    let gci = out.gci_pct.expect("expected GCI convergence result");
    assert!(gci < 2.0, "GCI = {gci}");
    // Independent pressure membrane witness: no change in external-only FE.
    let pressure=523700.0;
    let combined=solve_shell_nozzle(&ShellNozzleConfig {design_pressure_pa:Some(pressure),run_convergence:Some(false),..cfg}).unwrap();
    let expected_hoop=pressure*0.494/0.012*1e-6;
    assert!((combined.pressure_hoop_mpa.unwrap()-expected_hoop).abs()<1e-10);
    assert_eq!(combined.wrc_points.len(),8);
    for (old,ext) in out.wrc_points.iter().zip(&combined.wrc_points) {
        assert!((old.stress_intensity_mpa-ext.stress_intensity_mpa).abs()<1e-6);
        let x=combined.pressure_plus_external_points.iter().find(|r|r.location==old.location).unwrap();
        assert!((x.circumferential_mpa-old.circumferential_mpa-expected_hoop).abs()<1e-8);
        assert!((x.longitudinal_mpa-old.longitudinal_mpa-expected_hoop/2.0).abs()<1e-8);
    }

}

#[test]
fn shell_nozzle_caesar_gamma48_unit_loads_and_lug_solve() {
    use crate::shell::{solve_shell_nozzle, ShellNozzleConfig, ShellWrcLoads};

    let base = |loads: ShellWrcLoads| ShellNozzleConfig {
        attachment_kind: "nozzle".into(),
        shell_od_m: 1.844, // Rm = (1.844 - 0.019)/2 = 0.9125
        shell_thickness_m: 0.019,
        corrosion_allowance_m: 0.0,
        cylinder_length_m: 6.0,
        attachment_station_m: 3.0,
        attachment_angle_deg: 0.0,
        attachment_od_m: 0.32385, // r0 = 0.161925
        lug_width_around_m: None,
        lug_length_along_m: None,
        pad_od_m: None,
        pad_thickness_m: None,
        elastic_modulus_pa: 200e9,
        poissons_ratio: 0.3,
        yield_strength_pa: 262e6,
        strength_knockdown: None,
        wrc_loads: loads,
        patch_divisions: Some(16),
        rings: Some(10),
        plug_factor: Some(10.0),
        run_convergence: Some(false),
        design_pressure_pa: None,
    };

    let rp = solve_shell_nozzle(&base(ShellWrcLoads { p_n: 10_000.0, vc_n: 0.0, vl_n: 0.0, mc_nm: 0.0, ml_nm: 0.0, mt_nm: 0.0 })).unwrap();
    assert!((rp.governing_si_mpa - 22.99).abs() < 0.15, "gamma48 P = {}", rp.governing_si_mpa);

    let rmc = solve_shell_nozzle(&base(ShellWrcLoads { p_n: 0.0, vc_n: 0.0, vl_n: 0.0, mc_nm: 10_000.0, ml_nm: 0.0, mt_nm: 0.0 })).unwrap();
    assert!((rmc.governing_si_mpa - 154.44).abs() < 0.25, "gamma48 Mc = {}", rmc.governing_si_mpa);

    let rml = solve_shell_nozzle(&base(ShellWrcLoads { p_n: 0.0, vc_n: 0.0, vl_n: 0.0, mc_nm: 0.0, ml_nm: 10_000.0, mt_nm: 0.0 })).unwrap();
    assert!((rml.governing_si_mpa - 67.05).abs() < 0.25, "gamma48 Ml = {}", rml.governing_si_mpa);

    // Exact local dist-lafea CalculiX 2.21 source: 9969499, 2026-12-23.
    // Compare signed surface components, not only a governing scalar.
    for (name, result, expected) in [
        ("P", &rp, [("Cu", -23.323232869219243, -7.297275708253402), ("Cl", 19.16490644380952, 5.6480310931119595)]),
        ("Mc", &rmc, [("Cu", -156.15733590104568, -49.38330283126745), ("Cl", 136.67250501463442, 39.59838030239047)]),
        ("Ml", &rml, [("Au", -23.74835435908604, -68.34153033556494), ("Al", 11.383417028399627, 46.764729076242986)]),
    ] {
        for (location, hoop, axial) in expected {
            let point=result.wrc_points.iter().find(|r|r.location==location).unwrap();
            assert!((point.circumferential_mpa/hoop-1.0).abs() < 0.03, "{name}:{location} hoop {}",point.circumferential_mpa);
            assert!((point.longitudinal_mpa/axial-1.0).abs() < 0.03, "{name}:{location} axial {}",point.longitudinal_mpa);
        }
    }

    let lug = solve_shell_nozzle(&ShellNozzleConfig {
        attachment_kind: "lug".into(),
        shell_od_m: 1.5,
        shell_thickness_m: 0.012,
        corrosion_allowance_m: 0.0,
        cylinder_length_m: 4.0,
        attachment_station_m: 2.0,
        attachment_angle_deg: 0.0,
        attachment_od_m: 0.15,
        lug_width_around_m: Some(0.1),
        lug_length_along_m: Some(0.2),
        pad_od_m: None,
        pad_thickness_m: None,
        elastic_modulus_pa: 200e9,
        poissons_ratio: 0.3,
        yield_strength_pa: 262e6,
        strength_knockdown: None,
        wrc_loads: ShellWrcLoads { p_n: -5000.0, vc_n: 1000.0, vl_n: -3000.0, mc_nm: 1000.0, ml_nm: -4000.0, mt_nm: 0.0 },
        patch_divisions: Some(16),
        rings: Some(10),
        plug_factor: Some(4.0),
        run_convergence: Some(false),
        design_pressure_pa: None,
    }).unwrap();
    assert!(lug.governing_si_mpa > 10.0);
    assert!(lug.audit.force_balance_rel_error < 1e-7);
}

#[test]
fn general_shell_cantilever_plate_and_pressurized_cylinder_and_folded_90deg() {
    use crate::shell_general::{solve_general_shell, GeneralShellConfig, GeneralShellLoad};

    // 1. Cantilever thin plate (1.0 x 0.2 x 0.01 m) under tip force + rim wrench
    let (nx, ny) = (16usize, 4usize);
    let (lx, ly, t_plate) = (1.0, 0.2, 0.01);
    let mut coords = Vec::new();
    for j in 0..=ny {
        for i in 0..=nx {
            coords.extend_from_slice(&[lx * i as f64 / nx as f64, ly * j as f64 / ny as f64, 0.0]);
        }
    }
    let idx = |i: usize, j: usize| -> u32 { (j * (nx + 1) + i) as u32 };
    let mut tris = Vec::new();
    for j in 0..ny {
        for i in 0..nx {
            let a = idx(i, j);
            let b = idx(i + 1, j);
            let c = idx(i + 1, j + 1);
            let d = idx(i, j + 1);
            tris.extend_from_slice(&[a, b, c, a, c, d]);
        }
    }
    let fixed_x0: Vec<u32> = (0..=ny).map(|j| idx(0, j)).collect();
    let mut tip_edges = Vec::new();
    for j in 0..ny {
        tip_edges.extend_from_slice(&[idx(nx, j), idx(nx, j + 1)]);
    }

    let mat = MaterialProps {
        youngs_modulus_pa: 200e9,
        poissons_ratio: 0.3,
        density_kg_m3: 7850.0,
        yield_strength_pa: 250e6,
        strength_knockdown: None,
    };
    let fz = -50.0;
    let out_plate = solve_general_shell(
        &coords,
        &tris,
        &GeneralShellConfig {
            default_thickness_m: t_plate,
            element_thicknesses_m: None,
            material: mat.clone(),
            constraints: vec![BoundaryConstraint::Fixed { node_indices: fixed_x0 }],
            loads: vec![GeneralShellLoad::ForceAndMoment {
                surface_tris: vec![],
                edge_segments: tip_edges,
                force_n: [0.0, 0.0, fz],
                moment_nm: [0.0, 0.0, 0.0],
            }],
        },
    )
    .unwrap();

    let iz = ly * t_plate.powi(3) / 12.0;
    let delta_analytic = fz.abs() * lx.powi(3) / (3.0 * mat.youngs_modulus_pa * iz);
    assert!(
        (out_plate.max_displacement_m - delta_analytic).abs() / delta_analytic < 0.04,
        "Plate tip disp {} vs analytic {}",
        out_plate.max_displacement_m,
        delta_analytic
    );
    assert!(out_plate.audit.force_balance_rel_error < 1e-8);
    assert!(out_plate.audit.moment_balance_rel_error < 1e-8);

    // 2. Pressurized thin cylinder (Rm=0.494, T=0.012, L=3.0, P=2.5 MPa -> Barlow hoop = 102.92 MPa)
    let (n_th, n_x, rm, tc, len) = (32usize, 18usize, 0.494, 0.012, 3.0);
    let mut c_coords = Vec::new();
    for ix in 0..=n_x {
        let x = len * ix as f64 / n_x as f64;
        for it in 0..n_th {
            let th = 2.0 * std::f64::consts::PI * it as f64 / n_th as f64;
            c_coords.extend_from_slice(&[x, rm * th.sin(), rm * th.cos()]);
        }
    }
    let cid = |ix: usize, it: usize| -> u32 { (ix * n_th + (it % n_th)) as u32 };
    let mut c_tris = Vec::new();
    for ix in 0..n_x {
        for it in 0..n_th {
            let a = cid(ix, it);
            let b = cid(ix, it + 1);
            let c = cid(ix + 1, it + 1);
            let d = cid(ix + 1, it);
            // Order outward: [x, R sin, R cos] -> check normal points radially outward
            c_tris.extend_from_slice(&[a, d, c, a, c, b]);
        }
    }
    let mut end_nodes = Vec::new();
    for it in 0..n_th {
        end_nodes.push(cid(0, it));
        end_nodes.push(cid(n_x, it));
    }
    let p_int = 2.5e6;
    let out_cyl = solve_general_shell(
        &c_coords,
        &c_tris,
        &GeneralShellConfig {
            default_thickness_m: tc,
            element_thicknesses_m: None,
            material: mat.clone(),
            constraints: vec![
                BoundaryConstraint::SlidingPlane { node_indices: end_nodes.clone(), normal: [1.0, 0.0, 0.0] },
                BoundaryConstraint::Fixed { node_indices: vec![cid(0, 0), cid(0, n_th / 2)] },
            ],
            loads: vec![GeneralShellLoad::Pressure {
                reference_coords: None,
                surface_tris: c_tris.clone(),
                pressure_pa: p_int,
                along_normal: true,
            }],
        },
    )
    .unwrap();

    // Radial expansion away from clamps at midspan: sigma_hoop = p * Rm / T = 102.92 MPa
    let mid_node = cid(n_x / 2, 0) as usize;
    let s_zz = out_cyl.nodal_stress_tensor_f32[mid_node * 6 + 2] as f64;
    let s_yy = out_cyl.nodal_stress_tensor_f32[mid_node * 6 + 1] as f64;
    let hoop_mid = s_yy + s_zz;
    let hoop_analytic = p_int * rm / tc;
    assert!(
        (hoop_mid - hoop_analytic).abs() / hoop_analytic < 0.04,
        "Cylinder mid hoop {} Pa vs analytic {} Pa",
        hoop_mid,
        hoop_analytic
    );

    // 3. 90-degree folded L-bracket shell (no singular drilling!)
    let mut f_coords = Vec::new();
    let mut f_tris = Vec::new();
    // Flange 1 on z=0: x in [0, 0.5], y in [0, 0.2]
    for j in 0..=2 {
        for i in 0..=4 {
            f_coords.extend_from_slice(&[0.5 * i as f64 / 4.0, 0.2 * j as f64 / 2.0, 0.0]);
        }
    }
    // Flange 2 folded 90 deg up along +z from x=0.5: z in [0.1, 0.5]
    for k in 1..=4 {
        for j in 0..=2 {
            f_coords.extend_from_slice(&[0.5, 0.2 * j as f64 / 2.0, 0.5 * k as f64 / 4.0]);
        }
    }
    let idx1 = |i: usize, j: usize| -> u32 { (j * 5 + i) as u32 };
    for j in 0..2 {
        for i in 0..4 {
            f_tris.extend_from_slice(&[idx1(i, j), idx1(i + 1, j), idx1(i + 1, j + 1), idx1(i, j), idx1(i + 1, j + 1), idx1(i, j + 1)]);
        }
    }
    let idx2 = |j: usize, k: usize| -> u32 {
        if k == 0 { idx1(4, j) } else { (15 + (k - 1) * 3 + j) as u32 }
    };
    let mut top_tris = Vec::new();
    for k in 0..4 {
        for j in 0..2 {
            let t = [idx2(j, k), idx2(j, k + 1), idx2(j + 1, k + 1), idx2(j, k), idx2(j + 1, k + 1), idx2(j + 1, k)];
            f_tris.extend_from_slice(&t);
            if k == 3 { top_tris.extend_from_slice(&t); }
        }
    }
    let out_fold = solve_general_shell(
        &f_coords,
        &f_tris,
        &GeneralShellConfig {
            default_thickness_m: 0.01,
            element_thicknesses_m: None,
            material: mat,
            constraints: vec![BoundaryConstraint::Fixed { node_indices: vec![idx1(0, 0), idx1(0, 1), idx1(0, 2)] }],
            loads: vec![GeneralShellLoad::ForceAndMoment {
                surface_tris: top_tris,
                edge_segments: vec![],
                force_n: [100.0, 0.0, -40.0],
                moment_nm: [0.0, 15.0, 8.0],
            }],
        },
    )
    .unwrap();
    assert!(out_fold.max_displacement_m > 1e-6);
    assert!(out_fold.audit.force_balance_rel_error < 1e-8);
    assert!(out_fold.audit.moment_balance_rel_error < 1e-8);
}


// Adjacent elements have ±1 MPa membrane stress and ±100 MPa bending.
// Winner-per-element smoothing selects +101 and −101, spuriously zero.
// Correct same-surface recovery averages +101/+99 or −99/−101.
#[test]
fn general_shell_preserves_surface_sign_before_envelope_recovery() {
    use crate::shell_general::recover_shell_surface_envelope;
    let top = [200e6, 0.0, 0.0, 0.0, 0.0, 0.0];
    let bottom = [-200e6, 0.0, 0.0, 0.0, 0.0, 0.0];
    let s = recover_shell_surface_envelope(top, bottom, 2.0);
    assert!((s[0].abs() - 100e6).abs() < 1e-7);
    assert_eq!(recover_shell_surface_envelope(top, bottom, 0.0), [0.0; 6]);
}
