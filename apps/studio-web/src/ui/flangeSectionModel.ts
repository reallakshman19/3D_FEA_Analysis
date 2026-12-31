import { flangeBoreM, hubOutsideM, type BoltTableRow, type FlangeGeometrySpec } from "@g3d/core-contracts";
import type { CatalogFormState, FlangeDesign, FlangeDimensionKey, SizedFlange } from "../state/flangeTypes";
import { BOLT_SIZES_IN, inches } from "./flangeDefaults";
import { DIMENSION_OVERRIDES, newCoverMm } from "./flangeDesign";
import { gasketForPipe } from "./flangeSizing";

/** The half section of a flange as something to draw: points that move, and what each may do. */

export type SectionKey = FlangeDimensionKey | "gasketInside" | "gasketOutside";
/** Everything in the section, in mm. */
export type SectionSizes = Record<SectionKey, number>;

export interface Section {
  spec: FlangeGeometrySpec;
  sizes: SectionSizes;
}

export const SIZE_LABELS: Partial<Record<SectionKey, string>> = {
  outsideDiameter: "Outside diameter A",
  ringThickness: "Ring thickness t",
  boltCircle: "Bolt circle C",
  boltHole: "Bolt hole",
  raisedFaceOd: "Raised face diameter",
  raisedFaceHeight: "Raised face height",
  gasketInside: "Gasket inside diameter",
  gasketOutside: "Gasket outside diameter",
  bore: "Bore B",
  hubSmallG0: "Hub at the pipe g0",
  hubLargeG1: "Hub at the ring g1",
  hubLength: "Hub length h",
};

const read = (g: FlangeGeometrySpec, key: FlangeDimensionKey): number => Number(((g[DIMENSION_OVERRIDES[key]] as number | null ?? 0) * 1e3).toFixed(4));

export function sectionOf(d: Pick<FlangeDesign, "spec" | "gasket">): Section {
  const sizes = Object.fromEntries((Object.keys(DIMENSION_OVERRIDES) as FlangeDimensionKey[]).map((key) => [key, read(d.spec, key)]));
  return {
    spec: d.spec,
    sizes: { ...sizes, gasketInside: d.gasket.gasketIdM * 1e3, gasketOutside: d.gasket.gasketOdM * 1e3 } as SectionSizes,
  };
}

/** The flange with other sizes. */
export function specWith(g: FlangeGeometrySpec, sizes: SectionSizes): FlangeGeometrySpec {
  const out: FlangeGeometrySpec & Record<string, unknown> = { ...g };
  for (const [key, field] of Object.entries(DIMENSION_OVERRIDES) as [FlangeDimensionKey, keyof FlangeGeometrySpec][]) {
    if (g[field] !== null) out[field] = (sizes[key] * 1e-3) as never;
  }
  if (g.flangeType === "weldNeck") out.pipeOdM = out.boreDiameterBM + 2 * out.hubSmallG0M;
  return out;
}

const isRing = (g: FlangeGeometrySpec) => g.facing === "ringTypeJoint" && g.rtjGroove !== null;
/** Radius of the bore the hub thickness is measured from, mm. */
const hubInsideMm = (g: FlangeGeometrySpec) => 0.5e3 * hubOutsideM(g) - 1e3 * g.hubLargeG1M;

/** Least metal between two edges, mm. */
const LIP = 2;
const THINNEST_WALL = 1;

