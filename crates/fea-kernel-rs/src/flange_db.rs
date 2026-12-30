use serde::{Deserialize, Serialize};
use thiserror::Error;

mod ring_joint;
mod rows;
pub use ring_joint::{pipe_size_of_api_size, CatalogRingJoint, RtjGrooveSpec, API_6A_RATING_MAX_TEMP_C, RING_FLANK_ANGLE_DEG};
use ring_joint::{ring_joint, RingRowMm};
use rows::{CATALOG_PRESETS, PT_RATINGS_BAR, RATING_CLASSES};

/// Standard ASME B31.3 Para. 328.5.2 mandatory axial withdrawal gap for Socket Weld fit-up (1/16 in).
pub const SOCKET_WELD_MANDATORY_GAP_M: f64 = 0.0016;

/// Minimum ASME B31.3 / VIII-2 socket weld fillet leg floor (1/8 in = 3.2 mm).
pub const SOCKET_WELD_MIN_FILLET_FLOOR_M: f64 = 0.0032;

/// Largest leg of the weld between the pipe end and the bore of a slip-on flange (ASME B31.3 Fig. 328.5.2B:
/// the pipe wall or 6 mm, whichever is less).
pub const SLIP_ON_FRONT_WELD_MAX_M: f64 = 0.006;

/// How far that weld stays behind the gasket face.
pub const SLIP_ON_FACE_CLEARANCE_M: f64 = 0.001;

#[derive(Debug, Error)]
pub enum FlangeDbError {
    #[error("No catalog preset found for {standard:?} {flange_type:?} NPS {nps_inch} Class {pressure_class}")]
    PresetNotFound {
        standard: FlangeStandard,
        flange_type: FlangeType,
        nps_inch: String,
        pressure_class: u16,
    },
    #[error("Pipe schedule '{schedule:?}' not available for NPS {nps_inch}")]
    ScheduleNotFound {
        nps_inch: String,
        schedule: PipeSchedule,
    },
    #[error("Invalid flange geometry: {reason}")]
    InvalidGeometry { reason: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeStandard {
    AsmeB165Ed2020,
    AsmeB1647SeriesAEd2020,
    /// API 6A type 6B, 2000 to 5000 psi. The catalog keeps the pressure in psi as the class.
    Api6aType6b,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeType {
    WeldNeck,
    SocketWeld,
    SlipOn,
    LapJoint,
    IntegralBody,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeFacing {
    RaisedFace,
    FlatFace,
    RingTypeJoint,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PipeSchedule {
    Sch40Std,
    Sch80Xs,
    Sch160,
}

/// Explicitly tracks whether dimensions match an unmodified catalog entry or were customized.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CatalogProvenance {
    StandardCatalog {
        standard: FlangeStandard,
        nps_label: String,
        pressure_class: u16,
        citation: String,
    },
    CustomModified {
        base_standard: FlangeStandard,
        base_nps_label: String,
        base_class: u16,
        modified_fields: Vec<String>,
    },
    FullyCustom {
        drawing_or_spec_ref: String,
    },
}

/// Complete SI-unit (meters) geometric specification for parametric OCCT modeling & VIII-2 4.16.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeGeometrySpec {
    pub flange_type: FlangeType,
    pub facing: FlangeFacing,
    pub provenance: CatalogProvenance,
    /// Flange outside diameter A (m).
    pub outside_diameter_a_m: f64,
    /// Flange inside bore diameter B (m) — corroded bore when corrosion allowance is applied.
    pub bore_diameter_b_m: f64,
    /// Bolt circle diameter C (m).
    pub bolt_circle_c_m: f64,
    /// Structural flange ring thickness t excluding raised-face height (m).
    pub ring_thickness_t_m: f64,
    /// Raised-face outside diameter R_f (m).
    pub raised_face_od_m: f64,
    /// Raised-face height (m) (typically 1.6 mm for Cl 150/300, 6.4 mm for Cl 600+, 0 for FF).
    pub raised_face_height_m: f64,
    /// Small-end hub thickness g0 (m).
    pub hub_small_g0_m: f64,
    /// Large-end hub thickness g1 at back of flange ring (m).
    pub hub_large_g1_m: f64,
    /// Hub length h measured from back of flange ring to weld end (m).
    pub hub_length_h_m: f64,
    /// Matching pipe outside diameter (m).
    pub pipe_od_m: f64,
    /// Hub-to-ring fillet radius (m).
    pub hub_fillet_radius_m: f64,
    /// Number of stud bolts n.
    pub bolt_count: u32,
    /// Nominal bolt diameter d_b (m).
    pub bolt_nominal_dia_m: f64,
    /// Bolt hole diameter (m).
    pub bolt_hole_dia_m: f64,
    /// Single-bolt root tensile area (m^2) per ASME B1.1 (UNC <= 1", 8UN > 1").
    pub single_bolt_root_area_m2: f64,
    /// Optional RTJ ring groove dimensions (required when facing == RingTypeJoint).
    pub rtj_groove: Option<RtjGrooveSpec>,
    /// Socket Weld counterbore diameter B_sw (m), or the bore of a slip-on flange (None for WN).
    pub socket_bore_dia_m: Option<f64>,
    /// Socket Weld counterbore depth D_sw (m) (None for WN).
    pub socket_depth_m: Option<f64>,
    /// Socket Weld axial root withdrawal gap (m) (1.6 mm per ASME B31.3 Para. 328.5.2).
    /// Slip-on: distance from the gasket face to the end of the pipe.
    pub socket_axial_gap_m: Option<f64>,
    /// Socket Weld external fillet leg size (m) (must be >= max(1.09*t_pipe, 3.2 mm)).
    pub socket_fillet_leg_m: Option<f64>,
    /// The blind cover the flange is bolted to. `None`: the mating flange is the same flange.
    #[serde(default)]
    pub blind_cover: Option<BlindCoverSpec>,
}

/// A blind flange or flat cover with the outside diameter, bolting and facing of the flange it closes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BlindCoverSpec {
    /// Thickness without the raised face (m).
    pub thickness_m: f64,
    /// Distance between the two faces when bolted up (m): the gasket, or the gap of a ring joint.
    pub gap_m: f64,
}

/// Optional per-field overrides to customize any B16.5 or B16.47A preset.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeCustomOverrides {
    pub facing: Option<FlangeFacing>,
    pub outside_diameter_a_m: Option<f64>,
    pub bore_diameter_b_m: Option<f64>,
    pub bolt_circle_c_m: Option<f64>,
    pub ring_thickness_t_m: Option<f64>,
    pub raised_face_od_m: Option<f64>,
    pub raised_face_height_m: Option<f64>,
    pub hub_small_g0_m: Option<f64>,
    pub hub_large_g1_m: Option<f64>,
    pub hub_length_h_m: Option<f64>,
    pub hub_fillet_radius_m: Option<f64>,
    pub bolt_count: Option<u32>,
    pub bolt_nominal_dia_m: Option<f64>,
    pub bolt_hole_dia_m: Option<f64>,
    pub single_bolt_root_area_m2: Option<f64>,
    pub rtj_groove: Option<RtjGrooveSpec>,
    pub socket_bore_dia_m: Option<f64>,
    pub socket_depth_m: Option<f64>,
    pub socket_axial_gap_m: Option<f64>,
    pub socket_fillet_leg_m: Option<f64>,
    /// Optional internal corrosion allowance (m) applied uniformly to bore B and hub wall g0/g1.
    pub corrosion_allowance_m: Option<f64>,
}

/// ASME PCC-1 assembly bolt preload & lubricated torque summary.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Pcc1AssemblyPreload {
    pub target_bolt_stress_pa: f64,
    pub nut_factor_k: f64,
    pub per_bolt_preload_n: f64,
    pub total_assembly_bolt_load_n: f64,
    pub target_torque_nm: f64,
}

