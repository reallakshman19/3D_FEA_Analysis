//! Ring joints: the groove in the raised face, the octagonal ring in it, and the API 6A type 6B flanges, which have no other facing.
use serde::{Deserialize, Serialize};

use super::rows::RING_JOINTS;
use super::{FlangeDbError, FlangeFacing, FlangeGeometrySpec, FlangeStandard};

/// Angle of the groove flanks to the flange axis, ASME B16.20 and API 6A.
pub const RING_FLANK_ANGLE_DEG: f64 = 23.0;

/// The groove is modelled as deep as the raised part it is cut in; the standards keep the two this close.
const DEPTH_TOLERANCE_M: f64 = 0.0004;

/// API 6A rated working pressures hold up to this temperature (temperature class U).
pub const API_6A_RATING_MAX_TEMP_C: f64 = 121.0;
const API_6A_MIN_TEMP_C: f64 = -60.0;

/// Ring joint groove and the octagonal type R ring in it (ASME B16.5, B16.20, API 6A).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RtjGrooveSpec {
    pub ring_number: String,
    /// Pitch diameter P (m).
    pub pitch_diameter_p_m: f64,
    /// Groove width F at the face (m).
    pub groove_width_f_m: f64,
    /// Groove depth E (m).
    pub groove_depth_e_m: f64,
    /// Width A of the ring (m).
    pub ring_width_a_m: f64,
    /// Height H of the ring (m).
    pub ring_height_h_m: f64,
    /// Width C of the flat top and bottom of the ring (m).
    pub ring_flat_c_m: f64,
    /// Distance between the faces of the tightened flanges (m).
    pub flange_gap_m: f64,
}

impl RtjGrooveSpec {
    /// Inner and outer groove radius at a depth below the face.
    pub fn flank_radii_m(&self, depth_m: f64) -> (f64, f64) {
        let half = 0.5 * self.groove_width_f_m - depth_m * RING_FLANK_ANGLE_DEG.to_radians().tan();
        (0.5 * self.pitch_diameter_p_m - half, 0.5 * self.pitch_diameter_p_m + half)
    }

    /// Depths between which the tightened ring touches the flanks.
    pub fn contact_depths_m(&self) -> (f64, f64) {
        let flank = 0.5 * (self.ring_width_a_m - self.ring_flat_c_m) / RING_FLANK_ANGLE_DEG.to_radians().tan();
        let deep = 0.5 * (self.ring_height_h_m - self.flange_gap_m);
        (deep - flank, deep)
    }

    /// Area of the ring as seen along the flange axis (m^2). Gasket pressures are the axial force over it.
    pub fn projected_area_m2(&self) -> f64 {
        std::f64::consts::PI * self.pitch_diameter_p_m * self.ring_width_a_m
    }
}

/// One ring joint of the catalog, lengths in mm.
#[derive(Debug, Clone, Copy)]
pub(super) struct RingRowMm {
    pub standard: FlangeStandard,
    pub nps: &'static str,
    pub class: u16,
    pub ring: &'static str,
    pub pitch_mm: f64,
    pub ring_width_mm: f64,
    pub ring_height_mm: f64,
    pub ring_flat_mm: f64,
    pub groove_width_mm: f64,
    pub groove_depth_mm: f64,
    pub face_od_mm: f64,
    pub gap_mm: f64,
    /// Largest bore API 6A allows.
    pub max_bore_mm: Option<f64>,
}

/// The ring joint of a catalog flange as the UI lists it, lengths in mm.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogRingJoint {
    pub number: String,
    pub pitch_mm: f64,
    pub ring_width_mm: f64,
    pub ring_height_mm: f64,
    pub ring_flat_mm: f64,
    pub groove_width_mm: f64,
    pub groove_depth_mm: f64,
    pub face_od_mm: f64,
    pub gap_mm: f64,
    /// Largest bore API 6A allows.
    pub max_bore_mm: Option<f64>,
}

impl RingRowMm {
    pub fn entry(&self) -> CatalogRingJoint {
        CatalogRingJoint {
            number: self.ring.to_string(),
            pitch_mm: self.pitch_mm,
            ring_width_mm: self.ring_width_mm,
            ring_height_mm: self.ring_height_mm,
            ring_flat_mm: self.ring_flat_mm,
            groove_width_mm: self.groove_width_mm,
            groove_depth_mm: self.groove_depth_mm,
            face_od_mm: self.face_od_mm,
            gap_mm: self.gap_mm,
            max_bore_mm: self.max_bore_mm,
        }
    }

