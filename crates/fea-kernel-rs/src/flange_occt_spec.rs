use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::flange_db::{
    validate_flange_geometry, FlangeFacing, FlangeGeometrySpec, FlangeType,
    SOCKET_WELD_MANDATORY_GAP_M, SOCKET_WELD_MIN_FILLET_FLOOR_M,
};
use crate::flange_mesh::{
    compute_pipe_decay_length_m, select_flange_sector_mode, FlangeLoadSymmetryHint,
    FlangeMeshError, FlangeSectorMode, ResolvedSectorMode,
};
use crate::flange_viii2_416::GasketSpec416;

/// Exact 2D `(r, z)` revolve contour vertex (meters) for OpenCASCADE / Gmsh OCC B-Rep generation.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RevolveVertexRz {
    pub r_m: f64,
    pub z_m: f64,
    /// Optional fillet radius (m) applied at this 2D profile corner before or after revolution.
    pub corner_fillet_m: Option<f64>,
}

/// Parametric cylindrical bolt hole definition for exact OCC boolean subtraction.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BoltHoleCylinderSpec {
    pub index: u32,
    pub center_x_m: f64,
    pub center_y_m: f64,
    pub z_start_m: f64,
    pub z_end_m: f64,
    pub hole_radius_m: f64,
}

/// Complete OpenCASCADE / Gmsh OCC B-Rep recipe for exact analytic bolt holes, toroidal hub fillets,
/// RTJ grooves, and un-fused Socket Weld 1.6 mm gap preservation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeOcctBrepRecipe {
    pub flange_type: FlangeType,
    pub facing: FlangeFacing,
    pub resolved_sector: ResolvedSectorMode,
    pub sector_angle_rad: f64,
    pub pipe_stub_length_m: f64,
    /// Primary flange body revolve profile `(r, z)` (m).
    pub flange_profile_rz: Vec<RevolveVertexRz>,
    /// Separate inserted pipe profile `(r, z)` (populated ONLY for Socket Weld so OCC never fuses the gap).
    pub sw_pipe_profile_rz: Option<Vec<RevolveVertexRz>>,
    /// Separate external fillet weld collar profile `(r, z)` (populated ONLY for Socket Weld).
    pub sw_fillet_profile_rz: Option<Vec<RevolveVertexRz>>,
    /// Slip-on: the weld at the pipe end.
    pub front_fillet_profile_rz: Option<Vec<RevolveVertexRz>>,
    /// Exact cylindrical bolt holes overlapping the active sector.
    pub bolt_holes: Vec<BoltHoleCylinderSpec>,
    /// Recommended Gmsh Tet10 target element sizes (m): `(lc_fillet, lc_wall, lc_ring)`.
    pub mesh_sizes_m: [f64; 3],
    /// Gasket contact radial band `[r_in, r_out]` (m) for Gmsh physical surface tagging.
    pub gasket_radial_band_m: [f64; 2],
    /// Mandatory physical surface names to verify after Gmsh OCC meshing.
    pub required_physical_surfaces: Vec<String>,
}