/// Provenance-gated ASME B16.5 Group 1.1 (SA-105 / SA-216 WCB) P-T class rating check.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum B165PtRatingCheck {
    Compliant {
        citation: String,
        pressure_class: u16,
        temperature_c: f64,
        rated_working_pressure_pa: f64,
        /// Pressure equivalent of the piping force and moment, added to the design pressure.
        external_equivalent_pressure_pa: f64,
        utilization_ratio: f64,
    },
    ExceedsClassRating {
        citation: String,
        pressure_class: u16,
        temperature_c: f64,
        rated_working_pressure_pa: f64,
        external_equivalent_pressure_pa: f64,
        utilization_ratio: f64,
    },
    NotApplicableCustomProvenance {
        reason: String,
    },
    OutOfTemperatureRange {
        temperature_c: f64,
        reason: String,
    },
}

#[derive(Debug, Clone, Copy)]
struct CatalogRowMm {
    standard: FlangeStandard,
    flange_type: FlangeType,
    nps: &'static str,
    class: u16,
    a_mm: f64,
    /// Minimum flange thickness `tf` as in the 2009 and later editions, without the raised face.
    tf_mm: f64,
    tf_blind_mm: f64,
    rf_od_mm: f64,
    rf_h_mm: f64,
    c_mm: f64,
    hub_base_x_mm: f64,
    /// Length through hub `Y`, without the raised face.
    len_thru_hub_y_mm: f64,
    pipe_od_mm: f64,
    bolt_count: u32,
    bolt_size_in: &'static str,
    bolt_hole_mm: f64,
    /// Sealing element inside and outside diameter of the ASME B16.20 spiral-wound gasket.
    gasket_mm: (f64, f64),
    /// Socket bore and depth. For a slip-on flange its bore, and 0.
    sw_socket: Option<(f64, f64)>,
    source: RowSource,
}

#[derive(Debug, Clone, Copy)]
enum RowSource {
    PipeComponentData,
    PvElite,
    PipingTools,
    PipingToolsApi6a,
}

impl RowSource {
    fn label(self) -> &'static str {
        match self {
            Self::PipeComponentData => "PipeComponentData 7f40546",
            Self::PvElite => "PV Elite ANSIFlangeDimensions.txt",
            Self::PipingTools => "PipeComponentData 7f40546; hub length and bore from PipingTools_Analysis 0c03432 Flan/Flg*.csv",
            Self::PipingToolsApi6a => "PipingTools_Analysis 0c03432 Fl6b/FL6B*.csv",
        }
    }
}

impl FlangeGeometrySpec {
    /// Bore of the flange itself; the pipe of a slip-on flange sits inside it.
    pub fn flange_bore_radius_m(&self) -> f64 {
        let bore = match self.flange_type {
            FlangeType::SlipOn => self.socket_bore_dia_m.unwrap_or(self.pipe_od_m),
            _ => self.bore_diameter_b_m,
        };
        0.5 * bore
    }

    /// Outside radius of the hub at the ring.
    pub fn hub_outside_radius_m(&self) -> f64 {
        let inside = match self.flange_type {
            FlangeType::SlipOn | FlangeType::SocketWeld => self.socket_bore_dia_m.unwrap_or(self.pipe_od_m),
            _ => self.bore_diameter_b_m,
        };
        0.5 * inside + self.hub_large_g1_m
    }

