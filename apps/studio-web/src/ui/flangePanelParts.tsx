import type { ReactNode } from "react";
import type { CheckStatus, QualityRow } from "./flangeCodeComparison";

const STATUS: Record<CheckStatus, [text: string, className: string]> = {
  pass: ["Pass", "bg-emerald-950 text-emerald-300"],
  fail: ["Fail", "bg-rose-950 text-rose-300"],
  open: ["Open", "bg-amber-950 text-amber-300"],
};

export function StatusBadge({ status }: { status: CheckStatus }) {
  const [text, className] = STATUS[status];
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${className}`}>{text}</span>;
}

export function PanelSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sky-300">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function ValueList({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[11px]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-slate-400">{label}</dt>
          <dd className="text-right font-mono text-slate-100">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function QualityTable({ rows }: { rows: QualityRow[] }) {
  return (
    <table className="w-full text-left text-[11px]">
      <thead className="text-[10px] text-slate-400">
        <tr><th className="font-normal">Check</th><th className="text-right font-normal">Value</th><th className="text-right font-normal">Target</th><th /></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className="border-t border-slate-900">
            <td className="py-0.5">{r.label}</td>
            <td className="py-0.5 text-right font-mono">{r.value}</td>
            <td className="py-0.5 text-right font-mono text-slate-400">{r.target}</td>
            <td className={`w-10 py-0.5 text-right text-[10px] font-semibold ${r.ok === null ? "text-slate-500" : r.ok ? "text-emerald-300" : "text-amber-300"}`}>
              {r.ok === null ? "Info" : r.ok ? "OK" : "Check"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StepSwitch({ step, onChange }: { step: 1 | 2; onChange: (step: 1 | 2) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]" role="group" aria-label="Load step">
      {([[1, "Bolt-up"], [2, "Operating"]] as const).map(([value, label]) => (
        <button key={value} type="button" aria-pressed={step === value} onClick={() => onChange(value)}
          className={`rounded py-0.5 ${step === value ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function StaleNotice({ what }: { what: string }) {
  return (
    <p role="status" className="rounded border border-amber-800/60 bg-amber-950/30 p-1.5 text-[11px] text-amber-200">
      The inputs have changed since this {what}. Run it again to update.
    </p>
  );
}

export function EmptyNotice({ children }: { children: ReactNode }) {
  return <p className="rounded border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-400">{children}</p>;
}
