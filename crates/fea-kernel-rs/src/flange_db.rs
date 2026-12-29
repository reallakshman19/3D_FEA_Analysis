use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Standard ASME B31.3 Para. 328.5.2 mandatory axial withdrawal gap for Socket Weld fit-up (1/16 in).
pub const SOCKET_WELD_MANDATORY_GAP_M: f64 = 0.0016;

/// Minimum ASME B31.3 / VIII-2 socket weld fillet leg floor (1/8 in = 3.2 mm).
pub const SOCKET_WELD_MIN_FILLET_FLOOR_M: f64 = 0.0032;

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

/// Ring-Type Joint (RTJ) groove geometry per ASME B16.5 Table 5 / ASME B16.20.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RtjGrooveSpec {
    pub ring_number: String,
    /// Pitch diameter P (m).
    pub pitch_diameter_p_m: f64,
    /// Groove width F (m).
    pub groove_width_f_m: f64,
    /// Groove depth E (m).
    pub groove_depth_e_m: f64,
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
    /// Socket Weld counterbore diameter B_sw (m) (None for WN).
    pub socket_bore_dia_m: Option<f64>,
    /// Socket Weld counterbore depth D_sw (m) (None for WN).
    pub socket_depth_m: Option<f64>,
    /// Socket Weld axial root withdrawal gap (m) (1.6 mm per ASME B31.3 Para. 328.5.2).
    pub socket_axial_gap_m: Option<f64>,
    /// Socket Weld external fillet leg size (m) (must be >= max(1.09*t_pipe, 3.2 mm)).
    pub socket_fillet_leg_m: Option<f64>,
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
        utilization_ratio: f64,
    },
    ExceedsClassRating {
        citation: String,
        pressure_class: u16,
        temperature_c: f64,
        rated_working_pressure_pa: f64,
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
    /// Tabulated minimum flange thickness `tf`. For Class 150/300 the standards include the
    /// raised face in `tf` and in the length through hub; for Class 400+ they exclude it from both.
    tf_mm: f64,
    rf_od_mm: f64,
    rf_h_mm: f64,
    c_mm: f64,
    hub_base_x_mm: f64,
    len_thru_hub_y_mm: f64,
    pipe_od_mm: f64,
    bolt_count: u32,
    bolt_size_in: &'static str,
    bolt_hole_mm: f64,
    sw_socket: Option<(f64, f64)>,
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
        "3" => (76.20, 4083.86),
        "3-1/4" => (82.55, 4838.70),
        "3-1/2" => (88.90, 5658.05),
        _ => return None,
    };
    Some((dia_mm * MM, root_mm2 * MM2))
}

