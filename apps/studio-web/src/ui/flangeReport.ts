import type { FlangeContactStepResult, FlangeContactStudyReport, FlangeTet10Mesh, FlangeViii2416Report } from "@g3d/core-contracts";
import type { FlangeDesign, FlangeReportInfo, MeshCheckResult } from "../state/flangeTypes";
import {
  buildCodeComparison, MESH_ERROR_TARGET_PCT, meshQualityRows, sclLabel, solutionQualityRows,
  type CheckStatus, type ComparisonGroup, type QualityRow,
} from "./flangeCodeComparison";
import { meshConfigOf, meshKey } from "./flangeDesign";
import { sectionDrawing, stressPlot } from "./flangeReportDrawings";
import { formatNumber, formulaHtml, symbolHtml, workedCalculation, type CalcSection } from "./flangeWorkedCalc";

export interface FlangeReportInput {
  info: FlangeReportInfo;
  design: FlangeDesign;
  report: FlangeViii2416Report;
  /** Results of this very design, or null. */
  contact: FlangeContactStudyReport | null;
  mesh: FlangeTet10Mesh | null;
  meshCheck: MeshCheckResult | null;
  weightKg: number | null;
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

const checkTable = (g: ComparisonGroup) =>
  table(["Check", "Basis", "Calculated", "Limit", "Used", "Result"], g.rows.map((r) => [
    esc(r.label), esc(r.basis),
    r.calculated === null ? "—" : `${formatNumber(r.calculated)} ${r.unit}`,
    r.limit === null ? "—" : `${r.limitKind === "min" ? "≥ " : ""}${formatNumber(r.limit)} ${r.unit}`,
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
  table(["Check", "Value", "Target", ""], rows.map((r) => [esc(r.label), esc(r.value), esc(r.target), r.ok ? "OK" : `<strong class="open">Check</strong>`]));

function resultsByStep({ step1BoltSeating: bolt, step2Operating: op, sectorFraction }: FlangeContactStudyReport): string {
  const rows: [string, (s: FlangeContactStepResult) => string][] = [
    ["Highest von Mises stress", (s) => `${fixed(s.maxVonMisesPa / 1e6)} MPa`],
    ["Largest movement", (s) => `${fixed(s.maxDisplacementM * 1e3, 3)} mm`],
    ["Flange rotation", (s) => `${fixed(s.flangeRotationDeg, 3)}°`],
    ["Total bolt load", (s) => `${fixed(s.full360BoltLoadN / 1e3)} kN`],
    ["Average bolt stress", (s) => `${fixed(s.averageBoltStressPa / 1e6)} MPa`],
    ["Load on the gasket", (s) => `${fixed(s.gasket.totalGasketReactionN / sectorFraction / 1e3)} kN`],
    ["Gasket pressure, lowest / mean / highest", (s) =>
      `${[s.gasket.minContactPressurePa, s.gasket.meanContactPressurePa, s.gasket.maxContactPressurePa].map((v) => fixed(v / 1e6)).join(" / ")} MPa`],
    ["Gasket area lifted off", (s) => `${fixed(s.gasket.liftedAreaFraction * 100)} %`],
  ];
  return table(["", "Bolt-up", "Operating"], rows.map(([label, value]) => [label, value(bolt), value(op)]));
}

function meshCheckHtml(check: MeshCheckResult): string {
  const worst = check.lines.reduce((m, l) => Math.max(m, Math.abs(l.change)), 0) * 100;
  return `<h3>Mesh check, operating, membrane + bending</h3>` +
    table(["Location", "This mesh, MPa", `${check.second === "finer" ? "Finer" : "Coarser"} mesh, MPa`, "Change"], check.lines.map((l) => [
      esc(sclLabel(l.sclId)), fixed(l.runPa / 1e6), fixed(l.secondPa / 1e6), `${l.change >= 0 ? "+" : "−"}${fixed(Math.abs(l.change) * 100)} %`,
    ])) +
    `<p>Second mesh: ${check.second} ${esc(check.where)}, ${check.equations.map((v) => v.toLocaleString("en")).join(" against ")} equations. The largest change is ${fixed(worst)} %${
      worst <= MESH_ERROR_TARGET_PCT ? ", so this mesh is fine enough for these lines." : ". Use smaller elements before relying on these stresses."}</p>`;
}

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
  const { info, design: d, report, contact, mesh, meshCheck } = input;
  const { spec: g, gasket, flangeMaterial: fm, boltMaterial: bm } = d;
  const { loads } = d.input416;
  const groups = buildCodeComparison(d, report, contact);
  const group = (id: ComparisonGroup["id"]) => groups.find((x) => x.id === id);
  const state = (x: ComparisonGroup | undefined) => (x ? worstOf(x.rows.map((r) => r.status)) : "open");
  const calc = workedCalculation(d, report);
  const rules: CheckStatus = report.overallVerdict.status === "indeterminate" ? "open" : report.overallVerdict.status;
  const ruleRows = [group("operating"), group("seating")].flatMap((x) =>
    (x?.rows ?? []).map((r) => ({ ...r, when: x!.id === "seating" ? "gasket seating" : "operating" })));
  const governing = ruleRows.reduce<(typeof ruleRows)[number] | null>((a, b) => ((b.utilization ?? 0) > (a?.utilization ?? 0) ? b : a), null);
  const tight = calc?.tightening;
  const tightUse = tight ? tight.checks.map((c) => c.value / c.limit) : [];
  const fea = [group("feaOperating"), group("feaSeating")].filter((x) => x !== undefined);
  const meshErrorPct = contact
    ? Math.max(contact.step1BoltSeating.zzErrorAudit.globalEnergyErrorPercent, contact.step2Operating.zzErrorAudit.globalEnergyErrorPercent)
    : 0;
  const rotationDeg = contact ? Math.max(contact.step1BoltSeating.flangeRotationDeg, contact.step2Operating.flangeRotationDeg) : 0;
  const pcc1 = report.pcc1AssemblyPreload;
  const lm = report.loadsAndMoments;
  const mm = (v: number, digits = 1) => `${fixed(v * 1e3, digits)} mm`;
  const mpa = (v: number | null) => (v === null ? "—" : `${fixed(v / 1e6)} MPa`);

  const summary: string[][] = [
    ...(group("rating") ? [[esc(group("rating")!.title), "", badge(state(group("rating")))]] : []),
    ["ASME VIII-2 Para. 4.16", governing ? `Governed by ${esc(governing.label)}, ${governing.when}: ${percent(governing.utilization)}` : "", badge(rules)],
    ...(calc?.pipeWall ? [["Pipe wall at the weld (not part of 4.16)", percent(calc.pipeWall.stressMpa / calc.pipeWall.limitMpa) + " of the allowable stress",
      badge(statusOf(calc.pipeWall.stressMpa, calc.pipeWall.limitMpa))]] : []),
    ...(tight ? [["Bolt tightening (not a code rule)", `${percent(Math.max(...tightUse))} of the limit used here`, badge(worstOf(tight.checks.map((c) => statusOf(c.value, c.limit))))]] : []),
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
    (rules === "fail" && state(group("rating")) === "pass"
      ? "<p>ASME VIII accepts a standard flange used within its rating without the 4.16 calculation. External loads and changed dimensions still need it.</p>" : ""));

  section("Design basis",
    `<h3>Loads</h3>` + table([], [
      ["Design pressure", `${formatNumber(d.pressurePa / 1e6)} MPa`], ["Design temperature", `${loads.designTemperatureC} °C`],
      ["Axial force from the piping, pull positive", `${formatNumber(loads.externalAxialForceN / 1e3)} kN`],
      ["Bending moment from the piping", `${formatNumber(Math.abs(loads.externalBendingMomentNm) / 1e3)} kN·m`],
    ]) +
    `<h3>Materials</h3>` + table(["", esc(fm.label), esc(bm.label)], [
      ["Used for", "Flange", "Bolts"],
      [`Allowable stress at ${loads.designTemperatureC} °C`, mpa(fm.operating.basicAllowablePa), mpa(bm.operating.basicAllowablePa)],
      ["Allowable stress at room temperature", mpa(fm.ambient.basicAllowablePa), mpa(bm.ambient.basicAllowablePa)],
      ["Yield strength at room temperature", mpa(fm.yieldAmbientPa), mpa(bm.yieldPa)],
      [`Modulus at ${loads.designTemperatureC} °C / room temperature`, `${fm.modulusOperatingPa === null ? "—" : formatNumber(fm.modulusOperatingPa / 1e9)} / ${formatNumber(fm.modulusAmbientPa / 1e9)} GPa`, "200 GPa in the 3D model"],
      ["Source", esc(fm.operating.sourceCitation ?? "—"), esc(bm.operating.sourceCitation ?? "—")],
    ]) +
    `<h3>Gasket</h3>` + table([], [
      ["Type", esc(gasket.description)], ["Inside / outside diameter", `${mm(gasket.gasketIdM)} / ${mm(gasket.gasketOdM)}`],
      ["Factor m, seating stress y", `${gasket.gasketFactorM}, ${formatNumber(gasket.seatingStressYPa / 1e6)} MPa`],
    ]));

  section("Flange",
    (g.flangeType === "weldNeck" ? `<div class="figure">${sectionDrawing(g, gasket)}</div><p>Half section, to scale. The gasket thickness and the bolt are symbols only.</p>` : "") +
    table(["Dimension", "Symbol", "Size"], [
      ["Outside diameter", "A", mm(g.outsideDiameterAM)], ["Bore", "B", mm(g.boreDiameterBM)], ["Bolt circle", "C", mm(g.boltCircleCM)],
      ["Ring thickness, without the raised face", "t", mm(g.ringThicknessTM)], ["Hub at the pipe", "g<sub>0</sub>", mm(g.hubSmallG0M, 2)],
      ["Hub at the ring", "g<sub>1</sub>", mm(g.hubLargeG1M, 2)], ["Hub length", "h", mm(g.hubLengthHM)],
      ["Hub fillet radius", "", mm(g.hubFilletRadiusM)], ["Raised face, diameter × height", "", `${mm(g.raisedFaceOdM)} × ${mm(g.raisedFaceHeightM)}`],
      ["Bolts", "", `${g.boltCount} × ${esc(d.boltSizeIn)} in., holes ${mm(g.boltHoleDiaM)}, root area ${formatNumber(g.singleBoltRootAreaM2 * 1e6)} mm² each`],
      ...(d.corrosionMm > 0
        ? [["When new: bore / hub at the pipe / hub at the ring", "", [g.boreDiameterBM - 2e-3 * d.corrosionMm, g.hubSmallG0M + 1e-3 * d.corrosionMm, g.hubLargeG1M + 1e-3 * d.corrosionMm].map((v) => mm(v, 2)).join(" / ")]]
        : []),
      ...(input.weightKg === null ? [] : [["Weight of one flange, without bolts", "", `${fixed(input.weightKg)} kg`]]),
    ]) +
    `<p>${d.entry
      ? g.provenance.kind === "customModified"
        ? `From the flange database (${esc(d.entry.source)}) with these values changed: ${esc(g.provenance.modified_fields.join(", "))}.`
        : `From the flange database (${esc(d.entry.source)}).`
      : "Not a standard flange. It comes from the design mode of this app; the checks are for the loads and sizes given here."}${
      d.corrosionMm > 0 ? ` A corrosion allowance of ${d.corrosionMm} mm is already taken off the bore and the hub.` : ""}</p>`);

  if (group("rating")) {
    const r = group("rating")!;
    section(esc(r.title), checkTable(r) + (r.note ? `<p>${esc(r.note)}</p>` : ""));
  }

  section("Calculation to ASME VIII-2 Para. 4.16", calc
    ? `<p>Units are N, mm and MPa. ${g.flangeType === "socketWeld" ? "The socket weld flange is calculated as an integral flange." : "The flange is calculated as an integral flange."}</p>` +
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
      return x ? `<h3>${id === "operating" ? "Operating" : "Gasket seating"}</h3>${checkTable(x)}${x.note ? `<p>${esc(x.note)}</p>` : ""}` : "";
    }).join("") + (lm && lm.boltSpacingBsM > lm.boltSpacingMaxM ? `<p class="open"><strong>The bolts are further apart than the largest spacing. Para. 4.16 asks for more bolts or a thicker ring.</strong></p>` : ""));
  }