/** Smallest and largest value of a size that leave a flange which can be made. */
export function limitsOf({ spec, sizes: s }: Section, key: SectionKey): [number, number] {
  const hubOd = 2 * (hubInsideMm(spec) + s.hubLargeG1);
  const face = s.raisedFaceHeight > 0;
  const ring = isRing(spec);
  const mouth = ring ? 1e3 * (spec.rtjGroove!.pitchDiameterPM + spec.rtjGroove!.grooveWidthFM) : 0;
  const [insideC, outsideC] = [s.boltCircle - s.boltHole, s.boltCircle + s.boltHole];
  const pitch = Math.sin(Math.PI / spec.boltCount);
  // What lies inside the bolt holes: hub, raised face or gasket.
  const inner = Math.max(hubOd, face ? s.raisedFaceOd : 0, s.gasketOutside);
  switch (key) {
    case "outsideDiameter": return [outsideC + 2 * LIP, 1e4];
    case "ringThickness": return [5, 1000];
    case "boltCircle": return [Math.max(inner + s.boltHole + LIP, (s.boltHole + LIP) / pitch), s.outsideDiameter - s.boltHole - 2 * LIP];
    case "boltHole": return [Math.max(5, spec.boltNominalDiaM * 1e3), Math.min(s.boltCircle - inner - LIP, s.outsideDiameter - s.boltCircle - 2 * LIP, s.boltCircle * pitch - LIP)];
    case "raisedFaceOd": return [Math.max(s.gasketOutside, mouth) + (ring ? LIP : 0), insideC - LIP];
    case "raisedFaceHeight": return [0, 50];
    case "gasketInside": return [flangeBoreM(spec) * 1e3, s.gasketOutside - LIP];
    case "gasketOutside": return [s.gasketInside + LIP, face ? s.raisedFaceOd : insideC - LIP];
    case "bore": {
      const pipeOd = s.bore + 2 * s.hubSmallG0;
      return [10, Math.min(s.gasketInside, pipeOd - 2 * THINNEST_WALL, ring ? 2 * mouthInsideMm(spec) - LIP : Infinity)];
    }
    case "hubSmallG0": return [THINNEST_WALL, (insideC - LIP) / 2 - hubInsideMm(spec)];
    case "hubLargeG1": return [spec.flangeType === "slipOn" ? THINNEST_WALL : s.hubSmallG0, (insideC - LIP) / 2 - hubInsideMm(spec)];
    case "hubLength": return [spec.flangeType === "socketWeld" ? (spec.socketDepthM ?? 0) * 1e3 + LIP : 5, 2000];
    default: return [0, 1e4];
  }
}

const mouthInsideMm = (g: FlangeGeometrySpec) => 0.5e3 * (g.rtjGroove!.pitchDiameterPM - g.rtjGroove!.grooveWidthFM);

/** One size changed, as near to `value` as the rest of the flange allows. The other surfaces stay where they are. */
export function withSize(section: Section, key: SectionKey, value: number): Section {
  if (!Number.isFinite(value)) return section;
  const { sizes: s } = section;
  const [lo, hi] = limitsOf(section, key);
  // A flange of the database may already be outside these limits; it need not come back at once.
  const v = Number(Math.min(Math.max(hi, s[key]), Math.max(Math.min(lo, s[key]), value)).toFixed(4));
  const next = { ...s, [key]: v };
  const weldNeck = section.spec.flangeType === "weldNeck";
  if (key === "bore" && weldNeck) {
    const wall = 0.5 * (s.bore - v);
    next.hubSmallG0 += wall;
    next.hubLargeG1 += wall;
  }
  // The hub is never thinner than the pipe.
  if (key === "hubSmallG0" && weldNeck) next.hubLargeG1 = Math.max(next.hubLargeG1, v);
  // The gasket stays on the raised face when a face is added to a flat flange.
  if (key === "raisedFaceHeight" && s.raisedFaceHeight === 0 && v > 0) {
    next.raisedFaceOd = Math.max(s.gasketOutside, Math.min(s.gasketOutside + 7, s.boltCircle - s.boltHole - LIP));
  }
  return { spec: specWith(section.spec, next), sizes: next };
}

export interface SectionHandle {
  id: string;
  label: string;
  /** Radius and height, mm. */
  r: number;
  z: number;
  /** What moving it across changes, and the value at a radius. */
  across?: { key: SectionKey; at: (r: number) => number };
  /** The same along the axis. */
  along?: { key: SectionKey; at: (z: number) => number };
}

