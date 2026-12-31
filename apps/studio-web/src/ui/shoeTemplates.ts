import { parseShoe, type ShoeDimensions } from "@g3d/core-contracts";
import { findMaterialPreset } from "./materialLibrary";
import {
  createTemplateStore,
  exportTemplates,
  MAX_TEMPLATE_BYTES,
  MAX_TEMPLATES,
  templateNameKey,
  type TemplateSnapshot,
  type TemplateStore,
} from "./partTemplates";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import { matchPipeSize } from "./pvPipingLibrary";
import type { PvComponentSpec } from "./pvPipingTypes";
import { shoeError } from "./pvShoeBuilder";

export { MAX_TEMPLATE_BYTES, MAX_TEMPLATES, templateNameKey };

/** A shoe saved for reuse: pipe size, material, plates, pad, welds and design data.
 * `design` is absent when the template says nothing about pressure or wall loss. */
export interface ShoeTemplateDesign {
  pressurePa: number;
  corrosionAllowanceM: number;
  millTolerancePct?: number;
}

export interface ShoeTemplate {
  name: string;
  note?: string;
  savedAt?: string;
  materialId: string;
  outerDiameterM: number;
  wallThicknessM: number;
  lengthM: number;
  schedule?: PvComponentSpec["schedule"];
  shoe: ShoeDimensions;
  design?: ShoeTemplateDesign;
}

export const TEMPLATE_KEY = "g3d.shoe-templates";
export const TEMPLATE_SCHEMA = "shoe-templates/1";
const DEFAULT_NAME = makeDefaultPvSpec("pipe_shoe").name;

export function toShoeTemplate(s: PvComponentSpec, name: string): ShoeTemplate {
  const error = shoeError(s);
  if (error) throw Error(error);
  if (!s.shoe) throw Error("There is no shoe to save.");
  return parseShoeTemplate({
    name: name.trim().replace(/\s+/g, " "),
    savedAt: new Date().toISOString(),
    materialId: s.materialId,
    outerDiameterM: s.innerDiameterM + 2 * s.wallThicknessM,
    wallThicknessM: s.wallThicknessM,
    lengthM: s.lengthM,
    schedule: s.schedule,
    shoe: s.shoe,
    design: {
      pressurePa: s.designPressurePa,
      corrosionAllowanceM: s.corrosionAllowanceM,
      ...(s.millTolerancePct !== undefined ? { millTolerancePct: s.millTolerancePct } : {}),
    },
  });
}

/** The form with a template loaded. A name the user typed is kept. */
export function applyShoeTemplate(
  s: PvComponentSpec,
  t: ShoeTemplate,
  knownNames: readonly string[] = [],
): PvComponentSpec {
  const size = matchPipeSize(t.outerDiameterM, t.wallThicknessM, t.schedule);
  const named =
    s.name.trim() === "" ||
    s.name === DEFAULT_NAME ||
    knownNames.some((n) => templateNameKey(n) === templateNameKey(s.name));
  return {
    ...s,
    name: named ? t.name : s.name,
    materialId: t.materialId,
    ...(size.nps ? { nps: size.nps } : {}),
    ...(size.schedule ? { schedule: size.schedule } : {}),
    innerDiameterM: t.outerDiameterM - 2 * t.wallThicknessM,
    wallThicknessM: t.wallThicknessM,
    lengthM: t.lengthM,
    shoe: structuredClone(t.shoe),
    ...(t.design
      ? {
          designPressurePa: t.design.pressurePa,
          corrosionAllowanceM: t.design.corrosionAllowanceM,
          millTolerancePct: t.design.millTolerancePct,
        }
      : {}),
  };
}

/** Reads one template from storage or a file, and refuses anything the shoe form could not have made. */
export function parseShoeTemplate(value: unknown): ShoeTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Not a shoe template.");
  const v = value as Record<string, unknown>;
  const number = (x: unknown, what: string, min: number) => {
    if (typeof x !== "number" || !Number.isFinite(x) || x < min) throw Error(`${what} is missing or invalid.`);
    return x;
  };
  const name = typeof v.name === "string" ? v.name.trim() : "";
  if (!name || name.length > 80) throw Error("The name must have 1 to 80 characters.");
  if (typeof v.materialId !== "string" || !findMaterialPreset(v.materialId)) {
    throw Error(`"${name}" uses a material that is not in this app's list. Choose a listed material first.`);
  }
  const outerDiameterM = number(v.outerDiameterM, "Pipe outside diameter", 1e-6);
  const wallThicknessM = number(v.wallThicknessM, "Pipe wall", 1e-6);
  const lengthM = number(v.lengthM, "Pipe length", 1e-6);
  const shoe = parseShoe(JSON.stringify(v.shoe));
  const error = shoeError({
    ...makeDefaultPvSpec("pipe_shoe"),
    innerDiameterM: outerDiameterM - 2 * wallThicknessM,
    wallThicknessM,
    lengthM,
    shoe,
  });
  if (error) throw Error(`"${name}": ${error}`);
  let design: ShoeTemplateDesign | undefined;
  if (v.design !== undefined) {
    const d = (v.design ?? {}) as Record<string, unknown>;
    const mill = d.millTolerancePct === undefined ? undefined : number(d.millTolerancePct, "Mill tolerance", 0);
    if (mill !== undefined && mill >= 100) throw Error("Mill tolerance must be below 100%.");
    design = {
      pressurePa: number(d.pressurePa, "Design pressure", 0),
      corrosionAllowanceM: number(d.corrosionAllowanceM, "Corrosion allowance", 0),
      ...(mill !== undefined ? { millTolerancePct: mill } : {}),
    };
  }
  const schedule = matchPipeSize(outerDiameterM, wallThicknessM, v.schedule as PvComponentSpec["schedule"]).schedule;
  return {
    name,
    ...(typeof v.note === "string" && v.note ? { note: v.note.slice(0, 300) } : {}),
    ...(typeof v.savedAt === "string" ? { savedAt: v.savedAt.slice(0, 40) } : {}),
    materialId: v.materialId,
    outerDiameterM,
    wallThicknessM,
    lengthM,
    ...(schedule ? { schedule } : {}),
    shoe,
    ...(design ? { design } : {}),
  };
}

export const exportShoeTemplates = (templates: readonly ShoeTemplate[]) =>
  exportTemplates(TEMPLATE_SCHEMA, templates);

export type ShoeTemplateSnapshot = TemplateSnapshot<ShoeTemplate>;

/** The user's shoe templates in browser storage, backed by the shared general template store. */
export function createShoeTemplateStore(
  storage: () => Pick<Storage, "getItem" | "setItem">,
): TemplateStore<ShoeTemplate> {
  return createTemplateStore<ShoeTemplate>({
    key: TEMPLATE_KEY,
    schema: TEMPLATE_SCHEMA,
    word: "shoe",
    parse: parseShoeTemplate,
    storage,
  });
}

export const shoeTemplateStore = createShoeTemplateStore(() => window.localStorage);
