//! Slip-on flange: the pipe goes through the hub and stops behind the gasket face. A fillet weld behind
//! the hub and one between the pipe end and the bore hold it. Between them the pipe and the bore do not touch.

use super::*;

/// Where the parts of a slip-on flange are, for the named regions and the stress lines.
pub(super) struct SlipOnMeta {
    pub r_bore: f64,
    pub r_pipe_od: f64,
    pub r_hub: f64,
    pub z_pipe_end: f64,
    pub z_hub_end: f64,
    /// Outer end of the back weld on the hub, and its leg along the pipe.
    pub r_back_weld: f64,
    pub back_leg: f64,
    /// Inner end of the front weld on the pipe end, and its leg along the bore.
    pub r_front_weld: f64,
    pub front_leg: f64,
}

/// Element sizes at the ends of the pipe, in the leg of a weld, grow by this ratio away from it.
const PIPE_GROWTH: f64 = 1.8;

/// Fills a fillet weld between two legs of nodes that are there already. `radial` and `axial` start at the
/// shared root corner and have the same number of nodes; each node stands for a line round the flange.
fn emit_fillet(builder: &mut Tet10Builder, radial: &[Vec<u32>], axial: &[Vec<u32>], n_theta: usize) {
    let n = radial.len() - 1;
    let at = |b: &Tet10Builder, ring: &[u32]| b.cyl_coords[ring[0] as usize];
    let root = at(builder, &radial[0]);
    let along: Vec<f64> = radial.iter().map(|ring| at(builder, ring)[0] - root[0]).collect();
    let up: Vec<f64> = axial.iter().map(|ring| at(builder, ring)[2] - root[2]).collect();
    // `grid[j][i]`: step `i` along the radius, `j` along the axis, `i + j <= n`.
    let mut grid: Vec<Vec<Vec<u32>>> = vec![radial.to_vec()];
    for j in 1..=n {
        let mut row = vec![axial[j].clone()];
        let width = along[n] * (1.0 - up[j] / up[n]);
        for i in 1..=n - j {
            let r = root[0] + width * along[i] / along[n - j];
            let ring = radial[0]
                .iter()
                .map(|&node| {
                    let theta = builder.cyl_coords[node as usize][1];
                    builder.add_cyl_node(r, theta, root[2] + up[j])
                })
                .collect();
            row.push(ring);
        }
        grid.push(row);
    }
    // Every cell lists its nodes from small to large radius and height, which makes the diagonals of
    // neighbours meet; the front weld grows the other way from its root than the back weld.
    let outward = along[n] > 0.0;
    let turns = radial[0].len();
    for j in 0..n {
        for i in 0..n - j {
            for it in 0..n_theta {
                let ends = [it, (it + 1) % turns];
                let node = |i: usize, j: usize, end: usize| grid[j][i][ends[end]];
                if i + j + 2 <= n {
                    let plan = if outward {
                        [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
                    } else {
                        [(i + 1, j + 1), (i, j + 1), (i, j), (i + 1, j)]
                    };
                    let [a, b] = [0, 1].map(|end| plan.map(|(i, j)| node(i, j, end)));
                    builder.emit_hex([a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]]);
                } else {
                    let plan = if outward { [(i, j), (i + 1, j), (i, j + 1)] } else { [(i + 1, j), (i, j + 1), (i, j)] };
                    let [a, b] = [0, 1].map(|end| plan.map(|(i, j)| node(i, j, end)));
                    builder.emit_wedge([a[0], a[1], a[2], b[0], b[1], b[2]]);
                }
            }
        }
    }
}

/// Equal steps from `a` to `b`, with the line nearest to `fixed` moved there if it lies between them.
fn steps_through(a: f64, b: f64, n: usize, fixed: f64) -> Vec<f64> {
    let mut z = subdivide_span(a, b, n);
    if fixed > a && fixed < b {
        let near = find_station_idx(&z[1..n], fixed) + 1;
        z[near] = fixed;
    }
    z
}