  if (calc?.pipeWall) {
    section("Pipe wall at the weld", `<p>Para. 4.16 does not check the pipe. This compares its stress with the allowable stress of the flange material.</p>` +
      calcTable(calc.pipeWall.section).replace(/^<h3>.*?<\/h3>/, "") +
      table(["Check", "Calculated", "Limit", "Used", "Result"], [["Higher of the two stresses", `${formatNumber(calc.pipeWall.stressMpa)} MPa`, `${formatNumber(calc.pipeWall.limitMpa)} MPa`,
        percent(calc.pipeWall.stressMpa / calc.pipeWall.limitMpa), badge(statusOf(calc.pipeWall.stressMpa, calc.pipeWall.limitMpa))]]));
  }

  if (tight) {
    section("Bolt tightening",
      (pcc1 ? table([], [
        ["Bolt stress", `${mpa(d.targetBoltStressPa)}${bm.yieldPa ? `, ${percent(d.targetBoltStressPa / bm.yieldPa)} of yield` : ""}`],
        ["Load per bolt", `${fixed(pcc1.perBoltPreloadN / 1e3)} kN`],
        [`Torque at nut factor ${pcc1.nutFactorK}`, `${pcc1.targetTorqueNm.toFixed(0)} N·m`],
      ]) : "") +
      "<p>Bolts are tightened above the design load of Para. 4.16. The seating stresses and the rotation grow with the bolt load. They are compared here with the yield strength and a rigidity index of 1. This is not a code rule.</p>" +
      calcTable(tight.section).replace(/^<h3>.*?<\/h3>/, "") +
      table(["Check", "Calculated", "Limit", "Used", "Result"], tight.checks.map((c) => [
        c.label, `${formatNumber(c.value)} ${c.unit}`, `${formatNumber(c.limit)} ${c.unit}`, percent(c.value / c.limit), badge(statusOf(c.value, c.limit)),
      ])) +
      (d.entry ? "<p>Many standard flanges go beyond this limit at usual bolt stresses. Follow ASME PCC-1 for the bolt stress of a standard flange.</p>" : ""));
  }

