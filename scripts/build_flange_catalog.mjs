// Writes crates/fea-kernel-rs/src/flange_db/rows.rs, the flange dimension and rating tables.
// Usage: node scripts/build_flange_catalog.mjs <Advanced_Analysis checkout> <PipingTools_Analysis checkout>
//
// Sources in github.com/reallakshman19/Advanced_Analysis:
//   pipecomponentdata-pinned-rows.json  B16.5 weld neck, B16.20 spiral-wound gasket, B36.10M STD/160 wall
//   ANSIFlangeDimensions.txt            B16.47 Series A
//   ASMEFlangeRatings2009M.TXT          pressure-temperature ratings
// Source in github.com/reallakshman19/PipingTools_Analysis:
//   docs/Pipedata/Database/Flan/Flg*.csv   B16.5 slip-on and socket-weld hub length, bore and socket depth; ring joint grooves
//   docs/Pipedata/Database/Fl6b/FL6B*.csv  API 6A type 6B weld neck
//   docs/Pipedata/Database/Grtj/Grtj1.csv  B16.20 octagonal rings, type R
// None of them has been checked against controlled ASME copies.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [src, piping] = process.argv.slice(2);
if (!src || !piping) throw new Error("Usage: node scripts/build_flange_catalog.mjs <Advanced_Analysis checkout> <PipingTools_Analysis checkout>");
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

// --- Metric B16.5 table, one file per class. Both welded-on types share the hub; sizes a type does not have hold no number. ---
const weldedOn = new Map();
for (const cls of [150, 300, 400, 600, 900, 1500, 2500]) {
  const [, , ...lines] = readFileSync(join(piping, `docs/Pipedata/Database/Flan/Flg${cls}.csv`), "latin1").split(/\r?\n/);
  for (const line of lines) {
    const v = line.split(",");
    const [a, tf, x, y, bore, depth, c] = [2, 3, 4, 6, 9, 16, 18].map((i) => Number(v[i] || NaN));
    if (y > 0 && bore > 0) weldedOn.set(`${cls}|${v[0]}`, { a, tf, x, y, bore, depth: depth > 0 ? depth : null, c });
  }
}
const table = (name) => readFileSync(join(piping, "docs/Pipedata/Database", name), "latin1").split(/\r?\n/).slice(1).map((line) => line.split(","));

// --- Ring joints: octagonal rings, then one groove per flange that has one ---
const octagonal = new Map(table("Grtj/Grtj1.csv").map((v) => [v[0].replace("-", ""), { p: Number(v[2]), a: Number(v[3]), h: Number(v[5]), c: Number(v[6]) }]));
const grooves = [];
function addGroove(flange, { ring, p, f: width, e, k, gap }, extra) {
  const r = octagonal.get(ring);
  const flank = (0.5 * (r.a - r.c)) / Math.tan((23 * Math.PI) / 180);
  const [deep, shallow] = [0.5 * (r.h - gap), 0.5 * (r.h - gap) - flank];
  const ok = Math.abs(r.p - p) < 0.6 && width > r.a && width < r.a + 1.7 && shallow > 0.2 && deep < e - 0.3 && p + width + 3 < k && k + flange.hole <= flange.c + 1;
  if (!ok) throw new Error(`Ring joint check failed: ${JSON.stringify([flange, ring, p, width, e, k, gap])}`);
  grooves.push({ ...flange, ring, p, a: r.a, h: r.h, flat: r.c, width, e, k, gap, maxBore: extra ?? null });
}

/** Where a source row contradicts itself. NPS 20 Class 400: 1-3/4 in. in one column and 41.275 mm in another; every other hole is 1/8 in. larger than its bolt. */
const HOLE_MM = { "400|20": 41.28 };

const pipeOd = new Map(pinned.pipes.map((p) => [p.nps, p.odMm]));
const rows = [];
const push = (r) => rows.push(r);

