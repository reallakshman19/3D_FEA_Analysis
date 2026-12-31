import { flangeProfile, ringProfile, slipOnFrontLegM, type FlangeProfilePoint, type FlangeUiActions } from "@g3d/core-contracts";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { CatalogFormState, FlangeDesign, FlangeUnits } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { BOLT_SIZES_IN } from "./flangeDefaults";
import { boltTable } from "./flangeDesign";
import { INPUT, SECONDARY } from "./flangeFormParts";
import {
  blankPatch, boltPatch, hasHub, limitsOf, moveHandle, ownCopy, renamed, sectionHandles, sectionOf, sectionPatch, SectionHistory, SIZE_LABELS,
  withHub, withSize, type Section, type SectionHandle, type SectionKey, type SectionSizes,
} from "./flangeSectionModel";
import { fromShown, showLength, showNumber, toShown, unitName } from "./flangeUnits";

const history = new SectionHistory();
const WIDTH = 900;
const HEIGHT = 720;
const n = (v: number) => v.toFixed(2);

/** Places the section on the sheet. It is kept while a point is dragged, so the drawing does not move under the pointer. */
interface Frame { x: (r: number) => number; y: (z: number) => number; r: (x: number) => number; z: (y: number) => number; scale: number; stub: number }

function frameFor({ spec, sizes: s }: Section): Frame {
  const inside = spec.boreDiameterBM * 500;
  const height = s.raisedFaceHeight + s.ringThickness + s.hubLength;
  const stub = 0.25 * height + (spec.flangeType === "slipOn" ? (spec.socketFilletLegM ?? 0) * 1e3 : 0);
  const [left, right, top, bottom] = [185, 190, 70, 145];
  const scale = Math.min((WIDTH - left - right) / (s.outsideDiameter / 2 - inside), (HEIGHT - top - bottom) / (height + stub));
  const foot = HEIGHT - bottom;
  return {
    scale, stub,
    x: (r) => left + (r - inside) * scale, y: (z) => foot - z * scale,
    r: (x) => inside + (x - left) / scale, z: (y) => (foot - y) / scale,
  };
}

function outline(points: FlangeProfilePoint[], f: Frame): string {
  const at = (r: number, z: number) => `${n(f.x(r * 1e3))},${n(f.y(z * 1e3))}`;
  return points.map((p, i) => {
    if (i === 0) return `M${at(p.r, p.z)}`;
    if (!p.via) return `L${at(p.r, p.z)}`;
    // The control point that puts the middle of the curve on the arc.
    const q = points[i - 1];
    const [r, z] = [2 * p.via[0] - 0.5 * (q.r + p.r), 2 * p.via[1] - 0.5 * (q.z + p.z)];
    return `Q${at(r, z)} ${at(p.r, p.z)}`;
  }).join(" ") + " Z";
}

const box = (f: Frame, r1: number, z1: number, r2: number, z2: number) => ({ x: n(f.x(r1)), y: n(f.y(z2)), width: n((r2 - r1) * f.scale), height: n((z2 - z1) * f.scale) });