  if (contact) {
    const cfg = meshConfigOf(meshKey(d));
    const local = cfg.localRefinement;
    const sizes = local ? ([["hub corner", local.hubCornerM], ["gasket edges", local.gasketEdgeM], ["bolt seats", local.boltSeatM]] as const).filter(([, v]) => v > 0) : [];
    const plots = mesh ? ([["Bolt-up", contact.step1BoltSeating], ["Operating", contact.step2Operating]] as const).map(([name, s]) => [name, stressPlot(mesh, s)] as const) : [];
    section("3D analysis",
      table([], [
        ["Model", `${SECTOR[contact.resolvedSector]}, ten-node tetrahedra, linear elastic, gasket in contact`],
        ["Size", `${mesh ? `${mesh.qualityAudit.tet10Count.toLocaleString("en")} elements, ` : ""}${contact.dofCount.toLocaleString("en")} equations`],
        ["Local element sizes", sizes.length ? sizes.map(([name, v]) => `${mm(v)} at the ${name}`).join(", ") : "None"],
        ["Hub corner", local?.meshHubFillet ? `Fillet of ${mm(g.hubFilletRadiusM)}` : "Sharp, without the fillet"],
        ["Bolt load applied", `${fixed(d.totalBoltPreloadN / 1e3)} kN in all bolts`],
      ]) +
      resultsByStep(contact) +
      (plots.length > 0 && plots.every(([, svg]) => svg)
        ? `<h3>Von Mises stress on the symmetry plane</h3><div class="pair">${plots.map(([name, svg]) => `<div class="figure">${svg}<p>${name}</p></div>`).join("")}</div>` : "") +
      fea.map((x) => `<h3>${esc(x.title)}, against Part 5 limits</h3>${checkTable(x)}`).join("") +
      "<p>These are linearized von Mises stresses. Every line crosses a change of shape, so bending is judged with the secondary stresses.</p>" +
      `<h3>Quality of the solution</h3>${qualityTable([...(mesh ? meshQualityRows(mesh) : []), ...solutionQualityRows(contact.step2Operating)])}` +
      (meshCheck ? meshCheckHtml(meshCheck) : "<p>The stresses have not been compared with those of a second mesh.</p>") +
      (contact.advisories.length ? `<h3>Notes from the solver</h3>${list(contact.advisories.map(esc))}` : ""));
  }

