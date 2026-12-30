//! Blind cover bolted to the flange: a solid plate with the same front face, meshed as a second body on the
//! other side of the gasket. Its mesh lines round the gasket and the bolts are those of the flange, so every
//! node under the gasket and the nuts has a partner straight across the joint.
use super::*;
use crate::flange_db::BlindCoverSpec;

/// Where the cover is in the mesh. Its nodes and elements come after those of the flange.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BlindCoverBody {
    pub first_node: usize,
    pub first_tet: usize,
    /// Heights of the face under the gasket and of the outside face (m); both are negative.
    pub front_z_m: f64,
    pub back_z_m: f64,
    /// Node on the axis at the middle of the front face.
    pub center_node: usize,
}

pub(crate) const COVER_GASKET_REGION: &str = "cover_gasket_band";
pub(crate) const COVER_WETTED_REGION: &str = "cover_wetted_face";
pub(crate) const COVER_BOLT_REGION: &str = "cover_bolt_seats";

/// Mesh lines of the flange ring that the cover shares.
pub(super) struct RingLines {
    pub radii: Vec<f64>,
    pub holes: Option<BoltHoleZone>,
}

/// Growth of the cover's elements from the gasket towards the middle.
const INWARD_GROWTH: f64 = 1.6;

/// Index of the innermost flange line that the cover takes over: the inside edge of the gasket or of the groove floor.
fn first_shared_line(config: &FlangeMeshConfig, radii: &[f64]) -> usize {
    let spec = &config.geometry;
    let edge = match (ring_joint::groove_of(spec), &config.gasket) {
        (Some(g), _) => ring_joint::stations(spec, g)[0].0,
        (None, Some(g)) => 0.5 * g.gasket_id_m,
        _ => (0.5 * spec.bore_diameter_b_m + 0.002).min(0.5 * spec.raised_face_od_m - 0.002),
    };
    find_station_idx(radii, edge)
}

/// Meshes the cover with its front at z = 0 and its back at positive z, then puts it across the joint.
pub(super) fn emit(
    builder: &mut Tet10Builder,
    config: &FlangeMeshConfig,
    cover: &BlindCoverSpec,
    ring: &RingLines,
    n_theta: usize,
    sector_angle_rad: f64,
) -> BlindCoverBody {
    let spec = &config.geometry;
    let t = cover.thickness_m;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let z_back = h_rf + t;

    // Radii: a core round the axis, own lines up to the gasket, then those of the flange.
    let shared = first_shared_line(config, &ring.radii);
    let r_in = ring.radii[shared];
    let core = (0.5 * t).min(0.25 * r_in);
    let beside = (ring.radii[shared + 1] - r_in).max(0.15 * t);
    let field = SizeField::new(&[(r_in, r_in, beside), (0.0, r_in, t)], INWARD_GROWTH);
    let mut radii = field.refine(&[core, r_in]);
    let own = radii.len() - 1;
    radii.extend(&ring.radii[shared + 1..]);
    let holes = ring.holes.map(|h| BoltHoleZone { first: h.first + own - shared, last: h.last + own - shared, ..h });

    let mut plain = config.clone();
    if let Some(l) = &mut plain.local_refinement {
        l.hub_corner_m = 0.0;
    }
    let axial = LocalSizes::new(&plain, (r_in, r_in), None, z_back, z_back).ring_axial;
    let z = axial.refine(&subdivide_span(h_rf, z_back, resolve_density_params(config.density).1));
    let thetas: Vec<f64> = (0..=n_theta).map(|k| sector_angle_rad * k as f64 / n_theta as f64).collect();

    let mut own_mesh = Tet10Builder::new();
    let b = &mut own_mesh;
    let layers: Vec<_> = z.iter().map(|&zi| b.alloc_ring_layer(&radii, &thetas, zi, holes.as_ref(), 0)).collect();
    if h_rf > 1e-5 {
        let edge = find_station_idx(&ring.radii, raised_face_edge_m(config)) + own - shared;
        match ring_joint::groove_of(spec) {
            Some(g) => ring_joint::emit_grooved_face(b, spec, g, &radii[..=edge], &thetas, &layers[0], &axial, n_theta),
            None => emit_raised_face(b, &radii[..=edge], &thetas, h_rf, &layers[0], &axial, n_theta),
        }
    }
    for w in layers.windows(2) {
        emit_ring_slab(b, &w[0], &w[1], n_theta, holes.as_ref());
    }
    if let Some(h) = &holes {
        h.emit(b, &layers, &z, n_theta);
    }
    let center = emit_core(b, core, n_theta);

    let (first_node, first_tet) = (builder.cyl_coords.len(), builder.tets.len());
    append_mirrored(builder, &own_mesh, cover.gap_m);
    BlindCoverBody {
        first_node,
        first_tet,
        front_z_m: -cover.gap_m,
        back_z_m: -cover.gap_m - z_back,
        center_node: first_node + center as usize,
    }
}