function Sheet({ section, frame: f, units, selected, onSelect }: {
  section: Section; frame: Frame; units: FlangeUnits; selected: SectionHandle | null; onSelect: (key: SectionKey) => void;
}) {
  const { spec, sizes: s } = section;
  const face = s.raisedFaceHeight;
  const back = face + s.ringThickness;
  const end = back + s.hubLength;
  const ring = ringProfile(spec);
  const [c, hole, bolt] = [s.boltCircle / 2, s.boltHole / 2, spec.boltNominalDiaM * 500];
  const [pipeIn, pipeOut] = [spec.boreDiameterBM * 500, spec.boreDiameterBM * 500 + spec.hubSmallG0M * 1e3];
  const weldNeck = spec.flangeType === "weldNeck";
  const pipeFrom = weldNeck ? end : spec.flangeType === "slipOn" ? (spec.socketAxialGapM ?? 0) * 1e3 : end - (spec.socketDepthM ?? 0) * 1e3 + (spec.socketAxialGapM ?? 0) * 1e3;
  const leg = (spec.socketFilletLegM ?? 0) * 1e3;
  const front = slipOnFrontLegM(spec) * 1e3;
  const value = (key: SectionKey) => showNumber(s[key], "mm", units, s[key] % 1 === 0 ? 0 : 1);
  const active = (key: SectionKey) => selected?.across?.key === key || selected?.along?.key === key;
  const tone = (key: SectionKey) => (active(key) ? "fill-sky-300 font-semibold" : "fill-slate-300");
  const label = (key: SectionKey, x: number, y: number, name: string, anchor: "start" | "middle" | "end") => (
    <text key={key} x={n(x)} y={n(y)} textAnchor={anchor} onClick={() => onSelect(key)}
      strokeWidth="4" style={{ paintOrder: "stroke" }} className={`cursor-pointer stroke-slate-950 text-[14px] hover:fill-white ${tone(key)}`}>{name} {value(key)}</text>
  );
  const along = (key: SectionKey, name: string, x: number, r: number, z1: number, z2: number) => (
    <g key={key}>
      <path d={`M${n(f.x(r) + 4)},${n(f.y(z1))} H${n(x + 5)} M${n(f.x(r) + 4)},${n(f.y(z2))} H${n(x + 5)}`} className="stroke-slate-600" />
      <path d={`M${n(x)},${n(f.y(z1))} V${n(f.y(z2))}`} className="stroke-slate-400" markerStart="url(#section-tip)" markerEnd="url(#section-tip)" />
      {label(key, x + 9, 0.5 * (f.y(z1) + f.y(z2)) + 4, name, "start")}
    </g>
  );
  const diameters = ([
    ["bore", "Bore B ø", s.bore], ["gasketInside", "Gasket inside ø", s.gasketInside], ["gasketOutside", "Gasket outside ø", s.gasketOutside],
    ["raisedFaceOd", "Raised face ø", s.raisedFaceOd], ["boltCircle", "Bolt circle C ø", s.boltCircle], ["outsideDiameter", "Outside A ø", s.outsideDiameter],
  ] as [SectionKey, string, number][]).filter(([key]) =>
    (key !== "bore" || weldNeck) && (key !== "raisedFaceOd" || face > 0) && (ring.length === 0 || !key.startsWith("gasket")));
  const middle = 0.5 * hole;
  return (
    <>
      <defs>
        <pattern id="section-cut" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line y2="8" className="stroke-slate-600" /></pattern>
        <marker id="section-tip" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L8,4 L0,7 Z" className="fill-slate-400" /></marker>
      </defs>
      {/* Pipe, with its welds where it sits in the flange. */}
      <rect {...box(f, pipeIn, pipeFrom, pipeOut, end + f.stub)} className="fill-slate-800 stroke-slate-500" />
      <path d={outline(flangeProfile(spec), f)} fill="url(#section-cut)" className="stroke-slate-200" strokeWidth="1.6" data-part="flange" />
      {!weldNeck && <path d={`M${n(f.x(pipeOut))},${n(f.y(end))} H${n(f.x(pipeOut + leg))} L${n(f.x(pipeOut))},${n(f.y(end + leg))} Z`} className="fill-slate-300" />}
      {spec.flangeType === "slipOn" && <path d={`M${n(f.x(pipeOut))},${n(f.y(pipeFrom))} h${n(-front * f.scale)} L${n(f.x(pipeOut))},${n(f.y(pipeFrom - front))} Z`} className="fill-slate-300" />}
      <rect {...box(f, c - hole, face, c + hole, back)} className="fill-slate-950 stroke-slate-200" />
      <rect {...box(f, c - bolt, face - 2 * middle, c + bolt, back + 2.6 * bolt)} className="fill-amber-900/40 stroke-amber-700" />
      <rect {...box(f, c - 1.6 * bolt, back, c + 1.6 * bolt, back + 2 * bolt)} className="fill-amber-900/40 stroke-amber-700" />
      {ring.length > 0
        ? <path d={outline(ring, f)} className="fill-orange-600 stroke-orange-300" />
        : <rect x={n(f.x(s.gasketInside / 2))} y={n(f.y(0))} width={n((s.gasketOutside - s.gasketInside) * 0.5 * f.scale)} height="7" className="fill-orange-600 stroke-orange-300" />}
      <path d={`M${n(f.x(c))},${n(f.y(back) - 45)} V${n(f.y(0) + 16)}`} strokeDasharray="12 3 2 3" className="stroke-slate-500" />
      <path d={`M${n(f.x(pipeIn) - 14)},${n(f.y(0))} H${n(f.x(s.outsideDiameter / 2) + 14)}`} strokeDasharray="4 4" className="stroke-slate-700" />
      {along("ringThickness", "t", f.x(s.outsideDiameter / 2) + 26, s.outsideDiameter / 2, face, back)}
      {face > 0 && along("raisedFaceHeight", "face", f.x(s.outsideDiameter / 2) + 100, s.outsideDiameter / 2, 0, face)}
      {along("hubLength", "h", f.x(s.outsideDiameter / 2) + 26, weldNeck ? pipeOut : pipeOut + leg, back, end)}
      {weldNeck && label("hubSmallG0", f.x(pipeOut) + 14, f.y(end) - 8, "g0", "start")}
      {label("hubLargeG1", f.x(sectionHandles(section).find((h) => h.id === "hubRing" || h.id === "hub")!.r) + 14, f.y(weldNeck ? back : end) - 10, weldNeck ? "g1" : "hub", "start")}
      {label("boltHole", f.x(c), f.y(back) - 52, "hole", "middle")}
      {diameters.map(([key, name, d], i) => {
        const y = f.y(0) + 30 + 18 * i;
        return (
          <g key={key}>
            <path d={`M${n(f.x(d / 2))},${n(f.y(0) + 10)} V${n(y)} H${f.x(pipeIn) - 8}`} className={active(key) ? "stroke-sky-400" : "stroke-slate-700"} fill="none" />
            {label(key, f.x(pipeIn) - 12, y + 4, name, "end")}
          </g>
        );
      })}
    </>
  );
}