  section("Assumptions and limits", list([
    `Material values, flange dimensions and code rules have not been checked against controlled ASME copies. The code edition set is ${esc(report.codeEdition ?? "not given")}; the material tables are of 2013.`,
    "Not covered: pressure test, fatigue, creep, thermal gradients, wind and earthquake, and leak rate.",
    "Neither the formulas of Para. 4.16 nor the 3D model include the bolt holes, which make a real ring softer.",
    ...(d.entry ? [] : ["The room for the wrench follows TEMA Table D-5, not checked against a controlled copy."]),
    ...(d.entry && g.flangeType === "weldNeck" ? ["The hub fillet radius is an assumption unless it was typed from a drawing."] : []),
    ...(contact ? ["The 3D model is linear elastic. The mating flange is taken as identical. It often rotates more than the formulas say, partly because its gasket load sits at the middle of the gasket and not near the outer edge."] : []),
    ...d.notes.map(esc),
  ]));

  const title = info.title.trim() || `Flange calculation: ${d.label}`;
  const day = `${input.date.getFullYear()}-${String(input.date.getMonth() + 1).padStart(2, "0")}-${String(input.date.getDate()).padStart(2, "0")}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(info.documentNo.trim() || title)}</title><style>${STYLE}</style></head>
<body><div class="bar"><button type="button" onclick="print()">Print or save as PDF</button></div>
<h1>${esc(title)}</h1><p>${esc(d.label)}, ${esc(fm.label)}, ${g.boltCount} × ${esc(d.boltSizeIn)} in. ${esc(bm.label)} bolts</p>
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
