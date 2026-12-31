import { decodePvAttachments, DEFAULT_MATERIAL_ID, parseShoe, ZERO_WRC, type PvAttachment } from "@g3d/core-contracts";
import { parseClosedVessel } from "./closedVessel";
import { findMaterialPreset } from "./materialLibrary";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import type { PvComponentKind, PvComponentSpec } from "./pvPipingTypes";

export const MAX_TEMPLATES = 200;
export const MAX_TEMPLATE_BYTES = 2_000_000;

export const templateNameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export interface TemplateSnapshot<T> {
  templates: T[];
  /** Why some or all stored templates cannot be shown. */
  problem?: string;
}

export interface TemplateImportResult {
  added: number;
  skipped: number;
  refused: string[];
}

export interface TemplateStore<T extends { name: string; savedAt?: string }> {
  get(): TemplateSnapshot<T>;
  subscribe(f: () => void): () => void;
  has(name: string): boolean;
  save(t: T): void;
  rename(from: string, to: string): void;
  remove(name: string): void;
  import(text: string): TemplateImportResult;
}

export interface PartTemplateDesign {
  pressurePa: number;
  corrosionAllowanceM: number;
  millTolerancePct?: number;
}

export interface PartTemplate {
  name: string; // 1 to 80 characters
  note?: string; // up to 300
  savedAt?: string;
  materialId: string; // must be in the material list
  spec: Partial<PvComponentSpec>; // kind and all sizes; SI units; only known fields
  design?: PartTemplateDesign;
}

class NewerTemplates extends Error {}

function readEntries(text: string, schema: string, word: string): unknown[] {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw Error(`This is not a ${word} template file.`);
  }
  const f = (file ?? {}) as { schema?: unknown; templates?: unknown };
  const prefix = `${schema.split("/")[0]}/`;
  if (typeof f.schema !== "string" || !f.schema.startsWith(prefix)) {
    throw Error(`This is not a ${word} template file.`);
  }
  if (f.schema !== schema) {
    throw new NewerTemplates("These templates come from a newer version of the app.");
  }
  if (!Array.isArray(f.templates)) {
    throw Error(`This is not a ${word} template file.`);
  }
  return f.templates;
}

export const exportTemplates = <T>(schema: string, templates: readonly T[]): string =>
  JSON.stringify({ schema, templates }, null, 1);

/** Picks the next free `"Name (2)"`.. name within 80 characters. */
export function nextTemplateCopyName(has: (name: string) => boolean, baseName: string): string {
  const clean = baseName.trim().replace(/\s+/g, " ") || "Template";
  if (!has(clean)) return clean.slice(0, 80);
  for (let n = 2; ; n++) {
    const cand = `${clean.slice(0, 72)} (${n})`;
    if (!has(cand)) return cand;
  }
}

