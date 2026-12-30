import { flangeBoreM, grooveProfile, hubOutsideM, ringProfile, slipOnFrontLegM } from "@g3d/core-contracts";
import type { FlangeContactStepResult, FlangeGeometrySpec, FlangeTet10Mesh, GasketSpec416 } from "@g3d/core-contracts";

const n = (v: number) => v.toFixed(2);

/** Half section of a weld neck or slip-on flange, to scale, with the dimensions of the calculation. */
export function sectionDrawing(g: FlangeGeometrySpec, gasket: GasketSpec416): string {
  const mm = 1e3;
  const [ri, ra, rc] = [g.boreDiameterBM, g.outsideDiameterAM, g.boltCircleCM].map((d) => 0.5 * d * mm);
  const [t, h, g0, g1, face, hole] =
    [g.ringThicknessTM, g.hubLengthHM, g.hubSmallG0M, g.hubLargeG1M, g.raisedFaceHeightM, g.boltHoleDiaM].map((v) => v * mm);
  const [gi, go, rf] = [gasket.gasketIdM, gasket.gasketOdM, g.raisedFaceOdM].map((d) => 0.5 * d * mm);
  const stub = 0.35 * (t + h) + (g.flangeType === "slipOn" ? (g.socketFilletLegM ?? 0) * mm : 0);
  const height = face + t + h + stub;
  // The pictures are drawn in pixels, so text and line widths do not follow the size of the flange.
  const scale = Math.min(330 / (ra - ri), 260 / height);
  const [left, top] = [110, 26];
  const x = (r: number) => left + (r - ri) * scale;
  const y = (z: number) => top + (height - z) * scale;
  const at = (points: [number, number][]) => points.map(([r, z]) => `${n(x(r))},${n(y(z))}`).join(" ");
  const back = face + t;
  const fillet = Math.min(g.hubFilletRadiusM * mm, 0.5 * h, 0.5 * (ra - ri - g1));
  const end = back + h + stub;
  const slope = (g1 - g0) / h;
  const slipOn = g.flangeType === "slipOn";
  const [bore, hub] = [flangeBoreM(g), hubOutsideM(g)].map((d) => 0.5 * d * mm);
  const od = ri + g0;
  const poly = (points: [number, number][]) => `M${points.map((p) => at([p])).join(" L")} Z`;
  const [pipeEnd, leg, front] = [g.socketAxialGapM ?? 0, g.socketFilletLegM ?? 0, slipOnFrontLegM(g)].map((v) => v * mm);
  // Flange, pipe and the two welds, each with its own outline.
  const slipOnBody = () => [
    poly([[bore, 0], [rf, 0], [rf, face], [ra, face], [ra, back], [hub, back], [hub, back + h], [bore, back + h]]),
    poly([[ri, pipeEnd], [od, pipeEnd], [od, end], [ri, end]]),
  ].join(" ");
  const welds = () => [
    poly([[od, back + h], [Math.min(od + leg, hub), back + h], [od, back + h + leg]]),
    poly([[bore, pipeEnd], [od - front, pipeEnd], [bore, pipeEnd - front]]),
  ].join(" ");
  const body = slipOn ? slipOnBody() : `M${n(x(ri))},${n(y(0))} ${grooveProfile(g).map((p) => `L${at([[p.r * mm, p.z * mm]])} `).join("")}L${at([[rf, 0]])} L${at([[rf, face]])} L${at([[ra, face]])} L${at([[ra, back]])} L${at([[ri + g1 + fillet, back]])} ` +
    `Q${at([[ri + g1, back]])} ${at([[ri + g1 - slope * fillet, back + fillet]])} L${at([[ri + g0, back + h]])} L${at([[ri + g0, end]])} L${at([[ri, end]])} Z`;
  const line = (r1: number, z1: number, r2: number, z2: number, cls = "thin") =>
    `<line x1="${n(x(r1))}" y1="${n(y(z1))}" x2="${n(x(r2))}" y2="${n(y(z2))}" class="${cls}"/>`;
  const text = (px: number, py: number, s: string, anchor = "middle") => `<text x="${n(px)}" y="${n(py)}" text-anchor="${anchor}">${s}</text>`;
  /** Length along the axis, drawn at `px` with extension lines from radius `r`. */
  const along = (px: number, r: number, z1: number, z2: number, label: string, side: "start" | "end") =>
    `<path class="dim" d="M${n(px)},${n(y(z1))} V${n(y(z2))}"/><path class="thin" d="M${n(x(r))},${n(y(z1))} H${n(px)} M${n(x(r))},${n(y(z2))} H${n(px)}"/>` +
    text(px + (side === "start" ? 7 : -7), 0.5 * (y(z1) + y(z2)) + 4, label, side);
  const ring = ringProfile(g);
  /** Diameter, given at its radius below the face. */
  const diameters: [r: number, label: string][] = [[slipOn ? bore : ri, "B"], ...(ring.length > 0 ? [[0.5 * (gi + go), "P (ring pitch)"]] as [number, string][] : [[gi, "gasket inside"], [go, "gasket outside"]] as [number, string][]), [rc, "C"], [ra, "A"]];
  const foot = y(0);
  const below = diameters.map(([r, label], i) => {
    const level = foot + 26 + 17 * i;
    return `<path class="thin" d="M${n(x(r))},${n(foot + 8)} V${n(level)} H${n(left - 18)}"/>` + text(left - 22, level + 4, `ø ${label}`, "end");
  }).join("");
  const across = (z: number, r1: number, r2: number, label: string) =>
    `<path class="dim" d="M${n(x(r1))},${n(y(z))} H${n(x(r2))}"/>` + text(x(r2) + 7, y(z) + 4, label, "start");
  return `<svg viewBox="0 0 600 ${n(foot + 104)}" role="img" aria-label="Half section of the flange, to scale">
<defs><pattern id="cut" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#64748b" stroke-width="0.7"/></pattern>
<marker id="tip" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L8,4 L0,7 Z" fill="#0f172a"/></marker></defs>
<path d="${body}" fill="url(#cut)" stroke="#0f172a" stroke-width="1.4"/>${slipOn ? `<path d="${welds()}" fill="#0f172a"/>` : ""}
<rect x="${n(x(rc - hole / 2))}" y="${n(y(back))}" width="${n(hole * scale)}" height="${n(t * scale)}" fill="#fff" stroke="#0f172a"/>
${line(rc, back + 0.25 * t, rc, face - 0.25 * t, "axis")}
${ring.length > 0
    ? `<path d="${poly(ring.map((p) => [p.r * mm, p.z * mm]))}" fill="#d97706" stroke="#92400e"/>`
    : `<rect x="${n(x(gi))}" y="${n(foot)}" width="${n((go - gi) * scale)}" height="6" fill="#d97706" stroke="#92400e"/>`}
${along(x(ra) + 24, ra, face, back, "t", "start")}
${along(x(ra) + 60, slipOn ? hub : ri + g0, back, back + h, "h", "start")}
${across(back + h + (slipOn ? leg : 0) + 0.5 * (stub - (slipOn ? leg : 0)), ri, od, slipOn ? "pipe wall" : "g0")}
${slipOn ? across(back + 0.5 * h, bore, hub, "g0 = g1") : across(back + Math.min(1.3 * fillet, 0.35 * h), ri, ri + g1, "g1")}
${below}
</svg>`;
}

