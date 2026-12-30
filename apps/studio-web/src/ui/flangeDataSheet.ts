import type { CatalogPresetEntry, CatalogRingJoint, FlangeReferenceTables } from "@g3d/core-contracts";
import { classLabel, FLANGE_TYPE_LABELS, STANDARD_LABELS } from "./flangeDefaults";
import { API_6A_RATING_MAX_C, materialTableRows } from "./flangeMaterialDb";

const DIMENSIONS: [key: keyof CatalogPresetEntry, label: string, unit: string][] = [
  ["outsideDiameterMm", "Outside diameter O", "mm"],
  ["flangeThicknessMm", "Minimum thickness tf, without the raised face", "mm"],
  ["blindThicknessMm", "Minimum thickness of the blind flange, without the raised face", "mm"],
  ["raisedFaceOdMm", "Raised face diameter R", "mm"],
  ["raisedFaceHeightMm", "Raised face height", "mm"],
  ["boltCircleMm", "Bolt circle W", "mm"],
  ["boltHoleMm", "Bolt hole diameter", "mm"],
  ["boltCount", "Number of bolts", ""],
  ["boltSizeIn", "Bolt size", "in."],
  ["hubBaseMm", "Hub diameter at the base X", "mm"],
  ["lengthThroughHubMm", "Length through hub Y, without the raised face", "mm"],
  ["pipeOdMm", "Pipe outside diameter A", "mm"],
  ["gasketIdMm", "Spiral-wound gasket, sealing element inside", "mm"],
  ["gasketOdMm", "Spiral-wound gasket, sealing element outside", "mm"],
];

const RING_JOINT: [key: keyof CatalogRingJoint, label: string, unit: string][] = [
  ["number", "Ring number", ""],
  ["pitchMm", "Pitch diameter P of the ring groove", "mm"],
  ["grooveWidthMm", "Width F of the ring groove", "mm"],
  ["grooveDepthMm", "Depth E of the ring groove", "mm"],
  ["faceOdMm", "Raised face diameter K with a ring joint", "mm"],
  ["gapMm", "Distance between tightened flanges with a ring joint", "mm"],
  ["maxBoreMm", "Largest bore", "mm"],
  ["ringWidthMm", "Ring width A", "mm"],
  ["ringHeightMm", "Octagonal ring height H", "mm"],
  ["ringFlatMm", "Octagonal ring flat C", "mm"],
];

const cell = (v: string | number) => {
  // A leading apostrophe keeps a spreadsheet from turning the size 1/2 into a date.
  const text = typeof v === "string" && /^\d+[-/]\d/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Every value the app took from a standard or a paper, one a row, with room for the value in the user's copy. */
export function flangeDataSheet(flanges: CatalogPresetEntry[], tables: FlangeReferenceTables): string {
  const rows: (string | number)[][] = [["Section", "Item", "Quantity", "At", "Value in the app", "Unit", "Compare with", "Your copy", "Agrees (yes/no)"]];
  const rule = (item: string, quantity: string, value: string, source: string) => rows.push(["Rule", item, quantity, "", value, "", source, "", ""]);
  rule("Para. 4.16", "Largest bolt spacing", "2 a + 6 t / (m + 0.5)", "ASME VIII-2 Para. 4.16, Table 4.16.11");
  rule("Para. 4.16", "Bolt spacing factor, not less than 1", "sqrt(spacing / (2 a + t)), on the pressure moment in service and on the seating moment", "ASME VIII-2 Para. 4.16");
  rule("API 6A", "Working pressure of a type 6B flange", `2000, 3000 or 5000 psi up to ${API_6A_RATING_MAX_C} °C; a weld neck of 45K or stronger`, "API 6A, type 6B flanges and temperature ratings");
  rule("Ring joint", "Angle of the groove flanks to the flange axis", "23°", "ASME B16.20, API 6A");
  rule("Ring joint", "Basic seating width", "ring width / 8", "ASME VIII-2 Table 4.16.3");
  rule("Gasket check", "Default limits, for your gasket maker to replace", "138 MPa to seat, 97 MPa in service, 276 MPa at most, 30 % relaxation", "ASME PCC-1 Appendix O");
  for (const b of tables.bolts) {
    for (const [quantity, value] of [["Smallest bolt spacing B", b.spacingIn], ["Bolt to hub Rh", b.toHubIn], ["Bolt to edge E", b.toEdgeIn]] as const) {
      rows.push(["Wrench clearance", b.sizeIn, quantity, "", value, "in.", "TEMA Table D-5", "", ""]);
    }
    rows.push(["Bolt", b.sizeIn, "Root area (UNC to 1 in., 8UN above)", "", b.rootAreaMm2, "mm²", "ASME B1.1", "", ""]);
  }
  for (const m of materialTableRows()) rows.push(["Material", m.item, m.quantity, m.at, m.value, m.unit, m.item.startsWith("API 6A") && !m.quantity.includes("II-D") ? "API 6A" : "ASME II-D", "", ""]);
  for (const r of tables.ratings) {
    rows.push(["Rating", `Class ${r.pressureClass}`, `Working pressure, group ${r.materialGroup}`, `${r.temperatureC} °C`, r.pressureBar, "bar", `ASME B16.5 Table 2-${r.materialGroup}`, "", ""]);
  }
  for (const f of flanges) {
    const standard = STANDARD_LABELS[f.standard];
    const api = f.standard === "api6aType6b";
    const item = `${FLANGE_TYPE_LABELS[f.flangeType]} ${api ? "API 6B" : "NPS"} ${f.npsInch} ${classLabel(f.standard, f.pressureClass)}`;
    for (const [key, label, unit] of f.ring ? RING_JOINT : []) {
      const value = f.ring![key];
      if (value !== null) rows.push(["Flange", item, label, "", value, unit, key.startsWith("ring") || key === "number" ? "ASME B16.20" : standard, "", ""]);
    }
    for (const [key, label, unit] of DIMENSIONS) {
      if (key === "ring" || (api && key.startsWith("gasket"))) continue;
      rows.push(["Flange", item, label, "", f[key], unit, key.startsWith("gasket") ? "ASME B16.20" : standard, "", ""]);
    }
  }
  // The mark lets a spreadsheet read the degree signs.
  return `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
