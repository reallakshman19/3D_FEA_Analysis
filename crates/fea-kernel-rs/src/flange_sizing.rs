//! Sizes a weld neck flange for given loads: searches bolts, hub and ring thickness for the lightest
//! flange that passes ASME VIII-2 Para. 4.16 and leaves room for the wrench.

use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::code_checks::CitedAllowableRecord;
use crate::flange_db::{lookup_asme_bolt_spec_si, CatalogProvenance, FlangeFacing, FlangeGeometrySpec, FlangeType};
use crate::flange_viii2_416::{
    evaluate_flange_viii2_part4_416, FlangeRuleVerdict, FlangeViii2416Input, FlangeViii2416Report,
};

const IN: f64 = 0.0254;
const MM: f64 = 1e-3;
const STEEL_KG_M3: f64 = 7850.0;
/// Thickest ring tried (mm).
const MAX_RING_MM: u32 = 600;
const MAX_BOLTS: u32 = 120;
/// Bolt counts tried from the fewest that carry the load, in steps of four.
const BOLT_COUNT_STEPS: u32 = 5;

/// `(bolt size, bolt spacing, bolt to hub, bolt to flange edge)` in inches: the usual wrench clearances,
/// as listed in TEMA Table D-5. Not checked against a controlled copy.
#[rustfmt::skip]
const WRENCH_CLEARANCE_IN: [(&str, f64, f64, f64); 21] = [
    ("1/2", 1.25, 0.8125, 0.625), ("5/8", 1.5, 0.9375, 0.75), ("3/4", 1.75, 1.125, 0.8125),
    ("7/8", 2.0625, 1.25, 0.9375), ("1", 2.25, 1.375, 1.0625), ("1-1/8", 2.5, 1.5, 1.125),
    ("1-1/4", 2.8125, 1.75, 1.25), ("1-3/8", 3.0625, 1.875, 1.375), ("1-1/2", 3.25, 2.0, 1.5),
    ("1-5/8", 3.5, 2.125, 1.625), ("1-3/4", 3.75, 2.25, 1.75), ("1-7/8", 4.0, 2.375, 1.875),
    ("2", 4.25, 2.5, 2.0), ("2-1/4", 4.75, 2.75, 2.25), ("2-1/2", 5.25, 3.0625, 2.375),
    ("2-3/4", 5.75, 3.375, 2.625), ("3", 6.25, 3.625, 2.875), ("3-1/4", 6.625, 3.75, 3.0),
    ("3-1/2", 7.125, 4.125, 3.25), ("3-3/4", 7.625, 4.4375, 3.5), ("4", 8.125, 4.625, 3.625),
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoltTableRow {
    pub size_in: String,
    pub root_area_mm2: f64,
    /// Smallest bolt spacing, bolt to hub and bolt to edge, in.
    pub spacing_in: f64,
    pub to_hub_in: f64,
    pub to_edge_in: f64,
}

/// Every bolt size with its root area and wrench clearances.
pub fn list_bolt_table() -> Vec<BoltTableRow> {
    WRENCH_CLEARANCE_IN
        .iter()
        .map(|&(size, spacing_in, to_hub_in, to_edge_in)| BoltTableRow {
            size_in: size.into(),
            root_area_mm2: lookup_asme_bolt_spec_si(size).map_or(0.0, |(_, area)| area * 1e6),
            spacing_in,
            to_hub_in,
            to_edge_in,
        })
        .collect()
}

/// One bolt size the search may use, with its allowable stresses (they fall with the diameter).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BoltSizeOption {
    pub size_in: String,
    pub allowable_operating: CitedAllowableRecord,
    pub allowable_seating: CitedAllowableRecord,
    /// Bolt stress after tightening. None: tightening is not checked.
    pub assembly_stress_pa: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeSizingRequest {
    /// Loads, materials and gasket. Of the geometry, the bore, the wall at the pipe and the raised face
    /// height are kept; everything else is sized.
    pub input: FlangeViii2416Input,
    /// Bolt sizes to try. None: only the given flange is weighed and checked.
    pub bolt_options: Vec<BoltSizeOption>,
    /// Yield strength of the flange when the bolts are tightened.
    pub flange_yield_assembly_pa: f64,
    /// Highest share of any limit the flange may use, 0.5 to 1.
    pub max_utilization: f64,
    pub max_outside_diameter_m: Option<f64>,
    pub max_results: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeSizingCandidate {
    pub geometry: FlangeGeometrySpec,
    pub bolt_size_in: String,
    /// Finished weight of one flange in steel, without bolts.
    pub weight_kg: f64,
    /// Highest calculated value over its limit, and the rule it belongs to.
    pub utilization: f64,
    pub governing_rule_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FlangeSizingResult {
    /// Lightest first, at most one for each bolt size and count.
    pub candidates: Vec<FlangeSizingCandidate>,
    pub evaluated: usize,
    /// The flange in the request under the same loads, for comparison.
    pub given_weight_kg: f64,
    pub given_utilization: Option<f64>,
    /// The same for bolts tightened to `pcc1_target_bolt_stress_pa`.
    pub given_tightening_utilization: Option<f64>,
    /// Pipe wall at the weld: higher of hoop and axial stress (pressure, force and moment) over the
    /// allowable. Para. 4.16 does not cover it.
    pub pipe_wall_utilization: f64,
}

fn ceil_mm(m: f64) -> f64 {
    (m / MM - 1e-6).ceil() * MM
}

/// Weight of a weld neck flange: ring less bolt holes, raised face and tapered hub.
pub fn weld_neck_weight_kg(g: &FlangeGeometrySpec) -> f64 {
    let ring = |od: f64, id: f64, len: f64| 0.25 * PI * (od * od - id * id) * len;
    let (r_i, t) = (0.5 * g.bore_diameter_b_m, g.ring_thickness_t_m);
    let (r1, r0) = (r_i + g.hub_large_g1_m, r_i + g.hub_small_g0_m);
    let hub = PI * g.hub_length_h_m * ((r1 * r1 + r1 * r0 + r0 * r0) / 3.0 - r_i * r_i);
    let holes = g.bolt_count as f64 * ring(g.bolt_hole_dia_m, 0.0, t);
    STEEL_KG_M3
        * (ring(g.outside_diameter_a_m, g.bore_diameter_b_m, t) - holes
            + ring(g.raised_face_od_m, g.bore_diameter_b_m, g.raised_face_height_m)
            + hub)
}

/// Highest calculated value over its limit in either condition.
fn worst_rule(report: &FlangeViii2416Report) -> Option<(f64, &str)> {
    let (op, seat) = (report.operating.as_ref()?, report.seating.as_ref()?);
    op.rules
        .iter()
        .chain(&seat.rules)
        .map(|r| {
            let ratio = match r.verdict {
                FlangeRuleVerdict::Pass { utilization_ratio, .. } | FlangeRuleVerdict::Fail { utilization_ratio, .. } => {
                    utilization_ratio
                }
                FlangeRuleVerdict::Indeterminate { .. } => f64::INFINITY,
            };
            (ratio, r.rule_id.as_str())
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
}

/// Highest use of the flange when the bolts are tightened to `bolt_stress_pa`, and the limit it belongs to.
///
/// Para. 4.16 stops at the design bolt load, but bolts are tightened well above it. The seating stresses and
/// the rotation grow with the bolt load; here they get the limits of 4.16 with the yield strength in the place
/// of the allowable stress.
fn tightening_use(report: &FlangeViii2416Report, bolt_stress_pa: f64, yield_pa: f64) -> Option<(f64, &'static str)> {
    let (seat, loads) = (report.seating.as_ref()?, report.loads_and_moments.as_ref()?);
    let factor = bolt_stress_pa * loads.actual_bolt_area_ab_m2 / loads.design_seating_bolt_load_wgs_n;
    let stress = factor / yield_pa;
    [
        (stress * seat.hub_stress_sh_pa / 1.5, "BOLT_UP_SH"),
        (stress * seat.radial_stress_sr_pa, "BOLT_UP_SR"),
        (stress * seat.tangential_stress_st_pa, "BOLT_UP_ST"),
        (stress * seat.combined_sh_sr_avg_pa, "BOLT_UP_SH_SR"),
        (stress * seat.combined_sh_st_avg_pa, "BOLT_UP_SH_ST"),
        (factor * seat.rigidity_index_j, "BOLT_UP_RIGIDITY_J"),
    ]
    .map(|(v, id)| (if v.is_finite() { v.abs() } else { f64::INFINITY }, id))
    .into_iter()
    .max_by(|a, b| a.0.total_cmp(&b.0))
}

struct Search {
    input: FlangeViii2416Input,
    assembly_stress_pa: Option<f64>,
    yield_pa: f64,
    max_use: f64,
    evaluated: usize,
}

impl Search {
    /// Highest use and its rule for a ring of `t_mm`, or `None` if a limit or the bolt spacing is exceeded.
    fn passes(&mut self, t_mm: u32) -> Option<(f64, String)> {
        self.input.geometry.ring_thickness_t_m = t_mm as f64 * MM;
        self.evaluated += 1;
        let report = evaluate_flange_viii2_part4_416(&self.input);
        let loads = report.loads_and_moments.as_ref()?;
        let mut worst = worst_rule(&report)?;
        if let Some(stress) = self.assembly_stress_pa {
            let tightening = tightening_use(&report, stress, self.yield_pa)?;
            if tightening.0 > worst.0 {
                worst = tightening;
            }
        }
        let (use_, rule) = worst;
        (use_ <= self.max_use && loads.bolt_spacing_bs_m <= loads.bolt_spacing_max_m).then(|| (use_, rule.to_string()))
    }

    /// Thinnest ring that passes, in whole millimetres and no thicker than `limit_mm`. Leaves it in `input`.
    fn thinnest_ring(&mut self, limit_mm: u32) -> Option<(f64, String)> {
        let (mut fails, mut works) = (9, limit_mm);
        if works <= fails {
            return None;
        }
        let mut best = self.passes(works)?;
        while works - fails > 1 {
            let mid = (works + fails) / 2;
            match self.passes(mid) {
                Some(b) => (works, best) = (mid, b),
                None => fails = mid,
            }
        }
        self.input.geometry.ring_thickness_t_m = works as f64 * MM;
        Some(best)
    }
}

pub fn size_weld_neck_flange(req: &FlangeSizingRequest) -> Result<FlangeSizingResult, String> {
    let given = &req.input.geometry;
    if given.flange_type != FlangeType::WeldNeck {
        return Err("Only weld neck flanges can be sized.".into());
    }
    if !(0.5..=1.0).contains(&req.max_utilization) {
        return Err("The highest use of the limits must be between 50 and 100 %.".into());
    }
    if !(req.flange_yield_assembly_pa > 0.0) {
        return Err("The yield strength of the flange is missing.".into());
    }
    let (bore, g0) = (given.bore_diameter_b_m, given.hub_small_g0_m);
    let gasket_od = req.input.gasket.gasket_od_m;
    let facing_od = given.raised_face_od_m.min(gasket_od + 0.007).max(gasket_od);
    // Any roomy flange: the bolt area the loads ask for does not depend on the ring or the hub, and the
    // given flange may not fit a changed bore.
    let roomy = FlangeGeometrySpec {
        facing: FlangeFacing::RaisedFace,
        provenance: CatalogProvenance::FullyCustom { drawing_or_spec_ref: "Sized for the design loads".into() },
        outside_diameter_a_m: facing_od + 0.4,
        bolt_circle_c_m: facing_od + 0.2,
        ring_thickness_t_m: 0.05,
        raised_face_od_m: facing_od,
        hub_large_g1_m: g0,
        hub_length_h_m: 0.05,
        ..given.clone()
    };
    let mut search = Search {
        input: req.input.clone(),
        assembly_stress_pa: None,
        yield_pa: req.flange_yield_assembly_pa,
        max_use: req.max_utilization,
        evaluated: 0,
    };
    let mut candidates: Vec<FlangeSizingCandidate> = Vec::new();

    for option in &req.bolt_options {
        let Some(&(_, spacing, to_hub, to_edge)) = WRENCH_CLEARANCE_IN.iter().find(|c| c.0 == option.size_in) else {
            return Err(format!("Unknown bolt size '{}'.", option.size_in));
        };
        let (dia, root_area) = lookup_asme_bolt_spec_si(&option.size_in).ok_or("Unknown bolt size.")?;
        let (Some(_), Some(_)) =
            (option.allowable_operating.basic_allowable_pa, option.allowable_seating.basic_allowable_pa)
        else {
            continue;
        };
        search.input.bolt_allowable_operating = option.allowable_operating.clone();
        search.input.bolt_allowable_seating = option.allowable_seating.clone();
        search.assembly_stress_pa = option.assembly_stress_pa;
        let hole = dia + 0.125 * IN;
        // Heavy hex nut, half across the corners.
        let nut_corner = (1.5 * dia + 0.125 * IN) / 3f64.sqrt();

        search.input.geometry = roomy.clone();
        let report = evaluate_flange_viii2_part4_416(&search.input);
        let loads = match (report.loads_and_moments, report.overall_verdict) {
            (Some(loads), _) => loads,
            (None, FlangeRuleVerdict::Indeterminate { missing_or_blocking_inputs }) => {
                return Err(missing_or_blocking_inputs.join(" "));
            }
            _ => return Err("Para. 4.16 cannot be evaluated for these inputs.".into()),
        };
        let fewest = (loads.required_bolt_area_am_m2 / (root_area * req.max_utilization)).ceil() as u32;
        let fewest = fewest.div_ceil(4).max(1) * 4;

        for count in (0..BOLT_COUNT_STEPS).map(|k| fewest + 4 * k).filter(|&n| n <= MAX_BOLTS) {
            let mut best: Option<FlangeSizingCandidate> = None;
            for step in 0..=24 {
                // Hub at the ring from g0 to 4 g0, with a whole-millimetre outside diameter.
                let hub_od = ceil_mm(bore + 2.0 * g0 * (1.0 + 0.125 * step as f64));
                let g1 = 0.5 * (hub_od - bore);
                // Appendix 2, Fig. 2-4: at least a quarter of g1 and 5 mm.
                let fillet = (0.25 * g1).max(0.005);
                let circle = ceil_mm(
                    (hub_od + 2.0 * to_hub * IN)
                        .max(hub_od + 2.0 * (fillet + nut_corner))
                        .max(count as f64 * spacing * IN / PI)
                        .max(facing_od + hole + 0.003),
                );
                let outside = ceil_mm(circle + 2.0 * to_edge * IN);
                if req.max_outside_diameter_m.is_some_and(|max| outside > max + 1e-9) {
                    continue;
                }
                // A taper of at most 1 to 3, and room for the nut before the weld.
                let shortest = (3.0 * (g1 - g0)).max(1.5 * g0).max(1.5 * dia);
                for stretch in [1.0, 1.4, 2.0] {
                    search.input.geometry = FlangeGeometrySpec {
                        outside_diameter_a_m: outside,
                        bolt_circle_c_m: circle,
                        hub_large_g1_m: g1,
                        hub_length_h_m: ceil_mm(stretch * shortest),
                        hub_fillet_radius_m: fillet,
                        bolt_count: count,
                        bolt_nominal_dia_m: dia,
                        bolt_hole_dia_m: hole,
                        single_bolt_root_area_m2: root_area,
                        ..roomy.clone()
                    };
                    // A ring thicker than this would weigh more than the best so far.
                    let limit = best.as_ref().map_or(MAX_RING_MM, |b| {
                        let weigh = |t: f64| {
                            weld_neck_weight_kg(&FlangeGeometrySpec { ring_thickness_t_m: t, ..search.input.geometry.clone() })
                        };
                        let per_mm = weigh(0.002) - weigh(0.001);
                        (((b.weight_kg - weigh(0.0)) / per_mm).max(0.0) as u32).min(MAX_RING_MM)
                    });
                    if let Some((utilization, governing_rule_id)) = search.thinnest_ring(limit) {
                        let geometry = search.input.geometry.clone();
                        let weight_kg = weld_neck_weight_kg(&geometry);
                        if best.as_ref().map_or(true, |b| weight_kg < b.weight_kg) {
                            best = Some(FlangeSizingCandidate {
                                geometry,
                                bolt_size_in: option.size_in.clone(),
                                weight_kg,
                                utilization,
                                governing_rule_id,
                            });
                        }
                    }
                }
            }
            candidates.extend(best);
        }
    }
    candidates.sort_by(|a, b| a.weight_kg.total_cmp(&b.weight_kg));
    candidates.truncate(req.max_results);

    let given_report = evaluate_flange_viii2_part4_416(&req.input);
    let loads = &req.input.loads;
    let (od, area) = (bore + 2.0 * g0, PI * g0 * (bore + g0));
    let modulus = PI * (od.powi(4) - bore.powi(4)) / (32.0 * od);
    let pressure = loads.design_pressure_pa.max(0.0);
    let axial = (0.25 * PI * bore * bore * pressure + loads.external_axial_force_n.max(0.0)) / area
        + loads.external_bending_moment_nm.abs() / modulus;
    let hoop = pressure * (bore + g0) / (2.0 * g0);
    let allowable = req
        .input
        .neck_allowable_operating
        .as_ref()
        .unwrap_or(&req.input.flange_allowable_operating)
        .basic_allowable_pa
        .unwrap_or(f64::NAN);
    Ok(FlangeSizingResult {
        candidates,
        evaluated: search.evaluated,
        given_weight_kg: weld_neck_weight_kg(given),
        given_utilization: worst_rule(&given_report).map(|w| w.0),
        given_tightening_utilization: req
            .input
            .pcc1_target_bolt_stress_pa
            .and_then(|s| tightening_use(&given_report, s, req.flange_yield_assembly_pa))
            .map(|w| w.0),
        pipe_wall_utilization: axial.max(hoop) / allowable,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::code_checks::AsmeViii2Edition;
    use crate::flange_db::{resolve_catalog_flange, FlangeStandard, PipeSchedule};
    use crate::flange_viii2_416::{
        ExternalMomentMethod, FlangeDesignClass, FlangeDesignLoads416, GasketFacingColumn, GasketSpec416,
    };

    fn allowable(pa: f64) -> CitedAllowableRecord {
        CitedAllowableRecord {
            material_spec: Some("SA-105 / SA-193 B7".into()),
            grade: Some("test".into()),
            product_form: Some("test".into()),
            temperature_c: Some(200.0),
            basic_allowable_pa: Some(pa),
            source_citation: Some("ASME II-D".into()),
        }
    }

    fn request(nps: &str, class: u16, gasket_mm: (f64, f64), pressure_pa: f64, moment_nm: f64) -> FlangeSizingRequest {
        let geometry = resolve_catalog_flange(
            FlangeStandard::AsmeB165Ed2020, FlangeType::WeldNeck, nps, class, PipeSchedule::Sch40Std, None,
        )
        .unwrap();
        FlangeSizingRequest {
            input: FlangeViii2416Input {
                edition: Some(AsmeViii2Edition::Ed2023),
                design_class: FlangeDesignClass::Integral,
                geometry,
                gasket: GasketSpec416 {
                    description: "spiral wound".into(),
                    gasket_od_m: gasket_mm.1 * MM,
                    gasket_id_m: gasket_mm.0 * MM,
                    facing_column: GasketFacingColumn::ColumnIIFlatOrRf,
                    custom_b0_m: None,
                    gasket_factor_m: 3.0,
                    seating_stress_y_pa: 68.95e6,
                    self_energizing: false,
                },
                loads: FlangeDesignLoads416 {
                    design_pressure_pa: pressure_pa,
                    design_temperature_c: 200.0,
                    external_axial_force_n: 0.0,
                    external_bending_moment_nm: moment_nm,
                    external_moment_method: ExternalMomentMethod::Viii2Eq41616TorsionalReduction,
                },
                flange_allowable_operating: allowable(138.0e6),
                flange_allowable_seating: allowable(138.0e6),
                bolt_allowable_operating: allowable(172.0e6),
                bolt_allowable_seating: allowable(172.0e6),
                neck_allowable_operating: None,
                flange_modulus_operating_pa: Some(191.0e9),
                flange_modulus_seating_pa: Some(202.0e9),
                attachment_weld_qualified: true,
                pcc1_target_bolt_stress_pa: None,
                pcc1_nut_factor_k: None,
                pt_material_group: None,
            },
            bolt_options: WRENCH_CLEARANCE_IN
                .iter()
                .map(|c| BoltSizeOption {
                    size_in: c.0.into(),
                    allowable_operating: allowable(172.0e6),
                    allowable_seating: allowable(172.0e6),
                    assembly_stress_pa: None,
                })
                .collect(),
            flange_yield_assembly_pa: 250.0e6,
            max_utilization: 1.0,
            max_outside_diameter_m: None,
            max_results: 8,
        }
    }

    #[test]
    fn sized_flanges_pass_416_leave_wrench_room_and_carry_no_spare_thickness() {
        for (nps, class, gasket, pressure, moment) in [
            ("12", 300, (339.9, 374.7), 4.38e6, 0.0),
            ("12", 300, (339.9, 374.7), 4.38e6, 100.0e3),
            ("2", 600, (69.9, 85.9), 8.76e6, 0.0),
            ("24", 150, (628.7, 660.4), 0.3e6, 0.0),
        ] {
            let req = request(nps, class, gasket, pressure, moment);
            let result = size_weld_neck_flange(&req).unwrap();
            assert_eq!(result.candidates.len(), 8);
            assert!(result.candidates.windows(2).all(|w| w[0].weight_kg <= w[1].weight_kg));
            for c in &result.candidates {
                let g = &c.geometry;
                let mut input = req.input.clone();
                input.geometry = g.clone();
                let report = evaluate_flange_viii2_part4_416(&input);
                assert!(matches!(report.overall_verdict, FlangeRuleVerdict::Pass { .. }), "{nps}: {:?}", report.overall_verdict);
                let loads = report.loads_and_moments.unwrap();
                assert!(loads.bolt_spacing_bs_m <= loads.bolt_spacing_max_m);

                let (_, spacing, to_hub, to_edge) = *WRENCH_CLEARANCE_IN.iter().find(|w| w.0 == c.bolt_size_in).unwrap();
                let hub_od = g.bore_diameter_b_m + 2.0 * g.hub_large_g1_m;
                assert!(loads.bolt_spacing_bs_m >= spacing * IN - 1e-9);
                assert!(0.5 * (g.bolt_circle_c_m - hub_od) >= to_hub * IN - 1e-9);
                assert!(0.5 * (g.outside_diameter_a_m - g.bolt_circle_c_m) >= to_edge * IN - 1e-9);
                assert!(g.bolt_circle_c_m - g.bolt_hole_dia_m > input.gasket.gasket_od_m);
                assert!(g.hub_length_h_m >= 3.0 * (g.hub_large_g1_m - g.hub_small_g0_m) - 1e-9);

                // One millimetre less breaks a limit or the largest bolt spacing.
                input.geometry.ring_thickness_t_m -= MM;
                let thinner = evaluate_flange_viii2_part4_416(&input);
                let loads = thinner.loads_and_moments.as_ref().unwrap();
                assert!(
                    worst_rule(&thinner).unwrap().0 > 1.0 || loads.bolt_spacing_bs_m > loads.bolt_spacing_max_m
                        || g.ring_thickness_t_m < 0.0105,
                    "{nps}: {} mm",
                    g.ring_thickness_t_m * 1e3
                );
            }
        }
    }

    #[test]
    fn harder_duty_or_a_lower_limit_gives_a_heavier_flange() {
        let lightest = |req: &FlangeSizingRequest| size_weld_neck_flange(req).unwrap().candidates[0].weight_kg;
        let base = request("12", 300, (339.9, 374.7), 4.38e6, 0.0);
        let with_margin = FlangeSizingRequest { max_utilization: 0.8, ..base.clone() };
        let mut other_pressure = base.clone();
        other_pressure.input.loads.design_pressure_pa = 6.0e6;
        assert!(lightest(&with_margin) > lightest(&base));
        assert!(lightest(&other_pressure) > lightest(&base));
        assert!(lightest(&request("12", 300, (339.9, 374.7), 4.38e6, 100.0e3)) > lightest(&base));
    }

    /// Tightening is the gasket seating check at a higher bolt load, so 4.16 itself can confirm it.
    #[test]
    fn tightening_the_bolts_asks_for_a_stiffer_flange() {
        // Bolts of 1 in. and more have area to spare here, so tightening loads the flange well above its design load.
        let mut base = request("12", 300, (339.9, 374.7), 4.38e6, 0.0);
        base.bolt_options.drain(..4);
        let mut tightened = base.clone();
        for option in &mut tightened.bolt_options {
            option.assembly_stress_pa = Some(362.0e6);
        }
        let plain = size_weld_neck_flange(&base).unwrap().candidates.remove(0);
        let best = size_weld_neck_flange(&tightened).unwrap().candidates.remove(0);
        assert!(best.weight_kg > plain.weight_kg);

        let mut input = base.input.clone();
        input.geometry = plain.geometry;
        let (plain_use, _) = tightening_use(&evaluate_flange_viii2_part4_416(&input), 362.0e6, 250.0e6).unwrap();
        input.geometry = best.geometry;
        let normal = evaluate_flange_viii2_part4_416(&input);
        let (use_, rule) = tightening_use(&normal, 362.0e6, 250.0e6).unwrap();
        assert!(plain_use > 1.0 && use_ <= 1.0 && rule.starts_with("BOLT_UP_"), "{plain_use} {use_}");

        // Gasket seating at a design bolt stress of 362 MPa, with bolts that only just carry it.
        let loads = normal.loads_and_moments.unwrap();
        // Wgs = (Am + Ab) / 2 Sbg = Ab 362 MPa.
        input.bolt_allowable_seating.basic_allowable_pa =
            Some(2.0 * 362.0e6 * loads.actual_bolt_area_ab_m2 / (loads.required_bolt_area_am_m2 + loads.actual_bolt_area_ab_m2));
        let hot = evaluate_flange_viii2_part4_416(&input).seating.unwrap();
        let direct = [
            hot.hub_stress_sh_pa / 1.5, hot.radial_stress_sr_pa, hot.tangential_stress_st_pa,
            hot.combined_sh_sr_avg_pa, hot.combined_sh_st_avg_pa, hot.rigidity_index_j * 250.0e6,
        ]
        .iter()
        .fold(0.0f64, |a, b| a.max(b.abs()))
            / 250.0e6;
        assert!((direct / use_ - 1.0).abs() < 1e-6, "{direct} {use_}");
    }

    #[test]
    fn says_why_nothing_can_be_sized() {
        let base = request("12", 300, (339.9, 374.7), 4.38e6, 0.0);
        // Too small an outside diameter is an empty answer, not an error.
        let tight = FlangeSizingRequest { max_outside_diameter_m: Some(0.40), ..base.clone() };
        assert!(size_weld_neck_flange(&tight).unwrap().candidates.is_empty());
        let mut no_allowable = base.clone();
        no_allowable.input.flange_allowable_operating.basic_allowable_pa = None;
        assert!(size_weld_neck_flange(&no_allowable).unwrap_err().contains("flange_allowable_operating"));
        assert!(size_weld_neck_flange(&FlangeSizingRequest { max_utilization: 1.2, ..base }).is_err());
    }

    /// ASME B16.5 lists about 64 kg (142 lb) for an NPS 12 Class 300 weld neck flange.
    #[test]
    fn weight_matches_a_listed_standard_flange() {
        let weight = weld_neck_weight_kg(&request("12", 300, (339.9, 374.7), 4.38e6, 0.0).input.geometry);
        assert!((weight / 64.0 - 1.0).abs() < 0.08, "{weight}");
    }
}