/** The points of the section that can be moved. */
export function sectionHandles({ spec, sizes: s }: Section): SectionHandle[] {
  const face = s.raisedFaceHeight;
  const back = face + s.ringThickness;
  const end = back + s.hubLength;
  const inside = hubInsideMm(spec);
  const diameter = (key: SectionKey) => ({ key, at: (r: number) => 2 * r });
  const ring = isRing(spec);
  const weldNeck = spec.flangeType === "weldNeck";
  const out: SectionHandle[] = [
    { id: "ring", label: "Ring corner", r: s.outsideDiameter / 2, z: back, across: diameter("outsideDiameter"), along: { key: "ringThickness", at: (z) => z - face } },
    { id: "bolts", label: "Bolt circle", r: s.boltCircle / 2, z: face + 0.5 * s.ringThickness, across: diameter("boltCircle") },
    { id: "hole", label: "Edge of the bolt hole", r: (s.boltCircle + s.boltHole) / 2, z: face + 0.8 * s.ringThickness, across: { key: "boltHole", at: (r) => 2 * r - s.boltCircle } },
  ];
  if (face > 0) {
    out.push({
      id: "face", label: "Raised face", r: s.raisedFaceOd / 2, z: ring ? 0 : face, across: diameter("raisedFaceOd"),
      ...(ring ? {} : { along: { key: "raisedFaceHeight" as const, at: (z: number) => z } }),
    });
  }
  if (!ring) {
    out.push(
      { id: "gasketIn", label: "Gasket inside", r: s.gasketInside / 2, z: 0, across: diameter("gasketInside") },
      { id: "gasketOut", label: "Gasket outside", r: s.gasketOutside / 2, z: 0, across: diameter("gasketOutside") },
    );
  }
  if (!weldNeck) {
    out.push({ id: "hub", label: "Hub", r: inside + s.hubLargeG1, z: end, across: { key: "hubLargeG1", at: (r) => r - inside }, along: { key: "hubLength", at: (z) => z - back } });
    return out;
  }
  out.push(
    { id: "bore", label: "Bore", r: s.bore / 2, z: 0.5 * back, across: diameter("bore") },
    { id: "hubRing", label: "Hub at the ring", r: inside + s.hubLargeG1, z: back, across: { key: "hubLargeG1", at: (r) => r - inside } },
    { id: "hubPipe", label: "Hub at the pipe", r: inside + s.hubSmallG0, z: end, across: { key: "hubSmallG0", at: (r) => r - inside }, along: { key: "hubLength", at: (z) => z - back } },
  );
  return out;
}

/** Moves a point to a place, in steps of `step` mm. A direction that is not given keeps its size. */
export function moveHandle(section: Section, id: string, to: { r?: number; z?: number }, step: number): Section {
  const handle = sectionHandles(section).find((h) => h.id === id);
  if (!handle) return section;
  const snap = (v: number) => Math.round(v / step) * step;
  let out = section;
  if (to.r !== undefined && handle.across) out = withSize(out, handle.across.key, snap(handle.across.at(to.r)));
  if (to.z !== undefined && handle.along) {
    const { key, at } = handle.along;
    // Dragging does not take the raised face away; its switch does.
    out = withSize(out, key, key === "raisedFaceHeight" ? Math.max(step, snap(at(to.z))) : snap(at(to.z)));
  }
  return out;
}

/** Whether a weld neck has a hub thicker than its pipe. */
export const hasHub = (s: SectionSizes): boolean => s.hubLargeG1 > s.hubSmallG0 + 0.05;

/** Adds a tapered hub, or takes it away. */
export const withHub = (section: Section, on: boolean): Section => {
  const { hubSmallG0: g0 } = section.sizes;
  return withSize(section, "hubLargeG1", on ? Math.round(2 * g0) : g0);
};

type Patch = Partial<CatalogFormState>;

/** Form values for a changed section. A flange of its own takes the sizes in; one of the database gets them typed over. */
export function sectionPatch(form: CatalogFormState, d: Pick<FlangeDesign, "spec" | "gasket" | "boltSizeIn">, next: Section): Patch {
  const before = sectionOf(d).sizes;
  const changed = (Object.keys(before) as SectionKey[]).filter((key) => Math.abs(next.sizes[key] - before[key]) > 5e-4);
  if (changed.length === 0) return {};
  const mm = (v: number) => Number(v.toFixed(4));
  const gasket: Patch = changed.some((key) => key === "gasketInside" || key === "gasketOutside")
    ? { useCustomGasket: true, customGasketIdMm: mm(next.sizes.gasketInside), customGasketOdMm: mm(next.sizes.gasketOutside) } : {};
  if (form.sized?.drawn) return { ...gasket, ...takeIn(form.sized, d, next) };
  // The drawing shows the corroded flange, and the typed sizes are those of a new one.
  const c = form.sized ? 0 : form.corrosionMm;
  const worn: Partial<Record<SectionKey, number>> = { bore: -2 * c, hubSmallG0: c, ...(d.spec.flangeType === "slipOn" ? {} : { hubLargeG1: c }) };
  // An automatic pipe wall follows the hub, so the bore is typed along with it to stay where it was drawn.
  const pipe: SectionKey[] = d.spec.flangeType !== "slipOn" && changed.some((key) => key === "bore" || key === "hubSmallG0") ? ["bore", "hubSmallG0", "hubLargeG1"] : [];
  const typed = Object.fromEntries([...changed, ...pipe].filter((key) => key !== "gasketInside" && key !== "gasketOutside").map((key) => [key, mm(next.sizes[key] + (worn[key] ?? 0))]));
  return { ...gasket, ...(Object.keys(typed).length > 0 ? { dimensionOverridesMm: { ...form.dimensionOverridesMm, ...typed } } : {}) };
}

