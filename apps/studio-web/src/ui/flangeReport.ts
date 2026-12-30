import { flangeBoreM, slipOnFrontLegM } from "@g3d/core-contracts";
import type { FlangeContactStepResult, FlangeContactStudyReport, FlangeTet10Mesh, FlangeViii2416Report } from "@g3d/core-contracts";
import type { FlangeDesign, FlangeReportInfo, FlangeUnits, LoadCase3d, LoadCaseCheck, MeshCheckResult, PressureLimits, PressureTest } from "../state/flangeTypes";
import {
  buildCodeComparison, MESH_ERROR_TARGET_PCT, meshQualityRows, sclLabel, solutionQualityRows,
  type CheckStatus, type ComparisonGroup, type QualityRow,
} from "./flangeCodeComparison";
import { acceptedByRating } from "./flangeDefaults";
import { describeMesh, meshConfigOf, meshKey, newCoverMm } from "./flangeDesign";
import { pipeWallCounts, pipingText } from "./flangePiping";
import { TEST_RULES, testFormula } from "./flangePressureTest";
import { sectionDrawing, stressPlot } from "./flangeReportDrawings";
import { formatNumber, formulaHtml, symbolHtml, workedCalculation, type CalcSection } from "./flangeWorkedCalc";
import { show, showLength, unitName } from "./flangeUnits";

export interface FlangeReportInput {
  info: FlangeReportInfo;
  design: FlangeDesign;
  report: FlangeViii2416Report;
  /** Results of this very design, or null. */
  contact: FlangeContactStudyReport | null;
  mesh: FlangeTet10Mesh | null;
  meshCheck: MeshCheckResult | null;
  weightKg: number | null;
  units: FlangeUnits;
  limits: PressureLimits | null;
  loadCases: LoadCaseCheck[];
  loadCase3d: Record<string, LoadCase3d>;
  /** The pressure test, where it is switched on, with its checks. */
  test?: PressureTest | null;
  testProblem?: string | null;
  testGroups?: ComparisonGroup[];
  date: Date;
}

const esc = (v: string | number) =>
  String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Cells are HTML; text from outside has to go through `esc`. */
const table = (head: string[], rows: string[][], cls = "") =>
  `<table class="${cls}">${head.some(Boolean) ? `<thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead>` : ""}<tbody>${
    rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
const fixed = (v: number, digits = 1) => v.toFixed(digits);
const percent = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(0)} %`);

const STATUS_TEXT: Record<CheckStatus, string> = { pass: "Pass", fail: "Fail", open: "Not decided" };
const badge = (s: CheckStatus) => `<strong class="${s}">${STATUS_TEXT[s]}</strong>`;
const worstOf = (states: CheckStatus[]): CheckStatus =>
  states.includes("fail") ? "fail" : states.includes("open") || states.length === 0 ? "open" : "pass";
const statusOf = (value: number, limit: number): CheckStatus =>
  !Number.isFinite(value) || !Number.isFinite(limit) ? "open" : value <= limit * (1 + 1e-9) ? "pass" : "fail";

/** The value in its metric unit, or converted. */
const quantity = (v: number, unit: string, units: FlangeUnits) =>
  units === "us" && unitName(unit, units) !== unit ? show(v, unit, units) : `${formatNumber(v)} ${unit}`;

const checkTable = (g: ComparisonGroup, units: FlangeUnits) =>
  table(["Check", "Basis", "Calculated", "Limit", "Used", "Result"], g.rows.map((r) => [
    esc(r.label), esc(r.basis),
    r.calculated === null ? "—" : quantity(r.calculated, r.unit, units),
    r.limit === null ? "—" : `${r.limitKind === "min" ? "≥ " : ""}${quantity(r.limit, r.unit, units)}`,
    percent(r.utilization), badge(r.status),
  ]), "checks");

const calcTable = (s: CalcSection) =>
  `<h3>${s.title}</h3>${s.note ? `<p>${s.note}</p>` : ""}` +
  table(["", "Formula", "Result"], s.steps.map((c) => {
    const formula = formulaHtml(c.expr);
    const numbers = formulaHtml(c.expr, c.values);
    return [
      `<b>${symbolHtml(c.symbol)}</b><small>${esc(c.meaning)}</small>`,
      `${formula}${numbers === formula ? "" : `<small>= ${numbers}</small>`}`,
      `${formatNumber(c.value)} ${c.unit}`,
    ];
  }), "calc");

const qualityTable = (rows: QualityRow[]) =>
  table(["Check", "Value", "Target", ""], rows.map((r) => [esc(r.label), esc(r.value), esc(r.target), r.ok === null ? "Information" : r.ok ? "OK" : `<strong class="open">Check</strong>`]));