// The metric B16.5 rows leave the raised face out of `tf` and the hub length for every class.
for (const { flange: w, flangeRawCsv, gasket } of pinned.rows) {
  const base = {
    standard: "AsmeB165Ed2020", type: "WeldNeck", nps: label(w.nps), cls: Number(w.classRating),
    a: w.flangeOdMm, tf: w.flangeThicknessMm, tfBlind: w.flangeThicknessMm, rfOd: w.rfDiaMm, rfH: w.rfHeightMm,
    c: w.pcdMm, x: w.hubXMm, y: w.wnLengthMm, od: pipeOd.get(w.nps), n: w.boltCount, bolt: label(w.boltSizeUnc),
    hole: HOLE_MM[`${w.classRating}|${w.nps}`] ?? Math.round(inches(flangeRawCsv.columns["24:hole size"]) * 2540) / 100,
    gid: gasket.dimensions.landingIdMm, god: gasket.dimensions.landingOdMm, socket: null, source: "PipeComponentData",
  };
  push(base);
  const v = weldedOn.get(`${base.cls}|${w.nps}`);
  if (!v) continue;
  if (v.a !== base.a || v.tf !== base.tf || v.x !== base.x || v.c !== base.c) throw new Error(`The sources differ for NPS ${w.nps} Class ${base.cls}`);
  if (v.depth) push({ ...base, type: "SocketWeld", y: v.y, socket: [v.bore, v.depth], source: "PipingTools" });
  // The sealing element of small and heavy gaskets starts inside the wider bore of a slip-on flange; only the part on the face counts.
  push({ ...base, type: "SlipOn", y: v.y, socket: [v.bore, 0], gid: Math.max(base.gid, v.bore), source: "PipingTools" });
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
for (const w of rows.filter((r) => r.standard === "AsmeB165Ed2020" && r.type === "WeldNeck")) {
  const v = table(`Flan/Flg${w.cls}.csv`).find((line) => label(line[0]) === w.nps);
  if (!(Number(v?.[35]) > 0)) continue;
  addGroove(w, { ring: `R${v[14]}`.replace("RR", "R"), p: Number(v[35]), e: Number(v[36]), f: Number(v[37]), k: Number(v[12]), gap: Number(v[15]) });
}
// The API thickness and hub length include the raised part with the groove. The bore column is the largest one allowed.
const API_FILES = { 1: 2000, 2: 3000, 3: 5000 };
for (const [n, psi] of Object.entries(API_FILES)) {
  for (const v of table(`Fl6b/FL6B${n}.csv`).filter((line) => Number(line[20]) > 0)) {
    const [a, k, total, t, x, c, bolts, hole, length, od, maxBore] = [3, 6, 7, 8, 9, 10, 11, 13, 20, 21, 23].map((i) => Number(v[i]));
    const [width, e] = [29, 30].map((i) => Number(v[i].split("=")[1]));
    const face = Math.round((total - t) * 100) / 100;
    const ring = v[16].split(" ")[0];
    const { p, a: ringWidth } = octagonal.get(ring);
    const row = {
      standard: "Api6aType6b", type: "WeldNeck", nps: label(v[0]), cls: psi, a, tf: t, tfBlind: t, rfOd: k, rfH: face, c, x,
      y: Math.round((length - face) * 100) / 100, od, n: bolts, bolt: label(v[12]), hole,
      gid: Math.round((p - ringWidth) * 100) / 100, god: Math.round((p + ringWidth) * 100) / 100, socket: null, source: "PipingToolsApi6a",
    };
    if (Math.abs(face - e) > 0.3 || maxBore >= od) throw new Error(`Groove depth check failed: ${JSON.stringify(row)}`);
    push(row);
    addGroove(row, { ring, p: Number(v[31]), f: width, e, k, gap: Number(v[26]) }, maxBore);
  }
}
const standards = ["AsmeB165Ed2020", "AsmeB1647SeriesAEd2020", "Api6aType6b"];
const typeOrder = ["WeldNeck", "SlipOn", "SocketWeld"];
rows.sort((p, q) => standards.indexOf(p.standard) - standards.indexOf(q.standard) || typeOrder.indexOf(p.type) - typeOrder.indexOf(q.type)
  || inches(p.nps) - inches(q.nps) || p.cls - q.cls);

// --- Checks that catch a typing error in a source row ---
for (const r of rows) {
  const boltDia = inches(r.bolt) * 25.4;
  const ok = r.od < r.x && r.x + boltDia < r.c && r.c + boltDia < r.a && r.rfOd + r.hole <= r.c + (r.standard === "Api6aType6b" ? 1.1 : 0.6)
    && (!r.socket || (r.socket[0] > r.od && r.socket[0] < r.x && r.socket[1] < r.y)) && r.gid < r.god && r.god <= r.rfOd && r.gid > r.od * 0.55 && r.y > r.tf && r.tf > 0 && r.n % 4 === 0 && r.hole > boltDia;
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
// Sources: github.com/reallakshman19/Advanced_Analysis and PipingTools_Analysis (see the script). The values have not been checked
// against controlled ASME copies.
use super::{CatalogRowMm, FlangeStandard::*, FlangeType::*, RingRowMm, RowSource::*};

/// Lengths in mm. \`tf\` and \`y\` leave out the raised face for every class.
#[rustfmt::skip]
pub(super) const CATALOG_PRESETS: &[CatalogRowMm] = &[
${rows.map((r) => `    CatalogRowMm { standard: ${r.standard}, flange_type: ${r.type}, nps: "${r.nps}", class: ${r.cls}, a_mm: ${f(r.a)}, tf_mm: ${f(r.tf)}, tf_blind_mm: ${f(r.tfBlind)}, rf_od_mm: ${f(r.rfOd)}, rf_h_mm: ${f(r.rfH)}, c_mm: ${f(r.c)}, hub_base_x_mm: ${f(r.x)}, len_thru_hub_y_mm: ${f(r.y)}, pipe_od_mm: ${f(r.od)}, bolt_count: ${r.n}, bolt_size_in: "${r.bolt}", bolt_hole_mm: ${f(r.hole)}, gasket_mm: (${f(r.gid)}, ${f(r.god)}), sw_socket: ${r.socket ? `Some((${r.socket.map(f).join(", ")}))` : "None"}, source: ${r.source} },`).join("\n")}
];

/// Ring joint grooves of the weld necks, with the octagonal ring that fits. Lengths in mm.
#[rustfmt::skip]
pub(super) const RING_JOINTS: &[RingRowMm] = &[
${grooves.map((g) => `    RingRowMm { standard: ${g.standard}, nps: "${g.nps}", class: ${g.cls}, ring: "${g.ring}", pitch_mm: ${f(g.p)}, ring_width_mm: ${f(g.a)}, ring_height_mm: ${f(g.h)}, ring_flat_mm: ${f(g.flat)}, groove_width_mm: ${f(g.width)}, groove_depth_mm: ${f(g.e)}, face_od_mm: ${f(g.k)}, gap_mm: ${f(g.gap)}, max_bore_mm: ${g.maxBore ? `Some(${f(g.maxBore)})` : "None"} },`).join("\n")}
];

pub(super) const RATING_CLASSES: [u16; 7] = [150, 300, 400, 600, 900, 1500, 2500];

/// Material group, then (temperature C, working pressure in bar per class). The first row holds from -29 C.
#[rustfmt::skip]
pub(super) const PT_RATINGS_BAR: &[(&str, &[(f64, [f64; 7])])] = &[
${groups.map((g) => `    ("${g}", &[\n${ratings.get(g).map(([t, , ...p]) => `        (${f(t)}, [${p.map(f).join(", ")}]),`).join("\n")}\n    ]),`).join("\n")}
];
`;
writeFileSync(resolve(fileURLToPath(new URL("..", import.meta.url)), "crates/fea-kernel-rs/src/flange_db/rows.rs"), out);
console.log(`${rows.length} flanges, ${grooves.length} ring joints, ${groups.length} rating groups`);
