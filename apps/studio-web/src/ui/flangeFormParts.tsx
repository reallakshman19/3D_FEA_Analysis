import type { ReactNode } from "react";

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

export function NumberField({ label, value, step = 1, min, max, disabled, onChange }: {
  label: string; value: number; step?: number; min?: number; max?: number; disabled?: boolean; onChange: (v: number) => void;
}) {
  return (
    <Field label={label}>
      <input type="number" value={value} step={step} min={min} max={max} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))} className={INPUT} />
    </Field>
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
