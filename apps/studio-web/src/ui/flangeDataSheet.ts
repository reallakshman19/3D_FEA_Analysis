import type { CatalogPresetEntry, FlangeReferenceTables } from "@g3d/core-contracts";
import { FLANGE_TYPE_LABELS } from "./flangeDefaults";
import { materialTableRows } from "./flangeMaterialDb";

const DIMENSIONS: [key: keyof CatalogPresetEntry, label: string, unit: string][] = [
  ["outsideDiameterMm", "Outside diameter O", "mm"],
  ["flangeThicknessMm", "Minimum thickness tf, without the raised face", "mm"],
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
  rule("Gasket check", "Default limits, for your gasket maker to replace", "138 MPa to seat, 97 MPa in service, 276 MPa at most, 30 % relaxation", "ASME PCC-1 Appendix O");
  for (const b of tables.bolts) {
    for (const [quantity, value] of [["Smallest bolt spacing B", b.spacingIn], ["Bolt to hub Rh", b.toHubIn], ["Bolt to edge E", b.toEdgeIn]] as const) {
      rows.push(["Wrench clearance", b.sizeIn, quantity, "", value, "in.", "TEMA Table D-5", "", ""]);
    }
    rows.push(["Bolt", b.sizeIn, "Root area (UNC to 1 in., 8UN above)", "", b.rootAreaMm2, "mm²", "ASME B1.1", "", ""]);
  }
  for (const m of materialTableRows()) rows.push(["Material", m.item, m.quantity, m.at, m.value, m.unit, "ASME II-D", "", ""]);
  for (const r of tables.ratings) {
    rows.push(["Rating", `Class ${r.pressureClass}`, `Working pressure, group ${r.materialGroup}`, `${r.temperatureC} °C`, r.pressureBar, "bar", `ASME B16.5 Table 2-${r.materialGroup}`, "", ""]);
  }
  for (const f of flanges) {
    const standard = f.standard === "asmeB1647SeriesAEd2020" ? "ASME B16.47 Series A" : "ASME B16.5";
    const item = `${FLANGE_TYPE_LABELS[f.flangeType]} NPS ${f.npsInch} Class ${f.pressureClass}`;
    for (const [key, label, unit] of DIMENSIONS) {
      rows.push(["Flange", item, label, "", f[key], unit, key.startsWith("gasket") ? "ASME B16.20" : standard, "", ""]);
    }
  }
  // The mark lets a spreadsheet read the degree signs.
  return `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
