// Writes crates/fea-kernel-rs/src/flange_db/rows.rs, the flange dimension and rating tables.
// Usage: node scripts/build_flange_catalog.mjs <Advanced_Analysis checkout>
//
// Sources in github.com/reallakshman19/Advanced_Analysis:
//   pipecomponentdata-pinned-rows.json  B16.5 weld neck, B16.20 spiral-wound gasket, B36.10M STD/160 wall
//   ANSIFlangeDimensions.txt            B16.47 Series A, B16.5 socket-weld hub length and socket bore
//   ASMEFlangeRatings2009M.TXT          pressure-temperature ratings
// None of them has been checked against controlled ASME copies.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const src = process.argv[2];
if (!src) throw new Error("Usage: node scripts/build_flange_catalog.mjs <Advanced_Analysis checkout>");
const pinned = JSON.parse(readFileSync(join(src, "src/core/flange-axisymmetric/pipecomponentdata-pinned-rows.json"), "utf8"));
const vendor = (name) => readFileSync(join(src, "docs/flange-source-data/pvelite-data", name), "latin1").split(/\r?\n/);

const label = (nps) => nps.replace(/^0\+/, "").replace("+", "-");
const inches = (text) => text.split(/[+-]/).reduce((sum, part) => {
  const [n, d] = part.split("/").map(Number);
  return sum + (d ? n / d : n);
}, 0);
function boltLabel(value) {
  const whole = Math.floor(value + 1e-9);
  const eighths = Math.round((value - whole) * 8);
  if (!eighths) return String(whole);
  const [n, d] = eighths % 4 === 0 ? [eighths / 4, 2] : eighths % 2 === 0 ? [eighths / 2, 4] : [eighths, 8];
  return whole ? `${whole}-${n}/${d}` : `${n}/${d}`;
}
const mm = (inch) => Math.round(inch * 254) / 10;
const f = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));

// --- Dimension file in inches: class sections, then one row per size and series (1 = B16.47 Series A) ---
const vendorRows = new Map();
let section = null;
for (const line of vendor("ANSIFlangeDimensions.txt")) {
  const head = /^\s*\[(\w+)\]/.exec(line);
  if (head) section = head[1];
  const v = line.trim().split(/\s+/).map(Number);
  if (/^\d+$/.test(section ?? "") && v.length >= 17 && v.every(Number.isFinite)) {
    const [nps, series, od, tf, tfBlind, y, hubBase, hubTop, rf, pcd, bolts, bolt, , ySlip, idSlip, gasketId, gasketOd] = v;
    vendorRows.set(`${section}|${series}|${nps}`, { nps, cls: Number(section), od, tf, tfBlind, y, hubBase, hubTop, rf, pcd, bolts, bolt, ySlip, idSlip, gasketId, gasketOd });
  }
}

const pipeOd = new Map(pinned.pipes.map((p) => [p.nps, p.odMm]));
const rows = [];
const push = (r) => rows.push(r);

// The metric B16.5 rows leave the raised face out of `tf` and the hub length for every class.
for (const { flange: w, flangeRawCsv, gasket } of pinned.rows) {
  const base = {
    standard: "AsmeB165Ed2020", type: "WeldNeck", nps: label(w.nps), cls: Number(w.classRating),
    a: w.flangeOdMm, tf: w.flangeThicknessMm, tfBlind: w.flangeThicknessMm, rfOd: w.rfDiaMm, rfH: w.rfHeightMm,
    c: w.pcdMm, x: w.hubXMm, y: w.wnLengthMm, od: pipeOd.get(w.nps), n: w.boltCount, bolt: label(w.boltSizeUnc),
    hole: Math.round(inches(flangeRawCsv.columns["24:hole size"]) * 2540) / 100,
    gid: gasket.dimensions.landingIdMm, god: gasket.dimensions.landingOdMm, socket: null, source: "PipeComponentData",
  };
  push(base);
  // B16.5 lists socket-weld flanges to NPS 3 in Class 150, 300 and 600 and to NPS 2-1/2 in Class 1500.
  const size = inches(w.nps);
  if ([150, 300, 600].includes(base.cls) ? size <= 3 : base.cls === 1500 && size <= 2.5) {
    const v = vendorRows.get(`${base.cls}|0|${size}`);
    // Socket depth D of B16.5: 3/8 in. at NPS 1/2, then 1/16 in. more per size.
    const depth = { "1/2": 10, "3/4": 11, 1: 13, "1-1/4": 14, "1-1/2": 16, 2: 17, "2-1/2": 19, 3: 21 }[base.nps];
    push({ ...base, type: "SocketWeld", y: mm(v.ySlip), socket: [mm(v.idSlip), depth], source: "PipeComponentData + PvElite" });
  }
}
// The B16.47 inch rows include the 0.06 in. raised face in Class 150 and 300.
for (const v of vendorRows.values()) {
  if (![...vendorRows.entries()].find(([k, r]) => r === v)[0].includes("|1|")) continue;
  const rf = v.cls <= 300 ? 0.06 : 0;
  push({
    standard: "AsmeB1647SeriesAEd2020", type: "WeldNeck", nps: String(v.nps), cls: v.cls,
    a: mm(v.od), tf: mm(v.tf - rf), tfBlind: mm(v.tfBlind - rf), rfOd: mm(v.rf), rfH: v.cls <= 300 ? 1.6 : 6.4,
    c: mm(v.pcd), x: mm(v.hubBase), y: mm(v.y - rf), od: mm(v.hubTop), n: v.bolts, bolt: boltLabel(v.bolt),
    hole: mm(v.bolt + 0.125), gid: mm(v.gasketId), god: mm(v.gasketOd), socket: null, source: "PvElite",
  });
}
const typeOrder = ["WeldNeck", "SocketWeld"];
rows.sort((p, q) => p.standard.localeCompare(q.standard) * -1 || typeOrder.indexOf(p.type) - typeOrder.indexOf(q.type)
  || inches(p.nps) - inches(q.nps) || p.cls - q.cls);