    /// Slip-on: leg along the bore of the weld at the end of the pipe.
    pub fn slip_on_front_weld_leg_m(&self) -> f64 {
        let setback = self.socket_axial_gap_m.unwrap_or(0.0);
        self.hub_small_g0_m.min(SLIP_ON_FRONT_WELD_MAX_M).min(setback - SLIP_ON_FACE_CLEARANCE_M)
    }
}

/// ASME B1.1 standard stud bolt nominal diameter (m) and root area (m^2) (UNC <= 1", 8UN > 1").
pub fn lookup_asme_bolt_spec_si(bolt_size_in: &str) -> Option<(f64, f64)> {
    const MM: f64 = 1e-3;
    const MM2: f64 = 1e-6;
    let (dia_mm, root_mm2) = match bolt_size_in {
        "1/2" => (12.70, 81.29),
        "5/8" => (15.88, 130.32),
        "3/4" => (19.05, 194.84),
        "7/8" => (22.23, 270.32),
        "1" => (25.40, 355.48),
        "1-1/8" => (28.58, 469.68),
        "1-1/4" => (31.75, 599.35),
        "1-3/8" => (34.93, 745.16),
        "1-1/2" => (38.10, 906.45),
        "1-5/8" => (41.28, 1083.87),
        "1-3/4" => (44.45, 1277.42),
        "1-7/8" => (47.63, 1486.45),
        "2" => (50.80, 1710.96),
        "2-1/4" => (57.15, 2208.38),
        "2-1/2" => (63.50, 2769.03),
        "2-3/4" => (69.85, 3392.90),
        "3" => (76.20, 4079.99),
        "3-1/4" => (82.55, 4830.31),
        "3-1/2" => (88.90, 5644.51),
        "3-3/4" => (95.25, 6521.28),
        "4" => (101.60, 7461.92),
        _ => return None,
    };
    Some((dia_mm * MM, root_mm2 * MM2))
}

/// ASME B36.10M pipe wall thickness (m) for matching Weld Neck and Socket Weld bores.
pub fn lookup_pipe_wall_m(nps: &str, schedule: PipeSchedule) -> Result<f64, FlangeDbError> {
    // Standard, extra strong and Schedule 160 walls. NPS 26 and larger have no Schedule 160.
    let (std, xs, sch160) = match nps {
        "1/2" => (2.77, 3.73, Some(4.78)),
        "3/4" => (2.87, 3.91, Some(5.56)),
        "1" => (3.38, 4.55, Some(6.35)),
        "1-1/4" => (3.56, 4.85, Some(6.35)),
        "1-1/2" => (3.68, 5.08, Some(7.14)),
        "2" => (3.91, 5.54, Some(8.74)),
        "2-1/2" => (5.16, 7.01, Some(9.53)),
        "3" => (5.49, 7.62, Some(11.13)),
        "4" => (6.02, 8.56, Some(13.49)),
        "5" => (6.55, 9.53, Some(15.88)),
        "6" => (7.11, 10.97, Some(18.26)),
        "8" => (8.18, 12.70, Some(23.01)),
        "10" => (9.27, 12.70, Some(28.58)),
        "12" => (9.53, 12.70, Some(33.32)),
        "14" => (9.53, 12.70, Some(35.71)),
        "16" => (9.53, 12.70, Some(40.49)),
        "18" => (9.53, 12.70, Some(45.24)),
        "20" => (9.53, 12.70, Some(50.01)),
        "24" => (9.53, 12.70, Some(59.54)),
        "26" | "28" | "30" | "32" | "34" | "36" | "38" | "40" | "42" | "44" | "46" | "48" | "50"
        | "52" | "54" | "56" | "58" | "60" => (9.53, 12.70, None),
        _ => (0.0, 0.0, None),
    };
    let wall_mm = match schedule {
        PipeSchedule::Sch40Std => std,
        PipeSchedule::Sch80Xs => xs,
        PipeSchedule::Sch160 => sch160.unwrap_or(0.0),
    };
    if wall_mm <= 0.0 {
        return Err(FlangeDbError::ScheduleNotFound { nps_inch: nps.to_string(), schedule });
    }
    Ok(wall_mm * 1e-3)
}

/// Hydrates a `FlangeGeometrySpec` from an ASME B16.5 / B16.47 Series A preset and applies any
/// optional custom overrides while updating `CatalogProvenance` cleanly.
pub fn resolve_catalog_flange(
    standard: FlangeStandard,
    flange_type: FlangeType,
    nps_inch: &str,
    pressure_class: u16,
    pipe_schedule: PipeSchedule,
    overrides: Option<&FlangeCustomOverrides>,
) -> Result<FlangeGeometrySpec, FlangeDbError> {
    let wall_m = lookup_pipe_wall_m(pipe_size_of_api_size(nps_inch), pipe_schedule)?;
    resolve_catalog_flange_for_wall(standard, flange_type, nps_inch, pressure_class, wall_m, overrides)
}