    pub fn groove(&self) -> RtjGrooveSpec {
        RtjGrooveSpec {
            ring_number: self.ring.to_string(),
            pitch_diameter_p_m: self.pitch_mm * 1e-3,
            groove_width_f_m: self.groove_width_mm * 1e-3,
            groove_depth_e_m: self.groove_depth_mm * 1e-3,
            ring_width_a_m: self.ring_width_mm * 1e-3,
            ring_height_h_m: self.ring_height_mm * 1e-3,
            ring_flat_c_m: self.ring_flat_mm * 1e-3,
            flange_gap_m: self.gap_mm * 1e-3,
        }
    }
}

/// The ring joint of a weld neck flange, if the catalog has one.
pub(super) fn ring_joint(standard: FlangeStandard, nps: &str, class: u16) -> Option<&'static RingRowMm> {
    RING_JOINTS.iter().find(|r| r.standard == standard && r.nps == nps && r.class == class)
}

/// Pipe size of an API 6A nominal size.
pub fn pipe_size_of_api_size(nominal: &str) -> &str {
    match nominal {
        "2-1/16" => "2",
        "2-9/16" => "2-1/2",
        "3-1/8" => "3",
        "4-1/16" => "4",
        "5-1/8" => "5",
        "7-1/16" => "6",
        "9" => "8",
        "11" => "10",
        other => other,
    }
}

/// API 6A flanges carry their rated pressure in any material of the strength API asks for. A weld neck needs at least 45K.
pub(super) fn api_6a_working_pressure_pa(psi: u16, material_group: &str, temperature_c: f64) -> Result<f64, String> {
    if material_group != "API" {
        return Err(format!("The {psi} psi rating of API 6A needs an API 6A material (45K, 60K or 75K)."));
    }
    if !(API_6A_MIN_TEMP_C..=API_6A_RATING_MAX_TEMP_C).contains(&temperature_c) {
        return Err(format!(
            "The API 6A rating holds from {API_6A_MIN_TEMP_C:.0} to {API_6A_RATING_MAX_TEMP_C:.0} C, not at {temperature_c:.0} C. The reduced ratings above that are not in this app."
        ));
    }
    Ok(f64::from(psi) * 6894.757)
}

pub(super) const fn is_api_6a_pressure(class: u16) -> bool {
    matches!(class, 2000 | 3000 | 5000)
}