pub(super) fn build_slip_on_mesh(
    builder: &mut Tet10Builder,
    config: &FlangeMeshConfig,
    n_theta: usize,
    sector_angle_rad: f64,
    periodic: bool,
    (rw, ra, ha): (usize, usize, usize),
    stub_len: f64,
) -> Result<BuiltBody, FlangeMeshError> {
    let spec = &config.geometry;
    let r_i = 0.5 * spec.bore_diameter_b_m;
    let r_pipe_od = r_i + spec.hub_small_g0_m;
    let r_bore = spec.flange_bore_radius_m();
    let r_hub = spec.hub_outside_radius_m();
    let r_a = 0.5 * spec.outside_diameter_a_m;
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let r_rf = raised_face_edge_m(config).clamp(r_bore + 1e-3, r_a);
    let h_rf = spec.raised_face_height_m.max(0.0);
    let z_back = h_rf + spec.ring_thickness_t_m;
    let z_hub_end = z_back + spec.hub_length_h_m;
    let z_pipe_end = spec.socket_axial_gap_m.unwrap_or(0.0);
    let front_leg = spec.slip_on_front_weld_leg_m();
    let back_leg = spec.socket_fillet_leg_m.unwrap_or(1.4 * spec.hub_small_g0_m);
    let r_back_weld = (r_pipe_od + back_leg).min(r_hub);
    if r_back_weld <= r_bore + 0.001 {
        return Err(FlangeMeshError::BuildFailed("The weld behind the slip-on flange does not reach its hub.".into()));
    }
    let r_front_weld = r_pipe_od - front_leg.min(spec.hub_small_g0_m);

    let sizes = LocalSizes::new(config, (r_hub, r_hub), None, z_back, z_back);
    let local = config.local_refinement.is_some_and(|l| l.hub_corner_m > 0.0);
    // Elements across each weld, beside the one over the clearance.
    let weld_layers = if local { rw.max(3) } else { rw };

    // --- Flange: raised face, ring and hub on one set of radii ---
    let mut anchors = wall_stations(r_bore, r_back_weld, weld_layers);
    if r_hub > r_back_weld + 0.0015 {
        anchors.push((r_hub, StationRank::Edge));
    }
    if h_rf > 1e-5 {
        anchors.push((r_rf, StationRank::Layer));
    }
    if let Some(g) = &config.gasket {
        for r in [0.5 * g.gasket_id_m, 0.5 * g.gasket_od_m] {
            if r > r_bore + 1e-3 && r < r_a - 1e-3 {
                anchors.push((r, StationRank::Edge));
            }
        }
    }
    if config.mesh_bolt_holes {
        anchors.extend(BoltHoleZone::stations(spec).into_iter().filter(|s| s.0 > r_hub + 1e-3 && s.0 < r_a - 1e-3));
    } else {
        let half = (0.65 * spec.bolt_nominal_dia_m).max(0.5 * spec.bolt_hole_dia_m);
        anchors.extend(
            [r_c - half, r_c, r_c + half].into_iter().filter(|&r| r > r_hub + 1e-3 && r < r_a - 1e-3).map(|r| (r, StationRank::Filler)),
        );
    }
    anchors.push((r_a, StationRank::Edge));
    anchors.extend(sizes.seat_edges.iter().map(|&r| (r, StationRank::Edge)));
    let apart = 0.001_f64.min(0.25 * spec.hub_small_g0_m);
    let radii = build_sorted_stations(&anchors, edge_merge_m(r_rf, sector_angle_rad / n_theta as f64), apart, 0.004);
    let radii = refine_radii(config, &sizes.radial, &radii);
    let [i_weld, i_hub, i_rf] = [r_back_weld, r_hub, r_rf].map(|r| find_station_idx(&radii, r));
    if i_hub < MIN_THROUGH_WALL_LAYERS || (radii[i_hub] - r_hub).abs() > 0.0016 {
        return Err(FlangeMeshError::BuildFailed("Too little room for the hub of the slip-on flange.".into()));
    }
    let holes = bolt_hole_zone(config, &radii, r_hub, sector_angle_rad, n_theta)?;

    // Heights: the lines of the front weld are fixed, because the pipe end has as many.
    let front = steps_through(z_pipe_end - front_leg, z_pipe_end, weld_layers + 1, h_rf);
    let mut corners = vec![0.0, h_rf, z_back];
    corners.extend(&front);
    corners.sort_by(f64::total_cmp);
    corners.dedup_by(|a, b| (*a - *b).abs() < 1e-7);
    let mut z = Vec::new();
    for w in corners.windows(2) {
        let layers = ((w[1] - w[0]) / spec.ring_thickness_t_m * ra as f64 - 0.3).ceil().max(1.0) as usize;
        let fixed = w[0] > front[0] - 1e-7 && w[1] < z_pipe_end + 1e-7;
        let span = if fixed { w.to_vec() } else { sizes.ring_axial.refine(&subdivide_span(w[0], w[1], layers)) };
        z.extend(&span[..span.len() - 1]);
    }
    let i_ring = find_station_idx(&z, h_rf);
    let ring_layers = z.len() - i_ring;
    z.push(z_back);
    // Small elements at the ring and at the weld behind the hub.
    let at_weld = back_leg / (weld_layers + 1) as f64;
    let hub = SizeField::new(&[(z_back, z_back, sizes.hub_size), (z_hub_end, z_hub_end, at_weld)], PIPE_GROWTH);
    z.extend(&hub.refine(&subdivide_span(z_back, z_hub_end, ha.div_ceil(2)))[1..]);

    let n_ang = if periodic { n_theta } else { n_theta + 1 };
    let thetas: Vec<f64> = (0..n_ang).map(|k| sector_angle_rad * (k as f64 / n_theta as f64)).collect();
    let layers: Vec<Vec<Vec<u32>>> = z
        .iter()
        .map(|&zi| {
            if zi < h_rf - 1e-7 {
                builder.alloc_grid_layer(&radii[..=i_rf], &thetas, zi)
            } else if zi > z_back + 1e-7 {
                builder.alloc_grid_layer(&radii[..=i_hub], &thetas, zi)
            } else {
                builder.alloc_ring_layer(&radii, &thetas, zi, holes.as_ref(), 0)
            }
        })
        .collect();
    let ring = i_ring..=i_ring + ring_layers;
    for (i, w) in layers.windows(2).enumerate() {
        let in_ring = ring.contains(&i) && ring.contains(&(i + 1));
        emit_ring_slab(builder, &w[0], &w[1], n_theta, if in_ring { holes.as_ref() } else { None });
    }
    if let Some(h) = &holes {
        h.emit(builder, &layers[ring.clone()], &z[ring], n_theta);
    }

    // --- Pipe ---
    // Its radii end at the front weld where that is smaller than the wall.
    let mut r_pipe = if r_front_weld > r_i + 5e-4 { subdivide_span(r_i, r_front_weld, rw - 1) } else { vec![r_i] };
    let inside = r_pipe.len() - 1;
    r_pipe.extend(&subdivide_span(if inside > 0 { r_front_weld } else { r_i }, r_pipe_od, weld_layers)[1..]);
    // The back weld has a line on the pipe for every line on the hub, and one for the clearance.
    let back_steps = i_weld + 1;
    let z_toe = z_hub_end + back_leg;
    let size = SizeField::new(
        &[(z_pipe_end, z_pipe_end, front_leg / (weld_layers + 1) as f64), (z_hub_end, z_toe, at_weld)],
        PIPE_GROWTH,
    );
    let mut z_pipe = size.refine(&[z_pipe_end, z_hub_end]);
    let i_end = z_pipe.len() - 1;
    z_pipe.extend(&subdivide_span(z_hub_end, z_toe, back_steps)[1..]);
    z_pipe.extend(&size.refine(&[z_toe, z_toe + stub_len])[1..]);
    let pipe: Vec<Vec<Vec<u32>>> = z_pipe.iter().map(|&zi| builder.alloc_grid_layer(&r_pipe, &thetas, zi)).collect();
    for w in pipe.windows(2) {
        emit_slab(builder, &w[0], &w[1], n_theta);
    }

    // --- Welds ---
    let last = r_pipe.len() - 1;
    let mut on_hub = vec![pipe[i_end][last].clone()];
    on_hub.extend(layers[layers.len() - 1][..=i_weld].iter().cloned());
    let on_pipe: Vec<Vec<u32>> = pipe[i_end..=i_end + back_steps].iter().map(|l| l[last].clone()).collect();
    emit_fillet(builder, &on_hub, &on_pipe, n_theta);

    let i_front = find_station_idx(&z, z_pipe_end);
    let in_bore: Vec<Vec<u32>> = (0..=weld_layers + 1).map(|k| layers[i_front - k][0].clone()).collect();
    let mut on_end = vec![in_bore[0].clone()];
    on_end.extend(pipe[0][inside..].iter().rev().cloned());
    emit_fillet(builder, &on_end, &in_bore, n_theta);

    let slip_on = SlipOnMeta {
        r_bore, r_pipe_od, r_hub, z_pipe_end, z_hub_end, r_back_weld, back_leg,
        r_front_weld: r_pipe[inside],
        front_leg: z_pipe_end - z[i_front - weld_layers - 1],
    };
    let seat_r = holes.map_or(bolt_seat_radius(spec), |h| h.seat_r);
    Ok(BuiltBody { seat_r, socket: None, slip_on: Some(slip_on), wall_layers: i_hub, ring_layers, lines: RingLines { radii, holes }, cover: None })
}

