import type {
  BoltAndMomentSummary416,
  FlangeContactStepResult,
  FlangeContactStudyReport,
  FlangeRuleCheckResult,
  FlangeStressState416,
  FlangeTet10Mesh,
  FlangeViii2416Report,
  Part5SclLinearizedResult,
} from "@g3d/core-contracts";
import type { FlangeDesign } from "../state/flangeTypes";

export type CheckStatus = "pass" | "fail" | "open";
export type CheckUnit = "MPa" | "mm²" | "kN" | "deg" | "%" | "";

export interface ComparisonRow {
  label: string;
  basis: string;
  unit: CheckUnit;
  calculated: number | null;
  /** The limit in the same unit. `min` limits are met from above. */
  limit: number | null;
  limitKind: "max" | "min";
  utilization: number | null;
  status: CheckStatus;
}

export interface ComparisonGroup {
  id: "rating" | "operating" | "seating" | "feaOperating" | "feaSeating";
  title: string;
  note?: string;
  rows: ComparisonRow[];
}

const FINITE = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

function row(
  label: string, basis: string, unit: CheckUnit, calculated: number | null, limit: number | null,
  limitKind: "max" | "min" = "max",
): ComparisonRow {
  if (!FINITE(calculated) || !FINITE(limit)) {
    return { label, basis, unit, calculated, limit, limitKind, utilization: null, status: "open" };
  }
  const value = Math.abs(calculated);
  const utilization = limitKind === "max" ? (limit > 0 ? value / limit : Infinity) : value > 0 ? limit / value : Infinity;
  return { label, basis, unit, calculated, limit, limitKind, utilization, status: utilization <= 1 + 1e-9 ? "pass" : "fail" };
}

const RULE_LABELS: [suffix: string, label: string, basis: string][] = [
  ["BOLT_AREA", "Bolt area: required against fitted", "4.16.6, Am ≤ Ab"],
  ["SH_SR", "(SH + SR) / 2", "4.16.10, ≤ Sf"],
  ["SH_ST", "(SH + ST) / 2", "4.16.10, ≤ Sf"],
  ["_SH", "SH, longitudinal hub stress", "4.16.10, ≤ min(1.5 Sf, 2.5 Sn)"],
  ["_SR", "SR, radial flange stress", "4.16.10, ≤ Sf"],
  ["_ST", "ST, tangential flange stress", "4.16.10, ≤ Sf"],
  ["RIGIDITY_J", "Rigidity index J", "4.16.11, ≤ 1.0"],
];

export const ruleLabel = (ruleId: string): string => RULE_LABELS.find(([suffix]) => ruleId.endsWith(suffix))?.[1] ?? ruleId;

function ruleRow(rule: FlangeRuleCheckResult): ComparisonRow {
  const [, label, basis] = RULE_LABELS.find(([suffix]) => rule.ruleId.endsWith(suffix)) ?? ["", rule.ruleId, rule.ruleCitation];
  const factor = rule.quantity === "areaM2" ? 1e6 : rule.quantity === "stressPa" ? 1e-6 : 1;
  const scale = (v: number | null) => (v === null ? null : v * factor);
  return {
    label,
    basis,
    unit: rule.quantity === "areaM2" ? "mm²" : rule.quantity === "stressPa" ? "MPa" : "",
    calculated: scale(rule.calculatedValue),
    limit: scale(rule.allowableValue),
    limitKind: "max",
    utilization: "utilization_ratio" in rule.verdict ? rule.verdict.utilization_ratio : null,
    status: rule.verdict.status === "indeterminate" ? "open" : rule.verdict.status,
  };
}

const SCL_LABELS: Record<string, string> = {
  SCL_WN_HUB_RING_JUNCTION: "Hub at the ring",
  SCL_WN_HUB_SMALL_END: "Hub at the pipe",
  SCL_RING_MIDPLANE: "Ring between hub and bolts",
  SCL_RING_AT_HUB_OD: "Ring at the hub outside",
  SCL_RING_AT_BORE: "Ring at the bore",
  SCL_SW_FILLET_THROAT: "Socket fillet weld throat",
  SCL_SW_ADJACENT_PIPE_WALL: "Pipe beside the socket weld",
};
export const sclLabel = (id: string): string => SCL_LABELS[id] ?? id.replace(/^SCL_/, "").replaceAll("_", " ").toLowerCase();

const linearizedMax = (s: Part5SclLinearizedResult) => Math.max(s.membranePlusBendingStartPa, s.membranePlusBendingEndPa);

/** Energy error above which the solver asks for a finer mesh. */
export const MESH_ERROR_TARGET_PCT = 5;

/** K_R of the rigidity rule 4.16.11 for integral flanges. J is the calculated rotation divided by it. */
const RIGIDITY_ROTATION_DEG = 0.3;

