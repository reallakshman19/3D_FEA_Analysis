use super::tet_barycentric;
use crate::frames::{cross3, dot3, norm3};
use std::collections::HashMap;

type Point = [f64; 3];

pub(super) const OUTSIDE_SOLID: &str =
    "The stress classification line must stay inside the solid for its full length.";

// Match the Gmsh Tet10 corner and midside ordering used for stress recovery.
const TET10_FACES: [[usize; 6]; 4] = [
    [0, 1, 2, 4, 5, 6],
    [0, 1, 3, 4, 9, 7],
    [0, 2, 3, 6, 8, 7],
    [1, 2, 3, 5, 8, 9],
];
const FACE_EDGES: [(usize, usize); 3] = [(0, 1), (1, 2), (2, 0)];
const SUBFACES: [[Point; 3]; 4] = [
    [[1., 0., 0.], [0.5, 0.5, 0.], [0.5, 0., 0.5]],
    [[0.5, 0.5, 0.], [0., 1., 0.], [0., 0.5, 0.5]],
    [[0.5, 0., 0.5], [0., 0.5, 0.5], [0., 0., 1.]],
    [[0.5, 0.5, 0.], [0., 0.5, 0.5], [0.5, 0., 0.5]],
];

pub(super) fn require_contained(
    coords: &[f64], conn: &[u32], stride: usize, a: Point, b: Point, length: f64,
) -> Result<(), String> {
    let node_count = coords.len() / 3;
    if conn.is_empty() || conn.len() % stride != 0 || conn.iter().any(|&node| node as usize >= node_count) {
        return Err("Stress linearization requires valid solid element connectivity.".into());
    }

    // Each corner barycentric coordinate is affine along the line. Clip against
    // all four coordinates, then prove that the intervals cover the whole line.
    let mut intervals = Vec::new();
    for elem in conn.chunks_exact(stride) {
        let corners = std::array::from_fn(|i| elem[i] as usize);
        if let (Some(start), Some(end)) = (tet_barycentric(a, coords, corners), tet_barycentric(b, coords, corners)) {
            if let Some(interval) = clip_tet(start, end) {
                intervals.push(interval);
            }
        }
    }
    intervals.sort_unstable_by(|left, right| left.0.total_cmp(&right.0));
    let mut covered: f64 = 0.0;
    for (start, end) in intervals {
        if start > covered + 64.0 * f64::EPSILON {
            break;
        }
        covered = covered.max(end);
    }
    if covered < 1.0 - 64.0 * f64::EPSILON {
        return Err(OUTSIDE_SOLID.into());
    }

    if stride == 10 && curved_boundary_may_cross(coords, conn, a, b, length) {
        return Err("The stress classification line's containment at a curved Tet10 boundary could not be verified. Move the endpoints into the wall or refine the mesh.".into());
    }
    Ok(())
}

fn clip_tet(start: [f64; 4], end: [f64; 4]) -> Option<(f64, f64)> {
    const TOLERANCE: f64 = 1e-10;
    let (mut lower, mut upper) = (0.0_f64, 1.0_f64);
    for (left, right) in start.into_iter().zip(end) {
        if !left.is_finite() || !right.is_finite() || left.max(right) < -TOLERANCE {
            return None;
        }
        if left < -TOLERANCE {
            lower = lower.max((-TOLERANCE - left) / (right - left));
        } else if right < -TOLERANCE {
            upper = upper.min((-TOLERANCE - left) / (right - left));
        }
    }
    (lower <= upper).then_some((lower, upper))
}

fn curved_boundary_may_cross(coords: &[f64], conn: &[u32], a: Point, b: Point, length: f64) -> bool {
    let mut boundary = HashMap::new();
    for elem in conn.chunks_exact(10) {
        for layout in TET10_FACES {
            let face = layout.map(|i| elem[i]);
            let mut key = face;
            key.sort_unstable();
            if boundary.remove(&key).is_none() {
                boundary.insert(key, face);
            }
        }
    }

    let axis = std::array::from_fn(|i| (b[i] - a[i]) / length);
    let side = cross3(axis, if axis[0].abs() < 0.8 { [1., 0., 0.] } else { [0., 1., 0.] });
    let side_length = norm3(side);
    let side = side.map(|value| value / side_length);
    let frame = [axis, side, cross3(axis, side)];
    let tol = length * 1e-12;
    for face in boundary.values() {
        let points = face.map(|node| {
            let offset: Point = std::array::from_fn(|k| coords[node as usize * 3 + k] - a[k]);
            frame.map(|direction| dot3(offset, direction))
        });
        if points.iter().flatten().any(|value| !value.is_finite()) {
            return true;
        }
        let linear = [points[0], points[1], points[2]];
        let mut quadratic = points;
        let mut curved = false;
        for (edge, (i, j)) in FACE_EDGES.into_iter().enumerate() {
            let midpoint: Point = std::array::from_fn(|k| (linear[i][k] + linear[j][k]) * 0.5);
            curved |= (0..3).any(|k| (points[edge + 3][k] - midpoint[k]).abs() > tol);
            // Convert the midside point to the quadratic Bernstein control point.
            quadratic[edge + 3] = std::array::from_fn(|k| 2.0 * points[edge + 3][k] - midpoint[k]);
        }
        if curved && (FaceSweep { linear, quadratic }).may_cross(length, 32) {
            return true;
        }
    }
    false
}

struct FaceSweep {
    linear: [Point; 3],
    quadratic: [Point; 6],
}

impl FaceSweep {
    fn may_cross(&self, length: f64, depth: usize) -> bool {
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for point in self.linear.iter().chain(&self.quadratic) {
            for k in 0..3 {
                lo[k] = lo[k].min(point[k]);
                hi[k] = hi[k].max(point[k]);
            }
        }
        // The affine-to-curved sweep stays inside the control hull. If a
        // boundary might cross the open line, subdivide or refuse the result.
        let endpoint_tol = length * 1e-9;
        let tol = length * 1e-12;
        if hi[0] <= endpoint_tol || lo[0] >= length - endpoint_tol ||
            (1..3).any(|axis| lo[axis] > tol || hi[axis] < -tol) {
            return false;
        }
        depth == 0 || SUBFACES.iter().any(|corners| self.restrict(*corners).may_cross(length, depth - 1))
    }

    fn restrict(&self, corners: [Point; 3]) -> Self {
        let linear = corners.map(|u| std::array::from_fn(|k| (0..3).map(|i| u[i] * self.linear[i][k]).sum()));
        let mut quadratic = [[0.0; 3]; 6];
        for i in 0..3 {
            quadratic[i] = self.control(corners[i], corners[i]);
        }
        for (edge, (i, j)) in FACE_EDGES.into_iter().enumerate() {
            quadratic[edge + 3] = self.control(corners[i], corners[j]);
        }
        Self { linear, quadratic }
    }

    fn control(&self, u: Point, v: Point) -> Point {
        std::array::from_fn(|k| {
            let corners: f64 = (0..3).map(|i| u[i] * v[i] * self.quadratic[i][k]).sum();
            let edges: f64 = FACE_EDGES.into_iter().enumerate().map(|(edge, (i, j))|
                (u[i] * v[j] + u[j] * v[i]) * self.quadratic[edge + 3][k]).sum();
            corners + edges
        })
    }
}