const COLOURS = ["#1e3a8a", "#2563eb", "#0ea5e9", "#22d3ee", "#34d399", "#84cc16", "#facc15", "#fb923c", "#ef4444", "#991b1b"];

type Corner = [x: number, y: number, stress: number];

/** The part of a polygon with stresses above (`side` 1) or below (`side` -1) `level`. */
function keep(polygon: Corner[], level: number, side: 1 | -1): Corner[] {
  return polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [da, db] = [side * (a[2] - level), side * (b[2] - level)];
    const out: Corner[] = da >= 0 ? [a] : [];
    if (da * db < 0) {
      const f = da / (da - db);
      out.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), level]);
    }
    return out;
  });
}

/** Von Mises stress on the first symmetry plane. Null for a full flange, which has none. */
export function stressPlot(mesh: FlangeTet10Mesh, step: FlangeContactStepResult): string | null {
  if (mesh.resolvedSector === "fullModel360") return null;
  const { nodeCoordsF64: p, boundaryTriIndices: tri } = mesh;
  const stress = step.nodalVonMisesPaF32;
  const reach = mesh.nodeCoordsF64.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const cut: number[][] = [];
  for (let i = 0; i + 2 < tri.length; i += 3) {
    const nodes = [tri[i], tri[i + 1], tri[i + 2]];
    if (nodes.every((k) => Math.abs(p[3 * k + 1]) < 1e-7 * reach && p[3 * k] > -1e-7 * reach)) cut.push(nodes);
  }
  if (cut.length === 0) return null;
  const used = cut.flat();
  const range = (axis: 0 | 2) => used.reduce(([lo, hi], k) => [Math.min(lo, p[3 * k + axis]), Math.max(hi, p[3 * k + axis])], [Infinity, -Infinity]);
  const [r0, r1] = range(0);
  const [z0, zEnd] = range(2);
  // The far pipe carries little of interest and would shrink the flange.
  const z1 = Math.min(zEnd, z0 + 1.6 * (r1 - r0));
  const scale = Math.min(300 / (r1 - r0), 300 / (z1 - z0));
  const [width, height] = [(r1 - r0) * scale, (z1 - z0) * scale];
  const top = used.reduce((m, k) => (p[3 * k + 2] <= z1 ? Math.max(m, stress[k]) : m), 0) / 1e6;
  const bands = COLOURS.map(() => "");
  for (const nodes of cut) {
    const corners = nodes.map((k): Corner => [(p[3 * k] - r0) * scale + 6, (z1 - p[3 * k + 2]) * scale + 6, stress[k] / 1e6]);
    if (corners.every((q) => q[1] < 6)) continue;
    const share = corners.map((q) => (q[2] / top) * COLOURS.length);
    const last = COLOURS.length - 1;
    for (let i = Math.min(last, Math.floor(Math.min(...share))); i <= Math.min(last, Math.floor(Math.max(...share))); i++) {
      const above = i === 0 ? corners : keep(corners, (top * i) / COLOURS.length, 1);
      const part = i === last ? above : keep(above, (top * (i + 1)) / COLOURS.length, -1);
      if (part.length > 2) bands[i] += `M${part.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`;
    }
  }
  const legend = COLOURS.map((colour, i) =>
    `<rect x="${n(width + 28)}" y="${n(6 + 16 * (COLOURS.length - 1 - i))}" width="14" height="16" fill="${colour}"/>` +
    `<text x="${n(width + 48)}" y="${n(6 + 16 * (COLOURS.length - 1 - i) + 5)}" text-anchor="start">${(((i + 1) / COLOURS.length) * top).toFixed(0)}</text>`).join("");
  return `<svg viewBox="0 0 ${n(width + 110)} ${n(Math.max(height, 172) + 12)}" role="img" aria-label="Von Mises stress on the symmetry plane">
<clipPath id="view-${step.stepName.replace(/\W+/g, "")}"><rect x="0" y="6" width="${n(width + 12)}" height="${n(height)}"/></clipPath>
<g clip-path="url(#view-${step.stepName.replace(/\W+/g, "")})">${bands.map((d, i) => (d ? `<path d="${d}" fill="${COLOURS[i]}" stroke="${COLOURS[i]}" stroke-width="0.4"/>` : "")).join("")}</g>
${legend}<text x="${n(width + 28)}" y="${n(6 + 16 * COLOURS.length + 14)}" text-anchor="start">MPa</text>
</svg>`;
}
