use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::code_checks::{AsmeViii2Edition, CitedAllowableRecord};
use crate::flange_db::{
    check_b165_pt_rating, compute_pcc1_assembly_preload, validate_flange_geometry,
    B165PtRatingCheck, FlangeFacing, FlangeGeometrySpec, FlangeType, Pcc1AssemblyPreload,
    SOCKET_WELD_MIN_FILLET_FLOOR_M,
};

const FORBIDDEN_CITATIONS: [&str; 6] = [
    "default",
    "fallback",
    "ambient",
    "yield-derived",
    "estimated",
    "placeholder",
];

// ASME VIII-2 Para. 4.16.3 Optional-Type Flange limits for simplified Loose evaluation
const OPTIONAL_LOOSE_MAX_G0_M: f64 = 0.016; // 5/8 in (16 mm)
const OPTIONAL_LOOSE_MAX_B_OVER_G0: f64 = 300.0;
const OPTIONAL_LOOSE_MAX_PRESSURE_PA: f64 = 2.07e6; // 300 psi (~2.07 MPa)
const OPTIONAL_LOOSE_MAX_TEMP_C: f64 = 370.0; // 700 F (~370 C)

// ---------- Classification, Typed Quantities & Input Contracts ----------

/// ASME VIII-2 Part 4, Para. 4.16.3 Flange Classification.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeDesignClass {
    /// Integral flange (Weld Neck or forged integral vessel flange).
    Integral,
    /// Loose flange with hub (non-integral attachment, conservative default for SW / Slip-On).
    LooseWithHub,
    /// Loose ring flange without hub (e.g., lap-joint backing ring).
    LooseWithoutHub,
    /// Optional flange evaluated as Integral (requires qualified Table 4.2.10 attachment welds).
    OptionalAsIntegral,
    /// Optional flange evaluated as simplified Loose (allowed ONLY within Para. 4.16.3 limits).
    OptionalAsLoose,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum GasketFacingColumn {
    /// Table 4.16.3 Column II (standard flat/RF spiral-wound or sheet gasket: b0 = N/2).
    ColumnIIFlatOrRf,
    /// Ring-joint metal gasket (b0 = w/8).
    RingJointOctagonalOrOval,
    /// User-specified explicit basic seating width b0 (m).
    CustomB0,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ExternalMomentMethod {
    /// ASME VIII-2 Eq. (4.16.16) with Table 4.16.7 torsional stiffness reduction F_M = I / (0.3846*Ip + I).
    Viii2Eq41616TorsionalReduction,
    /// Conservative upper bound setting F_M = 1.0 (no ring torsional stiffness credit).
    ConservativeFmUnity,
}

/// Strictly types the physical unit of every flange check so global unit switching never mislabels Area or J as Pa.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FlangeRuleQuantity {
    StressPa,
    AreaM2,
    LengthM,
    Dimensionless,
}