/// ASME B36.10M pipe wall thickness (m) for matching Weld Neck and Socket Weld bores.
pub fn lookup_pipe_wall_m(nps: &str, schedule: PipeSchedule) -> Result<f64, FlangeDbError> {
    let wall_mm = match (nps, schedule) {
        ("1/2", PipeSchedule::Sch40Std) => 2.77,
        ("1/2", PipeSchedule::Sch80Xs) => 3.73,
        ("1/2", PipeSchedule::Sch160) => 4.78,
        ("3/4", PipeSchedule::Sch40Std) => 2.87,
        ("3/4", PipeSchedule::Sch80Xs) => 3.91,
        ("3/4", PipeSchedule::Sch160) => 5.56,
        ("1", PipeSchedule::Sch40Std) => 3.38,
        ("1", PipeSchedule::Sch80Xs) => 4.55,
        ("1", PipeSchedule::Sch160) => 6.35,
        ("1-1/2", PipeSchedule::Sch40Std) => 3.68,
        ("1-1/2", PipeSchedule::Sch80Xs) => 5.08,
        ("1-1/2", PipeSchedule::Sch160) => 7.14,
        ("2", PipeSchedule::Sch40Std) => 3.91,
        ("2", PipeSchedule::Sch80Xs) => 5.54,
        ("2", PipeSchedule::Sch160) => 8.74,
        ("3", PipeSchedule::Sch40Std) => 5.49,
        ("3", PipeSchedule::Sch80Xs) => 7.62,
        ("3", PipeSchedule::Sch160) => 11.13,
        ("4", PipeSchedule::Sch40Std) => 6.02,
        ("4", PipeSchedule::Sch80Xs) => 8.56,
        ("4", PipeSchedule::Sch160) => 13.49,
        ("6", PipeSchedule::Sch40Std) => 7.11,
        ("6", PipeSchedule::Sch80Xs) => 10.97,
        ("6", PipeSchedule::Sch160) => 18.26,
        ("8", PipeSchedule::Sch40Std) => 8.18,
        ("8", PipeSchedule::Sch80Xs) => 12.70,
        ("8", PipeSchedule::Sch160) => 23.01,
        ("10", PipeSchedule::Sch40Std) => 9.27,
        ("10", PipeSchedule::Sch80Xs) => 15.09,
        ("10", PipeSchedule::Sch160) => 28.58,
        ("12", PipeSchedule::Sch40Std) => 9.53,
        ("12", PipeSchedule::Sch80Xs) => 17.48,
        ("12", PipeSchedule::Sch160) => 33.32,
        ("16", PipeSchedule::Sch40Std) => 9.53,
        ("16", PipeSchedule::Sch80Xs) => 12.70,
        ("16", PipeSchedule::Sch160) => 40.49,
        ("18", PipeSchedule::Sch40Std) => 9.53,
        ("18", PipeSchedule::Sch80Xs) => 12.70,
        ("18", PipeSchedule::Sch160) => 45.24,
        ("20", PipeSchedule::Sch40Std) => 9.53,
        ("20", PipeSchedule::Sch80Xs) => 12.70,
        ("20", PipeSchedule::Sch160) => 50.01,
        ("24", PipeSchedule::Sch40Std) => 9.53,
        ("24", PipeSchedule::Sch80Xs) => 12.70,
        ("24", PipeSchedule::Sch160) => 59.54,
        ("26", PipeSchedule::Sch40Std) => 9.53,
        ("26", PipeSchedule::Sch80Xs) => 12.70,
        ("30", PipeSchedule::Sch40Std) => 9.53,
        ("30", PipeSchedule::Sch80Xs) => 12.70,
        ("36", PipeSchedule::Sch40Std) => 9.53,
        ("36", PipeSchedule::Sch80Xs) => 12.70,
        ("48", PipeSchedule::Sch40Std) => 9.53,
        ("48", PipeSchedule::Sch80Xs) => 12.70,
        ("60", PipeSchedule::Sch40Std) => 9.53,
        ("60", PipeSchedule::Sch80Xs) => 12.70,
        _ => {
            return Err(FlangeDbError::ScheduleNotFound {
                nps_inch: nps.to_string(),
                schedule,
            })
        }
    };
    Ok(wall_mm * 1e-3)
}

