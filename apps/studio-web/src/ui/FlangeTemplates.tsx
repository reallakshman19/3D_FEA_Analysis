import { useState } from "react";
import type { FlangeTemplate } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { downloadTextFile } from "./flangeDefaults";
import { INPUT, SECONDARY } from "./flangeFormParts";
import {
  addTemplateFile, copyTemplate, deleteTemplate, differsFrom, isStarter, openTemplate, renameTemplate, saveAsTemplate,
  saveOpenTemplate, STARTER_TEMPLATES, templateById, templateFile, undoOpen,
} from "./flangeTemplatesModel";

const LARGEST_FILE = 5_000_000;

const save = (templates: FlangeTemplate[], name: string) =>
  downloadTextFile(`${name.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "flange"}.flange.json`, templateFile(templates), "application/json");

function ManagedTemplate({ template, onResult }: { template: FlangeTemplate; onResult: (problem: string | null, done?: string) => void }) {
  const [name, setName] = useState(template.name);
  const rename = () => {
    if (name.trim() === template.name) return;
    const problem = renameTemplate(template.id, name);
    if (problem) setName(template.name);
    onResult(problem);
  };
  return (
    <li className="flex items-center gap-1">
      <input type="text" aria-label={`Name of template ${template.name}`} value={name} className={INPUT}
        onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <button type="button" aria-label={`Copy ${template.name}`} onClick={() => onResult(copyTemplate(template))} className={SECONDARY}>Copy</button>
      <button type="button" aria-label={`Save ${template.name} to a file`} onClick={() => save([template], template.name)} className={SECONDARY}>File</button>
      <button type="button" aria-label={`Delete ${template.name}`} className={SECONDARY}
        onClick={() => window.confirm(`Delete the template ${template.name}?`) && onResult(deleteTemplate(template.id), `Deleted ${template.name}.`)}>×</button>
    </li>
  );
}

/** Named inputs: open, save, rename, copy, delete, and share as a file. */
export function FlangeTemplates() {
  const s = useFlangeStore();
  const [newName, setNewName] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const last = templateById(s.openTemplateId, s.templates);
  // On another screen the template is not what the user sees, so it is not offered for saving there.
  const open = last?.mode === s.subMode ? last : null;
  const changed = open !== null && differsFrom(open);
  const own = open !== null && !isStarter(open);

  const report = (problem: string | null, done = "") => setMessage(problem ? { text: problem, bad: true } : done ? { text: done, bad: false } : null);
  const saveNew = () => {
    const problem = saveAsTemplate(newName ?? "");
    report(problem, `Saved as ${newName?.trim()}.`);
    // A browser that keeps nothing still lists the template until the page closes.
    if (!problem || templateById(useFlangeStore.getState().openTemplateId, useFlangeStore.getState().templates)?.name === newName?.trim()) setNewName(null);
  };
  const addFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > LARGEST_FILE) return report("This file is too large to hold flange templates.");
    const { added, problem } = addTemplateFile(await file.text());
    report(problem, `Added ${added.join(", ")}.`);
  };

  return (
    <div className="mb-2 space-y-1.5 rounded border border-slate-800 bg-slate-950/40 p-2 text-[11px]">
      <label className="block">
        <span className="mb-0.5 block text-[10px] font-medium text-slate-400">Template</span>
        <select aria-label="Template" value={open?.id ?? ""} className={INPUT}
          onChange={(e) => {
            const chosen = templateById(e.target.value, s.templates);
            if (!chosen) return;
            openTemplate(chosen);
            report(null);
          }}>
          <option value="" disabled>Open a saved flange</option>
          {s.templates.length > 0 && (
            <optgroup label="Yours">{s.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
          )}
          <optgroup label="Examples">{STARTER_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
        </select>
      </label>

      {newName === null ? (
        <div className="flex gap-1.5">
          {own && <button type="button" disabled={!changed} onClick={() => report(saveOpenTemplate(open), `Saved ${open.name}.`)} className={`${SECONDARY} flex-1`}>Save</button>}
          <button type="button" disabled={s.subMode === "lafea"} onClick={() => { setNewName(""); report(null); }} className={`${SECONDARY} flex-1 whitespace-nowrap`}>Save as new</button>
          {s.beforeTemplate && open && !changed && (
            <button type="button" title="Brings back the inputs from before the template was opened" onClick={() => { undoOpen(); report(null); }} className={`${SECONDARY} flex-1`}>Undo</button>
          )}
        </div>
      ) : (
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); saveNew(); }}>
          <input type="text" autoFocus aria-label="Name of the new template" placeholder="Name, such as V-101 inlet" maxLength={80} value={newName}
            onChange={(e) => setNewName(e.target.value)} className={INPUT} />
          <button type="submit" className={SECONDARY}>Save</button>
          <button type="button" onClick={() => { setNewName(null); report(null); }} className={SECONDARY}>Cancel</button>
        </form>
      )}

      {message
        ? <p role={message.bad ? "alert" : "status"} className={message.bad ? "text-rose-300" : "text-emerald-300"}>{message.text}</p>
        : changed && <p className="text-amber-200">Changed since {own ? "it was saved" : "the example was opened"}.</p>}

      <details>
        <summary className="cursor-pointer text-slate-300">Rename, copy, delete or share</summary>
        <div className="space-y-1.5 pt-1.5">
          {s.templates.length === 0 && <p className="text-slate-400">No templates of your own yet.</p>}
          <ul className="space-y-1">
            {s.templates.map((t) => <ManagedTemplate key={`${t.id} ${t.name}`} template={t} onResult={report} />)}
          </ul>
          <div className="flex gap-1.5">
            <button type="button" disabled={s.templates.length === 0} onClick={() => save(s.templates, "flange_templates")} className={`${SECONDARY} flex-1`}>Save all to a file</button>
            <label className={`${SECONDARY} flex-1 cursor-pointer text-center focus-within:ring-1`}>
              Add from a file
              <input type="file" accept=".json,application/json" className="sr-only"
                onChange={(e) => { void addFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
          <p className="text-[10px] text-slate-400">Templates hold the inputs, not the results. They stay in this browser; a file takes them to another computer or person.</p>
        </div>
      </details>
    </div>
  );
}
