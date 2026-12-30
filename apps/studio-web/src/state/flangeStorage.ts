/** Keeps the flange inputs and the templates in the browser, so a reload does not lose them. Results are not kept. */

import type { FlangeTemplate } from "./flangeTypes";

const KEY = "g3d.flange.inputs.v1";
const TEMPLATES_KEY = "g3d.flange.templates.v1";

const store = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // The browser blocks storage for this page.
  }
};

/** `saved` where it has the shape of `standard`, else `standard`. New fields get their standard value. */
export function withDefaults<T>(standard: T, saved: unknown): T {
  if (standard === null || standard === undefined) return (saved === undefined ? standard : saved) as T;
  if (Array.isArray(standard)) return (Array.isArray(saved) ? saved : standard) as T;
  if (typeof standard === "object") {
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return standard;
    const from = saved as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(standard)) out[key] = withDefaults(value, from[key]);
    // Optional fields, such as typed dimensions, are not in the standard value.
    if (Object.keys(standard).length === 0) Object.assign(out, saved);
    return out as T;
  }
  if (typeof standard === "number") return (typeof saved === "number" && Number.isFinite(saved) ? saved : standard) as T;
  return (typeof saved === typeof standard ? saved : standard) as T;
}

export function readFlangeInputs(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(store()?.getItem(KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function writeFlangeInputs(inputs: object): void {
  try {
    store()?.setItem(KEY, JSON.stringify(inputs));
  } catch {
    // Storage is full or blocked; the inputs then last until the page closes.
  }
}

export function forgetFlangeInputs(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/** Saved templates of the right shape; null where the browser keeps nothing. Their inputs are checked when one is opened. */
export function readTemplates(): FlangeTemplate[] | null {
  const kept = store();
  if (!kept) return null;
  try {
    return templatesIn(JSON.parse(kept.getItem(TEMPLATES_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/** False if the browser refused, because its storage is full or blocked. */
export function writeTemplates(templates: FlangeTemplate[]): boolean {
  const kept = store();
  if (!kept) return false;
  try {
    kept.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}

export function templatesIn(list: unknown): FlangeTemplate[] {
  if (!Array.isArray(list)) return [];
  return list.filter((t: Partial<FlangeTemplate> | null): t is FlangeTemplate =>
    typeof t === "object" && t !== null && typeof t.id === "string" && typeof t.name === "string" && t.name.trim() !== "" &&
    ["catalog", "design", "special"].includes(t.mode as string) && typeof t.form === "object" && t.form !== null);
}