/// Curated ASME B16.5-2020 (WN Cl 150–2500 & SW Cl 150–1500) and B16.47-2020 Series A (Cl 150–900).
const CATALOG_PRESETS: &[CatalogRowMm] = &[
    // --- ASME B16.5-2020 WELD NECK (Class 150) ---
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "2", class: 150, a_mm: 152.4, tf_mm: 17.5, rf_od_mm: 91.9, rf_h_mm: 1.6, c_mm: 120.7, hub_base_x_mm: 77.7, len_thru_hub_y_mm: 63.5, pipe_od_mm: 60.3, bolt_count: 4, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "4", class: 150, a_mm: 228.6, tf_mm: 22.3, rf_od_mm: 157.2, rf_h_mm: 1.6, c_mm: 190.5, hub_base_x_mm: 134.9, len_thru_hub_y_mm: 76.2, pipe_od_mm: 114.3, bolt_count: 8, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "6", class: 150, a_mm: 279.4, tf_mm: 23.8, rf_od_mm: 215.9, rf_h_mm: 1.6, c_mm: 241.3, hub_base_x_mm: 192.0, len_thru_hub_y_mm: 88.9, pipe_od_mm: 168.3, bolt_count: 8, bolt_size_in: "3/4", bolt_hole_mm: 22.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "8", class: 150, a_mm: 342.9, tf_mm: 26.8, rf_od_mm: 269.7, rf_h_mm: 1.6, c_mm: 298.5, hub_base_x_mm: 246.1, len_thru_hub_y_mm: 101.6, pipe_od_mm: 219.1, bolt_count: 8, bolt_size_in: "3/4", bolt_hole_mm: 22.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "12", class: 150, a_mm: 482.6, tf_mm: 30.2, rf_od_mm: 381.0, rf_h_mm: 1.6, c_mm: 431.8, hub_base_x_mm: 365.3, len_thru_hub_y_mm: 114.3, pipe_od_mm: 323.9, bolt_count: 12, bolt_size_in: "7/8", bolt_hole_mm: 25.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "16", class: 150, a_mm: 596.9, tf_mm: 35.0, rf_od_mm: 469.9, rf_h_mm: 1.6, c_mm: 539.8, hub_base_x_mm: 457.2, len_thru_hub_y_mm: 127.0, pipe_od_mm: 406.4, bolt_count: 16, bolt_size_in: "1", bolt_hole_mm: 28.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "18", class: 150, a_mm: 635.0, tf_mm: 38.1, rf_od_mm: 533.4, rf_h_mm: 1.6, c_mm: 577.9, hub_base_x_mm: 505.0, len_thru_hub_y_mm: 139.7, pipe_od_mm: 457.2, bolt_count: 16, bolt_size_in: "1-1/8", bolt_hole_mm: 31.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "24", class: 150, a_mm: 812.8, tf_mm: 46.0, rf_od_mm: 692.2, rf_h_mm: 1.6, c_mm: 749.3, hub_base_x_mm: 663.4, len_thru_hub_y_mm: 152.4, pipe_od_mm: 609.6, bolt_count: 20, bolt_size_in: "1-1/4", bolt_hole_mm: 35.1, sw_socket: None },

    // --- ASME B16.5-2020 WELD NECK (Class 300) ---
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "4", class: 300, a_mm: 254.0, tf_mm: 30.2, rf_od_mm: 157.2, rf_h_mm: 1.6, c_mm: 200.2, hub_base_x_mm: 146.1, len_thru_hub_y_mm: 85.9, pipe_od_mm: 114.3, bolt_count: 8, bolt_size_in: "3/4", bolt_hole_mm: 22.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "6", class: 300, a_mm: 317.5, tf_mm: 35.0, rf_od_mm: 215.9, rf_h_mm: 1.6, c_mm: 269.7, hub_base_x_mm: 206.2, len_thru_hub_y_mm: 98.6, pipe_od_mm: 168.3, bolt_count: 12, bolt_size_in: "3/4", bolt_hole_mm: 22.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "8", class: 300, a_mm: 381.0, tf_mm: 39.7, rf_od_mm: 269.7, rf_h_mm: 1.6, c_mm: 330.2, hub_base_x_mm: 260.4, len_thru_hub_y_mm: 111.3, pipe_od_mm: 219.1, bolt_count: 12, bolt_size_in: "7/8", bolt_hole_mm: 25.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "12", class: 300, a_mm: 520.7, tf_mm: 49.2, rf_od_mm: 381.0, rf_h_mm: 1.6, c_mm: 450.85, hub_base_x_mm: 374.65, len_thru_hub_y_mm: 130.2, pipe_od_mm: 323.85, bolt_count: 16, bolt_size_in: "1-1/8", bolt_hole_mm: 31.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "18", class: 300, a_mm: 711.2, tf_mm: 58.9, rf_od_mm: 533.4, rf_h_mm: 1.6, c_mm: 628.65, hub_base_x_mm: 533.4, len_thru_hub_y_mm: 158.8, pipe_od_mm: 457.2, bolt_count: 24, bolt_size_in: "1-1/4", bolt_hole_mm: 35.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "24", class: 300, a_mm: 914.4, tf_mm: 68.3, rf_od_mm: 692.2, rf_h_mm: 1.6, c_mm: 812.8, hub_base_x_mm: 701.5, len_thru_hub_y_mm: 168.1, pipe_od_mm: 609.6, bolt_count: 24, bolt_size_in: "1-1/2", bolt_hole_mm: 41.1, sw_socket: None },

    // --- ASME B16.5-2020 WELD NECK (Class 600 / 900 / 1500 / 2500) ---
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "4", class: 600, a_mm: 273.1, tf_mm: 38.1, rf_od_mm: 157.2, rf_h_mm: 6.4, c_mm: 215.9, hub_base_x_mm: 152.4, len_thru_hub_y_mm: 101.6, pipe_od_mm: 114.3, bolt_count: 8, bolt_size_in: "7/8", bolt_hole_mm: 25.4, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "8", class: 600, a_mm: 419.1, tf_mm: 55.6, rf_od_mm: 269.7, rf_h_mm: 6.4, c_mm: 349.3, hub_base_x_mm: 273.1, len_thru_hub_y_mm: 133.4, pipe_od_mm: 219.1, bolt_count: 12, bolt_size_in: "1-1/8", bolt_hole_mm: 31.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "12", class: 600, a_mm: 558.8, tf_mm: 66.7, rf_od_mm: 381.0, rf_h_mm: 6.4, c_mm: 489.0, hub_base_x_mm: 400.1, len_thru_hub_y_mm: 155.6, pipe_od_mm: 323.9, bolt_count: 20, bolt_size_in: "1-1/4", bolt_hole_mm: 35.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "6", class: 900, a_mm: 381.0, tf_mm: 55.6, rf_od_mm: 215.9, rf_h_mm: 6.4, c_mm: 317.5, hub_base_x_mm: 235.0, len_thru_hub_y_mm: 139.7, pipe_od_mm: 168.3, bolt_count: 12, bolt_size_in: "1-1/8", bolt_hole_mm: 31.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "8", class: 900, a_mm: 469.9, tf_mm: 63.5, rf_od_mm: 269.7, rf_h_mm: 6.4, c_mm: 393.7, hub_base_x_mm: 298.5, len_thru_hub_y_mm: 162.1, pipe_od_mm: 219.1, bolt_count: 12, bolt_size_in: "1-3/8", bolt_hole_mm: 38.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "6", class: 1500, a_mm: 393.7, tf_mm: 82.6, rf_od_mm: 215.9, rf_h_mm: 6.4, c_mm: 317.5, hub_base_x_mm: 228.6, len_thru_hub_y_mm: 171.5, pipe_od_mm: 168.3, bolt_count: 12, bolt_size_in: "1-3/8", bolt_hole_mm: 38.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::WeldNeck, nps: "4", class: 2500, a_mm: 355.6, tf_mm: 76.2, rf_od_mm: 157.2, rf_h_mm: 6.4, c_mm: 273.1, hub_base_x_mm: 165.1, len_thru_hub_y_mm: 190.5, pipe_od_mm: 114.3, bolt_count: 8, bolt_size_in: "1-1/2", bolt_hole_mm: 41.1, sw_socket: None },

    // --- ASME B16.5-2020 SOCKET WELD (NPS 1/2 to 3, Cl 150–1500) ---
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "1/2", class: 150, a_mm: 88.9, tf_mm: 9.6, rf_od_mm: 35.1, rf_h_mm: 1.6, c_mm: 60.5, hub_base_x_mm: 30.2, len_thru_hub_y_mm: 15.7, pipe_od_mm: 21.3, bolt_count: 4, bolt_size_in: "1/2", bolt_hole_mm: 15.7, sw_socket: Some((22.2, 10.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "1", class: 150, a_mm: 108.0, tf_mm: 12.6, rf_od_mm: 50.8, rf_h_mm: 1.6, c_mm: 79.2, hub_base_x_mm: 49.3, len_thru_hub_y_mm: 17.5, pipe_od_mm: 33.4, bolt_count: 4, bolt_size_in: "1/2", bolt_hole_mm: 15.7, sw_socket: Some((34.5, 13.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "2", class: 150, a_mm: 152.4, tf_mm: 17.5, rf_od_mm: 91.9, rf_h_mm: 1.6, c_mm: 120.7, hub_base_x_mm: 77.7, len_thru_hub_y_mm: 25.4, pipe_od_mm: 60.3, bolt_count: 4, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: Some((61.9, 17.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "3", class: 150, a_mm: 190.5, tf_mm: 22.3, rf_od_mm: 127.0, rf_h_mm: 1.6, c_mm: 152.4, hub_base_x_mm: 108.0, len_thru_hub_y_mm: 30.2, pipe_od_mm: 88.9, bolt_count: 4, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: Some((90.7, 21.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "1", class: 300, a_mm: 123.9, tf_mm: 15.9, rf_od_mm: 50.8, rf_h_mm: 1.6, c_mm: 88.9, hub_base_x_mm: 53.8, len_thru_hub_y_mm: 26.9, pipe_od_mm: 33.4, bolt_count: 4, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: Some((34.5, 13.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "2", class: 300, a_mm: 165.1, tf_mm: 20.7, rf_od_mm: 91.9, rf_h_mm: 1.6, c_mm: 127.0, hub_base_x_mm: 84.1, len_thru_hub_y_mm: 33.3, pipe_od_mm: 60.3, bolt_count: 8, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: Some((61.9, 17.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "2", class: 600, a_mm: 165.1, tf_mm: 25.4, rf_od_mm: 91.9, rf_h_mm: 6.4, c_mm: 127.0, hub_base_x_mm: 84.1, len_thru_hub_y_mm: 36.6, pipe_od_mm: 60.3, bolt_count: 8, bolt_size_in: "5/8", bolt_hole_mm: 19.1, sw_socket: Some((61.9, 17.0)) },
    CatalogRowMm { standard: FlangeStandard::AsmeB165Ed2020, flange_type: FlangeType::SocketWeld, nps: "2", class: 1500, a_mm: 215.9, tf_mm: 38.1, rf_od_mm: 91.9, rf_h_mm: 6.4, c_mm: 165.1, hub_base_x_mm: 104.6, len_thru_hub_y_mm: 57.2, pipe_od_mm: 60.3, bolt_count: 8, bolt_size_in: "7/8", bolt_hole_mm: 25.4, sw_socket: Some((61.9, 17.0)) },

    // --- ASME B16.47-2020 SERIES A WELD NECK (NPS 26–60, Cl 150–900) ---
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "26", class: 150, a_mm: 870.0, tf_mm: 66.7, rf_od_mm: 749.3, rf_h_mm: 1.6, c_mm: 806.5, hub_base_x_mm: 676.3, len_thru_hub_y_mm: 120.7, pipe_od_mm: 660.4, bolt_count: 24, bolt_size_in: "1-1/4", bolt_hole_mm: 35.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "30", class: 150, a_mm: 984.3, tf_mm: 73.0, rf_od_mm: 857.3, rf_h_mm: 1.6, c_mm: 914.4, hub_base_x_mm: 781.1, len_thru_hub_y_mm: 136.5, pipe_od_mm: 762.0, bolt_count: 28, bolt_size_in: "1-1/4", bolt_hole_mm: 35.1, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "36", class: 300, a_mm: 1270.0, tf_mm: 103.2, rf_od_mm: 1022.4, rf_h_mm: 1.6, c_mm: 1168.4, hub_base_x_mm: 965.2, len_thru_hub_y_mm: 200.0, pipe_od_mm: 914.4, bolt_count: 32, bolt_size_in: "2", bolt_hole_mm: 53.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "48", class: 300, a_mm: 1651.0, tf_mm: 131.8, rf_od_mm: 1355.9, rf_h_mm: 1.6, c_mm: 1543.1, hub_base_x_mm: 1282.7, len_thru_hub_y_mm: 223.8, pipe_od_mm: 1219.2, bolt_count: 32, bolt_size_in: "2", bolt_hole_mm: 53.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "36", class: 600, a_mm: 1314.5, tf_mm: 123.8, rf_od_mm: 1022.4, rf_h_mm: 6.4, c_mm: 1193.8, hub_base_x_mm: 1031.7, len_thru_hub_y_mm: 244.5, pipe_od_mm: 914.4, bolt_count: 28, bolt_size_in: "2-1/2", bolt_hole_mm: 66.8, sw_socket: None },
    CatalogRowMm { standard: FlangeStandard::AsmeB1647SeriesAEd2020, flange_type: FlangeType::WeldNeck, nps: "36", class: 900, a_mm: 1460.5, tf_mm: 171.5, rf_od_mm: 1022.4, rf_h_mm: 6.4, c_mm: 1295.4, hub_base_x_mm: 1073.2, len_thru_hub_y_mm: 298.5, pipe_od_mm: 914.4, bolt_count: 20, bolt_size_in: "3-1/2", bolt_hole_mm: 91.9, sw_socket: None },
];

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

    let pipe_wall_m = lookup_pipe_wall_m(nps_inch, pipe_schedule)?;
    let (bolt_dia_m, bolt_root_m2) =
        lookup_asme_bolt_spec_si(row.bolt_size_in).ok_or_else(|| FlangeDbError::InvalidGeometry {
            reason: format!("Unknown bolt size '{}'", row.bolt_size_in),
        })?;

    const MM: f64 = 1e-3;
    let pipe_od_m = row.pipe_od_mm * MM;
    let bore_b_m = pipe_od_m - 2.0 * pipe_wall_m;
    let a_m = row.a_mm * MM;
    let tf_m = row.tf_mm * MM;
    // `ring_thickness_t_m` excludes the raised face, so take it off where the table includes it.
    let rf_in_tf_m = if pressure_class <= 300 { row.rf_h_mm * MM } else { 0.0 };
    let t_m = tf_m - rf_in_tf_m;
    let hub_base_x_m = row.hub_base_x_mm * MM;
    let len_y_m = row.len_thru_hub_y_mm * MM;

    let (g0_m, g1_m, h_m, sw_bore, sw_depth, sw_gap, sw_leg) = match flange_type {
        FlangeType::SocketWeld => {
            let (sb_mm, sd_mm) = row.sw_socket.unwrap_or((row.pipe_od_mm + 1.0, 13.0));
            let sb_m = sb_mm * MM;
            let g1 = (0.5 * (hub_base_x_m - sb_m)).max(pipe_wall_m);
            let h = (len_y_m - tf_m).max(0.003);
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
        _ => {
            let g1 = (0.5 * (hub_base_x_m - bore_b_m)).max(pipe_wall_m);
            let h = (len_y_m - tf_m).max(0.005);
            (pipe_wall_m, g1, h, None, None, None, None)
        }
    };

    let citation = match standard {
        FlangeStandard::AsmeB165Ed2020 => format!("ASME B16.5-2020 Class {pressure_class}"),
        FlangeStandard::AsmeB1647SeriesAEd2020 => {
            format!("ASME B16.47-2020 Series A Class {pressure_class}")
        }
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
    };

    if let Some(ov) = overrides {
        let mut modified = Vec::new();
        macro_rules! apply_opt {
            ($field:ident, $name:literal) => {
                if let Some(val) = ov.$field {
                    spec.$field = val;
                    modified.push($name.to_string());
                }
            };
        }
        apply_opt!(facing, "facing");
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
                spec.hub_large_g1_m = (spec.hub_large_g1_m - ca).max(spec.hub_small_g0_m);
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

/// Checks ASME B16.5-2020 Table 2-1.1 (Group 1.1: SA-105 / SA-216 WCB) working pressure rating.
/// Strictly refuses to claim standard compliance if `spec.provenance` is not `StandardCatalog`.
pub fn check_b165_group11_pt_rating(
    spec: &FlangeGeometrySpec,
    design_pressure_pa: f64,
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

    // ASME B16.5-2020 Table 2-1.1 Group 1.1 working pressures in bar (converted to Pa)
    const TEMPS_C: [f64; 10] = [-29.0, 38.0, 50.0, 100.0, 150.0, 200.0, 250.0, 300.0, 350.0, 400.0];
    let ratings_bar: &[f64; 10] = match pressure_class {
        150 => &[19.6, 19.6, 19.2, 17.7, 15.8, 13.8, 12.1, 10.2, 8.4, 6.5],
        300 => &[51.1, 51.1, 50.1, 46.6, 45.1, 43.8, 41.9, 39.8, 37.6, 34.7],
        600 => &[102.1, 102.1, 100.2, 93.2, 90.2, 87.6, 83.9, 79.6, 75.1, 69.4],
        900 => &[153.2, 153.2, 150.4, 139.8, 135.2, 131.4, 125.8, 119.5, 112.7, 104.2],
        1500 => &[255.3, 255.3, 250.6, 233.0, 225.4, 219.0, 209.7, 199.1, 187.8, 173.6],
        2500 => &[425.5, 425.5, 417.7, 388.3, 375.6, 365.0, 349.5, 331.8, 313.0, 289.3],
        _ => {
            return B165PtRatingCheck::OutOfTemperatureRange {
                temperature_c: design_temperature_c,
                reason: format!("Unsupported ASME pressure class {pressure_class} for Group 1.1 P-T table."),
            };
        }
    };

    if !design_temperature_c.is_finite()
        || design_temperature_c < TEMPS_C[0]
        || design_temperature_c > TEMPS_C[TEMPS_C.len() - 1]
    {
        return B165PtRatingCheck::OutOfTemperatureRange {
            temperature_c: design_temperature_c,
            reason: format!(
                "Design temperature {:.1} C is outside Group 1.1 table range [{:.1}, {:.1}] C.",
                design_temperature_c,
                TEMPS_C[0],
                TEMPS_C[TEMPS_C.len() - 1]
            ),
        };
    }

    let mut rated_bar = ratings_bar[0];
    for i in 0..(TEMPS_C.len() - 1) {
        if design_temperature_c >= TEMPS_C[i] && design_temperature_c <= TEMPS_C[i + 1] {
            let frac = (design_temperature_c - TEMPS_C[i]) / (TEMPS_C[i + 1] - TEMPS_C[i]);
            rated_bar = ratings_bar[i] + frac * (ratings_bar[i + 1] - ratings_bar[i]);
            break;
        }
    }
    let rated_pa = rated_bar * 1.0e5;
    let util = design_pressure_pa.max(0.0) / rated_pa;
    let table_cit = format!("{citation} / Table 2-1.1 (Group 1.1)");

    if design_pressure_pa <= rated_pa {
        B165PtRatingCheck::Compliant {
            citation: table_cit,
            pressure_class,
            temperature_c: design_temperature_c,
            rated_working_pressure_pa: rated_pa,
            utilization_ratio: util,
        }
    } else {
        B165PtRatingCheck::ExceedsClassRating {
            citation: table_cit,
            pressure_class,
            temperature_c: design_temperature_c,
            rated_working_pressure_pa: rated_pa,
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
    if spec.hub_large_g1_m < spec.hub_small_g0_m {
        return Err(FlangeDbError::InvalidGeometry {
            reason: "Hub thicknesses must satisfy 0 < g0 <= g1.".into(),
        });
    }
    let radial_clearance =
        0.5 * (spec.bolt_circle_c_m - spec.bore_diameter_b_m) - spec.hub_large_g1_m;
    if radial_clearance <= 0.0 {
        return Err(FlangeDbError::InvalidGeometry {
            reason: format!(
                "Bolt circle interferes with hub base (R = (C - B)/2 - g1 = {:.4} m <= 0).",
                radial_clearance
            ),
        });
    }
    if spec.facing == FlangeFacing::RingTypeJoint {
        match &spec.rtj_groove {
            None => {
                return Err(FlangeDbError::InvalidGeometry {
                    reason: "RingTypeJoint facing requires an explicit rtj_groove specification (P, F, E).".into(),
                });
            }
            Some(rtj) => {
                if rtj.pitch_diameter_p_m <= spec.bore_diameter_b_m
                    || rtj.pitch_diameter_p_m >= spec.bolt_circle_c_m
                    || rtj.groove_width_f_m <= 0.0
                    || rtj.groove_depth_e_m <= 0.0
                    || rtj.groove_depth_e_m >= spec.ring_thickness_t_m
                {
                    return Err(FlangeDbError::InvalidGeometry {
                        reason: "Invalid RTJ groove geometry: must satisfy B < P < C and 0 < E < t.".into(),
                    });
                }
            }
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

/// Summary descriptor for UI/WASM catalog discovery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPresetEntry {
    pub standard: FlangeStandard,
    pub flange_type: FlangeType,
    pub nps_inch: String,
    pub pressure_class: u16,
    pub bolt_count: u32,
    pub bolt_size_in: String,
}

/// Lists all curated ASME B16.5 / B16.47 Series A flange catalog presets.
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
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ASME B16.5: `tf` and the length through hub include the raised face for Class 150/300 and
    /// exclude it for Class 400 and above. Front face to weld end is then `Y` or `Y + rf`.
    #[test]
    fn raised_face_is_counted_once_in_ring_and_hub_lengths() {
        for (class, rf_included) in [(150, true), (300, true), (600, false)] {
            let row = CATALOG_PRESETS
                .iter()
                .find(|r| r.nps == "4" && r.class == class
                    && r.standard == FlangeStandard::AsmeB165Ed2020
                    && r.flange_type == FlangeType::WeldNeck)
                .unwrap();
            let spec = resolve_catalog_flange(
                FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, "4", class, PipeSchedule::Sch40Std, None,
            )
            .unwrap();
            let rf = spec.raised_face_height_m;
            let ring = if rf_included { row.tf_mm * 1e-3 - rf } else { row.tf_mm * 1e-3 };
            assert!((spec.ring_thickness_t_m - ring).abs() < 1e-9, "class {class} ring");
            let overall = rf + spec.ring_thickness_t_m + spec.hub_length_h_m;
            let expected = row.len_thru_hub_y_mm * 1e-3 + if rf_included { 0.0 } else { rf };
            assert!((overall - expected).abs() < 1e-9, "class {class}: {overall} vs {expected}");
        }
    }
}
