import { useFlangeStore } from "../state/useFlangeStore";

/** Switches the 3D view between the whole joint and the mesh or stress result. */
export function FlangeViewSwitch() {
  const { subMode, viewports, view, setView } = useFlangeStore();
  const current = viewports.catalog;
  if (subMode !== "catalog" || !current) return null;
  return (
    <div role="group" aria-label="3D view" className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 overflow-hidden rounded border border-slate-700 bg-slate-950 text-[11px]">
      {([["joint", "Joint"], ["model", current.meshOnly ? "Mesh" : "Result"]] as const).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
          className={`px-3 py-1 ${view === id ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}