/** Takes a size when Enter is pressed or the field is left, so half-typed numbers do not move the drawing. */
function SizeField({ name, value, units, onSet }: { name: string; value: number; units: FlangeUnits; onSet: (mm: number) => void }) {
  const shown = String(Number(toShown(value, "mm", units).toFixed(units === "us" ? 4 : 2)));
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const typed = Number(text);
    if (text !== null && text.trim() !== "" && Number.isFinite(typed) && text !== shown) onSet(fromShown(typed, "mm", units));
    setText(null);
  };
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
      {name}, {unitName("mm", units)}
      <input type="text" inputMode="decimal" aria-label={name} value={text ?? shown} className={`${INPUT} !w-20 text-right`}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </label>
  );
}

const Switch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);

function BlankForm({ design, form, onCreate, onClose }: {
  design: FlangeDesign | null; form: CatalogFormState; onCreate: (boreMm: number, wallMm: number) => void; onClose: () => void;
}) {
  const units = useFlangeStore((s) => s.units);
  const round = (m: number | undefined, other: number) => (m === undefined ? other : Number((m * 1e3).toFixed(1)));
  const [bore, setBore] = useState(round(design?.spec.boreDiameterBM, 200));
  const [wall, setWall] = useState(round(design?.spec.hubSmallG0M, 10));
  const pressure = design ? design.pressurePa / 1e6 : form.pressureMpa;
  return (
    <div className="space-y-2 rounded border border-violet-700/60 bg-slate-950 p-2 text-[11px]">
      <p>Start with a plain ring on this pipe, with a gasket and bolts for about {showNumber(pressure, "MPa", units, 2)} {unitName("MPa", units)}. Then drag it into shape.</p>
      <div className="flex flex-wrap items-center gap-3">
        <SizeField name="Bore of the pipe" value={bore} units={units} onSet={setBore} />
        <SizeField name="Wall of the pipe" value={wall} units={units} onSet={setWall} />
        <button type="button" onClick={() => onCreate(bore, wall)} className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500">Start drawing</button>
        <button type="button" onClick={onClose} className={SECONDARY}>Cancel</button>
      </div>
    </div>
  );
}