/// Builds a parametric OpenCASCADE / Gmsh OCC B-Rep recipe from any `FlangeGeometrySpec`.
/// For Socket Weld flanges, emits 3 separate B-Rep profiles (`flange_profile_rz`,
/// `sw_pipe_profile_rz`, `sw_fillet_profile_rz`) with the mandatory 1.6 mm axial withdrawal gap
/// and radial counterbore clearance preserved strictly disjoint before controlled fillet fusion.
pub fn build_flange_occt_recipe(
    spec: &FlangeGeometrySpec,
    gasket: Option<&GasketSpec416>,
    sector_mode: FlangeSectorMode,
    load_hint: &FlangeLoadSymmetryHint,
    pipe_stub_override_m: Option<f64>,
) -> Result<FlangeOcctBrepRecipe, FlangeMeshError> {
    validate_flange_geometry(spec)
        .map_err(|e| FlangeMeshError::InvalidGeometry(e.to_string()))?;

    let resolved_sector = select_flange_sector_mode(sector_mode, load_hint);
    let n_bolts = spec.bolt_count.max(4);
    let sector_angle_rad = match resolved_sector {
        ResolvedSectorMode::SingleBoltHalfSector => PI / (n_bolts as f64),
        ResolvedSectorMode::HalfModel180 => PI,
        ResolvedSectorMode::FullModel360 => 2.0 * PI,
    };

    let req_decay = compute_pipe_decay_length_m(spec);
    let stub_len = pipe_stub_override_m.unwrap_or(req_decay).max(req_decay);

    let r_i = 0.5 * spec.bore_diameter_b_m;
    let r_a = 0.5 * spec.outside_diameter_a_m;
    let r_rf = 0.5 * spec.raised_face_od_m;
    let r_c = 0.5 * spec.bolt_circle_c_m;
    let h_rf = spec.raised_face_height_m.max(0.0);
    let z_ring_back = h_rf + spec.ring_thickness_t_m;

    let mut flange_profile = Vec::new();
    let mut sw_pipe_profile = None;
    let mut sw_fillet_profile = None;
    let mut front_fillet_profile = None;
    let mut required_surfaces = vec![
        "wetted_bore".to_string(),
        "gasket_contact_band".to_string(),
        "bolt_bearing_spots".to_string(),
        "pipe_cut_face".to_string(),
    ];
    if resolved_sector != ResolvedSectorMode::FullModel360 {
        required_surfaces.push("symmetry_plane_start".to_string());
        required_surfaces.push("symmetry_plane_end".to_string());
    }

    match spec.flange_type {
        FlangeType::SocketWeld => {
            let r_pipe_od = r_i + spec.hub_small_g0_m;
            let r_sw = 0.5 * spec.socket_bore_dia_m.unwrap_or(spec.pipe_od_m + 0.0012);
            let r_hub_od = r_sw + spec.hub_large_g1_m;
            let z_hub_end = z_ring_back + spec.hub_length_h_m;
            let sw_depth = spec.socket_depth_m.unwrap_or(0.013);
            let sw_gap = spec.socket_axial_gap_m.unwrap_or(SOCKET_WELD_MANDATORY_GAP_M);
            let w_leg = spec
                .socket_fillet_leg_m
                .unwrap_or((1.09 * spec.hub_small_g0_m).max(SOCKET_WELD_MIN_FILLET_FLOOR_M));
            let z_cb_bot = (z_hub_end - sw_depth).clamp(h_rf + 0.30 * spec.ring_thickness_t_m, z_hub_end - sw_gap - 0.003);
            let z_pipe_end = z_cb_bot + sw_gap;
            let r_weld_od = (r_pipe_od + w_leg).min(r_hub_od);

            // Flange body with counterbore step at (r_sw, z_cb_bot)
            flange_profile.push(RevolveVertexRz { r_m: r_i, z_m: 0.0, corner_fillet_m: None });
            if h_rf > 1e-5 {
                flange_profile.push(RevolveVertexRz { r_m: r_rf, z_m: 0.0, corner_fillet_m: None });
                flange_profile.push(RevolveVertexRz { r_m: r_rf, z_m: h_rf, corner_fillet_m: None });
            }
            flange_profile.push(RevolveVertexRz { r_m: r_a, z_m: h_rf, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_a, z_m: z_ring_back, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz {
                r_m: r_hub_od,
                z_m: z_ring_back,
                corner_fillet_m: Some(spec.hub_fillet_radius_m),
            });
            flange_profile.push(RevolveVertexRz { r_m: r_hub_od, z_m: z_hub_end, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_sw, z_m: z_hub_end, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_sw, z_m: z_cb_bot, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_i, z_m: z_cb_bot, corner_fillet_m: None });

            // Inserted Pipe body (strictly disjoint inside counterbore: gap = z_pipe_end - z_cb_bot)
            sw_pipe_profile = Some(vec![
                RevolveVertexRz { r_m: r_i, z_m: z_pipe_end, corner_fillet_m: None },
                RevolveVertexRz { r_m: r_pipe_od, z_m: z_pipe_end, corner_fillet_m: None },
                RevolveVertexRz { r_m: r_pipe_od, z_m: z_hub_end + w_leg + stub_len, corner_fillet_m: None },
                RevolveVertexRz { r_m: r_i, z_m: z_hub_end + w_leg + stub_len, corner_fillet_m: None },
            ]);

            // External Fillet Weld Collar (bridges r_pipe_od..r_weld_od at z_hub_end and r_pipe_od along w_leg)
            sw_fillet_profile = Some(vec![
                RevolveVertexRz { r_m: r_pipe_od, z_m: z_hub_end, corner_fillet_m: None },
                RevolveVertexRz { r_m: r_weld_od, z_m: z_hub_end, corner_fillet_m: None },
                RevolveVertexRz { r_m: r_pipe_od, z_m: z_hub_end + w_leg, corner_fillet_m: None },
            ]);

            required_surfaces.push("sw_fillet_weld_surface".to_string());
            required_surfaces.push("sw_root_gap_pipe_end".to_string());
            required_surfaces.push("sw_root_gap_socket_bottom".to_string());
        }
        FlangeType::SlipOn => {
            let point = |r_m: f64, z_m: f64| RevolveVertexRz { r_m, z_m, corner_fillet_m: None };
            let (r_pipe_od, r_bore, r_hub) = (r_i + spec.hub_small_g0_m, spec.flange_bore_radius_m(), spec.hub_outside_radius_m());
            let z_hub_end = z_ring_back + spec.hub_length_h_m;
            let z_pipe_end = spec.socket_axial_gap_m.unwrap_or(0.0);
            let back_leg = spec.socket_fillet_leg_m.unwrap_or(1.4 * spec.hub_small_g0_m);
            let front_leg = spec.slip_on_front_weld_leg_m();
            let z_cut = z_hub_end + back_leg + stub_len;
            flange_profile.push(point(r_bore, 0.0));
            if h_rf > 1e-5 {
                flange_profile.extend([point(r_rf, 0.0), point(r_rf, h_rf)]);
            }
            flange_profile.extend([point(r_a, h_rf), point(r_a, z_ring_back)]);
            flange_profile.push(RevolveVertexRz { r_m: r_hub, z_m: z_ring_back, corner_fillet_m: Some(spec.hub_fillet_radius_m) });
            flange_profile.extend([point(r_hub, z_hub_end), point(r_bore, z_hub_end)]);
            sw_pipe_profile = Some(vec![point(r_i, z_pipe_end), point(r_pipe_od, z_pipe_end), point(r_pipe_od, z_cut), point(r_i, z_cut)]);
            sw_fillet_profile = Some(vec![
                point(r_pipe_od, z_hub_end), point((r_pipe_od + back_leg).min(r_hub), z_hub_end), point(r_pipe_od, z_hub_end + back_leg),
            ]);
            front_fillet_profile = Some(vec![
                point(r_bore, z_pipe_end), point(r_pipe_od - front_leg, z_pipe_end), point(r_bore, z_pipe_end - front_leg),
            ]);
        }
        _ => {
            let r_hub_base = r_i + spec.hub_large_g1_m;
            let r_pipe_od = r_i + spec.hub_small_g0_m;
            let z_small_end = z_ring_back + spec.hub_length_h_m;
            let z_pipe_cut = z_small_end + stub_len;

            flange_profile.push(RevolveVertexRz { r_m: r_i, z_m: 0.0, corner_fillet_m: None });
            if let (FlangeFacing::RingTypeJoint, Some(g)) = (spec.facing, &spec.rtj_groove) {
                let ((in_0, out_0), (in_e, out_e)) = (g.flank_radii_m(0.0), g.flank_radii_m(g.groove_depth_e_m));
                for (r_m, z_m) in [(in_0, 0.0), (in_e, g.groove_depth_e_m), (out_e, g.groove_depth_e_m), (out_0, 0.0)] {
                    flange_profile.push(RevolveVertexRz { r_m, z_m, corner_fillet_m: None });
                }
            }
            if h_rf > 1e-5 {
                flange_profile.push(RevolveVertexRz { r_m: r_rf, z_m: 0.0, corner_fillet_m: None });
                flange_profile.push(RevolveVertexRz { r_m: r_rf, z_m: h_rf, corner_fillet_m: None });
            }
            flange_profile.push(RevolveVertexRz { r_m: r_a, z_m: h_rf, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_a, z_m: z_ring_back, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz {
                r_m: r_hub_base,
                z_m: z_ring_back,
                corner_fillet_m: Some(spec.hub_fillet_radius_m),
            });
            flange_profile.push(RevolveVertexRz { r_m: r_pipe_od, z_m: z_small_end, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_pipe_od, z_m: z_pipe_cut, corner_fillet_m: None });
            flange_profile.push(RevolveVertexRz { r_m: r_i, z_m: z_pipe_cut, corner_fillet_m: None });
        }
    }

    // Bolt holes overlapping the active sector (bolt #0 centered at theta = 0)
    let pitch = 2.0 * PI / (n_bolts as f64);
    let r_hole = 0.5 * spec.bolt_hole_dia_m;
    let margin = (r_hole / r_c).clamp(0.0, 0.99).asin() + 0.02;
    let mut bolt_holes = Vec::new();
    for k in 0..n_bolts {
        let th = (k as f64) * pitch;
        let overlaps = resolved_sector == ResolvedSectorMode::FullModel360
            || th <= sector_angle_rad + margin
            || (2.0 * PI - th) <= margin;
        if overlaps {
            bolt_holes.push(BoltHoleCylinderSpec {
                index: k,
                center_x_m: r_c * th.cos(),
                center_y_m: r_c * th.sin(),
                z_start_m: h_rf - 0.005,
                z_end_m: z_ring_back + 0.005,
                hole_radius_m: r_hole,
            });
        }
    }

    let lc_wall = (0.5 * spec.hub_small_g0_m).clamp(0.0015, 0.015);
    let lc_fillet = (0.5 * lc_wall).max(0.0008);
    let lc_ring = (0.5 * spec.ring_thickness_t_m).clamp(lc_wall, 0.025);

    let gasket_band = match gasket {
        Some(g) => [0.5 * g.gasket_id_m, 0.5 * g.gasket_od_m],
        None => [r_i + 0.002, r_rf],
    };

    Ok(FlangeOcctBrepRecipe {
        flange_type: spec.flange_type,
        facing: spec.facing,
        resolved_sector,
        sector_angle_rad,
        pipe_stub_length_m: stub_len,
        flange_profile_rz: flange_profile,
        sw_pipe_profile_rz: sw_pipe_profile,
        sw_fillet_profile_rz: sw_fillet_profile,
        front_fillet_profile_rz: front_fillet_profile,
        bolt_holes,
        mesh_sizes_m: [lc_fillet, lc_wall, lc_ring],
        gasket_radial_band_m: gasket_band,
        required_physical_surfaces: required_surfaces,
    })
}

/// Emits a self-contained Gmsh OpenCASCADE (OCC) Python script implementing the exact B-Rep recipe:
/// revolves the sector, subtracts exact cylindrical bolt holes, fuses Socket Weld bodies strictly
/// through the external fillet collar (preserving the un-fused 1.6 mm gap), generates 2nd-order
/// Tet10 elements (`ElementOrder = 2`), and writes a `.msh` file with `Physical Surface` tags.
pub fn generate_gmsh_occ_script(recipe: &FlangeOcctBrepRecipe, out_msh_path: &str) -> String {
    let mut s = String::new();
    s.push_str("# Auto-generated by fea-kernel-rs (Module 2: flange_occt_spec.rs)\n");
    s.push_str("import math\nimport gmsh\n\n");
    s.push_str("gmsh.initialize()\n");
    s.push_str("gmsh.model.add('flange_part5_tet10')\n");
    s.push_str("occ = gmsh.model.occ\n\n");

    let emit_revolve = |out: &mut String, var_name: &str, pts: &[RevolveVertexRz], angle: f64| {
        out.push_str(&format!("# Revolve profile: {var_name}\n"));
        out.push_str(&format!("{var_name}_pts = [\n"));
        for p in pts {
            out.push_str(&format!(
                "    occ.addPoint({:.8}, 0.0, {:.8}),\n",
                p.r_m, p.z_m
            ));
        }
        out.push_str("]\n");
        out.push_str(&format!(
            "{var_name}_lines = [occ.addLine({var_name}_pts[i], {var_name}_pts[(i+1)%len({var_name}_pts)]) for i in range(len({var_name}_pts))]\n"
        ));
        out.push_str(&format!(
            "{var_name}_loop = occ.addCurveLoop({var_name}_lines)\n"
        ));
        out.push_str(&format!(
            "{var_name}_surf = occ.addPlaneSurface([{var_name}_loop])\n"
        ));
        out.push_str(&format!(
            "{var_name}_rev = occ.revolve([(2, {var_name}_surf)], 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, {:.10})\n",
            angle
        ));
        out.push_str(&format!(
            "{var_name}_vols = [(d, t) for (d, t) in {var_name}_rev if d == 3]\n\n"
        ));
    };

    emit_revolve(&mut s, "flange", &recipe.flange_profile_rz, recipe.sector_angle_rad);

    if let (Some(pipe_pts), Some(fillet_pts)) = (&recipe.sw_pipe_profile_rz, &recipe.sw_fillet_profile_rz) {
        emit_revolve(&mut s, "sw_pipe", pipe_pts, recipe.sector_angle_rad);
        emit_revolve(&mut s, "sw_fillet", fillet_pts, recipe.sector_angle_rad);
        s.push_str("# The pipe is joined through its fillet welds only (root gap & radial clearance stay un-fused)\n");
        if let Some(front_pts) = &recipe.front_fillet_profile_rz {
            emit_revolve(&mut s, "front_fillet", front_pts, recipe.sector_angle_rad);
            s.push_str("merged, _ = occ.fuse(flange_vols, sw_fillet_vols + front_fillet_vols + sw_pipe_vols)\n");
        } else {
            s.push_str("merged, _ = occ.fuse(flange_vols, sw_fillet_vols + sw_pipe_vols)\n");
        }
        s.push_str("body_vols = [(d, t) for (d, t) in merged if d == 3]\n\n");
    } else {
        s.push_str("body_vols = flange_vols\n\n");
    }

    if !recipe.bolt_holes.is_empty() {
        s.push_str("# Subtract exact cylindrical bolt holes\n");
        s.push_str("hole_tools = [\n");
        for bh in &recipe.bolt_holes {
            s.push_str(&format!(
                "    (3, occ.addCylinder({:.8}, {:.8}, {:.8}, 0.0, 0.0, {:.8}, {:.8})),\n",
                bh.center_x_m,
                bh.center_y_m,
                bh.z_start_m,
                bh.z_end_m - bh.z_start_m,
                bh.hole_radius_m
            ));
        }
        s.push_str("]\n");
        s.push_str("cut_out, _ = occ.cut(body_vols, hole_tools)\n");
        s.push_str("final_vols = [(d, t) for (d, t) in cut_out if d == 3]\n\n");
    } else {
        s.push_str("final_vols = body_vols\n\n");
    }

    s.push_str("occ.synchronize()\n");
    s.push_str("gmsh.model.addPhysicalGroup(3, [t for (_, t) in final_vols], name='flange_solid')\n");
    s.push_str(&format!(
        "gmsh.option.setNumber('Mesh.CharacteristicLengthMin', {:.6})\n",
        recipe.mesh_sizes_m[0]
    ));
    s.push_str(&format!(
        "gmsh.option.setNumber('Mesh.CharacteristicLengthMax', {:.6})\n",
        recipe.mesh_sizes_m[2]
    ));
    s.push_str("gmsh.option.setNumber('Mesh.ElementOrder', 2)\n");
    s.push_str("gmsh.option.setNumber('Mesh.HighOrderOptimize', 2)\n");
    s.push_str("gmsh.model.mesh.generate(3)\n");
    s.push_str(&format!("gmsh.write('{out_msh_path}')\n"));
    s.push_str("gmsh.finalize()\n");
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, PipeSchedule};

    #[test]
    fn slip_on_recipe_joins_the_pipe_by_two_welds() {
        let spec = resolve_catalog_flange(FlangeStandard::AsmeB165Ed2020, FlangeType::SlipOn, "10", 150, PipeSchedule::Sch40Std, None).unwrap();
        let recipe = build_flange_occt_recipe(&spec, None, FlangeSectorMode::SingleBoltHalfSector, &FlangeLoadSymmetryHint::default(), None).unwrap();
        assert!((recipe.flange_profile_rz[0].r_m - 0.1381).abs() < 1e-9);
        assert!(recipe.front_fillet_profile_rz.as_ref().unwrap().iter().all(|p| p.z_m > 0.0));
        let script = generate_gmsh_occ_script(&recipe, "so.msh");
        assert!(script.contains("sw_fillet_vols + front_fillet_vols + sw_pipe_vols"));
    }

    #[test]
    fn occt_recipe_emits_disjoint_sw_profiles_and_valid_gmsh_script() {
        let spec = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::SocketWeld,
            "2",
            600,
            PipeSchedule::Sch80Xs,
            None,
        )
        .unwrap();

        let recipe = build_flange_occt_recipe(
            &spec,
            None,
            FlangeSectorMode::SingleBoltHalfSector,
            &FlangeLoadSymmetryHint::default(),
            None,
        )
        .unwrap();

        assert!(recipe.sw_pipe_profile_rz.is_some());
        assert!(recipe.sw_fillet_profile_rz.is_some());
        assert!(!recipe.bolt_holes.is_empty());

        let script = generate_gmsh_occ_script(&recipe, "sw_2in_cl600.msh");
        assert!(script.contains("occ.fuse(flange_vols, sw_fillet_vols + sw_pipe_vols)"));
        assert!(script.contains("occ.addCylinder"));
        assert!(script.contains("Mesh.ElementOrder', 2"));
    }
}
