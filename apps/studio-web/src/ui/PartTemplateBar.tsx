import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { exportTemplates, nextTemplateCopyName, type TemplateStore } from "./partTemplates";
import type { PvComponentSpec } from "./pvPipingTypes";

const button = "rounded bg-slate-800 px-2 py-1 disabled:opacity-40";

function downloadTemplates<T>(schema: string, fileSuffix: string, templates: readonly T[], name: string) {
  const url = URL.createObjectURL(new Blob([exportTemplates(schema, templates)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "templates"}${fileSuffix}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SavedRow<T extends { name: string; savedAt?: string }>({
  t,
  store,
  schema,
  fileSuffix,
  copyTemplate,
  run,
}: {
  t: T;
  store: TemplateStore<T>;
  schema: string;
  fileSuffix: string;
  copyTemplate?: (t: T, nextName: string) => T;
  run: (f: () => string) => boolean;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-slate-700 py-1">
      {edit !== null ? (
        <>
          <input
            aria-label={`New name for ${t.name}`}
            className="min-w-0 flex-1 rounded bg-slate-950 p-1"
            value={edit}
            maxLength={80}
            onChange={(e) => setEdit(e.target.value)}
          />
          <button
            type="button"
            className={button}
            onClick={() => {
              if (
                run(() => {
                  store.rename(t.name, edit);
                  return `Renamed to "${edit.trim()}".`;
                })
              ) {
                setEdit(null);
              }
            }}
          >
            OK
          </button>
          <button type="button" className={button} onClick={() => setEdit(null)}>
            Cancel
          </button>
        </>
      ) : ask ? (
        <>
          <span className="flex-1">Delete &quot;{t.name}&quot;?</span>
          <button
            type="button"
            className="rounded bg-red-900 px-2 py-1"
            onClick={() =>
              run(() => {
                store.remove(t.name);
                return `Deleted "${t.name}".`;
              })
            }
          >
            Delete template
          </button>
          <button type="button" className={button} onClick={() => setAsk(false)}>
            Keep
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 break-words">{t.name}</span>
          <button
            type="button"
            className={button}
            aria-label={`Rename ${t.name}`}
            onClick={() => setEdit(t.name)}
          >
            Rename
          </button>
          {copyTemplate && (
            <button
              type="button"
              className={button}
              aria-label={`Copy ${t.name}`}
              onClick={() =>
                run(() => {
                  const nextName = nextTemplateCopyName(store.has, t.name);
                  store.save(copyTemplate(t, nextName));
                  return `Copied to "${nextName}".`;
                })
              }
            >
              Copy
            </button>
          )}
          <button
            type="button"
            className={button}
            aria-label={`Export ${t.name}`}
            onClick={() => downloadTemplates(schema, fileSuffix, [t], t.name)}
          >
            Export
          </button>
          <button
            type="button"
            className={button}
            aria-label={`Delete ${t.name}`}
            onClick={() => setAsk(true)}
          >
            Delete
          </button>
        </>
      )}
    </div>
  );
}

export interface PartTemplateBarProps<T extends { name: string; note?: string; savedAt?: string }> {
  spec: PvComponentSpec;
  /** May return a sentence to show after "Loaded". */
  onLoad: (next: PvComponentSpec) => string | void;
  store: TemplateStore<T>;
  starters: readonly T[];
  schema: string;
  fileSuffix: string;
  word: string;
  selectLabel: string;
  fileLabel: string;
  saveLabel: string;
  placeholder: string;
  startersLabel: string;
  error: string | null;
  toTemplate: (spec: PvComponentSpec, name: string) => T;
  applyTemplate: (current: PvComponentSpec, t: T, knownNames: readonly string[]) => PvComponentSpec;
  copyTemplate?: (t: T, nextName: string) => T;
}

/** Shared template menu: open, save, rename, copy, delete, export, and import. */
export function PartTemplateBar<T extends { name: string; note?: string; savedAt?: string }>({
  spec,
  onLoad,
  store,
  starters,
  schema,
  fileSuffix,
  word,
  selectLabel,
  fileLabel,
  saveLabel,
  placeholder,
  startersLabel,
  error,
  toTemplate,
  applyTemplate,
  copyTemplate,
}: PartTemplateBarProps<T>) {
  const { templates, problem } = useSyncExternalStore(store.subscribe, store.get, store.get);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [name, setName] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const [, refresh] = useState(0);

  useEffect(() => {
    const onStorage = () => refresh((n) => n + 1);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const run = (f: () => string) => {
    try {
      setMessage({ text: f() });
      return true;
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
      return false;
    }
  };

  const load = (key: string) => {
    const [group, i] = key.split(":");
    const t = (group === "mine" ? templates : starters)[Number(i)];
    if (!t) return;
    const extra = onLoad(applyTemplate(spec, t, [...templates, ...starters].map((o) => o.name)));
    setName(group === "mine" ? t.name : "");
    setMessage({ text: [`Loaded "${t.name}".`, extra, t.note].filter(Boolean).join(" ") });
  };

  const exists = Boolean(name.trim()) && store.has(name);

  return (
    <div className="space-y-1 rounded border border-slate-700 p-1.5">
      <label className="block">
        Start from a template
        <select
          aria-label={selectLabel}
          className="w-full rounded bg-slate-950 p-1"
          value=""
          onChange={(e) => load(e.target.value)}
        >
          <option value="">Choose a template…</option>
          {templates.length > 0 && (
            <optgroup label="My templates">
              {templates.map((t, i) => (
                <option key={t.name} value={`mine:${i}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={startersLabel}>
            {starters.map((t, i) => (
              <option key={t.name} value={`starter:${i}`}>
                {t.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>

      <div className="flex items-end gap-1">
        <label className="min-w-0 flex-1">
          {saveLabel}
          <input
            aria-label="Template name"
            className="w-full rounded bg-slate-950 p-1"
            maxLength={80}
            placeholder={placeholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={button}
          disabled={!name.trim() || Boolean(error)}
          title={error ?? undefined}
          onClick={() =>
            run(() => {
              store.save(toTemplate(spec, name));
              return `${exists ? "Replaced" : "Saved"} "${name.trim()}" in this browser.`;
            })
          }
        >
          {exists ? "Replace template" : "Save template"}
        </button>
      </div>

      {message && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "text-red-300" : "text-emerald-300"}>
          {message.text}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-amber-300">
          {problem}
        </p>
      )}

      <details>
        <summary>Manage templates ({templates.length} saved)</summary>
        <p>Templates are kept in this browser only. Export them to back them up or share them.</p>
        {templates.map((t) => (
          <SavedRow
            key={t.name}
            t={t}
            store={store}
            schema={schema}
            fileSuffix={fileSuffix}
            copyTemplate={copyTemplate}
            run={run}
          />
        ))}
        {copyTemplate && starters.length > 0 && (
          <div className="mt-1 border-t border-slate-800 pt-1">
            <span className="text-[10px] text-slate-400">Starters (cannot be renamed or deleted)</span>
            {starters.map((t) => (
              <div key={t.name} className="flex items-center gap-1 border-t border-slate-800 py-0.5">
                <span className="min-w-0 flex-1 break-words text-slate-300">{t.name}</span>
                <button
                  type="button"
                  className={button}
                  aria-label={`Copy starter ${t.name}`}
                  onClick={() =>
                    run(() => {
                      const nextName = nextTemplateCopyName(store.has, t.name);
                      store.save(copyTemplate(t, nextName));
                      return `Copied "${t.name}" to "${nextName}".`;
                    })
                  }
                >
                  Copy
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-1 pt-1">
          <button
            type="button"
            className={button}
            disabled={!templates.length}
            onClick={() => downloadTemplates(schema, fileSuffix, templates, "my")}
          >
            Export all
          </button>
          <button type="button" className={button} onClick={() => file.current?.click()}>
            Import file
          </button>
        </div>
        <input
          ref={file}
          type="file"
          aria-label={fileLabel}
          accept=".json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            let text = "";
            try {
              if (f.size > 4_000_000) throw Error(`The file is too large for ${word} templates.`);
              text = await f.text();
            } catch (x) {
              setMessage({ text: (x as Error).message, error: true });
              return;
            }
            run(() => {
              const r = store.import(text);
              if (!r.added && !r.skipped) throw Error(r.refused[0] ?? "The file has no templates.");
              return `Added ${r.added}.${r.skipped ? ` ${r.skipped} already saved.` : ""}${
                r.refused.length ? ` ${r.refused.length} refused: ${r.refused[0]}` : ""
              }`;
            });
          }}
        />
      </details>
    </div>
  );
}