function resultsByStep({ step1BoltSeating: bolt, step2Operating: op, sectorFraction }: FlangeContactStudyReport, units: FlangeUnits): string {
  const [mpa, kn] = [(v: number) => show(v / 1e6, "MPa", units), (v: number) => show(v / 1e3, "kN", units)];
  const rows: [string, (s: FlangeContactStepResult) => string][] = [
    [bolt.blindCover ? "Highest von Mises stress, flange" : "Highest von Mises stress", (s) => mpa(s.maxVonMisesPa)],
    ...(bolt.blindCover ? [
      ["Highest von Mises stress, blind cover", (s) => (s.blindCover ? mpa(s.blindCover.maxVonMisesPa) : "—")],
      ["Blind cover bends out at its middle", (s) => (s.blindCover ? showLength(s.blindCover.centerDeflectionM, units, 3) : "—")],
      ["Blind cover rotation at the rim", (s) => (s.blindCover ? `${fixed(s.blindCover.rimRotationDeg, 3)}°` : "—")],
    ] as [string, (s: FlangeContactStepResult) => string][] : []),
    ["Largest movement", (s) => showLength(s.maxDisplacementM, units, 3)],
    ["Flange rotation", (s) => `${fixed(s.flangeRotationDeg, 3)}°`],
    ["Total bolt load", (s) => kn(s.full360BoltLoadN)],
    ["Average bolt stress", (s) => mpa(s.averageBoltStressPa)],
    ["Load on the gasket", (s) => kn(s.gasket.totalGasketReactionN / sectorFraction)],
    ["Gasket pressure, lowest / mean / highest", (s) =>
      [s.gasket.minContactPressurePa, s.gasket.meanContactPressurePa, s.gasket.maxContactPressurePa].map(mpa).join(" / ")],
    ["Gasket area lifted off", (s) => `${fixed(s.gasket.liftedAreaFraction * 100)} %`],
  ];
  return table(["", "Bolt-up", "Operating"], rows.map(([label, value]) => [label, value(bolt), value(op)]));
}

function meshCheckHtml(check: MeshCheckResult, units: FlangeUnits): string {
  const worst = check.lines.reduce((m, l) => Math.max(m, Math.abs(l.change)), 0) * 100;
  return `<h3>Mesh check, operating, membrane + bending</h3>` +
    table(["Location", "This mesh", `${check.second === "finer" ? "Finer" : "Coarser"} mesh`, "Change"], check.lines.map((l) => [
      esc(sclLabel(l.sclId)), show(l.runPa / 1e6, "MPa", units), show(l.secondPa / 1e6, "MPa", units), `${l.change >= 0 ? "+" : "−"}${fixed(Math.abs(l.change) * 100)} %`,
    ])) +
    `<p>Second mesh: ${check.second} ${esc(check.where)}, ${check.equations.map((v) => v.toLocaleString("en")).join(" against ")} equations. The largest change is ${fixed(worst)} %${
      worst <= MESH_ERROR_TARGET_PCT ? ", so this mesh is fine enough for these lines." : ". Use smaller elements before relying on these stresses."}</p>`;
}

/** The steps of the 4.16 calculation that the test pressure changes. */
const TEST_STEPS = ["H", "Hp", "Wo", "WE", "Am", "HD", "HT", "HG", "MoE", "MP", "Mo", "SHo", "SRo", "STo", "Jo", "tco"];

function pressureTestHtml(t: PressureTest, groups: ComparisonGroup[], units: FlangeUnits): string {
  const mpa = (pa: number) => quantity(pa / 1e6, "MPa", units);
  const { design: d } = t;
  const calc = workedCalculation(d, t.report);
  const steps = calc?.sections.flatMap((s) => s.steps).filter((s) => TEST_STEPS.includes(s.symbol)) ?? [];
  return table([], [
    ["Test", `With ${t.gas ? "gas" : "water"} at ${mpa(t.pressurePa)} and ${show(t.temperatureC, "°C", units, 0)}`],
    ["Smallest test pressure", t.smallestPa === null ? "Not known, an allowable stress is missing"
      : `${mpa(t.smallestPa)}<small>${esc(TEST_RULES[t.code].label)} ${TEST_RULES[t.code][t.gas ? "gas" : "water"].paragraph}: ${esc(testFormula(t))}, with P = ${mpa(Math.abs(t.designPressurePa))} and ST/S = ${formatNumber(t.stressRatio!)}</small>`],
    ["Yield strength of the flange, S<sub>y</sub>", mpa(t.yieldPa)],
    ["Other side of the joint", d.spec.blindCover ? `Blind cover, ${showLength(d.spec.blindCover.thicknessM, units)} thick${t.addedCover ? ", for the test only" : ""}` : "The same flange"],
    ["Loads from the piping", pipingLoadsOf(d) ? "As in service" : "None"],
    ["Bolts", "Tightened as in service"],
  ]) + groups.map((g) => `<h3>${esc(g.title)}</h3>${checkTable(g, units)}${g.note ? `<p>${esc(g.note)}</p>` : ""}`).join("") +
    (steps.length > 0 ? `<p>The formulas are those of the calculation above, with the test pressure. S<sub>fo</sub> is the share of the yield strength allowed in a test and S<sub>bo</sub> twice the design stress of the bolts. Values that the test does not change are in that calculation.</p>${
      calcTable({ title: "Steps with the test pressure", steps })}${calc!.largestDifference < 1e-6 ? "" : `<p><strong class="fail">These steps differ from the solver. Do not use this report before that is explained.</strong></p>`}` : "");
}