// --- Checks that catch a typing error in a source row ---
for (const r of rows) {
  const boltDia = inches(r.bolt) * 25.4;
  const ok = r.od < r.x && r.x + boltDia < r.c && r.c + boltDia < r.a && r.rfOd + r.hole <= r.c + 0.6
    && r.gid < r.god && r.god <= r.rfOd && r.gid > r.od * 0.55 && r.y > r.tf && r.tf > 0 && r.n % 4 === 0 && r.hole > boltDia;
  if (!ok) throw new Error(`Dimension check failed: ${JSON.stringify(r)}`);
}

// --- Pressure-temperature ratings, bar ---
const ratings = new Map();
let group = null;
for (const line of vendor("ASMEFlangeRatings2009M.TXT")) {
  const head = /^\s*\[([\d.]+)\]/.exec(line);
  if (head) group = head[1];
  const v = line.trim().split(/\s+/).map(Number);
  if (group && v.length === 9 && v.every(Number.isFinite)) ratings.set(group, [...(ratings.get(group) ?? []), v]);
}
const groups = ["1.1", "2.1", "2.2", "2.3"];

const out = `// Generated by scripts/build_flange_catalog.mjs. Do not edit by hand.
// Sources: github.com/reallakshman19/Advanced_Analysis (see the script). The values have not been checked
// against controlled ASME copies.
use super::{CatalogRowMm, FlangeStandard::*, FlangeType::*, RowSource::*};

/// Lengths in mm. \`tf\` and \`y\` leave out the raised face for every class.
#[rustfmt::skip]
pub(super) const CATALOG_PRESETS: &[CatalogRowMm] = &[
${rows.map((r) => `    CatalogRowMm { standard: ${r.standard}, flange_type: ${r.type}, nps: "${r.nps}", class: ${r.cls}, a_mm: ${f(r.a)}, tf_mm: ${f(r.tf)}, tf_blind_mm: ${f(r.tfBlind)}, rf_od_mm: ${f(r.rfOd)}, rf_h_mm: ${f(r.rfH)}, c_mm: ${f(r.c)}, hub_base_x_mm: ${f(r.x)}, len_thru_hub_y_mm: ${f(r.y)}, pipe_od_mm: ${f(r.od)}, bolt_count: ${r.n}, bolt_size_in: "${r.bolt}", bolt_hole_mm: ${f(r.hole)}, gasket_mm: (${f(r.gid)}, ${f(r.god)}), sw_socket: ${r.socket ? `Some((${r.socket.map(f).join(", ")}))` : "None"}, source: ${r.source === "PvElite" ? "PvElite" : r.source === "PipeComponentData" ? "PipeComponentData" : "Both"} },`).join("\n")}
];

pub(super) const RATING_CLASSES: [u16; 7] = [150, 300, 400, 600, 900, 1500, 2500];

/// Material group, then (temperature C, working pressure in bar per class). The first row holds from -29 C.
#[rustfmt::skip]
pub(super) const PT_RATINGS_BAR: &[(&str, &[(f64, [f64; 7])])] = &[
${groups.map((g) => `    ("${g}", &[\n${ratings.get(g).map(([t, , ...p]) => `        (${f(t)}, [${p.map(f).join(", ")}]),`).join("\n")}\n    ]),`).join("\n")}
];
`;
writeFileSync(resolve(fileURLToPath(new URL("..", import.meta.url)), "crates/fea-kernel-rs/src/flange_db/rows.rs"), out);
console.log(`${rows.length} flanges, ${groups.length} rating groups`);
