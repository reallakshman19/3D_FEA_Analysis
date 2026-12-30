//! Ring joint face: a groove with sloped flanks, as deep as the raised part it is cut in. The octagonal ring
//! is not meshed; it touches both flanks between two depths, which get their own mesh lines.
use super::*;
use crate::flange_db::{FlangeFacing, RtjGrooveSpec};

/// The groove, if the flange has a ring joint face.
pub(super) fn groove_of(spec: &FlangeGeometrySpec) -> Option<&RtjGrooveSpec> {
    spec.rtj_groove.as_ref().filter(|_| spec.facing == FlangeFacing::RingTypeJoint)
}

/// Radii of the groove floor.
fn floor_m(spec: &FlangeGeometrySpec, groove: &RtjGrooveSpec) -> (f64, f64) {
    groove.flank_radii_m(spec.raised_face_height_m)
}

/// Mesh lines of the groove: both edges of its floor, and the pitch circle, up to which pressure acts.
pub(super) fn stations(spec: &FlangeGeometrySpec, groove: &RtjGrooveSpec) -> [(f64, StationRank); 3] {
    let (inner, outer) = floor_m(spec, groove);
    [inner, 0.5 * groove.pitch_diameter_p_m, outer].map(|r| (r, StationRank::Fixed))
}

/// Outside radius of the raised part where bolt holes leave little room: most of the lip behind the ring stays if it can.
pub(super) fn wanted_face_edge_m(spec: &FlangeGeometrySpec, groove: &RtjGrooveSpec) -> f64 {
    let lip = groove.flank_radii_m(0.0).1;
    lip + 0.6 * (0.5 * spec.raised_face_od_m - lip)
}

/// The thinnest lip that is meshed.
pub(super) fn least_face_edge_m(groove: &RtjGrooveSpec) -> f64 {
    groove.flank_radii_m(0.0).1 + 0.001
}

/// Places for small elements: the corners of the floor, and the depths where the ring touches.
pub(super) fn refined_places(spec: &FlangeGeometrySpec, groove: &RtjGrooveSpec, size: f64) -> ([(f64, f64, f64); 2], (f64, f64, f64)) {
    let (inner, outer) = floor_m(spec, groove);
    let (shallow, deep) = groove.contact_depths_m();
    ([(inner, inner, size), (outer, outer, size)], (shallow, deep, size))
}

/// Meshes the raised part on both sides of the groove. `radii` are the lines of the ring front, on which `back` lies.
pub(super) fn emit_grooved_face(
    builder: &mut Tet10Builder,
    spec: &FlangeGeometrySpec,
    groove: &RtjGrooveSpec,
    radii: &[f64],
    thetas: &[f64],
    back: &[Vec<u32>],
    sizes: &SizeField,
    n_theta: usize,
) {
    let height = spec.raised_face_height_m;
    let (floor_in, floor_out) = floor_m(spec, groove);
    let (inside, outside) = (find_station_idx(radii, floor_in), find_station_idx(radii, floor_out));
    let (shallow, deep) = groove.contact_depths_m();
    let z = sizes.refine(&[0.0, shallow, deep, height]);
    let (bore, edge) = (radii[0], radii[radii.len() - 1]);
    let layer = |b: &mut Tet10Builder, depth: f64| {
        let (r_in, r_out) = groove.flank_radii_m(depth);
        let inner: Vec<f64> = radii[..=inside].iter().map(|r| bore + (r - bore) * (r_in - bore) / (floor_in - bore)).collect();
        let outer: Vec<f64> = radii[outside..].iter().map(|r| edge - (edge - r) * (edge - r_out) / (edge - floor_out)).collect();
        [b.alloc_grid_layer(&inner, thetas, depth), b.alloc_grid_layer(&outer, thetas, depth)]
    };
    let mut lower = layer(builder, z[0]);
    for &depth in &z[1..z.len() - 1] {
        let upper = layer(builder, depth);
        for (l, u) in lower.iter().zip(&upper) {
            emit_slab(builder, l, u, n_theta);
        }
        lower = upper;
    }
    emit_slab(builder, &lower[0], &back[..=inside], n_theta);
    emit_slab(builder, &lower[1], &back[outside..radii.len()], n_theta);
}

const TOL_M: f64 = 1e-5;

/// The node lies on the inner or outer flank where the ring touches it.
pub(super) fn touches_ring(groove: &RtjGrooveSpec, r: f64, z: f64) -> Option<Flank> {
    let (shallow, deep) = groove.contact_depths_m();
    flank_at(groove, r, z).filter(|_| z > shallow - TOL_M && z < deep + TOL_M)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Flank {
    Inner,
    Outer,
}

fn flank_at(groove: &RtjGrooveSpec, r: f64, z: f64) -> Option<Flank> {
    let (inner, outer) = groove.flank_radii_m(z);
    if (r - inner).abs() < TOL_M {
        Some(Flank::Inner)
    } else if (r - outer).abs() < TOL_M {
        Some(Flank::Outer)
    } else {
        None
    }
}

/// Is an outside face, given by its corners `(r, z)`, part of the ring contact?
pub(super) fn is_contact(groove: &RtjGrooveSpec, corners: [(f64, f64); 3]) -> bool {
    let on = corners.map(|(r, z)| touches_ring(groove, r, z));
    on[0].is_some() && on[1] == on[0] && on[2] == on[0]
}

/// Pressure reaches the pitch circle, as in the hydrostatic force of the code: the face inside the groove,
/// the inner flank and the inner half of the floor.
pub(super) fn is_wet(spec: &FlangeGeometrySpec, groove: &RtjGrooveSpec, corners: [(f64, f64); 3], normal_z: f64) -> bool {
    let all = |test: &dyn Fn(f64, f64) -> bool| corners.iter().all(|&(r, z)| test(r, z));
    let mouth = groove.flank_radii_m(0.0).0;
    let floor = spec.raised_face_height_m;
    let half_pitch = 0.5 * groove.pitch_diameter_p_m;
    let flat = normal_z < -0.9;
    (flat && all(&|r, z| z.abs() < TOL_M && r < mouth + TOL_M))
        || (flat && all(&|r, z| (z - floor).abs() < TOL_M && r < half_pitch + TOL_M))
        || (!flat && all(&|r, z| flank_at(groove, r, z) == Some(Flank::Inner)))
}