const pipingLoadsOf = (d: FlangeDesign): boolean =>
  d.input416.loads.externalAxialForceN !== 0 || d.input416.loads.externalBendingMomentNm !== 0 || d.piping.shearN !== 0 || d.piping.torsionNm !== 0;

/** Two short rows side by side. */
const pairs = (rows: string[][]) => {
  const half = Math.ceil(rows.length / 2);
  return rows.slice(0, half).map((r, i) => [...r, ...(rows[half + i] ?? ["", "", ""])]);
};

const SECTOR = { singleBoltHalfSector: "Half a bolt pitch", halfModel180: "Half flange", fullModel360: "Full flange" } as const;

const STYLE = `
@page{size:A4;margin:16mm 14mm 18mm}
*{box-sizing:border-box}
body{font:10.5pt/1.45 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#0f172a;max-width:190mm;margin:10mm auto;padding:0 5mm;background:#fff}
h1{font-size:17pt;margin:0 0 1mm}h2{font-size:13pt;margin:8mm 0 2mm;padding-bottom:1mm;border-bottom:1.5px solid #334155;break-after:avoid}
h3{font-size:10.5pt;margin:5mm 0 1mm;break-after:avoid}p{margin:1.5mm 0}ul{margin:1.5mm 0;padding-left:5mm}
table{width:100%;border-collapse:collapse;margin:1.5mm 0;font-size:9pt}th,td{border:1px solid #cbd5e1;padding:1mm 1.8mm;text-align:left;vertical-align:top}
th{background:#f1f5f9;font-weight:600}thead{display:table-header-group}tr{break-inside:avoid}
small{display:block;color:#475569;font-size:8pt}.calc td:first-child{width:27%}.calc td:last-child{width:22%;text-align:right;white-space:nowrap}
.given td:nth-child(3n){text-align:right;white-space:nowrap}.checks td:nth-child(2){white-space:nowrap}.checks td:nth-child(n+3){text-align:right;white-space:nowrap}.pass{color:#166534}.fail{color:#b91c1c}.open{color:#b45309}
.notice{border:1.5px solid #b45309;background:#fffbeb;padding:2mm 3mm;margin:3mm 0}.sign td{height:13mm;width:25%}
.figure{break-inside:avoid;margin:2mm 0}.figure svg{width:100%;max-width:150mm;max-height:115mm;display:block;margin:auto}.pair{display:grid;grid-template-columns:1fr 1fr;gap:4mm;break-inside:avoid}
svg text{font:11px system-ui,Arial,sans-serif;fill:#0f172a}.thin{stroke:#64748b;stroke-width:.7;fill:none}.dim{stroke:#0f172a;stroke-width:1;fill:none;marker-start:url(#tip);marker-end:url(#tip)}.axis{stroke:#b91c1c;stroke-width:.9;stroke-dasharray:9 3 2 3}
.bar{position:sticky;top:0;background:#fff;padding:2mm 0;text-align:right}.bar button{font:inherit;padding:1.5mm 4mm;cursor:pointer}
@media print{body{margin:0;padding:0;max-width:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bar{display:none}}`;