/** Persistent per-browser template store. Reads storage on every change so multiple tabs stay in sync. */
export function createTemplateStore<T extends { name: string; savedAt?: string }>(o: {
  key: string;
  schema: string;
  word: string;
  parse(value: unknown): T;
  storage(): Pick<Storage, "getItem" | "setItem">;
}): TemplateStore<T> {
  let raw: string | null | undefined;
  let shot: TemplateSnapshot<T> = { templates: [] };
  const listeners = new Set<() => void>();

  const read = (): TemplateSnapshot<T> => {
    let text: string | null;
    try {
      text = o.storage().getItem(o.key);
    } catch {
      return shot.problem
        ? shot
        : (shot = {
            templates: [],
            problem: "This browser blocks storage, so templates cannot be kept. Export them to a file instead.",
          });
    }
    if (text === raw) return shot;
    raw = text;
    if (!text) return (shot = { templates: [] });
    try {
      const templates: T[] = [];
      let bad = 0;
      for (const e of readEntries(text, o.schema, o.word)) {
        try {
          templates.push(o.parse(e));
        } catch {
          bad++;
        }
      }
      shot = {
        templates,
        ...(bad
          ? {
              problem: `${bad} saved template${bad === 1 ? "" : "s"} cannot be read by this version. ${
                bad === 1 ? "It is" : "They are"
              } kept, but not shown.`,
            }
          : {}),
      };
    } catch (e) {
      shot = {
        templates: [],
        problem:
          e instanceof NewerTemplates
            ? `${e.message} They are kept, but not shown.`
            : "The saved templates are damaged and cannot be read. If you save a new one, the damaged data is set aside, not deleted.",
      };
    }
    return shot;
  };

  const change = (edit: (list: T[]) => T[]) => {
    let text: string | null;
    try {
      text = o.storage().getItem(o.key);
    } catch {
      throw Error("This browser blocks storage. Export the template to a file instead.");
    }
    const kept: unknown[] = [];
    const list: T[] = [];
    let stored: unknown[] = [];
    if (text) {
      try {
        stored = readEntries(text, o.schema, o.word);
      } catch (e) {
        if (e instanceof NewerTemplates) throw e;
        try {
          o.storage().setItem(`${o.key}.damaged`, text);
        } catch {
          throw Error("The browser could not set the damaged templates aside, so nothing was changed.");
        }
      }
    }
    for (const e of stored) {
      try {
        list.push(o.parse(e));
      } catch {
        kept.push(e);
      }
    }
    const next = edit(list);
    if (next.length > MAX_TEMPLATES) {
      throw Error(`At most ${MAX_TEMPLATES} templates can be kept. Delete some first.`);
    }
    try {
      o.storage().setItem(o.key, JSON.stringify({ schema: o.schema, templates: [...next, ...kept] }));
    } catch {
      throw Error("The browser could not store the template. Its storage may be full.");
    }
    listeners.forEach((f) => f());
  };

  const at = (list: readonly T[], name: string) =>
    list.findIndex((t) => templateNameKey(t.name) === templateNameKey(name));
  const sorted = (list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  return {
    get: read,
    subscribe(f: () => void) {
      listeners.add(f);
      return () => {
        listeners.delete(f);
      };
    },
    has: (name: string) => at(read().templates, name) >= 0,
    save(t: T) {
      change((list) => sorted([...list.filter((oItem) => templateNameKey(oItem.name) !== templateNameKey(t.name)), t]));
    },
    rename(from: string, to: string) {
      change((list) => {
        const i = at(list, from);
        const j = at(list, to);
        if (i < 0) throw Error(`"${from}" is no longer saved.`);
        if (j >= 0 && j !== i) throw Error(`"${to.trim()}" already exists.`);
        return sorted(list.map((t, k) => (k === i ? o.parse({ ...t, name: to }) : t)));
      });
    },
    remove(name: string) {
      change((list) => list.filter((t) => templateNameKey(t.name) !== templateNameKey(name)));
    },
    import(text: string) {
      if (text.length > MAX_TEMPLATE_BYTES) {
        throw Error(`The file is too large for ${o.word} templates.`);
      }
      const good: T[] = [];
      const refused: string[] = [];
      for (const e of readEntries(text, o.schema, o.word)) {
        try {
          good.push(o.parse(e));
        } catch (x) {
          refused.push((x as Error).message);
        }
      }
      const same = (a: T, b: T) => JSON.stringify({ ...a, savedAt: 0 }) === JSON.stringify({ ...b, savedAt: 0 });
      let added = 0;
      let skipped = 0;
      if (good.length) {
        change((list) => {
          const out = [...list];
          added = skipped = 0;
          for (const t of good) {
            const i = at(out, t.name);
            if (i >= 0 && same(out[i], t)) {
              skipped++;
              continue;
            }
            let name = t.name;
            for (let n = 2; at(out, name) >= 0; n++) name = `${t.name.slice(0, 72)} (${n})`;
            out.push({ ...t, name });
            added++;
          }
          return sorted(out);
        });
      }
      return { added, skipped, refused };
    },
  };
}

const STRING_SPEC_FIELDS = [
  "name", "materialId", "nps", "schedule", "smallNps", "smallSchedule",
  "headType", "attachmentKind", "hostShape", "trunnionConstruction", "flangeClass", "sourceBasis",
] as const;

const NUMBER_SPEC_FIELDS = [
  "innerDiameterM", "sectorAngleDeg", "headWallM", "skirtInsideRadiusM", "skirtWallM",
  "skirtHeightM", "junctionDepthM", "wallThicknessM", "lengthM", "nozzleOdM", "nozzleWallM",
  "nozzleHeightM", "attachmentStationM", "attachmentAngleDeg", "lugWidthAroundM", "lugLengthAlongM",
  "padOdM", "padUnrolledWidthM", "padSections", "repadThicknessM",
  "headInsideDepthM", "headEquivalentRadiusM", "polarAngleDeg", "sphereSupportCutDepthM",
  "designPressurePa", "corrosionAllowanceM", "millTolerancePct", "jointEfficiency",
] as const;

function sanitizeAttachments(raw: unknown): PvAttachment[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw Error("Invalid attachment list.");
  return decodePvAttachments(JSON.stringify(raw)).map((a) => ({ ...a, loads: { ...ZERO_WRC } }));
}

function numCheck(x: unknown, what: string, min: number): number {
  if (typeof x !== "number" || !Number.isFinite(x) || x < min) throw Error(`${what} is missing or invalid.`);
  return x;
}

/** Validates and strips unknown fields (including any loads) from a PartTemplate. */
export function parsePartTemplate(
  value: unknown,
  opts: {
    kinds: readonly PvComponentKind[];
    error(spec: PvComponentSpec): string | null;
    extraSpec?(raw: Record<string, unknown>, base: PvComponentSpec): Partial<PvComponentSpec>;
  },
): PartTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Not a template.");
  const v = value as Record<string, unknown>;
  const name = typeof v.name === "string" ? v.name.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 80) throw Error("The name must have 1 to 80 characters.");

  const rawSpec = v.spec;
  if (!rawSpec || typeof rawSpec !== "object" || Array.isArray(rawSpec)) {
    throw Error(`"${name}": template spec is missing.`);
  }
  const rs = rawSpec as Record<string, unknown>;
  const kind = rs.kind;
  if (typeof kind !== "string" || !opts.kinds.includes(kind as PvComponentKind)) {
    throw Error(`"${name}": unsupported component kind.`);
  }

  const matId = typeof v.materialId === "string" ? v.materialId : typeof rs.materialId === "string" ? rs.materialId : "";
  if (!matId || (matId !== DEFAULT_MATERIAL_ID && !findMaterialPreset(matId))) {
    throw Error(`"${name}" uses a material that is not in this app's list. Choose a listed material first.`);
  }

  const base = makeDefaultPvSpec(kind as PvComponentKind);
  const cleanSpec: Partial<PvComponentSpec> = { kind: kind as PvComponentKind, materialId: matId };

  for (const k of STRING_SPEC_FIELDS) {
    if (rs[k] !== undefined) {
      if (typeof rs[k] !== "string") throw Error(`"${name}": ${k} must be text.`);
      (cleanSpec as Record<string, unknown>)[k] = k === "materialId" ? matId : rs[k];
    }
  }
  for (const k of NUMBER_SPEC_FIELDS) {
    if (rs[k] !== undefined) {
      if (typeof rs[k] !== "number" || !Number.isFinite(rs[k])) {
        throw Error(`"${name}": ${k} must be a finite number.`);
      }
      (cleanSpec as Record<string, unknown>)[k] = rs[k];
    }
  }
  if (rs.thinWallBranch !== undefined) {
    if (typeof rs.thinWallBranch !== "boolean") throw Error(`"${name}": thinWallBranch must be boolean.`);
    cleanSpec.thinWallBranch = rs.thinWallBranch;
  }
  if (rs.shoe !== undefined) cleanSpec.shoe = parseShoe(JSON.stringify(rs.shoe));
  if (rs.vessel !== undefined) cleanSpec.vessel = parseClosedVessel(JSON.stringify(rs.vessel));
  if (rs.additionalAttachments !== undefined) {
    cleanSpec.additionalAttachments = sanitizeAttachments(rs.additionalAttachments);
  }
  if (opts.extraSpec) Object.assign(cleanSpec, opts.extraSpec(rs, base));

  let design: PartTemplateDesign | undefined;
  if (v.design !== undefined) {
    const d = (v.design ?? {}) as Record<string, unknown>;
    const mill = d.millTolerancePct === undefined ? undefined : numCheck(d.millTolerancePct, "Mill tolerance", 0);
    if (mill !== undefined && mill >= 100) throw Error("Mill tolerance must be below 100%.");
    design = {
      pressurePa: numCheck(d.pressurePa, "Design pressure", 0),
      corrosionAllowanceM: numCheck(d.corrosionAllowanceM, "Corrosion allowance", 0),
      ...(mill !== undefined ? { millTolerancePct: mill } : {}),
    };
  }

  const fullSpec: PvComponentSpec = {
    ...base,
    ...cleanSpec,
    materialId: matId,
    ...(design
      ? {
          designPressurePa: design.pressurePa,
          corrosionAllowanceM: design.corrosionAllowanceM,
          millTolerancePct: design.millTolerancePct,
        }
      : {}),
  };
  const err = opts.error(fullSpec);
  if (err) throw Error(`"${name}": ${err}`);

  return {
    name,
    ...(typeof v.note === "string" && v.note ? { note: v.note.slice(0, 300) } : {}),
    ...(typeof v.savedAt === "string" ? { savedAt: v.savedAt.slice(0, 40) } : {}),
    materialId: matId,
    spec: cleanSpec,
    ...(design ? { design } : {}),
  };
}