/// As `resolve_catalog_flange`, bored to a given pipe wall. The standards leave the weld-neck bore to
/// the purchaser, so the flange stays a standard one.
pub fn resolve_catalog_flange_for_wall(
    standard: FlangeStandard,
    flange_type: FlangeType,
    nps_inch: &str,
    pressure_class: u16,
    pipe_wall_m: f64,
    overrides: Option<&FlangeCustomOverrides>,
) -> Result<FlangeGeometrySpec, FlangeDbError> {
    let row = CATALOG_PRESETS
        .iter()
        .find(|r| {
            r.standard == standard
                && r.flange_type == flange_type
                && r.nps == nps_inch
                && r.class == pressure_class
        })
        .ok_or_else(|| FlangeDbError::PresetNotFound {
            standard,
            flange_type,
            nps_inch: nps_inch.to_string(),
            pressure_class,
        })?;

    let (bolt_dia_m, bolt_root_m2) =
        lookup_asme_bolt_spec_si(row.bolt_size_in).ok_or_else(|| FlangeDbError::InvalidGeometry {
            reason: format!("Unknown bolt size '{}'", row.bolt_size_in),
        })?;

    const MM: f64 = 1e-3;
    let pipe_od_m = row.pipe_od_mm * MM;
    if !(pipe_wall_m > 0.0 && pipe_wall_m < 0.45 * pipe_od_m) {
        return Err(FlangeDbError::InvalidGeometry {
            reason: format!("Pipe wall {:.2} mm does not fit a {:.1} mm pipe.", pipe_wall_m * 1e3, row.pipe_od_mm),
        });
    }
    let bore_b_m = pipe_od_m - 2.0 * pipe_wall_m;
    let ring = if flange_type == FlangeType::WeldNeck { ring_joint(standard, nps_inch, pressure_class) } else { None };
    if let Some(most) = ring.and_then(|r| r.max_bore_mm).filter(|most| bore_b_m * 1e3 > most + 0.05) {
        return Err(FlangeDbError::InvalidGeometry {
            reason: format!(
                "API 6A allows a bore of at most {most:.1} mm in this flange, so the pipe wall must be at least {:.1} mm, not {:.1} mm.",
                0.5 * (row.pipe_od_mm - most), pipe_wall_m * 1e3
            ),
        });
    }
    let a_m = row.a_mm * MM;
    let t_m = row.tf_mm * MM;
    let hub_base_x_m = row.hub_base_x_mm * MM;
    let len_y_m = row.len_thru_hub_y_mm * MM;

    let (g0_m, g1_m, h_m, sw_bore, sw_depth, sw_gap, sw_leg) = match flange_type {
        FlangeType::SocketWeld => {
            let (sb_mm, sd_mm) = row.sw_socket.unwrap_or((row.pipe_od_mm + 1.0, 13.0));
            let sb_m = sb_mm * MM;
            let g1 = (0.5 * (hub_base_x_m - sb_m)).max(pipe_wall_m);
            let h = (len_y_m - t_m).max(0.003);
            let min_leg = (1.09 * pipe_wall_m).max(SOCKET_WELD_MIN_FILLET_FLOOR_M);
            (
                pipe_wall_m,
                g1,
                h,
                Some(sb_m),
                Some(sd_mm * MM),
                Some(SOCKET_WELD_MANDATORY_GAP_M),
                Some(min_leg),
            )
        }
        FlangeType::SlipOn => {
            let bore = row.sw_socket.map_or(pipe_od_m, |(b, _)| b * MM);
            let g1 = 0.5 * (hub_base_x_m - bore);
            // ASME B31.3 Fig. 328.5.2B: 1.4 times the pipe wall, but not more than the hub is thick.
            let leg = (1.4 * pipe_wall_m).max(SOCKET_WELD_MIN_FILLET_FLOOR_M).min(g1);
            let setback = pipe_wall_m.min(SLIP_ON_FRONT_WELD_MAX_M) + SLIP_ON_FACE_CLEARANCE_M;
            (pipe_wall_m, g1, len_y_m - t_m, Some(bore), None, Some(setback), Some(leg))
        }
        _ => {
            let g1 = (0.5 * (hub_base_x_m - bore_b_m)).max(pipe_wall_m);
            let h = (len_y_m - t_m).max(0.005);
            (pipe_wall_m, g1, h, None, None, None, None)
        }
    };

    let citation = match standard {
        FlangeStandard::AsmeB165Ed2020 => format!("ASME B16.5-2020 Class {pressure_class}"),
        FlangeStandard::AsmeB1647SeriesAEd2020 => {
            format!("ASME B16.47-2020 Series A Class {pressure_class}")
        }
        FlangeStandard::Api6aType6b => format!("API 6A type 6B {pressure_class} psi"),
        FlangeStandard::Custom => "Custom".into(),
    };

    let mut spec = FlangeGeometrySpec {
        flange_type,
        facing: FlangeFacing::RaisedFace,
        provenance: CatalogProvenance::StandardCatalog {
            standard,
            nps_label: nps_inch.to_string(),
            pressure_class,
            citation,
        },
        outside_diameter_a_m: a_m,
        bore_diameter_b_m: bore_b_m,
        bolt_circle_c_m: row.c_mm * MM,
        ring_thickness_t_m: t_m,
        raised_face_od_m: row.rf_od_mm * MM,
        raised_face_height_m: row.rf_h_mm * MM,
        hub_small_g0_m: g0_m,
        hub_large_g1_m: g1_m,
        hub_length_h_m: h_m,
        pipe_od_m,
        hub_fillet_radius_m: (0.25 * g1_m).min(0.005).max(0.002),
        bolt_count: row.bolt_count,
        bolt_nominal_dia_m: bolt_dia_m,
        bolt_hole_dia_m: row.bolt_hole_mm * MM,
        single_bolt_root_area_m2: bolt_root_m2,
        rtj_groove: None,
        socket_bore_dia_m: sw_bore,
        socket_depth_m: sw_depth,
        socket_axial_gap_m: sw_gap,
        socket_fillet_leg_m: sw_leg,
        blind_cover: None,
    };

    let asked = overrides.and_then(|ov| ov.facing);
    if standard == FlangeStandard::Api6aType6b && asked.is_some_and(|f| f != FlangeFacing::RingTypeJoint) {
        return Err(FlangeDbError::InvalidGeometry { reason: "API 6A type 6B flanges have a ring joint face only.".into() });
    }
    // The ring joint face of the standard is no change to the flange.
    let standard_ring = ring.filter(|_| {
        standard == FlangeStandard::Api6aType6b
            || (asked == Some(FlangeFacing::RingTypeJoint) && overrides.is_some_and(|ov| ov.rtj_groove.is_none()))
    });
    if let Some(r) = standard_ring {
        spec.facing = FlangeFacing::RingTypeJoint;
        spec.raised_face_od_m = r.face_od_mm * MM;
        spec.raised_face_height_m = if standard == FlangeStandard::Api6aType6b { row.rf_h_mm } else { r.groove_depth_mm } * MM;
        spec.rtj_groove = Some(r.groove());
    }

    if let Some(ov) = overrides {
        let mut modified = Vec::new();
        if let (None, Some(g), None) = (standard_ring, &ov.rtj_groove, ov.raised_face_height_m) {
            spec.raised_face_height_m = g.groove_depth_e_m;
        }
        macro_rules! apply_opt {
            ($field:ident, $name:literal) => {
                if let Some(val) = ov.$field {
                    spec.$field = val;
                    modified.push($name.to_string());
                }
            };
        }
        if asked.is_some_and(|f| f != spec.facing) {
            spec.facing = asked.unwrap();
            modified.push("facing".to_string());
        }
        apply_opt!(outside_diameter_a_m, "outsideDiameterA");
        apply_opt!(bore_diameter_b_m, "boreDiameterB");
        apply_opt!(bolt_circle_c_m, "boltCircleC");
        apply_opt!(ring_thickness_t_m, "ringThicknessT");
        apply_opt!(raised_face_od_m, "raisedFaceOd");
        apply_opt!(raised_face_height_m, "raisedFaceHeight");
        apply_opt!(hub_small_g0_m, "hubSmallG0");
        apply_opt!(hub_large_g1_m, "hubLargeG1");
        apply_opt!(hub_length_h_m, "hubLengthH");
        apply_opt!(hub_fillet_radius_m, "hubFilletRadius");
        apply_opt!(bolt_count, "boltCount");
        apply_opt!(bolt_nominal_dia_m, "boltNominalDia");
        apply_opt!(bolt_hole_dia_m, "boltHoleDia");
        apply_opt!(single_bolt_root_area_m2, "singleBoltRootArea");
        if let Some(rtj) = &ov.rtj_groove {
            spec.rtj_groove = Some(rtj.clone());
            modified.push("rtjGroove".into());
        }
        if let Some(v) = ov.socket_bore_dia_m {
            spec.socket_bore_dia_m = Some(v);
            modified.push("socketBoreDia".into());
        }
        if let Some(v) = ov.socket_depth_m {
            spec.socket_depth_m = Some(v);
            modified.push("socketDepth".into());
        }
        if let Some(v) = ov.socket_axial_gap_m {
            spec.socket_axial_gap_m = Some(v);
            modified.push("socketAxialGap".into());
        }
        if let Some(v) = ov.socket_fillet_leg_m {
            spec.socket_fillet_leg_m = Some(v);
            modified.push("socketFilletLeg".into());
        }
        if let Some(ca) = ov.corrosion_allowance_m {
            if ca > 0.0 {
                spec.bore_diameter_b_m += 2.0 * ca;
                spec.hub_small_g0_m = (spec.hub_small_g0_m - ca).max(1e-4);
                // The hub of a slip-on flange stays dry behind the weld at the pipe end.
                if spec.flange_type != FlangeType::SlipOn {
                    spec.hub_large_g1_m = (spec.hub_large_g1_m - ca).max(spec.hub_small_g0_m);
                }
                modified.push("corrosionAllowance".into());
            }
        }
        if spec.facing == FlangeFacing::FlatFace && ov.raised_face_height_m.is_none() {
            spec.raised_face_height_m = 0.0;
        }
        if !modified.is_empty() {
            spec.provenance = CatalogProvenance::CustomModified {
                base_standard: standard,
                base_nps_label: nps_inch.to_string(),
                base_class: pressure_class,
                modified_fields: modified,
            };
        }
    }

    validate_flange_geometry(&spec)?;
    Ok(spec)
}

