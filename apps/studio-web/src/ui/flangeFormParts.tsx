import type { ReactNode } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import type { PipingLoads } from "../state/flangeTypes";
import { PIPING_FIELDS } from "./flangePiping";
import { fromShown, stepShown, toShown, unitName, type MetricUnit } from "./flangeUnits";

export const INPUT =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 disabled:text-slate-400";
const LABEL = "mb-0.5 block text-[10px] font-medium text-slate-400";
export const SECONDARY =
  "rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700 disabled:opacity-40";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={LABEL}>{label}</span>
      {children}
    </label>
  );
}

/** With a `unit`, `value`, `min` and `max` are in that unit and the field shows the units chosen for the screen. */
export function NumberField({ label, unit, value, step = 1, min, max, disabled, onChange }: {
  label: string; unit?: MetricUnit; value: number; step?: number; min?: number; max?: number; disabled?: boolean; onChange: (v: number) => void;
}) {
  const units = useFlangeStore((s) => s.units);
  return (
    <Field label={unit ? `${label}, ${unitName(unit, units)}` : label}>
      <NumberInput unit={unit} value={value} step={step} min={min} max={max} disabled={disabled} onChange={onChange} className={INPUT} />
    </Field>
  );
}

export function NumberInput({ unit, value, step = 1, min, max, disabled, onChange, className, label }: {
  unit?: MetricUnit; value: number; step?: number; min?: number; max?: number; disabled?: boolean; onChange: (v: number) => void;
  className: string; label?: string;
}) {
  const units = useFlangeStore((s) => s.units);
  const converts = unit !== undefined && unitName(unit, units) !== unit;
  const shown = (v: number) => (converts ? Number(toShown(v, unit, units).toPrecision(6)) : v);
  return (
    <input type="number" aria-label={label} value={shown(value)} step={converts ? stepShown(step, unit, units) : step}
      min={min === undefined ? undefined : shown(min)} max={max === undefined ? undefined : shown(max)} disabled={disabled}
      onChange={(e) => onChange(converts ? fromShown(Number(e.target.value), unit, units) : Number(e.target.value))} className={className} />
  );
}

/** The three forces and three moments of the piping. */
export function PipingLoadFields({ loads, onChange, note = true }: { loads: PipingLoads; onChange: (patch: Partial<PipingLoads>) => void; note?: boolean }) {
  return (
    <>
      {note && <p className="text-[10px] text-slate-400">Loads from the piping at the gasket face. Z runs along the pipe and a positive axial force pulls; X and Y lie across it.</p>}
      <div className="grid grid-cols-2 gap-2">
        {PIPING_FIELDS.map(([key, label, unit]) => (
          <NumberField key={key} label={label} unit={unit} step={5} value={loads[key]} onChange={(v) => onChange({ [key]: v })} />
        ))}
      </div>
    </>
  );
}

export function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="rounded border border-slate-800 bg-slate-950/40 px-2 py-1.5">
      <summary className="cursor-pointer text-[11px] font-semibold text-slate-200">{title}</summary>
      <div className="space-y-2 pt-2">{children}</div>
    </details>
  );
}