/** Captures a component spec into a validated PartTemplate without loads. */
export function toPartTemplate(
  spec: PvComponentSpec,
  name: string,
  opts: {
    kinds: readonly PvComponentKind[];
    error(spec: PvComponentSpec): string | null;
    extraSpec?(raw: Record<string, unknown>, base: PvComponentSpec): Partial<PvComponentSpec>;
  },
): PartTemplate {
  const err = opts.error(spec);
  if (err) throw Error(err);
  const { designPressurePa, corrosionAllowanceM, millTolerancePct, additionalAttachments, ...restSpec } = spec;
  const cleanedSpec: Partial<PvComponentSpec> = {
    ...restSpec,
    ...(additionalAttachments?.length
      ? { additionalAttachments: additionalAttachments.map((a) => ({ ...a, loads: { ...ZERO_WRC } })) }
      : {}),
  };
  return parsePartTemplate(
    {
      name,
      savedAt: new Date().toISOString(),
      materialId: spec.materialId,
      spec: cleanedSpec,
      design: {
        pressurePa: designPressurePa,
        corrosionAllowanceM,
        ...(millTolerancePct !== undefined ? { millTolerancePct } : {}),
      },
    },
    opts,
  );
}

/** Applies a PartTemplate onto the current spec; preserves existing design data when template has no design (P-2). */
export function applyPartTemplate(
  current: PvComponentSpec,
  t: PartTemplate,
  knownNames: readonly string[] = [],
  defaultName = "",
): PvComponentSpec {
  const kind = t.spec.kind ?? current.kind;
  const base = makeDefaultPvSpec(kind);
  const keepName =
    current.name.trim() !== "" &&
    current.name !== defaultName &&
    !knownNames.some((n) => templateNameKey(n) === templateNameKey(current.name));

  const next: PvComponentSpec = {
    ...base,
    ...structuredClone(t.spec),
    kind,
    materialId: t.materialId,
    name: keepName ? current.name : t.name,
  };
  if (next.kind === "closed_vessel" && next.vessel) {
    next.innerDiameterM = next.vessel.insideDiameterM;
    next.wallThicknessM = next.vessel.shellWallM;
    next.lengthM = next.vessel.shellLengthM;
  }
  if (t.design) {
    next.designPressurePa = t.design.pressurePa;
    next.corrosionAllowanceM = t.design.corrosionAllowanceM;
    next.millTolerancePct = t.design.millTolerancePct;
  } else if (t.spec.designPressurePa === undefined && t.spec.corrosionAllowanceM === undefined) {
    next.designPressurePa = current.designPressurePa;
    next.corrosionAllowanceM = current.corrosionAllowanceM;
    next.millTolerancePct = current.millTolerancePct;
  }
  return next;
}