/// Computes ASME PCC-1 target assembly bolt preload and lubricated nut-factor torque.
/// Typical SA-193 B7 target bolt stress = 345 MPa (50 ksi), nut factor K = 0.16–0.20.
pub fn compute_pcc1_assembly_preload(
    spec: &FlangeGeometrySpec,
    target_bolt_stress_pa: f64,
    nut_factor_k: f64,
) -> Result<Pcc1AssemblyPreload, FlangeDbError> {
    if !target_bolt_stress_pa.is_finite()
        || target_bolt_stress_pa <= 0.0
        || !nut_factor_k.is_finite()
        || nut_factor_k <= 0.0
    {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "PCC-1 target bolt stress and nut factor K must be finite and positive.".into(),
        });
    }
    let per_bolt_n = spec.single_bolt_root_area_m2 * target_bolt_stress_pa;
    let total_n = per_bolt_n * (spec.bolt_count as f64);
    let torque_nm = nut_factor_k * spec.bolt_nominal_dia_m * per_bolt_n;
    Ok(Pcc1AssemblyPreload {
        target_bolt_stress_pa,
        nut_factor_k,
        per_bolt_preload_n: per_bolt_n,
        total_assembly_bolt_load_n: total_n,
        target_torque_nm: torque_nm,
    })
}