/// Unit-neutral rule verdict interpreted via `FlangeRuleCheckResult.quantity`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum FlangeRuleVerdict {
    Pass {
        utilization_ratio: f64,
        margin_value: f64,
    },
    Fail {
        utilization_ratio: f64,
        exceedance_value: f64,
    },
    Indeterminate {
        missing_or_blocking_inputs: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeRuleCheckResult {
    pub rule_id: String,
    pub rule_citation: String,
    pub quantity: FlangeRuleQuantity,
    pub calculated_value: Option<f64>,
    pub allowable_value: Option<f64>,
    pub verdict: FlangeRuleVerdict,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GasketSpec416 {
    pub description: String,
    pub gasket_od_m: f64,
    pub gasket_id_m: f64,
    pub facing_column: GasketFacingColumn,
    pub custom_b0_m: Option<f64>,
    pub gasket_factor_m: f64,
    pub seating_stress_y_pa: f64,
    pub self_energizing: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeDesignLoads416 {
    /// Design pressure P (Pa). Positive = internal pressure; negative = external/vacuum pressure (Eq. 4.16.15).
    pub design_pressure_pa: f64,
    pub design_temperature_c: f64,
    /// Net external piping axial force F_A (N, positive = tension).
    pub external_axial_force_n: f64,
    /// Net external piping bending moment M_E (N·m, non-negative resultant magnitude).
    pub external_bending_moment_nm: f64,
    pub external_moment_method: ExternalMomentMethod,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeViii2416Input {
    pub edition: Option<AsmeViii2Edition>,
    pub design_class: FlangeDesignClass,
    pub geometry: FlangeGeometrySpec,
    pub gasket: GasketSpec416,
    pub loads: FlangeDesignLoads416,
    pub flange_allowable_operating: CitedAllowableRecord,
    pub flange_allowable_seating: CitedAllowableRecord,
    pub bolt_allowable_operating: CitedAllowableRecord,
    pub bolt_allowable_seating: CitedAllowableRecord,
    pub neck_allowable_operating: Option<CitedAllowableRecord>,
    pub flange_modulus_operating_pa: Option<f64>,
    pub flange_modulus_seating_pa: Option<f64>,
    /// Set true ONLY when attachment welds meet ASME VIII-2 Table 4.2.10.
    pub attachment_weld_qualified: bool,
    /// Optional ASME PCC-1 target assembly bolt stress (Pa) for torque/preload reporting (e.g. 345 MPa).
    pub pcc1_target_bolt_stress_pa: Option<f64>,
    /// Optional lubricated nut factor K for PCC-1 torque calculation (defaults to 0.17 when stress is given).
    pub pcc1_nut_factor_k: Option<f64>,
    /// ASME B16.5 material group for the pressure-temperature rating (Group 1.1 when not given).
    #[serde(default)]
    pub pt_material_group: Option<String>,
}

// ---------- Output & Part 5 Interaction Contracts ----------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeShapeFactors416 {
    pub k_ratio: f64,
    pub factor_t: f64,
    pub factor_u: f64,
    pub factor_y: f64,
    pub factor_z: f64,
    pub h0_m: f64,
    pub g1_over_g0: f64,
    pub h_over_h0: f64,
    pub factor_f: f64,
    pub factor_v: f64,
    pub factor_f_hub: f64,
    pub factor_e_inv_m: f64,
    pub factor_d_m3: f64,
    pub factor_l: f64,
    pub ring_inertia_i_m4: f64,
    pub ring_torsional_ip_m4: f64,
    pub external_moment_fm: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BoltAndMomentSummary416 {
    pub is_external_pressure: bool,
    pub gasket_width_n_m: f64,
    pub basic_seating_width_b0_m: f64,
    pub effective_seating_width_b_m: f64,
    pub gasket_reaction_dia_g_m: f64,
    pub end_pressure_force_h_n: f64,
    pub gasket_compression_hp_n: f64,
    pub operating_bolt_load_wo_n: f64,
    pub external_equiv_bolt_load_n: f64,
    pub seating_bolt_load_wg_min_n: f64,
    pub required_bolt_area_am_m2: f64,
    pub actual_bolt_area_ab_m2: f64,
    pub design_seating_bolt_load_wgs_n: f64,
    pub lever_arms_hd_ht_hg_m: [f64; 3],
    pub bolt_spacing_bs_m: f64,
    /// Bolt spacing above which the Code asks for more bolts or a thicker ring, `2a + 6t / (m + 0.5)`.
    pub bolt_spacing_max_m: f64,
    /// Bolt spacing correction factor `B_sc = max(sqrt(B_s / (2a + t)), 1)`.
    pub bolt_spacing_factor_bsc: f64,
    pub external_moment_moe_nm: f64,
    pub operating_moment_mo_nm: f64,
    pub seating_moment_mg_nm: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeStressState416 {
    pub condition: String,
    pub hub_stress_sh_pa: f64,
    pub radial_stress_sr_pa: f64,
    pub tangential_stress_st_pa: f64,
    pub combined_sh_sr_avg_pa: f64,
    pub combined_sh_st_avg_pa: f64,
    pub rigidity_index_j: f64,
    pub rules: Vec<FlangeRuleCheckResult>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Part5InteractionAdvisory {
    pub part5_verification_recommended: bool,
    pub triggers: Vec<String>,
    pub recommended_scl_hub_junction_rz_m: [[f64; 2]; 2],
    pub recommended_scl_small_end_rz_m: [[f64; 2]; 2],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeViii2416Report {
    pub code_edition: Option<String>,
    pub design_class: FlangeDesignClass,
    pub b165_pt_rating_check: B165PtRatingCheck,
    pub pcc1_assembly_preload: Option<Pcc1AssemblyPreload>,
    pub shape_factors: Option<FlangeShapeFactors416>,
    pub loads_and_moments: Option<BoltAndMomentSummary416>,
    pub operating: Option<FlangeStressState416>,
    pub seating: Option<FlangeStressState416>,
    pub part5_advisory: Option<Part5InteractionAdvisory>,
    pub governing_rule_id: Option<String>,
    pub governing_quantity: Option<FlangeRuleQuantity>,
    pub overall_verdict: FlangeRuleVerdict,
}

// ---------- Numerically Hardened Waters–Wesstrom Hub Factors (Pivoted 3x3 Solve) ----------

/// Solves a 3x3 linear system using partial-pivoted Gaussian elimination.
fn solve_3x3_pivoted(mut a: [[f64; 3]; 3], mut b: [f64; 3]) -> Option<[f64; 3]> {
    for col in 0..3 {
        let mut pivot_row = col;
        let mut max_abs = a[col][col].abs();
        for r in (col + 1)..3 {
            let v = a[r][col].abs();
            if v > max_abs {
                max_abs = v;
                pivot_row = r;
            }
        }
        if !max_abs.is_finite() || max_abs < 1e-18 {
            return None;
        }
        if pivot_row != col {
            a.swap(col, pivot_row);
            b.swap(col, pivot_row);
        }
        let piv = a[col][col];
        for r in (col + 1)..3 {
            let factor = a[r][col] / piv;
            a[r][col] = 0.0;
            for c in (col + 1)..3 {
                a[r][c] -= factor * a[col][c];
            }
            b[r] -= factor * b[col];
        }
    }

    let mut x = [0.0; 3];
    for i in (0..3).rev() {
        let mut sum = b[i];
        for c in (i + 1)..3 {
            sum -= a[i][c] * x[c];
        }
        let diag = a[i][i];
        if !diag.is_finite() || diag.abs() < 1e-18 {
            return None;
        }
        x[i] = sum / diag;
    }
    if x.iter().all(|v| v.is_finite()) {
        Some(x)
    } else {
        None
    }
}

/// Computes hardened Taylor Forge / ASME VIII-2 Para. 4.16 hub factors `(F, V, f, F_L, V_L)`
/// with partial-pivoted linear solves, smooth uniform-hub limits, and clamped edge protection.
pub fn compute_waters_hub_factors(
    g1_over_g0: f64,
    h_over_h0: f64,
) -> Result<(f64, f64, f64, f64, f64), String> {
    if !g1_over_g0.is_finite() || !h_over_h0.is_finite() || g1_over_g0 < 1.0 || h_over_h0 <= 0.0 {
        return Err(format!(
            "Invalid dimensionless hub ratios: g1/g0 = {g1_over_g0}, h/h0 = {h_over_h0}."
        ));
    }

    let a = (g1_over_g0 - 1.0).max(0.0);
    // Clamp extremely short or long hubs inside the Taylor Forge polynomial validity envelope
    let hh = h_over_h0.clamp(0.10, 2.0);

    // Uniform-hub exact asymptotic values for long hubs
    if a <= 1e-6 && h_over_h0 >= 1.5 {
        return Ok((0.908920, 0.550103, 1.0, 0.908920, 0.550103));
    }

    let c = 43.68 * hh.powi(4);
    let c4_025 = (c / 4.0).powf(0.25);
    let c4_050 = (c / 4.0).powf(0.50);
    let c4_075 = (c / 4.0).powf(0.75);
    let c273_025 = (c / 2.73).powf(0.25);
    let inv_c273_025 = (2.73 / c).powf(0.25);
    let a2 = a * a;
    let a3 = a2 * a;

    let c1 = 1.0 / 3.0 + a / 12.0;
    let c2 = 5.0 / 42.0 + 17.0 * a / 336.0;
    let c3 = 1.0 / 210.0 + a / 360.0;
    let c4 = 11.0 / 360.0 + 59.0 * a / 5040.0 + (1.0 + 3.0 * a) / c;
    let c5 = 1.0 / 90.0 + 5.0 * a / 1008.0 - (1.0 + a).powi(3) / c;
    let c6 = 1.0 / 120.0 + 17.0 * a / 5040.0 + 1.0 / c;
    let c7 = 215.0 / 2772.0
        + 51.0 * a / 1232.0
        + (60.0 / 7.0 + 225.0 * a / 14.0 + 75.0 * a2 / 7.0 + 5.0 * a3 / 2.0) / c;
    let c8 = 31.0 / 6930.0
        + 128.0 * a / 45045.0
        + (6.0 / 7.0 + 15.0 * a / 7.0 + 12.0 * a2 / 7.0 + 5.0 * a3 / 11.0) / c;
    let c9 = 533.0 / 30240.0
        + 653.0 * a / 73920.0
        + (0.5 + 33.0 * a / 14.0 + 39.0 * a2 / 28.0 + 25.0 * a3 / 84.0) / c;
    let c10 = 29.0 / 3780.0
        + 3.0 * a / 704.0
        - (0.5 + 33.0 * a / 14.0 + 81.0 * a2 / 28.0 + 13.0 * a3 / 12.0) / c;
    let c11 = 31.0 / 6048.0
        + 1763.0 * a / 665280.0
        + (0.5 + 6.0 * a / 7.0 + 15.0 * a2 / 28.0 + 5.0 * a3 / 42.0) / c;
    let c12 = 1.0 / 2925.0
        + 71.0 * a / 300300.0
        + (8.0 / 35.0 + 18.0 * a / 35.0 + 156.0 * a2 / 385.0 + 6.0 * a3 / 55.0) / c;
    let c13 = 761.0 / 831600.0
        + 937.0 * a / 1663200.0
        + (1.0 / 35.0 + 6.0 * a / 35.0 + 11.0 * a2 / 70.0 + 3.0 * a3 / 70.0) / c;
    let c14 = 197.0 / 415800.0
        + 103.0 * a / 332640.0
        - (1.0 / 35.0 + 6.0 * a / 35.0 + 17.0 * a2 / 70.0 + a3 / 10.0) / c;
    let c15 = 233.0 / 831600.0
        + 97.0 * a / 554400.0
        + (1.0 / 35.0 + 3.0 * a / 35.0 + a2 / 14.0 + 2.0 * a3 / 105.0) / c;

    let mat = [[c1, c2, c3], [c2, c7, c8], [c3, c8, c12]];
    let [c17, c20, c23] = solve_3x3_pivoted(mat, [c4, c9, c13])
        .ok_or_else(|| "Singular Waters-Wesstrom system (RHS 1).".to_string())?;
    let [c18, c21, c24] = solve_3x3_pivoted(mat, [c5, c10, c14])
        .ok_or_else(|| "Singular Waters-Wesstrom system (RHS 2).".to_string())?;
    let [c19, c22, c25] = solve_3x3_pivoted(mat, [c6, c11, c15])
        .ok_or_else(|| "Singular Waters-Wesstrom system (RHS 3).".to_string())?;

    let c26 = -c4_025;
    let c27 = c20 - c17 - 5.0 / 12.0 + c17 * c26;
    let c28 = c22 - c19 - 1.0 / 12.0 + c19 * c26;
    let c29 = -c4_050;
    let c30 = -c4_075;
    let c31 = 1.5 * a - c17 * c30;
    let c32 = 0.5 - c19 * c30;
    let c33 = 0.5 * c26 * c32 + c28 * c31 * c29 - (0.5 * c30 * c28 + c32 * c27 * c29);
    if !c33.is_finite() || c33.abs() < 1e-18 {
        return Err("Degenerate hub boundary condition determinant C33.".into());
    }
    let c34 = 1.0 / 12.0 + c18 - c21 - c18 * c26;
    let c35 = -c18 * c4_075;
    let c36 = (c28 * c35 * c29 - c32 * c34 * c29) / c33;
    let c37 = (0.5 * c26 * c35 + c34 * c31 * c29 - (0.5 * c30 * c34 + c35 * c27 * c29)) / c33;

    let e1 = c17 * c36 + c18 + c19 * c37;
    let e2 = c20 * c36 + c21 + c22 * c37;
    let e3 = c23 * c36 + c24 + c25 * c37;
    let e4 = 0.25 + c37 / 12.0 + c36 / 4.0 - e3 / 5.0 - 1.5 * e2 - e1;
    let e5 = e1 * (0.5 + a / 6.0) + e2 * (0.25 + 11.0 * a / 84.0) + e3 * (1.0 / 70.0 + a / 105.0);
    let e6 = e5
        - c36 * (7.0 / 120.0 + a / 36.0 + 3.0 * a / c)
        - 1.0 / 40.0
        - a / 72.0
        - c37 * (1.0 / 60.0 + a / 120.0 + 1.0 / c);

    let one_plus_a3 = (1.0 + a).powi(3);
    let f_int = if a <= 1e-6 {
        0.908920
    } else {
        -e6 / (c273_025 * one_plus_a3 / c)
    };
    let v_int = if a <= 1e-6 {
        0.550103
    } else {
        e4 / (inv_c273_025 * one_plus_a3)
    };
    let f_hub = if a <= 1e-6 {
        1.0
    } else {
        (c36 / (1.0 + a)).max(1.0)
    };

    let fl = -(c18 * (0.5 + a / 6.0)
        + c21 * (0.25 + 11.0 * a / 84.0)
        + c24 * (1.0 / 70.0 + a / 105.0)
        - (1.0 / 40.0 + a / 72.0))
        / (c273_025 * one_plus_a3 / c);
    let vl = (0.25 - c24 / 5.0 - 1.5 * c21 - c18) / (inv_c273_025 * one_plus_a3);

    if ![f_int, v_int, f_hub, fl, vl]
        .iter()
        .all(|v| v.is_finite() && *v > 0.0)
    {
        return Err(format!(
            "Non-physical Waters-Wesstrom factors for g1/g0={g1_over_g0:.3}, h/h0={h_over_h0:.3}."
        ));
    }

    Ok((f_int, v_int, f_hub, fl, vl))
}

fn check_cited_record(rec: &CitedAllowableRecord, label: &str, out: &mut Vec<String>) {
    let req_str = |v: &Option<String>, f: &str, dst: &mut Vec<String>| match v.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => {}
        _ => dst.push(format!("{label}.{f} is required.")),
    };
    req_str(&rec.material_spec, "material_spec", out);
    req_str(&rec.grade, "grade", out);
    req_str(&rec.product_form, "product_form", out);
    if rec.temperature_c.map_or(true, |t| !t.is_finite()) {
        out.push(format!("{label}.temperature_c is required."));
    }
    match rec.source_citation.as_deref().map(str::trim) {
        Some(cit) if !cit.is_empty() => {
            let low = cit.to_ascii_lowercase();
            if FORBIDDEN_CITATIONS.iter().any(|tok| low.contains(tok)) {
                out.push(format!(
                    "{label}.source_citation ('{cit}') indicates a prohibited fallback/default."
                ));
            }
        }
        _ => out.push(format!("{label}.source_citation is required.")),
    }
    if rec.basic_allowable_pa.map_or(true, |s| !s.is_finite() || s <= 0.0) {
        out.push(format!(
            "{label}.basic_allowable_pa must be explicitly cited and positive (no fallback)."
        ));
    }
}

fn eval_ineq(calc: f64, allow: f64) -> FlangeRuleVerdict {
    if !calc.is_finite() || !allow.is_finite() || allow <= 0.0 {
        return FlangeRuleVerdict::Indeterminate {
            missing_or_blocking_inputs: vec!["Non-finite calculated value or allowable.".into()],
        };
    }
    let ratio = calc / allow;
    if calc <= allow {
        FlangeRuleVerdict::Pass {
            utilization_ratio: ratio,
            margin_value: allow - calc,
        }
    } else {
        FlangeRuleVerdict::Fail {
            utilization_ratio: ratio,
            exceedance_value: calc - allow,
        }
    }
}

/// Gasket widths `N/2` and `b0`, effective width `b` and reaction diameter `G` (Para. 4.16.6).
fn gasket_reaction(input: &FlangeViii2416Input) -> (f64, f64, f64, f64) {
    let gasket = &input.gasket;
    let n_w = 0.5 * (gasket.gasket_od_m - gasket.gasket_id_m);
    let b0 = match gasket.facing_column {
        GasketFacingColumn::ColumnIIFlatOrRf => 0.5 * n_w,
        GasketFacingColumn::RingJointOctagonalOrOval => n_w / 8.0,
        GasketFacingColumn::CustomB0 => gasket.custom_b0_m.unwrap_or(0.5 * n_w),
    };
    let b_eff = if b0 <= 0.00635 {
        b0
    } else {
        0.5 * (0.0254 * b0).sqrt()
    };
    let g_dia = if let (FlangeFacing::RingTypeJoint, Some(rtj)) = (input.geometry.facing, &input.geometry.rtj_groove) {
        rtj.pitch_diameter_p_m
    } else if b0 <= 0.00635 {
        0.5 * (gasket.gasket_od_m + gasket.gasket_id_m)
    } else {
        gasket.gasket_od_m - 2.0 * b_eff
    };
    (n_w, b0, b_eff, g_dia)
}

/// Pressure that loads the joint like the piping force and moment (Kellogg):
/// `16 |M| / (pi G^3) + 4 |F| / (pi G^2)`.
fn external_equivalent_pressure_pa(loads: &FlangeDesignLoads416, g_dia: f64) -> f64 {
    let (m, f) = (loads.external_bending_moment_nm.abs(), loads.external_axial_force_n.abs());
    if m == 0.0 && f == 0.0 {
        return 0.0;
    }
    if g_dia <= 0.0 {
        return f64::INFINITY;
    }
    16.0 * m / (PI * g_dia.powi(3)) + 4.0 * f / (PI * g_dia * g_dia)
}

/// Thickness of a flat cover bolted on over a gasket (Para. 4.6.2, and UG-34 of Division 1):
/// `t = G sqrt(0.3 P / S + 1.9 W h_G / (S G^3))`, a seamless cover without a weld.
fn flat_cover_thickness_m(g_dia: f64, pressure_pa: f64, bolt_n: f64, lever_m: f64, allowable_pa: f64) -> f64 {
    let bending = 0.3 * pressure_pa + 1.9 * bolt_n * lever_m / g_dia.powi(3);
    g_dia * (bending / allowable_pa).sqrt()
}

fn rect_torsion_ip(side_a: f64, side_b: f64) -> f64 {
    let (long, short) = if side_a >= side_b {
        (side_a, side_b)
    } else {
        (side_b, side_a)
    };
    if short <= 0.0 || long <= 0.0 {
        return 0.0;
    }
    let r = short / long;
    long * short.powi(3) * (1.0 / 3.0 - 0.21 * r * (1.0 - r.powi(4) / 12.0))
}

/// Evaluates an integral, loose, or optional bolted flange under ASME BPVC Section VIII,
/// Division 2, Part 4, Paragraph 4.16 (internal/external pressure, F_A/M_E, and Rigidity J).
pub fn evaluate_flange_viii2_part4_416(input: &FlangeViii2416Input) -> FlangeViii2416Report {
    let mut blockers = Vec::new();
    let edition_str = input.edition.map(|e| e.as_str().to_string());
    if edition_str.is_none() {
        blockers.push("ASME VIII-2 edition is required.".into());
    }
    if let Err(e) = validate_flange_geometry(&input.geometry) {
        blockers.push(e.to_string());
    }

    let (n_w, b0, b_eff, g_dia) = gasket_reaction(input);
    let b165_pt_rating_check = check_b165_pt_rating(
        &input.geometry,
        input.pt_material_group.as_deref().unwrap_or("1.1"),
        input.loads.design_pressure_pa,
        external_equivalent_pressure_pa(&input.loads, g_dia),
        input.loads.design_temperature_c,
    );

    let pcc1_assembly_preload = match input.pcc1_target_bolt_stress_pa {
        Some(target_pa) => {
            let k_nut = input.pcc1_nut_factor_k.unwrap_or(0.17);
            match compute_pcc1_assembly_preload(&input.geometry, target_pa, k_nut) {
                Ok(p) => Some(p),
                Err(e) => {
                    blockers.push(e.to_string());
                    None
                }
            }
        }
        None => None,
    };

    // Strict provenance checks — zero default allowables or modulus fallbacks
    check_cited_record(&input.flange_allowable_operating, "flange_allowable_operating", &mut blockers);
    check_cited_record(&input.flange_allowable_seating, "flange_allowable_seating", &mut blockers);
    check_cited_record(&input.bolt_allowable_operating, "bolt_allowable_operating", &mut blockers);
    check_cited_record(&input.bolt_allowable_seating, "bolt_allowable_seating", &mut blockers);
    if let Some(neck) = &input.neck_allowable_operating {
        check_cited_record(neck, "neck_allowable_operating", &mut blockers);
    }
    if input.flange_modulus_operating_pa.map_or(true, |e| !e.is_finite() || e <= 0.0) {
        blockers.push("flange_modulus_operating_pa (ASME II-D TM table) is required for Rigidity Index J.".into());
    }
    if input.flange_modulus_seating_pa.map_or(true, |e| !e.is_finite() || e <= 0.0) {
        blockers.push("flange_modulus_seating_pa (ASME II-D TM table) is required for Rigidity Index J.".into());
    }

    // Flat-Face full-face gasket guard: Para. 4.16 covers ONLY gaskets entirely within the bolt circle
    if input.geometry.facing == FlangeFacing::FlatFace
        && input.gasket.gasket_od_m > input.geometry.bolt_circle_c_m
    {
        blockers.push(
            "Flat-face flange with full-face gasket extending outside bolt circle C is outside ASME VIII-2 Para. 4.16 scope; evaluate via ASME VIII-1 Mandatory Appendix Y or Part 5 contact FEA.".into(),
        );
    } else if input.gasket.gasket_od_m <= input.gasket.gasket_id_m
        || input.gasket.gasket_id_m < 2.0 * input.geometry.flange_bore_radius_m() - 1e-6
        || input.gasket.gasket_od_m > input.geometry.bolt_circle_c_m
    {
        blockers.push("Gasket diameters must satisfy B <= gasket_id < gasket_od <= C.".into());
    }

    // ASME VIII-2 Para. 4.16.3 Optional & Socket Weld Eligibility Gates
    let g = &input.geometry;
    let p_abs = input.loads.design_pressure_pa.abs();
    if matches!(
        input.design_class,
        FlangeDesignClass::Integral | FlangeDesignClass::OptionalAsIntegral
    ) && matches!(g.flange_type, FlangeType::SocketWeld | FlangeType::SlipOn)
    {
        if !input.attachment_weld_qualified {
            blockers.push(
                "Socket Weld / Slip-On evaluated as Integral/OptionalAsIntegral requires attachment_weld_qualified = true per VIII-2 Table 4.2.10 (otherwise evaluate as LooseWithHub).".into(),
            );
        }
        if g.flange_type == FlangeType::SocketWeld {
            let min_leg = (1.09 * g.hub_small_g0_m).max(SOCKET_WELD_MIN_FILLET_FLOOR_M);
            if g.socket_fillet_leg_m.map_or(true, |leg| leg + 1e-6 < min_leg) {
                blockers.push(format!(
                    "Socket Weld fillet leg ({:.4} m) is below minimum required {:.4} m (max(1.09*g0, 3.2 mm)) for OptionalAsIntegral.",
                    g.socket_fillet_leg_m.unwrap_or(0.0),
                    min_leg
                ));
            }
        }
    }

    if input.design_class == FlangeDesignClass::OptionalAsLoose {
        let b_over_g0 = g.bore_diameter_b_m / g.hub_small_g0_m.max(1e-9);
        if g.hub_small_g0_m > OPTIONAL_LOOSE_MAX_G0_M {
            blockers.push(format!(
                "Para. 4.16.3 OptionalAsLoose limit exceeded: g0 = {:.4} m > 0.016 m (5/8 in); must calculate as Integral.",
                g.hub_small_g0_m
            ));
        }
        if b_over_g0 > OPTIONAL_LOOSE_MAX_B_OVER_G0 {
            blockers.push(format!(
                "Para. 4.16.3 OptionalAsLoose limit exceeded: B/g0 = {:.1} > 300; must calculate as Integral.",
                b_over_g0
            ));
        }
        if p_abs > OPTIONAL_LOOSE_MAX_PRESSURE_PA {
            blockers.push(format!(
                "Para. 4.16.3 OptionalAsLoose limit exceeded: |P| = {:.3} MPa > 2.07 MPa (300 psi); must calculate as Integral.",
                p_abs * 1e-6
            ));
        }
        if input.loads.design_temperature_c > OPTIONAL_LOOSE_MAX_TEMP_C {
            blockers.push(format!(
                "Para. 4.16.3 OptionalAsLoose limit exceeded: T = {:.1} C > 370 C (700 F); must calculate as Integral.",
                input.loads.design_temperature_c
            ));
        }
    }

    let a = g.outside_diameter_a_m;
    // A slip-on flange as a loose flange: its own bore, and a straight hub round it.
    let own_hub = g.flange_type == FlangeType::SlipOn
        && !matches!(input.design_class, FlangeDesignClass::Integral | FlangeDesignClass::OptionalAsIntegral);
    let b_bore = if own_hub { 2.0 * g.flange_bore_radius_m() } else { g.bore_diameter_b_m };
    let c_bc = g.bolt_circle_c_m;
    let t = g.ring_thickness_t_m;
    let g1 = g.hub_large_g1_m;
    let g0 = if own_hub { g1 } else { g.hub_small_g0_m };
    let h_hub = g.hub_length_h_m;
    let h0 = (b_bore * g0).sqrt();
    let g1_over_g0 = g1 / g0;
    let h_over_h0 = h_hub / h0;

    let hub_factors_res = if matches!(input.design_class, FlangeDesignClass::LooseWithoutHub) {
        Ok((0.0, 0.0, 1.0, 0.0, 0.0))
    } else {
        compute_waters_hub_factors(g1_over_g0, h_over_h0)
    };
    if let Err(err) = &hub_factors_res {
        blockers.push(err.clone());
    }

    if !blockers.is_empty() {
        return FlangeViii2416Report {
            code_edition: edition_str,
            design_class: input.design_class,
            b165_pt_rating_check,
            pcc1_assembly_preload,
            shape_factors: None,
            loads_and_moments: None,
            operating: None,
            seating: None,
            part5_advisory: None,
            governing_rule_id: None,
            governing_quantity: None,
            overall_verdict: FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs: blockers,
            },
        };
    }

    let is_external_pressure = input.loads.design_pressure_pa < 0.0;

    // 1-2. Design Bolt Loads & Required Bolt Area (ASME VIII-2 Eq. 4.16.7 & 4.16.8)
    let h_force = 0.25 * PI * g_dia * g_dia * p_abs;
    let hp_force = if input.gasket.self_energizing || is_external_pressure {
        0.0
    } else {
        2.0 * b_eff * PI * g_dia * input.gasket.gasket_factor_m * p_abs
    };
    // External pressure does not unload the gasket; operating bolt load Wo = 0
    let wo = if is_external_pressure {
        0.0
    } else {
        h_force + hp_force
    };
    let wg_min = if input.gasket.self_energizing {
        0.0
    } else {
        PI * b_eff * g_dia * input.gasket.seating_stress_y_pa
    };

    let s_bo = input.bolt_allowable_operating.basic_allowable_pa.unwrap();
    let s_bg = input.bolt_allowable_seating.basic_allowable_pa.unwrap();
    // Exact Eq. (4.16.7): Am = max( (Wo + FA + 4*ME/G) / Sbo, Wgs / Sbg )
    let ext_bolt_equiv_n =
        input.loads.external_axial_force_n + (4.0 * input.loads.external_bending_moment_nm.abs()) / g_dia;
    let am_op = ((wo + ext_bolt_equiv_n).max(0.0)) / s_bo;
    let am_gs = wg_min / s_bg;
    let am = am_op.max(am_gs);
    let ab = (g.bolt_count as f64) * g.single_bolt_root_area_m2;
    let wgs = 0.5 * (am + ab) * s_bg;

    // 3. Ring Shape Factors (Table 4.16.4) & Hardened Hub Factors (Table 4.16.5)
    let k = a / b_bore;
    let log10_k = k.log10();
    let k2 = k * k;
    let z_fac = (k2 + 1.0) / (k2 - 1.0);
    let y_fac = (1.0 / (k - 1.0)) * (0.66845 + 5.71690 * k2 * log10_k / (k2 - 1.0));
    let t_fac = (k2 * (1.0 + 8.55246 * log10_k) - 1.0) / ((1.04720 + 1.9448 * k2) * (k - 1.0));
    let u_fac = (k2 * (1.0 + 8.55246 * log10_k) - 1.0) / (1.36136 * (k2 - 1.0) * (k - 1.0));

    let (f_int, v_int, f_hub_raw, fl, vl) = hub_factors_res.unwrap();
    let (factor_f, factor_v, factor_f_hub) = match input.design_class {
        FlangeDesignClass::Integral | FlangeDesignClass::OptionalAsIntegral => {
            (f_int, v_int, f_hub_raw)
        }
        FlangeDesignClass::LooseWithHub | FlangeDesignClass::OptionalAsLoose => (fl, vl, 1.0),
        FlangeDesignClass::LooseWithoutHub => (0.0, 0.0, 1.0),
    };

    let (e_fac, d_fac, l_fac) = match input.design_class {
        FlangeDesignClass::LooseWithoutHub => (0.0, f64::INFINITY, 1.0),
        _ => {
            let e_f = factor_f / h0;
            let d_f = (u_fac * h0 * g0 * g0) / factor_v;
            let l_f = (t * e_f + 1.0) / t_fac + (t.powi(3)) / d_f;
            (e_f, d_f, l_f)
        }
    };

    // 4. Table 4.16.7 Ring Inertia I & Torsional Inertia Ip -> External Moment F_M
    let ring_i = match input.design_class {
        FlangeDesignClass::LooseWithoutHub => (b_bore * t.powi(3) * k.ln()) / 24.0,
        _ => (0.0874 * l_fac * g0 * g0 * h0 * b_bore) / factor_v,
    };
    let ar_ring = 0.5 * (a - b_bore);
    let ip_ring = rect_torsion_ip(ar_ring, t);
    let ip_hub = if matches!(input.design_class, FlangeDesignClass::LooseWithoutHub) {
        0.0
    } else {
        rect_torsion_ip(h_hub, 0.5 * (g0 + g1))
    };
    let ring_ip = ip_ring + ip_hub;

    let f_m = match input.loads.external_moment_method {
        ExternalMomentMethod::Viii2Eq41616TorsionalReduction => {
            ring_i / (0.3846 * ring_ip + ring_i)
        }
        ExternalMomentMethod::ConservativeFmUnity => 1.0,
    };

    // 5. Moment Arms (Table 4.16.6) & Operating / Seating Moments (Eq. 4.16.14 / 4.16.15)
    let r_clear = 0.5 * (c_bc - b_bore) - g1;
    let (h_d, h_g, h_t) = match input.design_class {
        FlangeDesignClass::Integral | FlangeDesignClass::OptionalAsIntegral => {
            let hd = r_clear + 0.5 * g1;
            let hg = 0.5 * (c_bc - g_dia);
            let ht = 0.5 * (r_clear + g1 + hg);
            (hd, hg, ht)
        }
        FlangeDesignClass::LooseWithHub
        | FlangeDesignClass::LooseWithoutHub
        | FlangeDesignClass::OptionalAsLoose => {
            let hd = 0.5 * (c_bc - b_bore);
            let hg = 0.5 * (c_bc - g_dia);
            let ht = 0.5 * (hd + hg);
            (hd, hg, ht)
        }
    };

    let hd_force = 0.25 * PI * b_bore * b_bore * p_abs;
    let ht_force = h_force - hd_force;
    let hg_force = if is_external_pressure { 0.0 } else { wo - h_force };

    let denom_me = (c_bc - 2.0 * h_d).max(1e-6);
    let m_oe = 4.0 * input.loads.external_bending_moment_nm.abs() * f_m * (h_d / denom_me)
        + input.loads.external_axial_force_n * h_d;

    let b_s = PI * c_bc / (g.bolt_count as f64);
    let b_s_max = 2.0 * g.bolt_nominal_dia_m + (6.0 * t) / (input.gasket.gasket_factor_m + 0.5);
    let b_sc = (b_s / (2.0 * g.bolt_nominal_dia_m + t)).sqrt().max(1.0);

    // Eq. (4.16.14) Internal Pressure vs. Eq. (4.16.15) External Pressure (Vacuum)
    let m_pressure = if is_external_pressure {
        hd_force * (h_d - h_g) + ht_force * (h_t - h_g)
    } else {
        hd_force * h_d + ht_force * h_t + hg_force * h_g
    };
    // The spacing factor raises the stresses but not the rigidity index, and not the external moment.
    let mo = (m_pressure * b_sc + m_oe).abs();
    let mo_rigidity = (m_pressure + m_oe).abs();
    let mg_rigidity = (wgs * h_g).abs();
    let mg = mg_rigidity * b_sc;

    // 6. Flange Stresses & Rigidity Checks (Paras. 4.16.10 & 4.16.11)
    let s_fo = input.flange_allowable_operating.basic_allowable_pa.unwrap();
    let s_fg = input.flange_allowable_seating.basic_allowable_pa.unwrap();
    let s_no = input
        .neck_allowable_operating
        .as_ref()
        .and_then(|r| r.basic_allowable_pa)
        .unwrap_or(s_fo);
    let e_op = input.flange_modulus_operating_pa.unwrap();
    let e_gs = input.flange_modulus_seating_pa.unwrap();

    let eval_condition =
        |cond_name: &str, m_moment: f64, m_rigidity: f64, s_f: f64, s_n: f64, e_mod: f64| -> FlangeStressState416 {
            let (sh, sr, st, j_idx) = match input.design_class {
                FlangeDesignClass::LooseWithoutHub => {
                    let st_val = (y_fac * m_moment) / (t * t * b_bore);
                    let j_val = (109.4 * m_rigidity) / (e_mod * t.powi(3) * 0.2 * k.ln());
                    (0.0, 0.0, st_val, j_val)
                }
                _ => {
                    let sh_val = (factor_f_hub * m_moment) / (l_fac * g1 * g1 * b_bore);
                    let sr_val = ((1.33 * t * e_fac + 1.0) * m_moment) / (l_fac * t * t * b_bore);
                    let st_val = (y_fac * m_moment) / (t * t * b_bore) - z_fac * sr_val;
                    let k_rig = match input.design_class {
                        FlangeDesignClass::LooseWithHub | FlangeDesignClass::OptionalAsLoose => 0.2,
                        _ => 0.3,
                    };
                    let j_val =
                        (52.14 * m_rigidity * factor_v) / (l_fac * e_mod * g0 * g0 * h0 * k_rig);
                    (sh_val, sr_val, st_val, j_val)
                }
            };

            let avg_sr = 0.5 * (sh + sr);
            let avg_st = 0.5 * (sh + st);
            let sh_allow = match input.design_class {
                FlangeDesignClass::Integral | FlangeDesignClass::OptionalAsIntegral => {
                    (1.5 * s_f).min(2.5 * s_n)
                }
                _ => 1.5 * s_f,
            };

            let mut rules = Vec::new();
            if !matches!(input.design_class, FlangeDesignClass::LooseWithoutHub) {
                rules.push(FlangeRuleCheckResult {
                    rule_id: format!("VIII2_4_16_{cond_name}_SH"),
                    rule_citation: "ASME VIII-2 Para. 4.16.10: Longitudinal Hub Stress S_H <= min(1.5*S_f, 2.5*S_n)".into(),
                    quantity: FlangeRuleQuantity::StressPa,
                    calculated_value: Some(sh),
                    allowable_value: Some(sh_allow),
                    verdict: eval_ineq(sh, sh_allow),
                });
                rules.push(FlangeRuleCheckResult {
                    rule_id: format!("VIII2_4_16_{cond_name}_SR"),
                    rule_citation: "ASME VIII-2 Para. 4.16.10: Radial Flange Stress S_R <= S_f".into(),
                    quantity: FlangeRuleQuantity::StressPa,
                    calculated_value: Some(sr),
                    allowable_value: Some(s_f),
                    verdict: eval_ineq(sr, s_f),
                });
            }
            rules.push(FlangeRuleCheckResult {
                rule_id: format!("VIII2_4_16_{cond_name}_ST"),
                rule_citation: "ASME VIII-2 Para. 4.16.10: Tangential Flange Stress S_T <= S_f".into(),
                quantity: FlangeRuleQuantity::StressPa,
                calculated_value: Some(st),
                allowable_value: Some(s_f),
                verdict: eval_ineq(st, s_f),
            });
            if !matches!(input.design_class, FlangeDesignClass::LooseWithoutHub) {
                rules.push(FlangeRuleCheckResult {
                    rule_id: format!("VIII2_4_16_{cond_name}_SH_SR"),
                    rule_citation: "ASME VIII-2 Para. 4.16.10: 0.5*(S_H + S_R) <= S_f".into(),
                    quantity: FlangeRuleQuantity::StressPa,
                    calculated_value: Some(avg_sr),
                    allowable_value: Some(s_f),
                    verdict: eval_ineq(avg_sr, s_f),
                });
                rules.push(FlangeRuleCheckResult {
                    rule_id: format!("VIII2_4_16_{cond_name}_SH_ST"),
                    rule_citation: "ASME VIII-2 Para. 4.16.10: 0.5*(S_H + S_T) <= S_f".into(),
                    quantity: FlangeRuleQuantity::StressPa,
                    calculated_value: Some(avg_st),
                    allowable_value: Some(s_f),
                    verdict: eval_ineq(avg_st, s_f),
                });
            }
            rules.push(FlangeRuleCheckResult {
                rule_id: format!("VIII2_4_16_{cond_name}_RIGIDITY_J"),
                rule_citation: "ASME VIII-2 Para. 4.16.11: Flange Rigidity Index J <= 1.0".into(),
                quantity: FlangeRuleQuantity::Dimensionless,
                calculated_value: Some(j_idx),
                allowable_value: Some(1.0),
                verdict: eval_ineq(j_idx, 1.0),
            });

            FlangeStressState416 {
                condition: cond_name.to_string(),
                hub_stress_sh_pa: sh,
                radial_stress_sr_pa: sr,
                tangential_stress_st_pa: st,
                combined_sh_sr_avg_pa: avg_sr,
                combined_sh_st_avg_pa: avg_st,
                rigidity_index_j: j_idx,
                rules,
            }
        };

    let mut operating = eval_condition("OP", mo, mo_rigidity, s_fo, s_no, e_op);
    let mut seating = eval_condition("GS", mg, mg_rigidity, s_fg, s_fg, e_gs);

    if let Some(cover) = &g.blind_cover {
        let lever = 0.5 * (c_bc - g_dia);
        let check = |pressure_pa: f64, bolt_n: f64, allowable_pa: f64, cond: &str, when: &str| {
            let needed = flat_cover_thickness_m(g_dia, pressure_pa, bolt_n, lever, allowable_pa);
            FlangeRuleCheckResult {
                rule_id: format!("VIII2_4_6_{cond}_COVER"),
                rule_citation: format!("ASME VIII-2 Para. 4.6.2: blind cover thickness needed {when} <= actual"),
                quantity: FlangeRuleQuantity::LengthM,
                calculated_value: Some(needed),
                allowable_value: Some(cover.thickness_m),
                verdict: eval_ineq(needed, cover.thickness_m),
            }
        };
        operating.rules.push(check(p_abs, wo, s_fo, "OP", "in operation"));
        seating.rules.push(check(0.0, wgs, s_fg, "GS", "at bolt-up"));
    }

    operating.rules.insert(
        0,
        FlangeRuleCheckResult {
            rule_id: "VIII2_4_16_BOLT_AREA".into(),
            rule_citation: "ASME VIII-2 Para. 4.16.6 (Eq. 4.16.7): Required Bolt Area A_m <= Actual Bolt Area A_b".into(),
            quantity: FlangeRuleQuantity::AreaM2,
            calculated_value: Some(am),
            allowable_value: Some(ab),
            verdict: eval_ineq(am, ab),
        },
    );

    let (governing_rule_id, governing_quantity, overall_verdict) =
        aggregate_flange_verdicts(operating.rules.iter().chain(seating.rules.iter()));

    // 7. Part 5 Interaction & Collapse Advisory
    let mut triggers = Vec::new();
    if g.flange_type == FlangeType::SocketWeld {
        triggers.push(
            "Socket Weld 1.6 mm internal root gap introduces a local geometric notch; evaluate cyclic/local peak stresses via Part 5 (Para. 5.5) and keep fillet throat SCL clear of root singularity.".into(),
        );
    }
    if m_oe.abs() > 0.25 * mo.max(1.0) {
        triggers.push(
            "External piping loads contribute >25% of operating moment; run 3D half/full-model Part 5 elastic-contact FEA to verify non-axisymmetric gasket unloading and bolt prying.".into(),
        );
    }
    if operating.rigidity_index_j > 1.0 || seating.rigidity_index_j > 1.0 {
        triggers.push(format!(
            "Flange Rigidity Index exceeds 1.0 (J_op={:.3}, J_gs={:.3}); verify flange rotation and gasket seating integrity in Part 5 contact model.",
            operating.rigidity_index_j, seating.rigidity_index_j
        ));
    }
    if b_s > b_s_max {
        triggers.push(format!(
            "Bolt spacing {:.1} mm exceeds the maximum {:.1} mm (B_s,max = 2a + 6t/(m + 0.5)); 3D sector FEA recommended to capture circumferential flange scalloping between bolts.",
            b_s * 1e3,
            b_s_max * 1e3
        ));
    }
    if matches!(overall_verdict, FlangeRuleVerdict::Fail { .. }) {
        triggers.push(
            "One or more Para. 4.16 closed-form limits exceeded; evaluate Part 5 elastic stress linearization (Para. 5.2.2) or nonlinear plastic collapse (Para. 5.2.3/5.2.4) before redesigning.".into(),
        );
    }

    let r_i = 0.5 * b_bore;
    let z_ring_back = g.raised_face_height_m + t;
    let z_hub_scl = z_ring_back + g.hub_fillet_radius_m;
    let z_small_end_scl = z_ring_back + h_hub;
    let (hub_scl_r_start, hub_scl_r_end) = match g.flange_type {
        FlangeType::SocketWeld | FlangeType::SlipOn => (g.hub_outside_radius_m() - g1, g.hub_outside_radius_m()),
        _ => (r_i, r_i + g1),
    };

    FlangeViii2416Report {
        code_edition: edition_str,
        design_class: input.design_class,
        b165_pt_rating_check,
        pcc1_assembly_preload,
        shape_factors: Some(FlangeShapeFactors416 {
            k_ratio: k,
            factor_t: t_fac,
            factor_u: u_fac,
            factor_y: y_fac,
            factor_z: z_fac,
            h0_m: h0,
            g1_over_g0,
            h_over_h0,
            factor_f,
            factor_v,
            factor_f_hub,
            factor_e_inv_m: e_fac,
            factor_d_m3: d_fac,
            factor_l: l_fac,
            ring_inertia_i_m4: ring_i,
            ring_torsional_ip_m4: ring_ip,
            external_moment_fm: f_m,
        }),
        loads_and_moments: Some(BoltAndMomentSummary416 {
            is_external_pressure,
            gasket_width_n_m: n_w,
            basic_seating_width_b0_m: b0,
            effective_seating_width_b_m: b_eff,
            gasket_reaction_dia_g_m: g_dia,
            end_pressure_force_h_n: h_force,
            gasket_compression_hp_n: hp_force,
            operating_bolt_load_wo_n: wo,
            external_equiv_bolt_load_n: ext_bolt_equiv_n,
            seating_bolt_load_wg_min_n: wg_min,
            required_bolt_area_am_m2: am,
            actual_bolt_area_ab_m2: ab,
            design_seating_bolt_load_wgs_n: wgs,
            lever_arms_hd_ht_hg_m: [h_d, h_t, h_g],
            bolt_spacing_bs_m: b_s,
            bolt_spacing_max_m: b_s_max,
            bolt_spacing_factor_bsc: b_sc,
            external_moment_moe_nm: m_oe,
            operating_moment_mo_nm: mo,
            seating_moment_mg_nm: mg,
        }),
        operating: Some(operating),
        seating: Some(seating),
        part5_advisory: Some(Part5InteractionAdvisory {
            part5_verification_recommended: !triggers.is_empty(),
            triggers,
            recommended_scl_hub_junction_rz_m: [
                [hub_scl_r_start, z_hub_scl],
                [hub_scl_r_end, z_hub_scl],
            ],
            recommended_scl_small_end_rz_m: [
                [r_i, z_small_end_scl],
                [r_i + g0, z_small_end_scl],
            ],
        }),
        governing_rule_id,
        governing_quantity,
        overall_verdict,
    }
}

fn aggregate_flange_verdicts<'a>(
    rules: impl Iterator<Item = &'a FlangeRuleCheckResult>,
) -> (Option<String>, Option<FlangeRuleQuantity>, FlangeRuleVerdict) {
    let mut blockers: Vec<String> = Vec::new();
    let mut worst_fail: Option<(String, FlangeRuleQuantity, f64, f64)> = None;
    let mut worst_pass: Option<(String, FlangeRuleQuantity, f64, f64)> = None;

    for rule in rules {
        match &rule.verdict {
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs,
            } => {
                for msg in missing_or_blocking_inputs {
                    blockers.push(format!("{}: {msg}", rule.rule_id));
                }
            }
            FlangeRuleVerdict::Fail {
                utilization_ratio,
                exceedance_value,
            } => {
                if worst_fail.as_ref().map_or(true, |w| *utilization_ratio > w.2) {
                    worst_fail = Some((
                        rule.rule_id.clone(),
                        rule.quantity,
                        *utilization_ratio,
                        *exceedance_value,
                    ));
                }
            }
            FlangeRuleVerdict::Pass {
                utilization_ratio,
                margin_value,
            } => {
                if worst_pass.as_ref().map_or(true, |w| *utilization_ratio > w.2) {
                    worst_pass = Some((
                        rule.rule_id.clone(),
                        rule.quantity,
                        *utilization_ratio,
                        *margin_value,
                    ));
                }
            }
        }
    }

    if !blockers.is_empty() {
        return (
            None,
            None,
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs: blockers,
            },
        );
    }
    if let Some((id, qty, utilization_ratio, exceedance_value)) = worst_fail {
        return (
            Some(id),
            Some(qty),
            FlangeRuleVerdict::Fail {
                utilization_ratio,
                exceedance_value,
            },
        );
    }
    match worst_pass {
        Some((id, qty, utilization_ratio, margin_value)) => (
            Some(id),
            Some(qty),
            FlangeRuleVerdict::Pass {
                utilization_ratio,
                margin_value,
            },
        ),
        None => (
            None,
            None,
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs: vec!["No ASME VIII-2 Para. 4.16 rules evaluated.".into()],
            },
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flange_db::{
        resolve_catalog_flange, CatalogProvenance, FlangeCustomOverrides, FlangeStandard,
        PipeSchedule, RtjGrooveSpec, SOCKET_WELD_MANDATORY_GAP_M,
    };

    fn cited_sa105_op() -> CitedAllowableRecord {
        CitedAllowableRecord {
            material_spec: Some("SA-105".into()),
            grade: Some("Forging".into()),
            product_form: Some("Forgings".into()),
            temperature_c: Some(200.0),
            basic_allowable_pa: Some(138.0e6),
            source_citation: Some("ASME BPVC Sec. II-D Table 2A (2023)".into()),
        }
    }

    fn cited_sa105_amb() -> CitedAllowableRecord {
        CitedAllowableRecord {
            material_spec: Some("SA-105".into()),
            grade: Some("Forging".into()),
            product_form: Some("Forgings".into()),
            temperature_c: Some(20.0),
            basic_allowable_pa: Some(138.0e6),
            source_citation: Some("ASME BPVC Sec. II-D Table 2A (2023)".into()),
        }
    }

    fn cited_sa193_b7() -> CitedAllowableRecord {
        CitedAllowableRecord {
            material_spec: Some("SA-193".into()),
            grade: Some("B7".into()),
            product_form: Some("Bolting <= 64 mm".into()),
            temperature_c: Some(200.0),
            basic_allowable_pa: Some(172.0e6),
            source_citation: Some("ASME BPVC Sec. II-D Table 3 (2023)".into()),
        }
    }

    fn spiral_wound_gasket(id_m: f64, od_m: f64) -> GasketSpec416 {
        GasketSpec416 {
            description: "Spiral-wound 316L/Graphite".into(),
            gasket_od_m: od_m,
            gasket_id_m: id_m,
            facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
            custom_b0_m: None,
            gasket_factor_m: 3.0,
            seating_stress_y_pa: 68.95e6,
            self_energizing: false,
        }
    }

    fn base_12in_cl300_input(p_pa: f64) -> FlangeViii2416Input {
        let geom = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "12",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();
        FlangeViii2416Input {
            edition: Some(AsmeViii2Edition::Ed2023),
            design_class: FlangeDesignClass::Integral,
            geometry: geom,
            gasket: spiral_wound_gasket(0.3397, 0.3778),
            loads: FlangeDesignLoads416 {
                design_pressure_pa: p_pa,
                design_temperature_c: 200.0,
                external_axial_force_n: 0.0,
                external_bending_moment_nm: 0.0,
                external_moment_method: ExternalMomentMethod::Viii2Eq41616TorsionalReduction,
            },
            flange_allowable_operating: cited_sa105_op(),
            flange_allowable_seating: cited_sa105_amb(),
            bolt_allowable_operating: cited_sa193_b7(),
            bolt_allowable_seating: cited_sa193_b7(),
            neck_allowable_operating: None,
            flange_modulus_operating_pa: Some(191.0e9),
            flange_modulus_seating_pa: Some(202.0e9),
            attachment_weld_qualified: true,
            pcc1_target_bolt_stress_pa: Some(345.0e6),
            pcc1_nut_factor_k: Some(0.17),
            pt_material_group: None,
        }
    }

    #[test]
    fn waters_hub_factors_pivoted_handles_uniform_tapered_and_stubby_hubs() {
        let (f_u, v_u, fh_u, fl_u, vl_u) = compute_waters_hub_factors(1.0, 2.0).unwrap();
        assert!((f_u - 0.908920).abs() < 1e-5);
        assert!((v_u - 0.550103).abs() < 1e-5);
        assert!((fh_u - 1.0).abs() < 1e-6);
        assert!((fl_u - 0.908920).abs() < 1e-5);
        assert!((vl_u - 0.550103).abs() < 1e-5);

        // Uniform hub factor invariance across h/h0 = 0.5 (without hitting >= 1.5 shortcut)
        let (f_u05, v_u05, fh_u05, _, _) = compute_waters_hub_factors(1.0, 0.5).unwrap();
        assert!((f_u05 - 0.908920).abs() < 1e-4);
        assert!((v_u05 - 0.550103).abs() < 1e-4);
        assert!((fh_u05 - 1.0).abs() < 1e-6);

        // Exact ASME VIII-1 Table 2-7.1 / VIII-2 Eq. (4.16.41)-(4.16.84) at g1/g0=2.0, h/h0=0.5:
        // Verified independently against 400-element continuous Hermite ODE (f = 1.2259 vs 1.2261).
        let (f_t, v_t, fh_t, fl_t, vl_t) = compute_waters_hub_factors(2.0, 0.5).unwrap();
        assert!((f_t - 0.825662).abs() < 1e-4, "F={f_t}");
        assert!((v_t - 0.227267).abs() < 1e-4, "V={v_t}");
        assert!((fh_t - 1.226070).abs() < 1e-4, "f={fh_t}");
        assert!(fl_t > f_t && vl_t > v_t);

        let (f_s, v_s, fh_s, fl_s, vl_s) = compute_waters_hub_factors(3.0, 0.06).unwrap();
        assert!([f_s, v_s, fh_s, fl_s, vl_s].iter().all(|v| v.is_finite() && *v > 0.0));
        assert!(fh_s >= 1.0);
    }

    #[test]
    fn required_bolt_area_includes_external_fa_and_me_per_eq_416_7() {
        let base = base_12in_cl300_input(4.0e6);
        let rep_base = evaluate_flange_viii2_part4_416(&base);
        let lm_base = rep_base.loads_and_moments.as_ref().unwrap();

        let mut with_ext = base.clone();
        with_ext.loads.external_axial_force_n = 25_000.0;
        with_ext.loads.external_bending_moment_nm = 45_000.0;
        let rep_ext = evaluate_flange_viii2_part4_416(&with_ext);
        let lm_ext = rep_ext.loads_and_moments.as_ref().unwrap();

        let expected_ext_n = 25_000.0 + (4.0 * 45_000.0) / lm_ext.gasket_reaction_dia_g_m;
        assert!((lm_ext.external_equiv_bolt_load_n - expected_ext_n).abs() < 1e-6);
        assert!(lm_ext.required_bolt_area_am_m2 > lm_base.required_bolt_area_am_m2);

        let op_rules = &rep_ext.operating.as_ref().unwrap().rules;
        assert_eq!(op_rules[0].rule_id, "VIII2_4_16_BOLT_AREA");
        assert_eq!(op_rules[0].quantity, FlangeRuleQuantity::AreaM2);
        let rig_rule = op_rules
            .iter()
            .find(|r| r.rule_id == "VIII2_4_16_OP_RIGIDITY_J")
            .unwrap();
        assert_eq!(rig_rule.quantity, FlangeRuleQuantity::Dimensionless);
    }

    /// PV Elite 2012 sample flange (Pressure Vessel Engineering, HeatExchanger_Calcs.pdf, pp. 11-15).
    /// The printed moments and stresses carry the spacing factor 1.1893; the rigidity index does not.
    #[test]
    fn bolt_spacing_factor_matches_the_published_pv_elite_flange() {
        const IN: f64 = 0.0254;
        const PSI: f64 = 6894.757;
        let mut input = base_12in_cl300_input(150.0 * PSI);
        let g = &mut input.geometry;
        g.provenance = CatalogProvenance::FullyCustom { drawing_or_spec_ref: "PV Elite 2012 sample".into() };
        // Corroded by 1/16 in; the ring thickness is not.
        g.outside_diameter_a_m = 23.5 * IN;
        g.bore_diameter_b_m = 18.25 * IN;
        g.bolt_circle_c_m = 21.75 * IN;
        g.ring_thickness_t_m = 1.75 * IN;
        g.hub_small_g0_m = 0.125 * IN;
        g.hub_large_g1_m = 0.5 * IN;
        g.hub_length_h_m = 1.125 * IN;
        g.pipe_od_m = 18.5 * IN;
        g.raised_face_od_m = 19.75 * IN;
        g.bolt_count = 16;
        g.bolt_nominal_dia_m = 0.625 * IN;
        g.bolt_hole_dia_m = 0.75 * IN;
        g.single_bolt_root_area_m2 = 3.232 / 16.0 * IN * IN;
        // m and y include the pass-partition gasket (18.125 in long, 0.1565 in wide).
        let partition = 1.0 + 18.125 * 0.1565 / (0.25 * PI * 18.625);
        input.gasket.gasket_od_m = 19.0 * IN;
        input.gasket.gasket_id_m = 18.25 * IN;
        input.gasket.facing_column = GasketFacingColumn::CustomB0;
        input.gasket.custom_b0_m = Some(0.25 * IN);
        input.gasket.gasket_factor_m = 2.5 * partition;
        input.gasket.seating_stress_y_pa = 2900.0 * PSI * partition;
        input.flange_allowable_operating.basic_allowable_pa = Some(17_800.0 * PSI);
        input.flange_allowable_seating.basic_allowable_pa = Some(20_000.0 * PSI);
        input.bolt_allowable_operating.basic_allowable_pa = Some(25_000.0 * PSI);
        input.bolt_allowable_seating.basic_allowable_pa = Some(25_000.0 * PSI);
        input.flange_modulus_operating_pa = Some(26.0e6 * PSI);
        input.flange_modulus_seating_pa = Some(29.4e6 * PSI);

        let report = evaluate_flange_viii2_part4_416(&input);
        let lm = report.loads_and_moments.as_ref().unwrap();
        let (op, gs) = (report.operating.as_ref().unwrap(), report.seating.as_ref().unwrap());
        let ft_lb = 1.355_817_948;
        for (name, ours, printed) in [
            ("G", lm.gasket_reaction_dia_g_m / IN, 18.625),
            ("Wo", lm.operating_bolt_load_wo_n / 4.448_221_615, 53_965.543),
            ("Bsc", lm.bolt_spacing_factor_bsc, 1.1893),
            ("Mo", lm.operating_moment_mo_nm / ft_lb, 8_129.0),
            ("Mg", lm.seating_moment_mg_nm / ft_lb, 10_435.0),
            ("SH operating", op.hub_stress_sh_pa / PSI, 19_821.01),
            ("SR operating", op.radial_stress_sr_pa / PSI, 1_180.33),
            ("ST operating", op.tangential_stress_st_pa / PSI, 8_883.92),
            ("SH seating", gs.hub_stress_sh_pa / PSI, 25_442.91),
            ("SR seating", gs.radial_stress_sr_pa / PSI, 1_515.11),
            ("ST seating", gs.tangential_stress_st_pa / PSI, 11_403.7),
            ("J operating", op.rigidity_index_j, 0.593),
            ("J seating", gs.rigidity_index_j, 0.674),
        ] {
            assert!((ours / printed - 1.0).abs() < 0.015, "{name}: {ours:.4} against printed {printed}");
        }
    }

    #[test]
    fn bolt_spacing_factor_applies_below_the_maximum_spacing() {
        let mut input = base_12in_cl300_input(4.0e6);
        input.geometry = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "5",
            300,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();
        input.gasket = spiral_wound_gasket(0.1476, 0.1778);
        let lm = evaluate_flange_viii2_part4_416(&input).loads_and_moments.unwrap();
        let free = 2.0 * input.geometry.bolt_nominal_dia_m + input.geometry.ring_thickness_t_m;
        assert!(free < lm.bolt_spacing_bs_m && lm.bolt_spacing_bs_m < lm.bolt_spacing_max_m);
        assert!((lm.bolt_spacing_factor_bsc - (lm.bolt_spacing_bs_m / free).sqrt()).abs() < 1e-12);
        assert!(lm.bolt_spacing_factor_bsc > 1.1);
        let unfactored = lm.design_seating_bolt_load_wgs_n * lm.lever_arms_hd_ht_hg_m[2];
        assert!((lm.seating_moment_mg_nm / unfactored - lm.bolt_spacing_factor_bsc).abs() < 1e-12);
    }

    #[test]
    fn rating_counts_piping_loads_as_equivalent_pressure() {
        let mut input = base_12in_cl300_input(2.0e6);
        let check = |input: &FlangeViii2416Input| {
            let report = evaluate_flange_viii2_part4_416(input);
            let g = report.loads_and_moments.unwrap().gasket_reaction_dia_g_m;
            match report.b165_pt_rating_check {
                B165PtRatingCheck::Compliant { external_equivalent_pressure_pa: p, utilization_ratio: u, .. } => (true, p, u, g),
                B165PtRatingCheck::ExceedsClassRating { external_equivalent_pressure_pa: p, utilization_ratio: u, .. } => (false, p, u, g),
                other => panic!("{other:?}"),
            }
        };
        let (ok, none, base_use, _) = check(&input);
        assert!(ok && none == 0.0);

        input.loads.external_axial_force_n = -30_000.0;
        input.loads.external_bending_moment_nm = 10_000.0;
        let (ok, equivalent, used, g) = check(&input);
        let expected = 16.0 * 10_000.0 / (PI * g.powi(3)) + 4.0 * 30_000.0 / (PI * g * g);
        assert!(ok && (equivalent / expected - 1.0).abs() < 1e-12);
        assert!((used / base_use - (2.0e6 + expected) / 2.0e6).abs() < 1e-9);

        input.loads.external_bending_moment_nm = 100_000.0;
        assert!(!check(&input).0);
    }

    #[test]
    fn external_pressure_vacuum_uses_eq_416_15_and_zero_operating_bolt_load() {
        let internal = base_12in_cl300_input(2.0e6);
        let vacuum = base_12in_cl300_input(-2.0e6);

        let rep_int = evaluate_flange_viii2_part4_416(&internal);
        let rep_vac = evaluate_flange_viii2_part4_416(&vacuum);

        let lm_int = rep_int.loads_and_moments.as_ref().unwrap();
        let lm_vac = rep_vac.loads_and_moments.as_ref().unwrap();

        assert!(!lm_int.is_external_pressure);
        assert!(lm_vac.is_external_pressure);
        assert_eq!(lm_vac.operating_bolt_load_wo_n, 0.0);
        assert_eq!(lm_vac.gasket_compression_hp_n, 0.0);
        assert!(lm_vac.operating_moment_mo_nm < lm_int.operating_moment_mo_nm);
    }

    #[test]
    fn flat_face_full_face_gasket_outside_bolt_circle_blocks_as_indeterminate() {
        let mut input = base_12in_cl300_input(1.5e6);
        input.geometry.facing = FlangeFacing::FlatFace;
        input.geometry.raised_face_height_m = 0.0;
        input.gasket.gasket_od_m = input.geometry.outside_diameter_a_m;

        let report = evaluate_flange_viii2_part4_416(&input);
        match report.overall_verdict {
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs,
            } => {
                assert!(missing_or_blocking_inputs
                    .iter()
                    .any(|m| m.contains("Appendix Y")));
            }
            other => panic!("Expected Indeterminate for full-face flat-face gasket, got {other:?}"),
        }
    }

    /// F_L and V_L of a straight hub against the exact solution of a cylinder of finite length on its own
    /// elastic foundation: held in radius at the ring, turned there by a moment, and free at the other end.
    #[test]
    fn loose_hub_factors_of_a_straight_hub_match_shell_theory() {
        for x in [0.1, 0.2, 0.3, 0.5, 0.8, 1.0, 1.4] {
            let k = (12.0_f64 * 0.91).powf(0.25); // beta * h0
            let l = k * x;
            // w = (a cosh cos + b cosh sin + c sinh cos + d sinh sin)(beta z) with w(0) = 0 and w'(0) = 1.
            let (ch, sh, co, si) = (l.cosh(), l.sinh(), l.cos(), l.sin());
            // Second derivatives / 2 and third derivatives / 2 at the free end, for b, c and d.
            let second = [sh * co, -ch * si, ch * co];
            let third = [ch * co - sh * si, -(sh * si + ch * co), sh * co - ch * si];
            // b + c = 1.
            let (p, q) = (second[0] - second[1], third[0] - third[1]);
            let det = p * third[2] - q * second[2];
            let (b, d) = ((-second[1] * third[2] + third[1] * second[2]) / det, (-third[1] * p + second[1] * q) / det);
            let (moment, shear) = (2.0 * d, 2.0 * (b - (1.0 - b)));
            let (f_exact, v_exact) = ((shear / moment).abs() * k / 2.0, 2.0 * 0.550103 / moment.abs());
            let (_, _, _, fl, vl) = compute_waters_hub_factors(1.0, x).unwrap();
            assert!((fl / f_exact - 1.0).abs() < 0.03, "h/h0 {x}: F_L {fl} for {f_exact}");
            assert!((vl / v_exact - 1.0).abs() < 0.03, "h/h0 {x}: V_L {vl} for {v_exact}");
        }
    }

    /// A loose slip-on flange counts its own bore and hub; the thickness of the pipe in it does not matter.
    #[test]
    fn slip_on_is_calculated_with_its_own_bore_and_hub() {
        let run = |schedule| {
            let mut input = base_12in_cl300_input(1.0e6);
            input.geometry = resolve_catalog_flange(FlangeStandard::AsmeB165Ed2020, FlangeType::SlipOn, "10", 150, schedule, None).unwrap();
            input.design_class = FlangeDesignClass::LooseWithHub;
            input.gasket.gasket_id_m = 0.2873;
            input.gasket.gasket_od_m = 0.3175;
            evaluate_flange_viii2_part4_416(&input)
        };
        let (thin, thick) = (run(PipeSchedule::Sch40Std), run(PipeSchedule::Sch80Xs));
        let (sf, lm) = (thin.shape_factors.as_ref().unwrap(), thin.loads_and_moments.as_ref().unwrap());
        assert!((sf.k_ratio - 405.0 / 276.2).abs() < 1e-9 && sf.g1_over_g0 == 1.0);
        assert!((lm.lever_arms_hd_ht_hg_m[0] - 0.5 * (0.362 - 0.2762)).abs() < 1e-9);
        assert_eq!(thin.operating.unwrap().tangential_stress_st_pa, thick.operating.unwrap().tangential_stress_st_pa);
    }

    #[test]
    fn optional_as_loose_and_socket_weld_enforce_para_416_3_gates() {
        let sw_geom = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::SocketWeld,
            "2",
            150,
            PipeSchedule::Sch40Std,
            None,
        )
        .unwrap();
        assert_eq!(sw_geom.socket_axial_gap_m, Some(SOCKET_WELD_MANDATORY_GAP_M));

        let mut input = FlangeViii2416Input {
            edition: Some(AsmeViii2Edition::Ed2023),
            design_class: FlangeDesignClass::OptionalAsLoose,
            geometry: sw_geom,
            gasket: spiral_wound_gasket(0.0699, 0.0859),
            loads: FlangeDesignLoads416 {
                design_pressure_pa: 1.5e6,
                design_temperature_c: 200.0,
                external_axial_force_n: 0.0,
                external_bending_moment_nm: 0.0,
                external_moment_method: ExternalMomentMethod::Viii2Eq41616TorsionalReduction,
            },
            flange_allowable_operating: cited_sa105_op(),
            flange_allowable_seating: cited_sa105_amb(),
            bolt_allowable_operating: cited_sa193_b7(),
            bolt_allowable_seating: cited_sa193_b7(),
            neck_allowable_operating: None,
            flange_modulus_operating_pa: Some(191.0e9),
            flange_modulus_seating_pa: Some(202.0e9),
            attachment_weld_qualified: false,
            pcc1_target_bolt_stress_pa: None,
            pcc1_nut_factor_k: None,
            pt_material_group: None,
        };

        let ok_rep = evaluate_flange_viii2_part4_416(&input);
        assert!(!matches!(
            ok_rep.overall_verdict,
            FlangeRuleVerdict::Indeterminate { .. }
        ));
        assert!(ok_rep
            .part5_advisory
            .as_ref()
            .unwrap()
            .triggers
            .iter()
            .any(|t| t.contains("1.6 mm")));

        input.loads.design_pressure_pa = 2.5e6;
        input.loads.design_temperature_c = 380.0;
        let blocked = evaluate_flange_viii2_part4_416(&input);
        match blocked.overall_verdict {
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs,
            } => {
                assert!(missing_or_blocking_inputs.iter().any(|m| m.contains("2.07 MPa")));
                assert!(missing_or_blocking_inputs.iter().any(|m| m.contains("370 C")));
            }
            other => panic!("Expected Indeterminate on Para. 4.16.3 limit violation, got {other:?}"),
        }
    }

    #[test]
    fn rtj_pitch_diameter_pcc1_preload_and_b165_pt_rating_provenance_gate() {
        let std_input = base_12in_cl300_input(3.5e6);
        let std_rep = evaluate_flange_viii2_part4_416(&std_input);
        assert!(matches!(
            std_rep.b165_pt_rating_check,
            B165PtRatingCheck::Compliant { .. }
        ));
        let pcc1 = std_rep.pcc1_assembly_preload.as_ref().unwrap();
        assert!(pcc1.total_assembly_bolt_load_n > 0.0 && pcc1.target_torque_nm > 0.0);

        let rtj_geom = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020,
            FlangeType::WeldNeck,
            "12",
            300,
            PipeSchedule::Sch40Std,
            Some(&FlangeCustomOverrides {
                facing: Some(FlangeFacing::RingTypeJoint),
                rtj_groove: Some(RtjGrooveSpec {
                    ring_number: "R57".into(),
                    pitch_diameter_p_m: 0.381,
                    groove_width_f_m: 0.0119,
                    groove_depth_e_m: 0.0079,
                    ring_width_a_m: 0.01113,
                    ring_height_h_m: 0.016,
                    ring_flat_c_m: 0.00775,
                    flange_gap_m: 0.0056,
                }),
                raised_face_od_m: Some(0.420),
                ..Default::default()
            }),
        )
        .unwrap();

        assert!(matches!(
            rtj_geom.provenance,
            CatalogProvenance::CustomModified { .. }
        ));

        let mut rtj_input = std_input;
        rtj_input.geometry = rtj_geom;
        rtj_input.gasket.facing_column = GasketFacingColumn::RingJointOctagonalOrOval;
        rtj_input.gasket.gasket_id_m = 0.369;
        rtj_input.gasket.gasket_od_m = 0.393;

        let rtj_rep = evaluate_flange_viii2_part4_416(&rtj_input);
        assert!(
            (rtj_rep.loads_and_moments.as_ref().unwrap().gasket_reaction_dia_g_m - 0.381).abs()
                < 1e-9
        );
        assert!(matches!(
            rtj_rep.b165_pt_rating_check,
            B165PtRatingCheck::NotApplicableCustomProvenance { .. }
        ));
    }

    #[test]
    fn strict_provenance_gate_blocks_fallback_citations_and_missing_modulus() {
        let mut input = base_12in_cl300_input(2.0e6);
        input.flange_allowable_operating.source_citation = Some("ambient default estimate".into());
        input.flange_modulus_operating_pa = None;

        let report = evaluate_flange_viii2_part4_416(&input);
        match report.overall_verdict {
            FlangeRuleVerdict::Indeterminate {
                missing_or_blocking_inputs,
            } => {
                assert!(missing_or_blocking_inputs
                    .iter()
                    .any(|m| m.contains("prohibited fallback")));
                assert!(missing_or_blocking_inputs
                    .iter()
                    .any(|m| m.contains("flange_modulus_operating_pa")));
            }
            other => panic!("Expected Indeterminate, got {other:?}"),
        }
        assert!(report.operating.is_none());
    }

    /// Values worked out separately from the formula, for the 12 inch Class 300 joint at 3 MPa and 138 MPa allowable stress.
    #[test]
    fn the_blind_cover_thickness_is_checked_in_both_conditions() {
        let mut input = base_12in_cl300_input(3.0e6);
        let plain = evaluate_flange_viii2_part4_416(&input);
        let cover_rules = |r: &FlangeViii2416Report| -> Vec<FlangeRuleCheckResult> {
            let all = [r.operating.as_ref().unwrap(), r.seating.as_ref().unwrap()];
            all.iter().flat_map(|c| &c.rules).filter(|r| r.rule_id.ends_with("COVER")).cloned().collect()
        };
        assert!(cover_rules(&plain).is_empty());
        for (thickness_m, passes) in [(0.0493, true), (0.0402, false)] {
            input.geometry.blind_cover = Some(crate::flange_db::BlindCoverSpec { thickness_m, gap_m: 0.0045 });
            let report = evaluate_flange_viii2_part4_416(&input);
            let rules = cover_rules(&report);
            let needed: Vec<f64> = rules.iter().map(|r| r.calculated_value.unwrap()).collect();
            assert!((needed[0] - 0.040549).abs() < 2e-5 && (needed[1] - 0.040014).abs() < 2e-5, "{needed:?}");
            assert_eq!(matches!(rules[0].verdict, FlangeRuleVerdict::Pass { .. }), passes);
            assert_eq!(report.operating.as_ref().unwrap().hub_stress_sh_pa, plain.operating.as_ref().unwrap().hub_stress_sh_pa);
            assert!(passes || matches!(report.overall_verdict, FlangeRuleVerdict::Fail { .. }));
        }
    }
}
