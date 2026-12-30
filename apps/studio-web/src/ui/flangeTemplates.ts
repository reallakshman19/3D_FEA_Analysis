import { readTemplates, templatesIn, writeTemplates } from "../state/flangeStorage";
import type { CatalogFormState, FlangeTemplate } from "../state/flangeTypes";
import { cleanTemplate, INITIAL_CATALOG_FORM, useFlangeStore } from "../state/useFlangeStore";
import { standardChange } from "./flangeRingJoint";

const starter = (npsInch: string, pressureClass: number, flangeType: "weldNeck" | "slipOn" = "weldNeck"): FlangeTemplate => ({
  id: `starter-${npsInch}-${pressureClass}`, name: `${npsInch}" ${flangeType === "slipOn" ? "slip-on" : "weld neck"}, Class ${pressureClass}`, mode: "catalog",
  form: { ...INITIAL_CATALOG_FORM, npsInch, pressureClass, flangeType }, loadCases: [],
});

const apiStarter = (npsInch: string, pipe: string, pressureClass: number): FlangeTemplate => {
  const form: CatalogFormState = { ...INITIAL_CATALOG_FORM, standard: "api6aType6b", npsInch, pressureClass };
  return {
    id: `starter-api-${npsInch}-${pressureClass}`, name: `${pipe}" weld neck, API 6B ${pressureClass} psi`, mode: "catalog",
    form: { ...form, ...standardChange(INITIAL_CATALOG_FORM, "api6aType6b") }, loadCases: [],
  };
};

/** Come with the app. They can be opened and saved under another name, but not changed. */
export const STARTER_TEMPLATES: FlangeTemplate[] = [starter("4", 300), starter("8", 900), starter("12", 900), starter("20", 150, "slipOn"), apiStarter("7-1/16", "6", 5000)];

const NOT_KEPT = "This browser did not keep the change, because its storage is full or blocked. Save the templates to a file.";

const store = useFlangeStore.getState;

/** Another tab may have changed the list since this one read it. */
const current = (): FlangeTemplate[] => readTemplates() ?? store().templates;

/** The error to show, or null. */
function keep(templates: FlangeTemplate[]): string | null {
  const sorted = [...templates].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  store().setTemplates(sorted);
  return writeTemplates(sorted) ? null : NOT_KEPT;
}

const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function freeName(name: string, taken: FlangeTemplate[]): string {
  const used = (n: string) => taken.some((t) => same(t.name, n));
  if (!used(name)) return name;
  for (let i = 2; ; i++) if (!used(`${name} (${i})`)) return `${name} (${i})`;
}

/** Same text for the same values, whatever the order they were set in. */
const text = (value: unknown): string => JSON.stringify(value, (_, v: unknown) =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

type Mode = FlangeTemplate["mode"];

/** The inputs now on a screen, as a template without a name. */
function inputsOf(mode: Mode): FlangeTemplate {
  const s = store();
  const form = mode === "catalog" ? s.catalogForm : mode === "design" ? s.designForm : s.specialForm;
  return { id: "", name: "", mode, form, loadCases: mode === "catalog" ? s.loadCases : [] };
}

export const templateById = (id: string | null, saved: FlangeTemplate[]): FlangeTemplate | null =>
  [...saved, ...STARTER_TEMPLATES].find((t) => t.id === id) ?? null;

export const isStarter = (t: FlangeTemplate): boolean => STARTER_TEMPLATES.some((s) => s.id === t.id);

/** The inputs are no longer those of the template they came from. */
export function differsFrom(t: FlangeTemplate): boolean {
  const kept = cleanTemplate(t);
  const now = inputsOf(t.mode);
  return text([kept.form, kept.loadCases]) !== text([now.form, now.loadCases]);
}

export function openTemplate(t: FlangeTemplate): void {
  const { loadTemplate, openTemplateId } = store();
  loadTemplate(t, t.id, { template: inputsOf(t.mode), openTemplateId });
}

/** Brings back the inputs that opening a template replaced. */
export function undoOpen(): void {
  const { beforeTemplate, loadTemplate } = store();
  if (beforeTemplate) loadTemplate(beforeTemplate.template, beforeTemplate.openTemplateId, null);
}

export function saveAsTemplate(name: string): string | null {
  const { subMode, setOpenTemplate } = store();
  if (subMode === "lafea") return "The benchmark has no inputs to save.";
  if (!name.trim()) return "Type a name for the template.";
  const list = current();
  if ([...list, ...STARTER_TEMPLATES].some((t) => same(t.name, name))) return `There already is a template called ${name.trim()}.`;
  const added = { ...inputsOf(subMode), id: newId(), name: name.trim() };
  const problem = keep([...list, added]);
  setOpenTemplate(added.id);
  return problem;
}

/** Puts the inputs of the screen into the template that is open. */
export function saveOpenTemplate(t: FlangeTemplate): string | null {
  return keep([...current().filter((x) => x.id !== t.id), { ...inputsOf(t.mode), id: t.id, name: t.name }]);
}

export function renameTemplate(id: string, name: string): string | null {
  const list = current();
  if (!name.trim()) return "Type a name for the template.";
  if ([...list, ...STARTER_TEMPLATES].some((t) => t.id !== id && same(t.name, name))) return `There already is a template called ${name.trim()}.`;
  return keep(list.map((t) => (t.id === id ? { ...t, name: name.trim() } : t)));
}

export function copyTemplate(t: FlangeTemplate): string | null {
  const list = current();
  return keep([...list, { ...t, id: newId(), name: freeName(`Copy of ${t.name}`, list) }]);
}

export function deleteTemplate(id: string): string | null {
  const { openTemplateId, setOpenTemplate } = store();
  if (openTemplateId === id) setOpenTemplate(null);
  return keep(current().filter((t) => t.id !== id));
}

const FILE_KIND = "g3d-flange-templates";

export const templateFile = (templates: FlangeTemplate[]): string =>
  JSON.stringify({ kind: FILE_KIND, version: 1, templates: templates.map(cleanTemplate) }, null, 2);

/** Adds the templates of a file to those saved. One whose name is taken gets a number. */
export function addTemplateFile(content: string): { added: string[]; problem: string | null } {
  const read = (): FlangeTemplate[] => {
    try {
      const file = JSON.parse(content) as { kind?: unknown; templates?: unknown } | null;
      return file?.kind === FILE_KIND ? templatesIn(file.templates) : [];
    } catch {
      return [];
    }
  };
  const found = read();
  if (found.length === 0) return { added: [], problem: "This file holds no flange templates." };
  const list = current();
  const taken = [...list, ...STARTER_TEMPLATES];
  const added = found.map((t) => {
    const next = { ...cleanTemplate(t), id: newId(), name: freeName(t.name.trim(), taken) };
    taken.push(next);
    return next;
  });
  return { added: added.map((t) => t.name), problem: keep([...list, ...added]) };
}