/// ASME B16.5 working pressure (Pa) of a class and material group, linear between temperatures.
/// ASME B16.47 uses the same ratings. For 2000, 3000 and 5000 it is the API 6A working pressure in psi.
pub fn rated_working_pressure_pa(
    pressure_class: u16,
    material_group: &str,
    temperature_c: f64,
) -> Result<f64, String> {
    if ring_joint::is_api_6a_pressure(pressure_class) {
        return ring_joint::api_6a_working_pressure_pa(pressure_class, material_group, temperature_c);
    }
    let col = RATING_CLASSES
        .iter()
        .position(|c| *c == pressure_class)
        .ok_or_else(|| format!("No pressure-temperature ratings for Class {pressure_class}."))?;
    let rows = PT_RATINGS_BAR
        .iter()
        .find(|(g, _)| *g == material_group)
        .map(|(_, rows)| *rows)
        .ok_or_else(|| format!("No pressure-temperature ratings for material group {material_group}."))?;
    // A zero entry means the class is not rated at that temperature.
    let last = rows.iter().rposition(|(_, p)| p[col] > 0.0).unwrap_or(0);
    if !(-29.0..=rows[last].0).contains(&temperature_c) {
        return Err(format!(
            "Design temperature {temperature_c:.1} C is outside the Group {material_group} Class {pressure_class} range [-29, {:.0}] C.",
            rows[last].0
        ));
    }
    let i = rows.partition_point(|(t, _)| *t < temperature_c);
    if i == 0 {
        return Ok(rows[0].1[col] * 1.0e5);
    }
    let ((t0, p0), (t1, p1)) = (rows[i - 1], rows[i]);
    Ok((p0[col] + (temperature_c - t0) / (t1 - t0) * (p1[col] - p0[col])) * 1.0e5)
}

/// Checks the ASME B16.5 pressure-temperature rating for a material group (Table 2-<group>).
/// The rating is for pressure alone, so piping loads count as `external_equivalent_pressure_pa`.
/// Strictly refuses to claim standard compliance if `spec.provenance` is not `StandardCatalog`.
pub fn check_b165_pt_rating(
    spec: &FlangeGeometrySpec,
    material_group: &str,
    design_pressure_pa: f64,
    external_equivalent_pressure_pa: f64,
    design_temperature_c: f64,
) -> B165PtRatingCheck {
    let (pressure_class, citation) = match &spec.provenance {
        CatalogProvenance::StandardCatalog {
            pressure_class,
            citation,
            ..
        } => (*pressure_class, citation.clone()),
        CatalogProvenance::CustomModified { modified_fields, .. } => {
            return B165PtRatingCheck::NotApplicableCustomProvenance {
                reason: format!(
                    "Flange dimensions were modified ({}); standard ASME B16.5/B16.47 P-T class rating cannot be claimed.",
                    modified_fields.join(", ")
                ),
            };
        }
        CatalogProvenance::FullyCustom { drawing_or_spec_ref } => {
            return B165PtRatingCheck::NotApplicableCustomProvenance {
                reason: format!(
                    "Fully custom flange ('{drawing_or_spec_ref}'); must be qualified by ASME VIII-2 Part 4.16 or Part 5 FEA."
                ),
            };
        }
    };

    let rated_pa = match rated_working_pressure_pa(pressure_class, material_group, design_temperature_c) {
        Ok(p) => p,
        Err(reason) => {
            return B165PtRatingCheck::OutOfTemperatureRange { temperature_c: design_temperature_c, reason };
        }
    };
    let util = (design_pressure_pa.max(0.0) + external_equivalent_pressure_pa) / rated_pa;
    let table_cit = if material_group == "API" { citation } else { format!("{citation} / Table 2-{material_group}") };

    if util <= 1.0 {
        B165PtRatingCheck::Compliant {
            citation: table_cit,
            pressure_class,
            temperature_c: design_temperature_c,
            rated_working_pressure_pa: rated_pa,
            external_equivalent_pressure_pa,
            utilization_ratio: util,
        }
    } else {
        B165PtRatingCheck::ExceedsClassRating {
            citation: table_cit,
            pressure_class,
            temperature_c: design_temperature_c,
            rated_working_pressure_pa: rated_pa,
            external_equivalent_pressure_pa,
            utilization_ratio: util,
        }
    }
}