function feaRows(
  step: FlangeContactStepResult, stressPa: number | null, rangePa: number | null,
  gasket: { reactionN: number; requiredN: number | null; basis: string },
): ComparisonRow[] {
  const mpa = (v: number | null) => (v === null ? null : v / 1e6);
  return [
    ...step.part5SclResults
      .filter((s) => s.classification === "primaryMembraneBending")
      .flatMap((s) => [
        row(`${sclLabel(s.sclId)}: membrane`, "Part 5, PL ≤ 1.5 S", "MPa", s.membraneVonMisesPa / 1e6, mpa(stressPa === null ? null : 1.5 * stressPa)),
        row(`${sclLabel(s.sclId)}: membrane + bending`, "Part 5, PL + Pb + Q ≤ 3 S", "MPa", linearizedMax(s) / 1e6, mpa(rangePa === null ? null : 3 * rangePa)),
      ]),
    row("Load on the gasket", gasket.basis, "kN", gasket.reactionN / 1e3, gasket.requiredN === null ? null : gasket.requiredN / 1e3, "min"),
  ];
}

function boltSpacingNote(loads: BoltAndMomentSummary416 | null): string | undefined {
  if (!loads || loads.boltSpacingFactorBsc <= 1) return undefined;
  const mm = (m: number) => `${(m * 1e3).toFixed(0)} mm`;
  const above = loads.boltSpacingBsM > loads.boltSpacingMaxM ? ` This is above the maximum spacing of ${mm(loads.boltSpacingMaxM)}.` : "";
  return `Bolts are ${mm(loads.boltSpacingBsM)} apart, so the flange moments carry the spacing factor ${loads.boltSpacingFactorBsc.toFixed(2)}.${above}`;
}

/** Every calculated value against its limit, in the order an engineer reads the calculation. */
export function buildCodeComparison(
  design: FlangeDesign,
  report: FlangeViii2416Report,
  contact: FlangeContactStudyReport | null,
): ComparisonGroup[] {
  const groups: ComparisonGroup[] = [];
  const pt = report.b165PtRatingCheck;
  const rated = "rated_working_pressure_pa" in pt ? pt.rated_working_pressure_pa / 1e6 : null;
  const { externalAxialForceN, externalBendingMomentNm } = design.input416.loads;
  const pipingLoads = externalAxialForceN !== 0 || externalBendingMomentNm !== 0;
  const equivalent = "external_equivalent_pressure_pa" in pt ? pt.external_equivalent_pressure_pa / 1e6 : null;
  // A flange that is not from a standard has no pressure-temperature rating.
  if (design.entry) groups.push({
    id: "rating",
    title: `${design.entry.standard === "asmeB165Ed2020" ? "B16.5" : "B16.47"} pressure-temperature rating`,
    note: "reason" in pt
      ? pt.reason
      : pipingLoads
        ? "The equivalent pressure of piping loads is a conservative estimate. A joint above the rating can still pass the 4.16 check."
        : undefined,
    rows: [
      row("Design pressure", `Class ${design.entry.pressureClass}, Group ${design.flangeMaterial.entry.ptGroup}, ${design.input416.loads.designTemperatureC} °C`,
        "MPa", design.pressurePa / 1e6, rated),
      ...(pipingLoads
        ? [row("Design pressure with piping loads", "P + 16 M / πG³ + 4 F / πG²", "MPa",
          equivalent === null ? null : Math.max(design.pressurePa / 1e6, 0) + equivalent, rated)]
        : []),
    ],
  });
  if (report.operating) {
    groups.push({
      id: "operating", title: "VIII-2 Para. 4.16, operating", note: boltSpacingNote(report.loadsAndMoments),
      rows: report.operating.rules.map(ruleRow),
    });
  }
  if (report.seating) groups.push({ id: "seating", title: "VIII-2 Para. 4.16, gasket seating", rows: report.seating.rules.map(ruleRow) });
  if (contact) {
    const sHot = design.flangeMaterial.operating.basicAllowablePa;
    const sCold = design.flangeMaterial.ambient.basicAllowablePa;
    const loads = report.loadsAndMoments;
    const seatingN = loads && Math.PI * loads.effectiveSeatingWidthBM * loads.gasketReactionDiaGM * design.gasket.seatingStressYPa;
    const reaction = (step: FlangeContactStepResult) => step.gasket.totalGasketReactionN / contact.sectorFraction;
    const mean = sHot !== null && sCold !== null ? 0.5 * (sHot + sCold) : null;
    groups.push(
      { id: "feaOperating", title: "3D FEA, operating", rows: feaRows(contact.step2Operating, sHot, mean, {
        reactionN: reaction(contact.step2Operating), requiredN: loads?.gasketCompressionHpN ?? null, basis: "4.16.6, ≥ 2b π G m P",
      }) },
      { id: "feaSeating", title: "3D FEA, bolt-up", rows: feaRows(contact.step1BoltSeating, sCold, sCold, {
        reactionN: reaction(contact.step1BoltSeating), requiredN: seatingN, basis: "4.16.6, ≥ π b G y",
      }) },
    );
  }
  return groups;
}

export interface RuleVersusFeaRow {
  label: string;
  unit: CheckUnit;
  rule: number;
  fea: number;
  limit: number | null;
}