const takeIn = (sized: SizedFlange, d: Pick<FlangeDesign, "spec" | "boltSizeIn">, next: Section): Patch => ({
  sized: { ...sized, boltSizeIn: d.boltSizeIn, geometry: specWith(d.spec, next.sizes) },
  dimensionOverridesMm: {}, boltCountTyped: null, boltSizeTyped: null,
});

/** Other bolts. The hole follows a new size, and stays with a new number. */
export function boltPatch(form: CatalogFormState, d: Pick<FlangeDesign, "spec">, bolts: { count?: number; sizeIn?: string }): Patch {
  if (bolts.sizeIn !== undefined) {
    const { boltHole: _, ...dimensionOverridesMm } = form.dimensionOverridesMm;
    return { boltSizeTyped: bolts.sizeIn, dimensionOverridesMm };
  }
  return { boltCountTyped: bolts.count ?? null, dimensionOverridesMm: { ...form.dimensionOverridesMm, boltHole: read(d.spec, "boltHole") } };
}

const DRAWN: FlangeGeometrySpec["provenance"] = { kind: "fullyCustom", drawing_or_spec_ref: "Drawn in the app" };

/** Another name, also for its files. */
export const renamed = (sized: SizedFlange, label: string): SizedFlange =>
  ({ ...sized, label, fileName: `flange_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "own"}` });

/** A flange of one's own that starts as a copy of the one shown. */
export function ownCopy(d: FlangeDesign): Patch {
  return {
    sized: {
      drawn: true, label: `Own flange, from ${d.label}`.slice(0, 80), fileName: "flange_own", boltSizeIn: d.boltSizeIn,
      geometry: { ...d.spec, provenance: DRAWN },
      corrosionMm: d.corrosionMm,
    },
    ...OWN_FLANGE,
    coverThicknessMm: newCoverMm(d),
    pressureMpa: Number((d.pressurePa / 1e6).toFixed(4)),
    customGasketIdMm: Number((d.gasket.gasketIdM * 1e3).toFixed(2)),
    customGasketOdMm: Number((d.gasket.gasketOdM * 1e3).toFixed(2)),
  };
}

const OWN_FLANGE = {
  flangeType: "weldNeck", pressureAuto: false, corrosionMm: 0, useCustomGasket: true, dimensionOverridesMm: {}, boltCountTyped: null, boltSizeTyped: null,
  coverThicknessMm: null, testCoverMm: null,
} satisfies Patch;

export interface BlankFlange { boreMm: number; wallMm: number; pressureMpa: number }

/** Bolt stress at the design pressure that the number of bolts of a blank flange starts from. */
const STARTING_BOLT_STRESS_MPA = 100;

/**
 * A plain ring on a pipe with a gasket and bolts, to draw on. The bolts roughly hold the pressure
 * on the smallest bolt circle; hub, raised face and thickness are for the user, and the code check has the last word.
 */