pub fn validate_flange_geometry(spec: &FlangeGeometrySpec) -> Result<(), FlangeDbError> {
    let finite_pos = [
        spec.outside_diameter_a_m,
        spec.bore_diameter_b_m,
        spec.bolt_circle_c_m,
        spec.ring_thickness_t_m,
        spec.hub_small_g0_m,
        spec.hub_large_g1_m,
        spec.bolt_nominal_dia_m,
        spec.bolt_hole_dia_m,
        spec.single_bolt_root_area_m2,
    ];
    if finite_pos.iter().any(|v| !v.is_finite() || *v <= 0.0) {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "All primary flange dimensions and bolt properties must be finite and positive.".into(),
        });
    }
    if spec.outside_diameter_a_m <= spec.bore_diameter_b_m
        || spec.bolt_circle_c_m <= spec.bore_diameter_b_m
        || spec.bolt_circle_c_m >= spec.outside_diameter_a_m
    {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "Must satisfy 0 < B < C < A.".into(),
        });
    }
    if spec.bolt_count < 4 {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "Bolt count must be >= 4.".into(),
        });
    }
    if spec.hub_large_g1_m < spec.hub_small_g0_m && spec.flange_type != FlangeType::SlipOn {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "Hub thicknesses must satisfy 0 < g0 <= g1.".into(),
        });
    }
    let radial_clearance = 0.5 * spec.bolt_circle_c_m - spec.hub_outside_radius_m();
    if radial_clearance <= 0.0 {
        return Err(FlangeDbError::InvalidGeometry {
            reason: format!(
                "Bolt circle interferes with hub base (clearance {:.4} m <= 0).",
                radial_clearance
            ),
        });
    }
    ring_joint::validate(spec)?;
    if let Some(c) = &spec.blind_cover {
        if !(c.thickness_m >= 0.003 && c.thickness_m < spec.outside_diameter_a_m) || !(c.gap_m >= 0.0005 && c.gap_m < 0.05) {
            return Err(FlangeDbError::InvalidGeometry {
                reason: "The blind cover must be at least 3 mm thick and thinner than its diameter, with a gap of 0.5 to 50 mm to the flange.".into(),
            });
        }
    }
    if spec.flange_type == FlangeType::SlipOn {
        let (pipe_od, length) = (spec.bore_diameter_b_m + 2.0 * spec.hub_small_g0_m, spec.raised_face_height_m + spec.ring_thickness_t_m + spec.hub_length_h_m);
        let setback = spec.socket_axial_gap_m.unwrap_or(0.0);
        let bad = |reason: &str| Err(FlangeDbError::InvalidGeometry { reason: reason.into() });
        if !(2.0 * spec.flange_bore_radius_m() > pipe_od + 1e-4) {
            return bad("The bore of a slip-on flange must be larger than the pipe.");
        }
        if !(spec.slip_on_front_weld_leg_m() > 5e-4 && setback < 0.5 * length) {
            return bad("The end of the pipe must be behind the gasket face of the slip-on flange, with room for its weld, and in the front half of the flange.");
        }
        if !(spec.hub_length_h_m > 1e-3 && spec.socket_fillet_leg_m.is_some_and(|leg| leg > 1e-3)) {
            return bad("A slip-on flange needs a hub and a weld behind it.");
        }
    }
    if spec.flange_type == FlangeType::SocketWeld {
        let sb = spec.socket_bore_dia_m.unwrap_or(0.0);
        if sb <= spec.bore_diameter_b_m || sb >= spec.bolt_circle_c_m {
            return Err(FlangeDbError::InvalidGeometry {
                reason: "Socket Weld counterbore diameter must satisfy B < socket_bore < C.".into(),
            });
        }
        if let Some(gap) = spec.socket_axial_gap_m {
            if !gap.is_finite() || gap < 0.0 {
                return Err(FlangeDbError::InvalidGeometry {
                    reason: "Socket Weld axial gap must be finite and non-negative.".into(),
                });
            }
        }
    }
    Ok(())
}

/// One catalog flange as the UI lists it. Lengths in mm; `tf` and `Y` leave out the raised face.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPresetEntry {
    pub standard: FlangeStandard,
    pub flange_type: FlangeType,
    pub nps_inch: String,
    pub pressure_class: u16,
    pub bolt_count: u32,
    pub bolt_size_in: String,
    pub outside_diameter_mm: f64,
    pub flange_thickness_mm: f64,
    pub blind_thickness_mm: f64,
    pub raised_face_od_mm: f64,
    pub raised_face_height_mm: f64,
    pub bolt_circle_mm: f64,
    pub hub_base_mm: f64,
    pub length_through_hub_mm: f64,
    pub pipe_od_mm: f64,
    pub bolt_hole_mm: f64,
    pub gasket_id_mm: f64,
    pub gasket_od_mm: f64,
    /// The ring joint face of this flange; null without one.
    pub ring: Option<CatalogRingJoint>,
    pub source: String,
}