pub(super) fn validate(spec: &FlangeGeometrySpec) -> Result<(), FlangeDbError> {
    if spec.facing != FlangeFacing::RingTypeJoint {
        return Ok(());
    }
    let fail = |reason: String| Err(FlangeDbError::InvalidGeometry { reason });
    let Some(g) = &spec.rtj_groove else {
        return fail("A ring joint needs its groove (pitch diameter, width and depth).".into());
    };
    let positive = [
        g.pitch_diameter_p_m, g.groove_width_f_m, g.groove_depth_e_m, g.ring_width_a_m, g.ring_height_h_m, g.ring_flat_c_m, g.flange_gap_m,
    ];
    if positive.iter().any(|v| !v.is_finite() || *v <= 0.0) {
        return fail("The dimensions of a ring joint must be positive.".into());
    }
    let (r_in, r_out) = g.flank_radii_m(0.0);
    if r_in <= spec.flange_bore_radius_m() + 0.001 {
        return fail(format!("The ring groove starts at {:.1} mm, inside or at the bore.", 2e3 * r_in));
    }
    if r_out >= 0.5 * spec.raised_face_od_m - 0.001 || g.pitch_diameter_p_m >= spec.bolt_circle_c_m {
        return fail("The raised face must reach past the ring groove, and the groove must lie inside the bolt circle.".into());
    }
    if (g.groove_depth_e_m - spec.raised_face_height_m).abs() > DEPTH_TOLERANCE_M {
        return fail(format!(
            "The ring groove is {:.1} mm deep and the raised face {:.1} mm high. The model needs them equal, as in the standards.",
            g.groove_depth_e_m * 1e3, spec.raised_face_height_m * 1e3
        ));
    }
    let (shallow, deep) = g.contact_depths_m();
    let (floor_in, floor_out) = g.flank_radii_m(g.groove_depth_e_m);
    if shallow < 0.0 || deep <= shallow || deep >= g.groove_depth_e_m || floor_out - floor_in < 0.001 {
        return fail(format!("Ring {} does not fit its groove.", g.ring_number));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use super::*;

    fn ring_flange(standard: FlangeStandard, nps: &str, class: u16) -> FlangeGeometrySpec {
        let ov = FlangeCustomOverrides { facing: Some(FlangeFacing::RingTypeJoint), ..Default::default() };
        resolve_catalog_flange(standard, FlangeType::WeldNeck, nps, class, PipeSchedule::Sch160, Some(&ov)).unwrap()
    }

    /// 7-1/16 in. 5000 psi is the body of the NPS 6 Class 1500 ring joint flange with metric bolt holes.
    #[test]
    fn api_5000_psi_flange_agrees_with_b16_5_class_1500() {
        let api = ring_flange(FlangeStandard::Api6aType6b, "7-1/16", 5000);
        let asme = ring_flange(FlangeStandard::AsmeB165Ed2020, "6", 1500);
        for (a, b) in [
            (api.outside_diameter_a_m, asme.outside_diameter_a_m), (api.bolt_circle_c_m, asme.bolt_circle_c_m),
            (api.ring_thickness_t_m, asme.ring_thickness_t_m), (api.hub_length_h_m, asme.hub_length_h_m),
            (api.hub_large_g1_m, asme.hub_large_g1_m), (api.raised_face_od_m, asme.raised_face_od_m),
        ] {
            assert!((a - b).abs() < 6e-4, "{a} against {b}");
        }
        let (g, h) = (api.rtj_groove.unwrap(), asme.rtj_groove.unwrap());
        assert_eq!((g.ring_number.as_str(), h.ring_number.as_str()), ("R46", "R46"));
        assert!((g.pitch_diameter_p_m - h.pitch_diameter_p_m).abs() < 1e-4);
        assert!(matches!(api.provenance, CatalogProvenance::StandardCatalog { .. }), "a ring joint is a standard facing");
        assert_eq!(api.bolt_count, 12);
    }

    #[test]
    fn every_ring_joint_resolves() {
        for r in RING_JOINTS {
            for schedule in [PipeSchedule::Sch80Xs, PipeSchedule::Sch160] {
                let ov = FlangeCustomOverrides { facing: Some(FlangeFacing::RingTypeJoint), ..Default::default() };
                match resolve_catalog_flange(r.standard, FlangeType::WeldNeck, r.nps, r.class, schedule, Some(&ov)) {
                    Ok(spec) => assert_eq!(spec.facing, FlangeFacing::RingTypeJoint),
                    // API limits the bore, so a light pipe does not fit.
                    Err(e) if schedule == PipeSchedule::Sch80Xs && r.max_bore_mm.is_some() => assert!(e.to_string().contains("bore"), "{e}"),
                    Err(e) => panic!("{} {}: {e}", r.nps, r.class),
                }
            }
        }
        assert_eq!(RING_JOINTS.iter().filter(|r| r.standard == FlangeStandard::Api6aType6b).count(), 24);
    }

    #[test]
    fn api_flanges_limit_the_bore_and_keep_to_api_materials_and_temperatures() {
        let api = |schedule, ov: Option<&FlangeCustomOverrides>| {
            resolve_catalog_flange(FlangeStandard::Api6aType6b, FlangeType::WeldNeck, "7-1/16", 5000, schedule, ov)
        };
        assert!(api(PipeSchedule::Sch80Xs, None).unwrap_err().to_string().contains("132.6"));
        let worn = FlangeCustomOverrides { corrosion_allowance_m: Some(0.003), ..Default::default() };
        assert!(api(PipeSchedule::Sch160, Some(&worn)).is_ok(), "the limit is for the new flange");
        let flat = FlangeCustomOverrides { facing: Some(FlangeFacing::RaisedFace), ..Default::default() };
        assert!(api(PipeSchedule::Sch160, Some(&flat)).is_err());
        assert!((rated_working_pressure_pa(5000, "API", 100.0).unwrap() / 1e6 - 34.47).abs() < 0.01);
        assert!(rated_working_pressure_pa(5000, "1.1", 100.0).is_err());
        assert!(rated_working_pressure_pa(5000, "API", 150.0).is_err());
        assert!(rated_working_pressure_pa(1500, "API", 100.0).is_err());
    }

    #[test]
    fn a_groove_that_does_not_fit_is_refused() {
        let good = ring_flange(FlangeStandard::AsmeB165Ed2020, "6", 1500);
        let bad = |change: &dyn Fn(&mut FlangeGeometrySpec)| {
            let mut spec = good.clone();
            change(&mut spec);
            validate_flange_geometry(&spec).is_err()
        };
        assert!(validate_flange_geometry(&good).is_ok());
        assert!(bad(&|s| s.rtj_groove = None));
        assert!(bad(&|s| s.raised_face_height_m = 0.007));
        assert!(bad(&|s| s.raised_face_od_m = 0.2159));
        assert!(bad(&|s| s.rtj_groove.as_mut().unwrap().pitch_diameter_p_m = 0.14));
        assert!(bad(&|s| s.rtj_groove.as_mut().unwrap().ring_height_h_m = 0.030));
    }
}
