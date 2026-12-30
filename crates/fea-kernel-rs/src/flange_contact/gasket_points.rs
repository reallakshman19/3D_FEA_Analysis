//! Where the gasket pushes on the flange: on the flat face straight along the axis, in a ring joint on both flanks of the groove at once.
use super::{compute_tri6_nodal_areas, find_region, FlangeContactError};
use crate::flange_db::{FlangeFacing, FlangeGeometrySpec, RING_FLANK_ANGLE_DEG};
use crate::flange_mesh::{FlangeTet10Mesh, COVER_BOLT_REGION, COVER_GASKET_REGION};

/// One gasket spring. It closes by `-sum(dir . u)` over its nodes and pushes on them along `dir`.
#[derive(Debug, Clone)]
pub(crate) struct GasketPoint {
    pub area_m2: f64,
    pub terms: Vec<(usize, [f64; 3])>,
}

impl GasketPoint {
    fn on_face(node: usize, area_m2: f64) -> Self {
        Self { area_m2, terms: vec![(node, [0.0, 0.0, 1.0])] }
    }

    /// Opening of the joint at this spring; negative where the gasket is squeezed.
    pub fn opening(&self, u: &[f64]) -> f64 {
        self.terms.iter().map(|&(n, d)| (0..3).map(|k| d[k] * u[n * 3 + k]).sum::<f64>()).sum()
    }

    pub fn add_force(&self, axial_n: f64, load: &mut [f64]) {
        for &(n, d) in &self.terms {
            for k in 0..3 {
                load[n * 3 + k] += axial_n * d[k];
            }
        }
    }
}

/// The gasket springs of a mesh and the area they stand for.
///
/// Ring joint: the ring is wedged between the flanks, which are at 23 degrees to the axis. A slice of it
/// carries the same force on both flanks and has no friction, so the flank normals fix the direction of
/// the force on each. The stiffness of the ring as a hoop is left out. Areas are those of the ring seen
/// along the axis, so that a pressure times its area is an axial force as for a flat gasket.
///
/// With a blind cover each spring also stands on the cover, straight across the joint, and squeezes the whole gasket.
pub(crate) fn gasket_points(
    mesh: &FlangeTet10Mesh,
    geometry: &FlangeGeometrySpec,
) -> Result<(Vec<GasketPoint>, f64), FlangeContactError> {
    let (mut points, area) = flange_gasket_points(mesh, geometry)?;
    if let Some(cover) = &mesh.blind_cover {
        let under: Vec<usize> = find_region(mesh, COVER_GASKET_REGION)?.node_indices.iter().map(|&n| n as usize).collect();
        for p in &mut points {
            for i in 0..p.terms.len() {
                let (node, [x, y, z]) = p.terms[i];
                p.terms.push((node_across(mesh, node, cover.front_z_m, &under)?, [x, y, -z]));
            }
        }
    }
    Ok((points, area))
}

/// The node of the cover, among `nodes`, that mirrors a flange node across the joint. `sum_z` is the height of both together.
fn node_across(mesh: &FlangeTet10Mesh, node: usize, sum_z: f64, nodes: &[usize]) -> Result<usize, FlangeContactError> {
    let at = |n: usize| -> [f64; 3] { std::array::from_fn(|k| mesh.node_coords_f64[n * 3 + k]) };
    let [x, y, z] = at(node);
    nodes
        .iter()
        .copied()
        .find(|&n| {
            let p = at(n);
            (p[0] - x).hypot(p[1] - y) < 1e-6 && (p[2] - (sum_z - z)).abs() < 1e-6
        })
        .ok_or_else(|| FlangeContactError::InvalidInput("A node of the flange has no partner on the blind cover.".into()))
}

/// The nut seat nodes of the cover opposite those of the flange, in the same order.
pub(crate) fn cover_seat_nodes(mesh: &FlangeTet10Mesh, seats: &[(usize, f64)]) -> Result<Option<Vec<usize>>, FlangeContactError> {
    let Some(cover) = &mesh.blind_cover else { return Ok(None) };
    let on_cover: Vec<usize> = find_region(mesh, COVER_BOLT_REGION)?.node_indices.iter().map(|&n| n as usize).collect();
    // Flange and cover may have different thicknesses.
    let Some(&(first, _)) = seats.first() else { return Ok(Some(Vec::new())) };
    let sum_z = mesh.node_coords_f64[first * 3 + 2] + cover.back_z_m;
    seats.iter().map(|&(n, _)| node_across(mesh, n, sum_z, &on_cover)).collect::<Result<_, _>>().map(Some)
}

fn flange_gasket_points(
    mesh: &FlangeTet10Mesh,
    geometry: &FlangeGeometrySpec,
) -> Result<(Vec<GasketPoint>, f64), FlangeContactError> {
    let coords = &mesh.node_coords_f64;
    let (nodes, area) = compute_tri6_nodal_areas(coords, find_region(mesh, "gasket_contact_band")?);
    let groove = match (geometry.facing, &geometry.rtj_groove) {
        (FlangeFacing::RingTypeJoint, Some(g)) => g,
        _ => return Ok((nodes.into_iter().map(|(n, a)| GasketPoint::on_face(n, a)).collect(), area)),
    };
    let radius = |n: usize| coords[n * 3].hypot(coords[n * 3 + 1]);
    let (inner, outer): (Vec<_>, Vec<_>) = nodes.into_iter().partition(|&(n, _)| radius(n) < 0.5 * groove.pitch_diameter_p_m);
    if inner.len() != outer.len() || inner.is_empty() {
        return Err(FlangeContactError::InvalidInput("The two flanks of the ring groove have different meshes.".into()));
    }
    let wanted = groove.projected_area_m2() * mesh.beam_to_solid_coupling.sector_fraction;
    let half_cot = 0.5 / RING_FLANK_ANGLE_DEG.to_radians().tan();
    let mut points = Vec::with_capacity(inner.len());
    for (ni, ai) in inner {
        let ri = radius(ni);
        let er = [coords[ni * 3] / ri, coords[ni * 3 + 1] / ri];
        let opposite = |&&(no, _): &&(usize, f64)| {
            let ro = radius(no);
            (coords[no * 3] / ro - er[0]).hypot(coords[no * 3 + 1] / ro - er[1]) < 1e-6
                && (coords[no * 3 + 2] - coords[ni * 3 + 2]).abs() < 1e-7
        };
        let &(no, ao) = outer.iter().find(opposite).ok_or_else(|| {
            FlangeContactError::InvalidInput("A node on one flank of the ring groove has no partner on the other.".into())
        })?;
        points.push(GasketPoint {
            area_m2: (ai + ao) / area * wanted,
            terms: vec![
                (ni, [-half_cot * er[0], -half_cot * er[1], 0.5]),
                (no, [half_cot * er[0], half_cot * er[1], 0.5]),
            ],
        });
    }
    Ok((points, wanted))
}
