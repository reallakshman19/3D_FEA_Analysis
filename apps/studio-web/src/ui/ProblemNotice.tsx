/** A message over the work area that stays until it is closed. */
export function ProblemNotice({ text, onClose }: { text: string | null; onClose: () => void }) {
  if (!text) return null;
  return (
    <div
      role="alert"
      className="fixed left-1/2 top-24 z-[60] flex max-h-[60vh] w-[min(92vw,34rem)] -translate-x-1/2 items-start gap-3 overflow-auto rounded border border-red-700 bg-slate-950 p-3 text-xs text-red-200 shadow-2xl"
    >
      <p className="min-w-0 flex-1 break-words">{text}</p>
      <button type="button" className="rounded bg-slate-800 px-2 py-1 text-slate-100 hover:bg-slate-700" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
