import type { FlangeUiActions } from "@g3d/core-contracts";
import { useState } from "react";
import type { FlangeReportInfo } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { downloadTextFile } from "./flangeDefaults";
import { Field, INPUT, SECONDARY } from "./flangeFormParts";
import { PanelSection } from "./flangePanelParts";
import { buildCatalogReport } from "./flangeRunners";

const FIELDS: [key: keyof FlangeReportInfo, label: string][] = [
  ["project", "Project"], ["item", "Item or tag"], ["documentNo", "Document number"], ["revision", "Revision"], ["preparedBy", "Prepared by"], ["title", "Title (empty: automatic)"],
];

export function FlangeReportCard({ actions, has3dResults }: { actions: FlangeUiActions | null; has3dResults: boolean }) {
  const { reportInfo, patchReportInfo } = useFlangeStore();
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const make = async (use: (report: { fileName: string; html: string }) => void, onFail?: () => void) => {
    if (!actions) return;
    setError(null);
    setWorking(true);
    try {
      use(await buildCatalogReport(actions));
    } catch (err) {
      onFail?.();
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  };
  const save = () => make(({ fileName, html }) => downloadTextFile(fileName, html, "text/html"));
  const open = () => {
    // Opened within the click, or the browser blocks it.
    const tab = window.open("", "_blank");
    void make(({ html }) => {
      if (!tab) throw new Error("The browser blocked the new tab. Use Save report instead.");
      const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }, () => tab?.close());
  };

  return (
    <PanelSection title="Calculation report">
      <p className="text-[11px] text-slate-400">
        Inputs, dimensions, every formula with its numbers, limits{has3dResults ? ", 3D results" : ""} and assumptions, ready to print or save as PDF.
        {has3dResults ? "" : " Run the 3D analysis first to include its results."}
      </p>
      <details>
        <summary className="cursor-pointer text-[11px] text-slate-300">Title block</summary>
        <div className="grid grid-cols-2 gap-2 pt-2">
          {FIELDS.map(([key, label]) => (
            <Field key={key} label={label}>
              <input type="text" value={reportInfo[key]} onChange={(e) => patchReportInfo({ [key]: e.target.value })} className={INPUT} />
            </Field>
          ))}
        </div>
      </details>
      <div className="grid grid-cols-2 gap-1.5">
        <button type="button" disabled={!actions || working} onClick={open} className={SECONDARY}>Open report</button>
        <button type="button" disabled={!actions || working} onClick={() => void save()} className={SECONDARY}>Save report (.html)</button>
      </div>
      {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
    </PanelSection>
  );
}