/** Draws the half section of the flange. Points are dragged, moved with the arrow keys, or given by a typed size. */
export function FlangeSection({ loadActions }: { loadActions: () => Promise<FlangeUiActions> }) {
  const s = useFlangeStore();
  const { catalogForm: form, design, units } = s;
  // A flange that does not work has no design. The last one stays, so that the drawing can be put right.
  const last = useRef(design);
  if (design) last.current = design;
  const shown = last.current;
  const given = useMemo(() => shown && sectionOf(shown), [shown]);
  const [draft, setDraft] = useState<{ of: FlangeDesign; section: Section; frame: Frame | null } | null>(null);
  const [selectedId, setSelectedId] = useState("ring");
  const [blank, setBlank] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  // What was drawn is shown until its design has been calculated.
  const mine = draft && draft.of === shown ? draft : null;
  const section = mine?.section ?? given;
  const frame = useMemo(() => mine?.frame ?? (section && frameFor(section)), [mine, section]);
  if (!shown || !section || !frame) {
    return <p className="absolute inset-0 z-30 grid place-items-center bg-slate-950 text-xs text-slate-400">{s.designError ?? "Loading the flange..."}</p>;
  }

  const apply = (patch: Partial<CatalogFormState>, typing = false) => {
    setProblem(null);
    history.record(form, patch, typing);
    if (Object.keys(patch).length > 0) s.patchCatalogForm(patch);
  };
  const commit = (next: Section) => {
    const patch = sectionPatch(form, shown, next);
    setDraft(Object.keys(patch).length > 0 ? { of: shown, section: next, frame: null } : null);
    apply(patch);
  };
  const go = (patch: Partial<CatalogFormState> | null) => {
    if (!patch) return;
    setDraft(null);
    setProblem(null);
    s.patchCatalogForm(patch);
  };

  const step = (fine: boolean) => (units === "us" ? 25.4 / 16 : 1) / (fine ? 10 : 1);
  const handles = sectionHandles(section);
  const selected = handles.find((h) => h.id === selectedId) ?? null;
  const select = (key: SectionKey) => {
    const found = handles.find((h) => h.across?.key === key || h.along?.key === key);
    if (found) setSelectedId(found.id);
  };

  const place = (e: PointerEvent) => {
    const m = svg.current?.getScreenCTM()?.inverse();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { r: frame.r(p.x), z: frame.z(p.y) };
  };
  const down = (e: PointerEvent<SVGCircleElement>, id: string) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = true;
    setSelectedId(id);
    setDraft({ of: shown, section, frame });
  };
  const move = (e: PointerEvent, id: string) => {
    const to = dragging.current ? place(e) : null;
    // Each place counts from where the drag began, so a limit that was touched does not stay.
    if (to) setDraft({ of: shown, section: moveHandle(given!, id, to, step(e.shiftKey)), frame });
  };
  const up = () => {
    if (!dragging.current) return;
    dragging.current = false;
    commit(section);
  };
  const key = (e: KeyboardEvent, h: SectionHandle) => {
    const by = step(e.shiftKey);
    const across = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const along = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    const size = across && h.across ? h.across.key : along && h.along ? h.along.key : null;
    if (!size) return;
    e.preventDefault();
    e.stopPropagation();
    commit(withSize(section, size, section.sizes[size] + (across ?? along!) * by));
  };

  const drawn = !!form.sized?.drawn;
  const weldNeck = section.spec.flangeType === "weldNeck";
  const ring = section.spec.facing === "ringTypeJoint";
  const { sizes } = section;
  const createBlank = async (boreMm: number, wallMm: number) => {
    try {
      apply(blankPatch({ boreMm, wallMm, pressureMpa: Number((shown.pressurePa / 1e6).toFixed(4)) }, await boltTable(await loadActions())));
      setDraft(null);
      setBlank(false);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  };
  const dimension = (size: SectionKey) => {
    const [lo, hi] = limitsOf(section, size);
    return (
      <span key={size} className="flex items-center gap-2">
        <SizeField name={SIZE_LABELS[size] ?? size} value={sizes[size as keyof SectionSizes]} units={units} onSet={(mm) => commit(withSize(section, size, mm))} />
        <span className="text-[10px] text-slate-500">{showLength(lo / 1e3, units)}{hi < 1e4 && ` to ${showLength(hi / 1e3, units)}`}{hi >= 1e4 && " or more"}</span>
      </span>
    );
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col gap-2 overflow-auto bg-slate-950 p-3 pt-12 text-xs text-slate-200" data-testid="flange-section">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {drawn
          ? <input type="text" aria-label="Name of the flange" value={form.sized!.label} maxLength={80} className={`${INPUT} !w-64`}
              onChange={(e) => apply({ sized: renamed(form.sized!, e.target.value) }, true)} />
          : <span className="font-semibold">{shown.label}</span>}
        <span className="flex gap-1.5">
          <button type="button" disabled={!history.canUndo(form)} onClick={() => go(history.undo(form))} className={SECONDARY}>Undo step</button>
          <button type="button" disabled={!history.canRedo(form)} onClick={() => go(history.redo(form))} className={SECONDARY}>Redo step</button>
        </span>
        <span className="flex gap-1.5">
          <button type="button" onClick={() => setBlank((v) => !v)} className={SECONDARY}>New blank flange</button>
          {!drawn && weldNeck && design && <button type="button" onClick={() => apply(ownCopy(design))} className={SECONDARY}>Make it my own flange</button>}
        </span>
      </div>
      {blank && <BlankForm design={design} form={form} onCreate={(b, w) => void createBlank(b, w)} onClose={() => setBlank(false)} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {weldNeck && <Switch label="Hub" on={hasHub(sizes)} onChange={(on) => commit(withHub(section, on))} />}
        {!ring && <Switch label="Raised face" on={sizes.raisedFaceHeight > 0} onChange={(on) => commit(withSize(section, "raisedFaceHeight", on ? 2 : 0))} />}
        <label className="flex items-center gap-1.5 text-[11px]">Bolts
          <select aria-label="Number of bolts in the section" value={section.spec.boltCount} className={`${INPUT} !w-16`}
            onChange={(e) => apply(boltPatch(form, shown, { count: Number(e.target.value) }))}>
            {Array.from(new Set([...Array.from({ length: 30 }, (_, i) => 4 * (i + 1)), section.spec.boltCount])).sort((a, b) => a - b).map((c) => <option key={c}>{c}</option>)}
          </select>
          ×
          <select aria-label="Bolt size in the section" value={shown.boltSizeIn} className={`${INPUT} !w-20`} onChange={(e) => apply(boltPatch(form, shown, { sizeIn: e.target.value }))}>
            {BOLT_SIZES_IN.map((b) => <option key={b} value={b}>{b} in.</option>)}
          </select>
        </label>
        {selected && [selected.across?.key, selected.along?.key].filter((k): k is SectionKey => !!k).map(dimension)}
      </div>
      {(problem ?? s.designError) && <p role="alert" className="rounded border border-rose-700/70 bg-rose-950/60 p-2 text-[11px] text-rose-200">{problem ?? s.designError}</p>}
      <svg ref={svg} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="min-h-[320px] w-full flex-1 touch-none select-none" role="group" aria-label="Half section of the flange">
        <Sheet section={section} frame={frame} units={units} selected={selected} onSelect={select} />
        {handles.map((h) => (
          <circle key={h.id} cx={n(frame.x(h.r))} cy={n(frame.y(h.z))} r="7" tabIndex={0} role="button" aria-label={`${h.label}, drag or use the arrow keys`} data-handle={h.id}
            className={`cursor-move stroke-white outline-none focus-visible:stroke-[4] ${h.id === selected?.id ? "fill-sky-400" : "fill-sky-700 hover:fill-sky-500"}`} strokeWidth="1.5"
            onPointerDown={(e) => down(e, h.id)} onPointerMove={(e) => move(e, h.id)} onPointerUp={up} onPointerCancel={() => { dragging.current = false; setDraft(null); }}
            onFocus={() => setSelectedId(h.id)} onKeyDown={(e) => key(e, h)} />
        ))}
      </svg>
      <p className="text-[10px] text-slate-400">
        Drag a blue point, or click a size and type it. Steps are {units === "us" ? "1/16 in." : "1 mm"}, a tenth of that with Shift. The code check on the right and the joint in 3D follow.
        {!drawn && " Another size takes away the rating of a standard flange."}
        {shown.corrosionMm > 0 && ` Drawn with ${showLength(shown.corrosionMm / 1e3, units)} of corrosion already taken off.`}
        {shown.spec.blindCover && ` The blind cover on the other side of the gasket is not in this drawing; it is ${showLength(shown.spec.blindCover.thicknessM, units)} thick.`}
      </p>
    </div>
  );
}