/// Fills the space round the axis with wedges, from the innermost line of nodes. Returns the axis node on the front.
fn emit_core(b: &mut Tet10Builder, core: f64, n_theta: usize) -> u32 {
    let mut line: BTreeSet<u32> = BTreeSet::new();
    line.extend(b.tets.iter().flat_map(|t| &t[..4]).filter(|&&n| (b.cyl_coords[n as usize][0] - core).abs() < 1e-9));
    let mut line: Vec<u32> = line.into_iter().collect();
    line.sort_by(|&a, &c| {
        let (a, c) = (b.cyl_coords[a as usize], b.cyl_coords[c as usize]);
        // Layers differ in height by far more than a micrometre.
        if (a[2] - c[2]).abs() > 1e-6 { a[2].total_cmp(&c[2]) } else { a[1].total_cmp(&c[1]) }
    });
    let rows: Vec<&[u32]> = line.chunks_exact(n_theta + 1).collect();
    let axis: Vec<u32> = rows.iter().map(|row| b.add_xyz_node(0.0, 0.0, b.xyz(row[0])[2])).collect();
    // Lines from the axis are straight, whatever angle the axis node was given.
    for (i, row) in rows.iter().enumerate() {
        for &n in row.iter() {
            let [x, y, _] = b.xyz(n);
            for &a in &axis[i.saturating_sub(1)..=i] {
                b.set_mid_node(a, n, 0.5 * x, 0.5 * y);
            }
        }
    }
    for i in 1..rows.len() {
        for it in 0..n_theta {
            b.emit_wedge([axis[i - 1], rows[i - 1][it], rows[i - 1][it + 1], axis[i], rows[i][it], rows[i][it + 1]]);
        }
    }
    axis[0]
}

/// Adds `part` turned over, with its front `gap` below z = 0.
fn append_mirrored(builder: &mut Tet10Builder, part: &Tet10Builder, gap: f64) {
    let base = builder.cyl_coords.len() as u32;
    builder.cyl_coords.extend(part.cyl_coords.iter().map(|&[r, th, z]| [r, th, -gap - z]));
    builder.xyz_coords.extend(part.xyz_coords.chunks_exact(3).flat_map(|p| [p[0], p[1], -gap - p[2]]));
    // Swapping two corners and their edges keeps the volumes positive.
    builder.tets.extend(part.tets.iter().map(|t| [0, 2, 1, 3, 6, 5, 4, 7, 9, 8].map(|k| t[k] + base)));
}

/// Faces of the cover that carry load. `on_seat` tells whether a face on the outside belongs to a nut seat.
pub(super) fn tag_regions(
    regions: &mut Vec<FlangeNamedRegion>,
    config: &FlangeMeshConfig,
    body: &BlindCoverBody,
    faces: &[&BoundaryFaceTri6],
    gasket_r: (f64, f64),
    on_seat: impl Fn(&BoundaryFaceTri6) -> bool,
) {
    let spec = &config.geometry;
    let groove = ring_joint::groove_of(spec);
    let (tol_z, tol_r) = (2e-4, 2.5e-4);
    let (mut gasket, mut wetted, mut seats) = (Vec::new(), Vec::new(), Vec::new());
    for &f in faces {
        // As seen from the cover: its front at 0, heights growing into the metal.
        let corners: [(f64, f64); 3] = std::array::from_fn(|k| (f.corner_r[k], body.front_z_m - f.corner_xyz[k][2]));
        let normal = -f.normal[2];
        let on_front = normal < -0.9 && corners.iter().all(|c| c.1.abs() < tol_z);
        let (is_gasket, is_wet) = match groove {
            Some(g) => (ring_joint::is_contact(g, corners), ring_joint::is_wet(spec, g, corners, normal)),
            None => (
                on_front && corners.iter().all(|c| c.0 >= gasket_r.0 - tol_r && c.0 <= gasket_r.1 + tol_r),
                on_front && corners.iter().all(|c| c.0 <= gasket_r.0 + tol_r),
            ),
        };
        if is_gasket {
            gasket.push(f);
        }
        if is_wet {
            wetted.push(f);
        }
        if normal > 0.9 && f.corner_xyz.iter().all(|p| (p[2] - body.back_z_m).abs() < 1e-6) && on_seat(f) {
            seats.push(f);
        }
    }
    push_region(regions, COVER_GASKET_REGION, &gasket, if groove.is_none() { Some([0.0, 0.0, 1.0]) } else { None });
    push_region(regions, COVER_WETTED_REGION, &wetted, None);
    push_region(regions, COVER_BOLT_REGION, &seats, Some([0.0, 0.0, -1.0]));
}

/// Stress lines through the thickness: at the middle, inside the gasket, and between the gasket and the bolts.
pub(super) fn stress_lines(config: &FlangeMeshConfig, body: &BlindCoverBody, gasket_r: (f64, f64)) -> [Part5SclPath; 3] {
    let spec = &config.geometry;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let groove = ring_joint::groove_of(spec).map(|g| g.flank_radii_m(0.0));
    let line = |id: &str, description: &str, r: f64, from: f64| Part5SclPath {
        id: id.into(),
        description: description.into(),
        start_xyz_m: [r, 0.0, body.front_z_m - from],
        end_xyz_m: [r, 0.0, body.back_z_m],
        thickness_m: body.front_z_m - from - body.back_z_m,
        classification: SclClassification::PrimaryMembraneBending,
    };
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let to_hole = if config.mesh_bolt_holes { r_c - 0.5 * spec.bolt_hole_dia_m } else { r_c };
    // Clear of the groove.
    let (inside, outside) = groove.unwrap_or(gasket_r);
    let outer = 0.5 * (outside + to_hole);
    let from = if groove.is_none() && outer < raised_face_edge_m(config) - 1e-4 { 0.0 } else { h_rf };
    [
        line("SCL_COVER_CENTER", "Through the blind cover at its middle.", 1e-3, 0.0),
        line("SCL_COVER_AT_GASKET", "Through the blind cover at the inside of the gasket.", inside - 1e-4, 0.0),
        line("SCL_COVER_AT_BOLTS", "Through the blind cover between the gasket and the bolts.", outer, from),
    ]
}