export function buildFlangeReportHtml(input: FlangeReportInput): string {
  const { info, design: d, report, contact, mesh, meshCheck, units, limits } = input;
  const { spec: g, gasket, flangeMaterial: fm, boltMaterial: bm } = d;
  const slipOn = g.flangeType === "slipOn";
  const groove = g.facing === "ringTypeJoint" ? g.rtjGroove : null;
  const { loads } = d.input416;
  const cover = g.blindCover;
  const groups = buildCodeComparison(d, report, contact, units);
  const group = (id: ComparisonGroup["id"]) => groups.find((x) => x.id === id);
  const state = (x: ComparisonGroup | undefined) => (x ? worstOf(x.rows.map((r) => r.status)) : "open");
  const calc = workedCalculation(d, report);
  const rules: CheckStatus = report.overallVerdict.status === "indeterminate" ? "open" : report.overallVerdict.status;
  const ruleRows = [group("operating"), group("seating")].flatMap((x) =>
    (x?.rows ?? []).map((r) => ({ ...r, when: x!.id === "seating" ? "gasket seating" : "operating" })));
  const governing = ruleRows.reduce<(typeof ruleRows)[number] | null>((a, b) => ((b.utilization ?? 0) > (a?.utilization ?? 0) ? b : a), null);
  const tight = calc?.tightening;
  const wall = group("pipeWall");
  const tightUse = tight ? tight.checks.map((c) => c.value / c.limit) : [];
  const fea = [group("feaOperating"), group("feaSeating")].filter((x) => x !== undefined);
  const meshErrorPct = contact
    ? Math.max(contact.step1BoltSeating.zzErrorAudit.globalEnergyErrorPercent, contact.step2Operating.zzErrorAudit.globalEnergyErrorPercent)
    : 0;
  const rotationDeg = contact ? Math.max(contact.step1BoltSeating.flangeRotationDeg, contact.step2Operating.flangeRotationDeg) : 0;
  const pcc1 = report.pcc1AssemblyPreload;
  const lm = report.loadsAndMoments;
  const mm = (v: number, digits = 1) => showLength(v, units, digits);
  const mpa = (v: number | null) => show(v === null ? null : v / 1e6, "MPa", units);
  const q = (v: number, unit: string) => quantity(v, unit, units);
  const celsius = (v: number) => show(v, "°C", units, Number.isInteger(v) ? 0 : 1);

  const gasketRows = group("gasket");
  const testGroups = input.testGroups ?? [];
  const caseStatus = (c: LoadCaseCheck) => worstOf([c.status, ...(input.loadCase3d[c.key] ? [input.loadCase3d[c.key].status] : [])]);

  const summary: string[][] = [
    ...(group("rating") ? [[esc(group("rating")!.title), "", badge(state(group("rating")))]] : []),
    ["ASME VIII-2 Para. 4.16", governing ? `Governed by ${esc(governing.label)}, ${governing.when}: ${percent(governing.utilization)}` : "", badge(rules)],
    ...(wall ? [["Pipe wall at the weld (not part of 4.16)", `${percent(wall.rows[1].utilization)} of the allowable stress`, badge(state(wall))]] : []),
    ...(tight ? [["Bolt tightening (not a code rule)", `${percent(Math.max(...tightUse))} of the limit used here`, badge(worstOf(tight.checks.map((c) => statusOf(c.value, c.limit))))]] : []),
    ...(gasketRows ? [["Gasket tightness and crushing (not a code rule)", "", badge(state(gasketRows))]] : []),
    ...(input.loadCases.length > 0 ? [["Other load cases", input.loadCases.map((c) => esc(c.name)).join(", "), badge(worstOf(input.loadCases.map(caseStatus)))]] : []),
    ...(input.test ? [["Pressure test", `At ${q(input.test.pressurePa / 1e6, "MPa")}, ${testGroups.length > 1 ? "with its 3D analysis" : "without a 3D analysis"}`, badge(worstOf(testGroups.flatMap((x) => x.rows.map((r) => r.status))))]] : []),
    ...(input.testProblem ? [["Pressure test", esc(input.testProblem), badge("open")]] : []),
    ["3D analysis against Part 5 limits", !contact ? "Not run for these inputs" : [
      meshErrorPct > MESH_ERROR_TARGET_PCT
        ? `Mesh error ${fixed(meshErrorPct)} %, above the ${MESH_ERROR_TARGET_PCT} % target: a first estimate only.` : `Mesh error ${fixed(meshErrorPct)} %.`,
      ...(rotationDeg > 0.3 ? [`Rotation ${fixed(rotationDeg, 2)}°, above the 0.3° of the rigidity rule.`] : []),
    ].join(" "),
    contact ? badge(worstOf(fea.map(state))) : "—"],
  ];

  const parts: string[] = [];
  const section = (title: string, html: string) => parts.push(`<section><h2>${parts.length + 1}. ${title}</h2>${html}</section>`);

  section("Summary", table(["Check", "", "Result"], summary) +
    (rules === "fail" && state(group("rating")) === "pass" && d.entry
      ? `<p>${acceptedByRating(d.entry.standard)} External loads and changed dimensions still need the calculation.</p>` : ""));

  section("Design basis",
    `<h3>Loads</h3>` + table([], [
      ["Design pressure", q(d.pressurePa / 1e6, "MPa")], ["Design temperature", celsius(loads.designTemperatureC)],
      ["Axial force from the piping, pull positive", q(loads.externalAxialForceN / 1e3, "kN")],
      ["Bending moment from the piping", q(Math.abs(loads.externalBendingMomentNm) / 1e3, "kN·m")],
      ["Shear force from the piping", q(d.piping.shearN / 1e3, "kN")],
      ["Torsion from the piping", q(d.piping.torsionNm / 1e3, "kN·m")],
    ]) +
    `<h3>Materials</h3>` + table(["", esc(fm.label), esc(bm.label)], [
      ["Used for", "Flange", "Bolts"],
      [`Allowable stress at ${celsius(loads.designTemperatureC)}`, mpa(fm.operating.basicAllowablePa), mpa(bm.operating.basicAllowablePa)],
      ["Allowable stress at room temperature", mpa(fm.ambient.basicAllowablePa), mpa(bm.ambient.basicAllowablePa)],
      ["Yield strength at room temperature", mpa(fm.yieldAmbientPa), mpa(bm.yieldPa)],
      [`Modulus at ${celsius(loads.designTemperatureC)} / room temperature`, `${fm.modulusOperatingPa === null ? "—" : formatNumber(fm.modulusOperatingPa / 1e9)} / ${formatNumber(fm.modulusAmbientPa / 1e9)} GPa`, "200 GPa in the 3D model"],
      ["Source", esc(fm.operating.sourceCitation ?? "—"), esc(bm.operating.sourceCitation ?? "—")],
    ]) +
    `<h3>Gasket</h3>` + table([], [
      ["Type", esc(gasket.description)], groove ? ["Pitch diameter / width / height of the ring", `${mm(groove.pitchDiameterPM, 2)} / ${mm(groove.ringWidthAM, 2)} / ${mm(groove.ringHeightHM, 2)}`] : ["Inside / outside diameter", `${mm(gasket.gasketIdM)} / ${mm(gasket.gasketOdM)}`],
      ["Factor m, seating stress y", `${gasket.gasketFactorM}, ${q(gasket.seatingStressYPa / 1e6, "MPa")}`],
    ]));

  section("Flange",
    (g.flangeType !== "socketWeld" ? `<div class="figure">${sectionDrawing(g, gasket)}</div><p>Half section, to scale. The gasket thickness and the bolt are symbols only.</p>` : "") +
    table(["Dimension", "Symbol", "Size"], [
      ["Outside diameter", "A", mm(g.outsideDiameterAM)], [slipOn ? "Bore of the flange" : "Bore", "B", mm(flangeBoreM(g))], ["Bolt circle", "C", mm(g.boltCircleCM)],
      ["Ring thickness, without the raised face", "t", mm(g.ringThicknessTM)], ...(slipOn
        ? [["Hub", "g<sub>0</sub> = g<sub>1</sub>", mm(g.hubLargeG1M, 2)], ["Pipe, bore × wall", "", `${mm(g.boreDiameterBM)} × ${mm(g.hubSmallG0M, 2)}`],
          ["Pipe end behind the gasket face", "", mm(g.socketAxialGapM ?? 0)],
          ["Fillet welds, behind the hub / at the pipe end", "", `${mm(g.socketFilletLegM ?? 0)} / ${mm(slipOnFrontLegM(g))} legs`]]
        : [["Hub at the pipe", "g<sub>0</sub>", mm(g.hubSmallG0M, 2)], ["Hub at the ring", "g<sub>1</sub>", mm(g.hubLargeG1M, 2)]]),
       ["Hub length", "h", mm(g.hubLengthHM)],
      ...(slipOn ? [] : [["Hub fillet radius", "", mm(g.hubFilletRadiusM)]]), ["Raised face, diameter × height", "", `${mm(g.raisedFaceOdM)} × ${mm(g.raisedFaceHeightM)}`],
      ...(groove ? [["Ring groove, pitch diameter / width / depth", "", `${mm(groove.pitchDiameterPM, 2)} / ${mm(groove.grooveWidthFM, 2)} / ${mm(groove.grooveDepthEM, 2)}`]] : []),
      ["Bolts", "", `${g.boltCount} × ${esc(d.boltSizeIn)} in., holes ${mm(g.boltHoleDiaM)}, root area ${q(g.singleBoltRootAreaM2 * 1e6, "mm²")} each`],
      ...(d.corrosionMm > 0
        ? [slipOn ? ["When new: pipe bore / wall", "", [g.boreDiameterBM - 2e-3 * d.corrosionMm, g.hubSmallG0M + 1e-3 * d.corrosionMm].map((v) => mm(v, 2)).join(" / ")] : ["When new: bore / hub at the pipe / hub at the ring", "", [g.boreDiameterBM - 2e-3 * d.corrosionMm, g.hubSmallG0M + 1e-3 * d.corrosionMm, g.hubLargeG1M + 1e-3 * d.corrosionMm].map((v) => mm(v, 2)).join(" / ")]]
        : []),
      ...(input.weightKg === null ? [] : [["Weight of one flange, without bolts", "", show(input.weightKg, "kg", units)]]),
    ]) +
    `<p>${d.entry
      ? g.provenance.kind === "customModified"
        ? `From the flange database (${esc(d.entry.source)}) with these values changed: ${esc(g.provenance.modified_fields.join(", "))}.`
        : `From the flange database (${esc(d.entry.source)}).`
      : d.drawn ? "Not a standard flange. It was drawn by the user; the checks are for the loads and sizes given here."
      : `Not a standard flange. It comes from the design mode of this app${d.changed ? ", with sizes or bolts changed by hand" : ""}; the checks are for the loads and sizes given here.`}${
      d.corrosionMm > 0 ? ` A corrosion allowance of ${showLength(d.corrosionMm / 1e3, units, Number.isInteger(d.corrosionMm) ? 0 : 1)} is already taken off ${slipOn ? "the pipe. The dry hub of the slip-on flange keeps its thickness" : "the bore and the hub"}.` : ""}</p>`);

  if (cover) {
    section("Blind cover", table(["Dimension", "Symbol", "Size"], [
      ["Outside diameter, bolts and face", "", "As the flange"],
      ["Thickness, without the raised face", "t<sub>c</sub>", mm(cover.thicknessM)],
      ...(d.corrosionMm > 0 ? [["Thickness when new", "", mm(cover.thicknessM + d.corrosionMm / 1e3)]] : []),
      ["Distance between the faces in the 3D model", "", mm(cover.gapM)],
    ]) + `<p>A solid cover of the flange material closes the joint.${
      d.entry && Math.abs(newCoverMm(d)! - d.entry.blindThicknessMm) < 0.01 ? " Its thickness is that of the standard blind flange in the flange database." : " Its thickness was typed by the user or taken from the ring; it is not that of a standard blind flange."
    } No forces or moments of the piping pass through it.</p>`);
  }

  if (group("rating")) {
    const r = group("rating")!;
    section(esc(r.title), checkTable(r, units) + (r.note ? `<p>${esc(r.note)}</p>` : ""));
  }

  section("Calculation to ASME VIII-2 Para. 4.16", calc
    ? `<p>Units are N, mm and MPa${units === "us" ? " in this section, whatever the units of the other sections" : ""}. ${g.flangeType === "socketWeld" ? "The socket weld flange is calculated as an integral flange." : slipOn ? "The slip-on flange is calculated as a loose flange with a hub. Its welds and the pipe in it are not counted on." : "The flange is calculated as an integral flange."}</p>` +
      `<h3>Given values</h3>${table(["", "", "", "", "", ""], pairs(calc.given.filter((v) => v.symbol !== "Sa" && v.symbol !== "Sy")
        .map((v) => [symbolHtml(v.symbol), esc(v.meaning), `${formatNumber(v.value)} ${v.unit}`])), "given")}` +
      calc.sections.map(calcTable).join("") +
      `<p>${calc.largestDifference < 1e-6
        ? `The formulas above are recalculated from the values shown. All ${calc.compared} values that the solver also reports agree with it.`
        : `<strong class="fail">A value recalculated from the formulas above differs from the solver by ${(calc.largestDifference * 100).toPrecision(2)} %. Do not use this report before that is explained.</strong>`}</p>`
    : report.overallVerdict.status === "indeterminate"
      ? `<p>The calculation is not complete:</p>${list(report.overallVerdict.missing_or_blocking_inputs.map(esc))}`
      : "<p>The steps of this joint type are not written out. The checks below are the solver's.</p>");

  if (ruleRows.length > 0) {
    section("Checks to Para. 4.16", (["operating", "seating"] as const).map((id) => {
      const x = group(id);
      return x ? `<h3>${id === "operating" ? "Operating" : "Gasket seating"}</h3>${checkTable(x, units)}${x.note ? `<p>${esc(x.note)}</p>` : ""}` : "";
    }).join("") + (lm && lm.boltSpacingBsM > lm.boltSpacingMaxM ? `<p class="open"><strong>The bolts are further apart than the largest spacing. Para. 4.16 asks for more bolts or a thicker ring.</strong></p>` : ""));
  }

  if (wall) {
    section("Pipe wall at the weld", `<p>Para. 4.16 does not check the pipe. This follows ASME B31.3 with the allowable stress of the flange material. The needed wall holds a corrosion allowance of ${
      showLength(d.corrosionMm / 1e3, units)} and a mill tolerance of ${d.millTolerancePct} %.</p>` +
      (calc?.pipeWall ? calcTable(calc.pipeWall.section).replace(/^<h3>.*?<\/h3>/, "") : "") + checkTable(wall, units));
  }

  if (tight) {
    section("Bolt tightening",
      (pcc1 ? table([], [
        ["Bolt stress", `${mpa(d.targetBoltStressPa)}${bm.yieldPa ? `, ${percent(d.targetBoltStressPa / bm.yieldPa)} of yield` : ""}`],
        ["Load per bolt", show(pcc1.perBoltPreloadN / 1e3, "kN", units)],
        [`Torque at nut factor ${pcc1.nutFactorK}`, show(pcc1.targetTorqueNm, "N·m", units, 0)],
      ]) : "") +
      "<p>Bolts are tightened above the design load of Para. 4.16. The seating stresses and the rotation grow with the bolt load. They are compared here with the yield strength and a rigidity index of 1. This is not a code rule.</p>" +
      calcTable(tight.section).replace(/^<h3>.*?<\/h3>/, "") +
      table(["Check", "Calculated", "Limit", "Used", "Result"], tight.checks.map((c) => [
        c.label, q(c.value, c.unit), q(c.limit, c.unit), percent(c.value / c.limit), badge(statusOf(c.value, c.limit)),
      ])) +
      (d.entry ? "<p>Many standard flanges go beyond this limit at usual bolt stresses. Follow ASME PCC-1 for the bolt stress of a standard flange.</p>" : ""));
  }

  if (gasketRows) section("Gasket", checkTable(gasketRows, units) + `<p>${esc(gasketRows.note!)}</p>`);

  if (limits) {
    const pressure = (pa: number | null) => (pa === null ? "None: the joint does not pass even without pressure, or a value is missing" : q(pa / 1e6, "MPa"));
    section("Largest allowable pressure", table(["Limited by", `At ${celsius(loads.designTemperatureC)}, with the piping loads above`], [
      ...(d.entry && !d.changed ? [["Pressure-temperature rating, less the piping loads", pressure(limits.ratingPa)]] : []),
      ["ASME VIII-2 Para. 4.16", pressure(limits.rulePa)],
      ...(pipeWallCounts(d) ? [["Pipe wall at the weld", pressure(limits.pipeWallPa)]] : []),
    ]) + `<p>${d.entry && !d.changed ? `${acceptedByRating(d.entry.standard)} ` : ""}The gasket limits and the rest of the vessel or piping are not in these pressures.</p>`);
  }

  if (input.loadCases.length > 0) {
    section("Load cases", "<p>Every case has the joint, the bolt preload and the pipe wall of this report, or the thickest wall that a case needs. The numbers are shares of each limit.</p>" +
      table(["Case", "Loads", "Rating", "4.16", "Pipe", "3D", "Result"], input.loadCases.map((c) => {
        const run = input.loadCase3d[c.key];
        const l = c.loads;
        return [
          esc(c.name),
          [q(l.pressureMpa, "MPa"), celsius(l.temperatureC)].join(", ") + pipingText(l, units),
          percent(c.ratingUse), `${percent(c.use)}<small>${esc(c.governing)}</small>`,
          percent(c.pipeUse) + (c.slipUse === null ? "" : `<small>Shear and torsion: ${percent(c.slipUse)} of the gasket friction</small>`),
          run ? `${percent(run.use)}<small>${esc(run.governing)}</small>` : "Not run", badge(caseStatus(c)),
        ];
      })));
  }

  if (contact) {
    const cfg = meshConfigOf(meshKey(d));
    const plots = mesh ? ([["Bolt-up", contact.step1BoltSeating], ["Operating", contact.step2Operating]] as const).map(([name, s]) => [name, stressPlot(mesh, s)] as const) : [];
    section("3D analysis",
      table([], [
        ["Model", `${SECTOR[contact.resolvedSector]}, ten-node tetrahedra, linear elastic, gasket in contact`],
        ["Size", `${mesh ? `${mesh.qualityAudit.tet10Count.toLocaleString("en")} elements, ` : ""}${contact.dofCount.toLocaleString("en")} equations`],
        ["Details", esc(describeMesh(cfg, units))],
        ["Bolt load applied", `${show(d.totalBoltPreloadN / 1e3, "kN", units)} in all bolts`],
      ]) +
      resultsByStep(contact, units) +
      (plots.length > 0 && plots.every(([, svg]) => svg)
        ? `<h3>Von Mises stress on the symmetry plane</h3><div class="pair">${plots.map(([name, svg]) => `<div class="figure">${svg}<p>${name}</p></div>`).join("")}</div>` : "") +
      fea.map((x) => `<h3>${esc(x.title)}, against Part 5 limits</h3>${checkTable(x, units)}`).join("") +
      "<p>These are linearized von Mises stresses. Every line crosses a change of shape, so bending is judged with the secondary stresses.</p>" +
      `<h3>Quality of the solution</h3>${qualityTable([...(mesh ? meshQualityRows(mesh, !!cfg.localRefinement) : []), ...solutionQualityRows(contact.step2Operating)])}` +
      (meshCheck ? meshCheckHtml(meshCheck, units) : "<p>The stresses have not been compared with those of a second mesh.</p>") +
      (contact.advisories.length ? `<h3>Notes from the solver</h3>${list(contact.advisories.map(esc))}` : ""));
  }

  if (input.test) section("Pressure test", pressureTestHtml(input.test, testGroups, units));

  section("Assumptions and limits", list([
    `Material values, flange dimensions and code rules have not been checked against controlled ASME copies. The code edition set is ${esc(report.codeEdition ?? "not given")}; the material tables are of 2013.`,
    `Not covered: ${input.test ? "" : "pressure test, "}fatigue, creep, thermal gradients, wind and earthquake, and leak rate.`,
    ...(input.test ? [`The test pressure${input.test.gas ? ", its stress limits for gas" : ""} and the stress limits of the test have not been checked against controlled ASME copies. The danger of brittle fracture in a cold test, the weight of the water and the pressure of the height of water are not in the check.`] : []),
    `The formulas of Para. 4.16 ${contact && !meshConfigOf(meshKey(d)).meshBoltHoles ? "and this 3D model" : ""} leave out the bolt holes, which make a real ring softer.`.replace("  ", " "),
    ...(d.entry ? [] : ["The room for the wrench follows TEMA Table D-5, not checked against a controlled copy."]),
    ...(d.entry && g.flangeType === "weldNeck" ? ["The hub fillet radius is an assumption unless it was typed from a drawing."] : []),
    ...(slipOn ? ["The sizes of the two fillet welds follow ASME B31.3 Fig. 328.5.2B, not checked against a controlled copy. The pipe and the bore of the flange do not touch in the 3D model."] : []),
    ...(groove ? ["The octagonal ring is in the 3D model as springs across the groove, without friction on its flanks and without its stiffness as a hoop. Stresses in the ring itself and the crushing of the groove are not calculated."] : []),
    ...(d.entry?.standard === "api6aType6b" ? ["API 6A dimensions, materials and ratings come from the database and general references, not from a controlled API copy. The API load charts for combined loads (TR 6AF, 6AF1, 6AF2) are not used."] : []),
    ...(contact ? [`The 3D model is linear elastic. ${cover ? "The blind cover is in it as a second body of the same material" : "The mating flange is taken as identical"}. The flange often rotates more than the formulas say, partly because its gasket load sits at the middle of the gasket and not near the outer edge.`] : []),
    ...(cover ? ["The thickness formula of the blind cover has not been checked against a controlled ASME copy. Openings, welds and lifting lugs of the cover are not covered."] : []),
    ...d.notes.map(esc),
  ]));

  const title = info.title.trim() || `Flange calculation: ${d.label}`;
  const day = `${input.date.getFullYear()}-${String(input.date.getMonth() + 1).padStart(2, "0")}-${String(input.date.getDate()).padStart(2, "0")}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(info.documentNo.trim() || title)}</title><style>${STYLE}</style></head>
<body><div class="bar"><button type="button" onclick="print()">Print or save as PDF</button></div>
<h1>${esc(title)}</h1><p>${esc(d.label)}, ${esc(fm.label)}, ${g.boltCount} × ${esc(d.boltSizeIn)} in. ${esc(bm.label)} bolts${cover ? `, closed by a blind cover ${mm(cover.thicknessM)} thick` : ""}</p>
${table([], [
  ["Project", esc(info.project) || "—", "Document", esc(info.documentNo) || "—"],
  ["Item", esc(info.item) || "—", "Revision / date", `${esc(info.revision) || "—"} / ${day}`],
])}
${table(["", "Name", "Signature", "Date"], [["Prepared", esc(info.preparedBy), "", ""], ["Checked", "", "", ""], ["Approved", "", "", ""]], "sign")}
<p class="notice"><strong>Preliminary.</strong> Made with a development preview. Do not use it for manufacture or operation before a responsible engineer has checked and signed it.</p>
${parts.join("\n")}
</body></html>
`;
}
