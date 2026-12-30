//! Loads and results of the blind cover, the second body of a joint that is not a pair of flanges.
use super::*;
use crate::flange_mesh::{BlindCoverBody, COVER_WETTED_REGION};

/// The cover closes the pipe, so nothing but pressure and the bolts can load this joint.
pub(crate) fn check_blind_cover(mesh: &FlangeTet10Mesh, config: &FlangeContactStudyConfig) -> Result<(), FlangeContactError> {
    let refuse = |reason: &str| Err(FlangeContactError::InvalidInput(reason.into()));
    if mesh.blind_cover.is_some() != config.geometry.blind_cover.is_some() {
        return refuse("The mesh and the analysis do not agree on the blind cover. Make the mesh again.");
    }
    let loads = [
        config.external_axial_force_n,
        config.external_bending_my_nm,
        config.external_bending_mz_nm,
        config.external_torsion_tx_nm,
        config.external_shear_x_n,
        config.external_shear_y_n,
    ];
    if mesh.blind_cover.is_some() && loads.iter().any(|l| l.abs() > 1e-3) {
        return refuse("A blind cover holds no pipe, so this joint cannot pass on forces or moments of the piping. Set them to zero.");
    }
    Ok(())
}

/// Pressure on the face of the cover. It is made to balance the axial load of the flange exactly: the two differ by
/// the flat sides of the mesh, less than a thousandth.
pub(super) fn add_cover_pressure(mesh: &FlangeTet10Mesh, pressure_pa: f64, rhs: &mut [f64]) {
    let axial = |load: &[f64]| load.iter().skip(2).step_by(3).sum::<f64>();
    let on_flange = axial(rhs);
    let mut on_cover = vec![0.0; rhs.len()];
    add_region_normal_pressure(mesh, COVER_WETTED_REGION, 0, pressure_pa, &mut on_cover);
    let total = axial(&on_cover);
    let share = if total.abs() > 0.0 { -on_flange / total } else { 0.0 };
    for (r, c) in rhs.iter_mut().zip(&on_cover) {
        *r += share * c;
    }
}

/// Moves the whole joint along the axis so that the middle of the gasket stays where it was.
pub(super) fn put_joint_in_the_middle(points: &[GasketPoint], first_cover_node: usize, u: &mut [f64]) {
    let mean = |on_cover: bool| {
        let nodes = points.iter().flat_map(|p| &p.terms).filter(|t| (t.0 >= first_cover_node) == on_cover);
        let (sum, count) = nodes.fold((0.0, 0), |(s, c), t| (s + u[t.0 * 3 + 2], c + 1));
        sum / count.max(1) as f64
    };
    let middle = 0.5 * (mean(true) + mean(false));
    u.iter_mut().skip(2).step_by(3).for_each(|v| *v -= middle);
}

pub(super) fn highest(values: &[f32]) -> f64 {
    values.iter().fold(0.0_f64, |m, &v| m.max(v as f64))
}

pub(super) fn cover_result(
    mesh: &FlangeTet10Mesh,
    cover: &BlindCoverBody,
    points: &[GasketPoint],
    geometry: &FlangeGeometrySpec,
    u: &[f64],
    von_mises: &[f32],
) -> Result<BlindCoverStepResult, FlangeContactError> {
    let coords = &mesh.node_coords_f64;
    let radius = |n: usize| coords[n * 3].hypot(coords[n * 3 + 1]);
    let under: Vec<usize> = points.iter().flat_map(|p| &p.terms).map(|t| t.0).filter(|&n| n >= cover.first_node).collect();
    let at_gasket = under.iter().map(|&n| u[n * 3 + 2]).sum::<f64>() / under.len().max(1) as f64;
    let gasket_edge = under.iter().map(|&n| radius(n)).fold(0.0, f64::max);

    // The outside face between the gasket and the rim.
    let r_od = 0.5 * geometry.outside_diameter_a_m;
    let back: Vec<(f64, f64)> = (cover.first_node..coords.len() / 3)
        .filter(|&n| (coords[n * 3 + 2] - cover.back_z_m).abs() < 1e-6)
        .map(|n| (radius(n), u[n * 3 + 2]))
        .collect();
    let from = back.iter().map(|p| p.0).filter(|&r| r >= gasket_edge - 2.5e-4).fold(f64::INFINITY, f64::min);
    let mean_uz = |r: f64| {
        let at: Vec<f64> = back.iter().filter(|p| (p.0 - r).abs() < 2.5e-4).map(|p| p.1).collect();
        (!at.is_empty()).then(|| at.iter().sum::<f64>() / at.len() as f64)
    };
    let (Some(inner), Some(outer)) = (mean_uz(from), mean_uz(r_od)) else {
        return Err(FlangeContactError::InvalidInput("The blind cover has no mesh nodes at the gasket and at its rim.".into()));
    };
    Ok(BlindCoverStepResult {
        max_von_mises_pa: highest(&von_mises[cover.first_node..]),
        center_deflection_m: at_gasket - u[cover.center_node * 3 + 2],
        rim_rotation_deg: ((outer - inner) / (r_od - from)).atan().to_degrees(),
    })
}