impl SlipOnMeta {
    /// Whether an outside face is wetted: the bore ahead of the front weld, that weld, and the rest of the pipe
    /// end. The clearance behind the weld is dry.
    pub fn wets(&self, corners: &[[f64; 3]; 3], normal: [f64; 3]) -> bool {
        let mean = [0, 1].map(|c| corners.iter().map(|p| p[c]).sum::<f64>() / 3.0);
        let r = mean[0].hypot(mean[1]);
        let round = (normal[1] * mean[0] - normal[0] * mean[1]) / r;
        corners.iter().all(|p| p[2] < self.z_pipe_end + 2e-6 && p[0].hypot(p[1]) < self.r_bore + 2e-6)
            && normal[2] < 0.9
            && round.abs() < 0.5
    }

    /// Stress lines clear of the sharp corners at the weld roots.
    pub fn stress_lines(&self, spec: &FlangeGeometrySpec) -> Vec<Part5SclPath> {
        let r_i = 0.5 * spec.bore_diameter_b_m;
        let h_rf = spec.raised_face_height_m.max(0.0);
        let z_back = h_rf + spec.ring_thickness_t_m;
        let line = |id: &str, description: &str, from: (f64, f64), to: (f64, f64)| Part5SclPath {
            id: id.into(),
            description: description.into(),
            start_xyz_m: [from.0, 0.0, from.1],
            end_xyz_m: [to.0, 0.0, to.1],
            thickness_m: (to.0 - from.0).hypot(to.1 - from.1),
            classification: SclClassification::PrimaryMembraneBending,
        };
        let z_toe = self.z_hub_end + self.back_leg + 0.25 * spec.hub_small_g0_m;
        let z_foot = z_back + (0.5 * spec.hub_fillet_radius_m).min(0.25 * spec.hub_length_h_m);
        let z_front = if self.r_hub < 0.5 * spec.raised_face_od_m { 0.0 } else { h_rf };
        vec![
            line("SCL_SO_BACK_WELD_THROAT", "Throat of the fillet weld behind the hub.",
                (self.r_bore, self.z_hub_end),
                (0.5 * (self.r_pipe_od + self.r_back_weld), self.z_hub_end + 0.5 * self.back_leg)),
            line("SCL_SO_FRONT_WELD_THROAT", "Throat of the fillet weld at the pipe end.",
                (self.r_pipe_od, self.z_pipe_end),
                (0.5 * (self.r_bore + self.r_front_weld), self.z_pipe_end - 0.5 * self.front_leg)),
            line("SCL_SO_PIPE_AT_BACK_WELD", "Pipe wall just beyond the toe of the weld behind the hub.",
                (r_i, z_toe), (self.r_pipe_od, z_toe)),
            line("SCL_SO_HUB_AT_RING", "Through the hub just behind the ring.", (self.r_bore, z_foot), (self.r_hub, z_foot)),
            line("SCL_RING_AT_HUB_OD", "Ring through-thickness SCL at the hub outside radius (location of S_R).",
                (self.r_hub, z_front), (self.r_hub, z_back)),
            line("SCL_RING_AT_BORE", "Ring through-thickness SCL on the bore surface (location of S_T).",
                (self.r_bore, 0.0), (self.r_bore, z_back)),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{list_catalog_presets, resolve_catalog_flange, FlangeDbError, PipeSchedule};
    use crate::flange_viii2_416::GasketFacingColumn;

    /// Every slip-on flange of the database with thin and thick pipe, with and without bolt holes and refinement.
    #[test]
    fn every_slip_on_flange_of_the_database_can_be_meshed() {
        let mut failed = Vec::new();
        let mut made = 0;
        for p in list_catalog_presets().into_iter().filter(|p| p.flange_type == FlangeType::SlipOn) {
            for (schedule, refined) in [(PipeSchedule::Sch40Std, true), (PipeSchedule::Sch80Xs, false), (PipeSchedule::Sch160, true)] {
                let geometry = match resolve_catalog_flange(p.standard, p.flange_type, &p.nps_inch, p.pressure_class, schedule, None) {
                    Err(FlangeDbError::ScheduleNotFound { .. }) => continue,
                    other => other.unwrap(),
                };
                let t = geometry.ring_thickness_t_m;
                let size = |share: f64| (share * t).max(0.0005);
                let config = FlangeMeshConfig {
                    gasket: Some(GasketSpec416 {
                        description: "database gasket".into(),
                        gasket_od_m: p.gasket_od_mm * 1e-3,
                        gasket_id_m: p.gasket_id_mm * 1e-3,
                        facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
                        custom_b0_m: None,
                        gasket_factor_m: 3.0,
                        seating_stress_y_pa: 68.95e6,
                        self_energizing: false,
                    }),
                    geometry,
                    sector_mode: FlangeSectorMode::SingleBoltHalfSector,
                    load_hint: FlangeLoadSymmetryHint::default(),
                    density: FlangeMeshDensity::Coarse,
                    pipe_stub_length_m: None,
                    wasm_memory_budget_bytes: None,
                    local_refinement: refined.then(|| LocalMeshRefinement {
                        hub_corner_m: size(0.06), gasket_edge_m: size(0.06), bolt_seat_m: size(0.1), growth_ratio: 1.6, mesh_hub_fillet: false,
                    }),
                    mesh_bolt_holes: refined,
                };
                made += 1;
                match generate_flange_tet10_mesh(&config) {
                    Ok(mesh) => {
                        let q = &mesh.quality_audit;
                        let so = &config.geometry;
                        // Flat elements, as in the weld neck meshes with their 0.002 to 0.004.
                        assert!(q.min_scaled_jacobian > 0.0015, "NPS {} Class {}: {}", p.nps_inch, p.pressure_class, q.min_scaled_jacobian);
                        assert_eq!(mesh.part5_scls.len(), 7);
                        assert!(so.slip_on_front_weld_leg_m() <= so.socket_axial_gap_m.unwrap());
                    }
                    Err(e) => failed.push(format!("NPS {} Class {} {schedule:?}: {e}", p.nps_inch, p.pressure_class)),
                }
            }
        }
        assert!(failed.is_empty(), "{} of {made}\n{}", failed.len(), failed.join("\n"));
    }
}