/** The 4.16 formula stresses beside the same linearized stresses of the 3D model. */
export function buildRuleVersusFea(
  report: FlangeViii2416Report,
  contact: FlangeContactStudyReport,
  condition: "operating" | "seating",
): RuleVersusFeaRow[] {
  const state: FlangeStressState416 | null = report[condition];
  const step = condition === "operating" ? contact.step2Operating : contact.step1BoltSeating;
  const loads = report.loadsAndMoments;
  if (!state || !loads) return [];
  const scl = (id: string) => step.part5SclResults.find((s) => s.sclId === id);
  const limit = (suffix: string) => {
    const pa = state.rules.find((r) => r.ruleId.endsWith(suffix) && !/SH_S[RT]$/.test(r.ruleId))?.allowableValue;
    return FINITE(pa) ? pa / 1e6 : null;
  };
  const out: RuleVersusFeaRow[] = [{
    label: "Total bolt load",
    unit: "kN",
    rule: (condition === "operating" ? loads.operatingBoltLoadWoN : loads.designSeatingBoltLoadWgsN) / 1e3,
    fea: step.full360BoltLoadN / 1e3,
    limit: null,
  }];
  const hub = scl("SCL_WN_HUB_RING_JUNCTION");
  const ringHub = scl("SCL_RING_AT_HUB_OD");
  const ringBore = scl("SCL_RING_AT_BORE");
  if (hub) out.push({ label: "SH", unit: "MPa", rule: Math.abs(state.hubStressShPa) / 1e6, fea: Math.abs(hub.cylMbEndRrTtZzPa[2]) / 1e6, limit: limit("_SH") });
  if (ringHub) out.push({ label: "SR", unit: "MPa", rule: Math.abs(state.radialStressSrPa) / 1e6, fea: Math.abs(ringHub.cylMbStartRrTtZzPa[0]) / 1e6, limit: limit("_SR") });
  if (ringBore) out.push({ label: "ST", unit: "MPa", rule: Math.abs(state.tangentialStressStPa) / 1e6, fea: Math.abs(ringBore.cylMbStartRrTtZzPa[1]) / 1e6, limit: limit("_ST") });
  out.push({ label: "Rotation", unit: "deg", rule: Math.abs(state.rigidityIndexJ) * RIGIDITY_ROTATION_DEG, fea: Math.abs(step.flangeRotationDeg), limit: RIGIDITY_ROTATION_DEG });
  return out;
}

export interface QualityRow {
  label: string;
  value: string;
  target: string;
  ok: boolean;
}

export function meshQualityRows(mesh: FlangeTet10Mesh): QualityRow[] {
  const q = mesh.qualityAudit;
  return [
    { label: "Inverted elements", value: String(q.invertedTetCount), target: "0", ok: q.invertedTetCount === 0 },
    { label: "Unmatched inner faces", value: String(q.nonConformingInteriorFaceCount), target: "0", ok: q.nonConformingInteriorFaceCount === 0 },
    { label: "Lowest scaled Jacobian", value: q.minScaledJacobian.toFixed(3), target: "> 0.01", ok: q.minScaledJacobian > 0.01 },
    { label: "Load and support faces", value: q.allRequiredRegionsNonEmpty ? "all found" : "missing", target: "all found", ok: q.allRequiredRegionsNonEmpty },
    ...(q.swGapVerifiedUnfused === null
      ? []
      : [{ label: "Socket gap left open", value: `${((q.swAxialGapMeasuredM ?? 0) * 1e3).toFixed(2)} mm`, target: "open", ok: q.swGapVerifiedUnfused }]),
  ];
}

export function solutionQualityRows(step: FlangeContactStepResult): QualityRow[] {
  const zz = step.zzErrorAudit.globalEnergyErrorPercent;
  return [
    { label: "Contact converged", value: step.converged ? `yes, ${step.contactIterations} passes` : "no", target: "yes", ok: step.converged },
    { label: "Force balance error", value: step.equilibriumResidual.toExponential(1), target: "< 1e-3", ok: step.equilibriumResidual < 1e-3 },
    { label: "Mesh error (ZZ energy)", value: `${zz.toFixed(1)} %`, target: `≤ ${MESH_ERROR_TARGET_PCT} %`, ok: step.zzErrorAudit.meets5pctSignoffTarget },
  ];
}

const csvCell = (v: string | number | null) => {
  const text = v === null ? "" : String(v);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function comparisonToCsv(groups: ComparisonGroup[]): string {
  const lines = [["Group", "Check", "Basis", "Calculated", "Limit", "Limit type", "Unit", "Utilization", "Result"]];
  for (const g of groups) {
    for (const r of g.rows) {
      lines.push([
        g.title, r.label, r.basis, r.calculated === null ? "" : r.calculated.toPrecision(5), r.limit === null ? "" : r.limit.toPrecision(5),
        r.limitKind, r.unit, r.utilization === null ? "" : r.utilization.toFixed(4), r.status,
      ]);
    }
  }
  return `${lines.map((l) => l.map(csvCell).join(",")).join("\n")}\n`;
}