/// Lists every ASME B16.5 / B16.47 Series A flange in the catalog.
pub fn list_catalog_presets() -> Vec<CatalogPresetEntry> {
    CATALOG_PRESETS
        .iter()
        .map(|r| CatalogPresetEntry {
            standard: r.standard,
            flange_type: r.flange_type,
            nps_inch: r.nps.to_string(),
            pressure_class: r.class,
            bolt_count: r.bolt_count,
            bolt_size_in: r.bolt_size_in.to_string(),
            outside_diameter_mm: r.a_mm,
            flange_thickness_mm: r.tf_mm,
            blind_thickness_mm: r.tf_blind_mm,
            raised_face_od_mm: r.rf_od_mm,
            raised_face_height_mm: r.rf_h_mm,
            bolt_circle_mm: r.c_mm,
            hub_base_mm: r.hub_base_x_mm,
            length_through_hub_mm: r.len_thru_hub_y_mm,
            pipe_od_mm: r.pipe_od_mm,
            bolt_hole_mm: r.bolt_hole_mm,
            gasket_id_mm: r.gasket_mm.0,
            gasket_od_mm: r.gasket_mm.1,
            ring: ring_joint(r.standard, r.nps, r.class).filter(|_| r.flange_type == FlangeType::WeldNeck).map(|j| j.entry()),
            source: r.source.label().to_string(),
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtRatingRow {
    pub material_group: String,
    pub pressure_class: u16,
    pub temperature_c: f64,
    pub pressure_bar: f64,
}

/// Every pressure-temperature rating in use. Classes without a rating at a temperature are left out.
pub fn list_pt_ratings() -> Vec<PtRatingRow> {
    PT_RATINGS_BAR
        .iter()
        .flat_map(|(group, rows)| rows.iter().map(move |row| (group, row)))
        .flat_map(|(group, (temperature_c, bar))| {
            RATING_CLASSES.iter().zip(bar).filter(|(_, p)| **p > 0.0).map(move |(class, p)| PtRatingRow {
                material_group: group.to_string(),
                pressure_class: *class,
                temperature_c: *temperature_c,
                pressure_bar: *p,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The finished Class 150/300 weld neck is as thick as in the older editions, whose published
    /// thickness (NPS 4: 0.94 in. and 1.25 in.) and length `Y` include the 0.06 in. raised face.
    #[test]
    fn raised_face_is_counted_once_in_ring_and_hub_lengths() {
        for (class, total_mm, y_mm) in [(150, 23.9, 76.2), (300, 31.8, 85.9), (600, 38.1 + 6.4, 101.6 + 6.4)] {
            let spec = resolve_catalog_flange(
                FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "4", class, PipeSchedule::Sch40Std, None,
            )
            .unwrap();
            // The metric tables round the raised face to 2 mm and 7 mm and `Y` to 1 mm.
            let face_to_back = (spec.raised_face_height_m + spec.ring_thickness_t_m) * 1e3;
            assert!((face_to_back - total_mm).abs() < 0.7, "class {class} ring {face_to_back}");
            let overall = face_to_back + spec.hub_length_h_m * 1e3;
            assert!((overall - y_mm).abs() < 1.2, "class {class}: {overall} vs {y_mm}");
        }
    }

    #[test]
    fn every_catalog_flange_resolves_with_its_gasket_on_the_raised_face() {
        for r in CATALOG_PRESETS.iter().filter(|r| r.standard != FlangeStandard::Api6aType6b) {
            for schedule in [PipeSchedule::Sch40Std, PipeSchedule::Sch80Xs, PipeSchedule::Sch160] {
                let spec: FlangeGeometrySpec = match resolve_catalog_flange(r.standard, r.flange_type, r.nps, r.class, schedule, None) {
                    Ok(spec) => spec,
                    Err(FlangeDbError::ScheduleNotFound { .. }) if schedule == PipeSchedule::Sch160 => continue,
                    Err(e) => panic!("NPS {} Class {}: {e}", r.nps, r.class),
                };
                assert!((spec.bore_diameter_b_m + 2.0 * spec.hub_small_g0_m - spec.pipe_od_m).abs() < 1e-9);
                // The metric table rounds `Y` to 1 mm, which counts most in the shortest hubs.
                assert!(spec.hub_length_h_m > 0.0027, "NPS {} Class {}", r.nps, r.class);
                assert!(r.gasket_mm.0 * 1e-3 >= 2.0 * spec.flange_bore_radius_m() - 1e-9 && r.gasket_mm.0 * 1e-3 > spec.bore_diameter_b_m && r.gasket_mm.1 <= r.rf_od_mm,
                    "NPS {} Class {} gasket", r.nps, r.class);
            }
            assert!(rated_working_pressure_pa(r.class, "1.1", 200.0).is_ok());
        }
        assert_eq!(CATALOG_PRESETS.len(), 345 + 24);
    }

    /// The Pipedata-Pro 14 drawings of an NPS 10 Class 150 slip-on and an NPS 2 Class 150 socket weld flange.
    #[test]
    fn slip_on_and_socket_weld_match_the_reference_drawings() {
        let get = |t, nps| resolve_catalog_flange(FlangeStandard::AsmeB165Ed2020, t, nps, 150, PipeSchedule::Sch40Std, None).unwrap();
        let near = |have_m: f64, want_mm: f64| assert!((have_m * 1e3 - want_mm).abs() < 0.05, "{} for {want_mm}", have_m * 1e3);
        let so = get(FlangeType::SlipOn, "10");
        let drawn = [405.0, 362.0, 323.8, 2.0, 28.6, 276.2, 305.0, 48.0];
        let have = |g: &FlangeGeometrySpec| [
            g.outside_diameter_a_m, g.bolt_circle_c_m, g.raised_face_od_m, g.raised_face_height_m, g.ring_thickness_t_m,
            g.socket_bore_dia_m.unwrap(), 2.0 * g.hub_outside_radius_m(), g.ring_thickness_t_m + g.hub_length_h_m,
        ];
        have(&so).into_iter().zip(drawn).for_each(|(h, w)| near(h, w));
        assert_eq!((so.bolt_count, (so.bolt_nominal_dia_m * 1e4).round()), (12, 222.0));
        near(so.bolt_hole_dia_m, 25.4);
        let sw = get(FlangeType::SocketWeld, "2");
        have(&sw).into_iter().zip([150.0, 120.7, 92.1, 2.0, 17.5, 61.9, 78.0, 24.0]).for_each(|(h, w)| near(h, w));
        near(sw.socket_depth_m.unwrap(), 17.0);
        assert_eq!(sw.bolt_count, 4);
    }

    #[test]
    fn slip_on_corrosion_thins_the_pipe_and_leaves_the_hub() {
        let get = |ov| resolve_catalog_flange(FlangeStandard::AsmeB165Ed2020, FlangeType::SlipOn, "10", 150, PipeSchedule::Sch40Std, ov).unwrap();
        let (new, worn) = (get(None), get(Some(&FlangeCustomOverrides { corrosion_allowance_m: Some(0.003), ..Default::default() })));
        assert_eq!(new.hub_large_g1_m, worn.hub_large_g1_m);
        assert!((new.hub_small_g0_m - worn.hub_small_g0_m - 0.003).abs() < 1e-12);
        let mut bad = new.clone();
        bad.socket_axial_gap_m = Some(0.0);
        assert!(validate_flange_geometry(&bad).is_err());
    }

    #[test]
    fn ratings_depend_on_material_group_and_stop_at_the_last_temperature() {
        let bar = |class, group, t| rated_working_pressure_pa(class, group, t).unwrap() / 1e5;
        assert!((bar(300, "1.1", 200.0) - 43.8).abs() < 1e-9);
        assert!((bar(300, "2.3", 200.0) - 29.2).abs() < 1e-9);
        assert!((bar(300, "1.1", 225.0) - 0.5 * (43.8 + 41.9)).abs() < 1e-9);
        assert!((bar(300, "1.1", -29.0) - 51.1).abs() < 1e-9);
        assert!(rated_working_pressure_pa(300, "1.1", 600.0).is_err());
        assert!(rated_working_pressure_pa(300, "9.9", 100.0).is_err());
    }
}