export function blankFlange({ boreMm, wallMm, pressureMpa }: BlankFlange, bolts: BoltTableRow[]): { sized: SizedFlange; gasketIdMm: number; gasketOdMm: number } {
  if (!(boreMm >= 10 && boreMm <= 3000)) throw new Error("Type a bore from 10 to 3000 mm.");
  if (!(wallMm >= THINNEST_WALL && wallMm <= 0.5 * boreMm + 50)) throw new Error("Type a pipe wall of at least 1 mm that suits the bore.");
  const pipeOdMm = boreMm + 2 * wallMm;
  const { idMm, odMm } = gasketForPipe(pipeOdMm);
  const mean = 0.5 * (idMm + odMm);
  const needMm2 = (0.25 * Math.PI * mean * mean * Math.max(pressureMpa, 0.5)) / STARTING_BOLT_STRESS_MPA;
  // Every size gets the bolts it needs on a circle with room for them; the smallest circle is taken.
  const choices = BOLT_SIZES_IN.slice(1).flatMap((sizeIn) => {
    const row = bolts.find((b) => b.sizeIn === sizeIn);
    if (!row) return [];
    const hole = 25.4 * (inches(sizeIn) + 0.125);
    const count = Math.max(4, 4 * Math.ceil(needMm2 / row.rootAreaMm2 / 4));
    const circle = Math.ceil(Math.max(
      odMm + hole + 2 * (3 + 0.15 * hole), pipeOdMm + 2 * 25.4 * row.toHubIn, (25.4 * row.spacingIn) / Math.sin(Math.PI / count),
    ));
    return count <= 120 ? [{ sizeIn, row, hole, circle, count }] : [];
  });
  const pick = choices.reduce<(typeof choices)[number] | null>((a, b) => (a && a.circle <= b.circle ? a : b), null);
  if (!pick) throw new Error("No bolts hold this pressure on so large a pipe.");
  const m = 1e-3;
  return {
    gasketIdMm: idMm, gasketOdMm: odMm,
    sized: {
      drawn: true, label: `Own flange, bore ${Number(boreMm.toFixed(1))} mm`, fileName: "flange_own", boltSizeIn: pick.sizeIn, corrosionMm: 0,
      geometry: {
        flangeType: "weldNeck", facing: "raisedFace",
        outsideDiameterAM: Math.ceil(pick.circle + 2 * 25.4 * pick.row.toEdgeIn) * m,
        boreDiameterBM: boreMm * m, boltCircleCM: pick.circle * m,
        ringThicknessTM: Math.ceil(12 + 0.06 * mean + 0.5 * 25.4 * inches(pick.sizeIn)) * m,
        raisedFaceOdM: odMm * m, raisedFaceHeightM: 0, hubSmallG0M: wallMm * m, hubLargeG1M: wallMm * m,
        hubLengthHM: Math.max(20, Math.round(3 * wallMm)) * m, pipeOdM: pipeOdMm * m, hubFilletRadiusM: Math.max(5, Math.round(0.5 * wallMm)) * m,
        boltCount: pick.count, boltNominalDiaM: inches(pick.sizeIn) * 0.0254, boltHoleDiaM: pick.hole * m, singleBoltRootAreaM2: pick.row.rootAreaMm2 * 1e-6,
        socketBoreDiaM: null, socketDepthM: null, socketAxialGapM: null, socketFilletLegM: null, rtjGroove: null,
        provenance: DRAWN,
      },
    },
  };
}

export const blankPatch = (from: BlankFlange, bolts: BoltTableRow[]): Patch => {
  const { sized, gasketIdMm, gasketOdMm } = blankFlange(from, bolts);
  return { sized, ...OWN_FLANGE, pressureMpa: from.pressureMpa, customGasketIdMm: gasketIdMm, customGasketOdMm: gasketOdMm };
};

interface Step { before: Patch; after: Patch; typing: boolean }

/** Steps back and forward through the drawing. A step that no longer fits what is on the screen is not offered. */
export class SectionHistory {
  private done: Step[] = [];
  private undone: Step[] = [];

  /** The changes of `patch` to the form, remembered. Letters typed one after another are one step. */
  record(form: CatalogFormState, patch: Patch, typing = false): void {
    const keys = (Object.keys(patch) as (keyof CatalogFormState)[]).filter((k) => JSON.stringify(form[k]) !== JSON.stringify(patch[k]));
    if (keys.length === 0) return;
    const pick = (from: Patch) => Object.fromEntries(keys.map((k) => [k, from[k]])) as Patch;
    const last = this.done.at(-1);
    if (typing && last?.typing && this.canUndo(form)) this.done = [...this.done.slice(0, -1), { ...last, after: pick(patch) }];
    else this.done = [...this.done.slice(-99), { before: pick(form), after: pick(patch), typing }];
    this.undone = [];
  }

  private static fits(form: CatalogFormState, state: Patch | undefined): boolean {
    return state !== undefined && (Object.keys(state) as (keyof CatalogFormState)[]).every((k) => JSON.stringify(form[k]) === JSON.stringify(state[k]));
  }

  canUndo = (form: CatalogFormState): boolean => SectionHistory.fits(form, this.done.at(-1)?.after);
  canRedo = (form: CatalogFormState): boolean => SectionHistory.fits(form, this.undone.at(-1)?.before);

  undo(form: CatalogFormState): Patch | null {
    if (!this.canUndo(form)) return null;
    const step = this.done.pop()!;
    this.undone.push(step);
    return step.before;
  }

  redo(form: CatalogFormState): Patch | null {
    if (!this.canRedo(form)) return null;
    const step = this.undone.pop()!;
    this.done.push(step);
    return step.after;
  }
}
