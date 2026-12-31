import {
  applyPartTemplate,
  createTemplateStore,
  exportTemplates,
  MAX_TEMPLATE_BYTES,
  MAX_TEMPLATES,
  parsePartTemplate,
  templateNameKey,
  toPartTemplate,
  type PartTemplate,
  type TemplateStore,
} from "./partTemplates";
import { nozzleGeometryError } from "./pvNozzleGeometry";
import { pipeError } from "./pipeDrawing";
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import type { PvComponentKind, PvComponentSpec } from "./pvPipingTypes";

export { MAX_TEMPLATE_BYTES, MAX_TEMPLATES, templateNameKey };
export type TrunnionTemplate = PartTemplate;

export const TRUNNION_TEMPLATE_KEY = "g3d.trunnion-templates";
export const TRUNNION_TEMPLATE_SCHEMA = "trunnion-templates/1";
export const TRUNNION_TEMPLATE_KINDS: readonly PvComponentKind[] = [
  "nozzle_on_shell",
  "pipe_spool",
  "pipe_elbow_90",
  "concentric_reducer",
];

const DEFAULT_TRUNNION_NAME = makeDefaultPvSpec("nozzle_on_shell").name;

export function trunnionTabError(spec: PvComponentSpec): string | null {
  if (spec.kind === "nozzle_on_shell") {
    if (spec.hostShape && spec.hostShape !== "CYLINDER") {
      return "Curved shell and head attachments belong to the Pressure Vessel tab.";
    }
    if (spec.attachmentKind === "lug") {
      return "Rectangular lugs belong to the Pressure Vessel tab.";
    }
    return nozzleGeometryError(spec);
  }
  if (spec.kind === "pipe_spool" || spec.kind === "pipe_elbow_90" || spec.kind === "concentric_reducer") {
    return pipeError(spec);
  }
  return "Unsupported part for Pipe and Trunnion.";
}

const OPTS = { kinds: TRUNNION_TEMPLATE_KINDS, error: trunnionTabError };

/** Reads one template in final or proposed-1 shape, stripping unknown fields and loads (P-1, P-7). */
export function parseTrunnionTemplate(value: unknown): TrunnionTemplate {
  return parsePartTemplate(value, OPTS);
}

/** Captures a Pipe & Trunnion component as a reloadable template without loads. */
export function toTrunnionTemplate(spec: PvComponentSpec, name: string): TrunnionTemplate {
  return toPartTemplate(spec, name, OPTS);
}

/** Applies a template onto current spec, keeping design data when template omits design (P-2). */
export function applyTrunnionTemplate(
  current: PvComponentSpec,
  t: TrunnionTemplate,
  knownNames: readonly string[] = [],
): PvComponentSpec {
  return applyPartTemplate(current, t, knownNames, DEFAULT_TRUNNION_NAME);
}

export const exportTrunnionTemplates = (templates: readonly TrunnionTemplate[]) =>
  exportTemplates(TRUNNION_TEMPLATE_SCHEMA, templates);

export function createTrunnionTemplateStore(
  storage: () => Pick<Storage, "getItem" | "setItem">,
): TemplateStore<TrunnionTemplate> {
  return createTemplateStore<TrunnionTemplate>({
    key: TRUNNION_TEMPLATE_KEY,
    schema: TRUNNION_TEMPLATE_SCHEMA,
    word: "trunnion",
    parse: parseTrunnionTemplate,
    storage,
  });
}

export const trunnionTemplateStore = createTrunnionTemplateStore(() => window.localStorage);

function starter(name: string, spec: Partial<PvComponentSpec> & { kind: PvComponentKind; materialId: string }): TrunnionTemplate {
  const { designPressurePa, corrosionAllowanceM, millTolerancePct, ...cleanSpec } = spec;
  return parseTrunnionTemplate({
    name,
    materialId: spec.materialId,
    spec: cleanSpec,
    ...(designPressurePa !== undefined || corrosionAllowanceM !== undefined || millTolerancePct !== undefined
      ? {
          design: {
            pressurePa: designPressurePa ?? 0,
            corrosionAllowanceM: corrosionAllowanceM ?? 0,
            ...(millTolerancePct !== undefined ? { millTolerancePct } : {}),
          },
        }
      : {}),
  });
}

const CYL_BASE = {
  kind: "nozzle_on_shell" as const,
  materialId: "mat_sa516_70",
  hostShape: "CYLINDER" as const,
  additionalAttachments: [],
  padOdM: 0,
  padUnrolledWidthM: 0,
  repadThicknessM: 0,
  attachmentAngleDeg: 0,
  padSections: 32,
  sourceBasis: "",
};

/** Built-in starters matching the 20 shared Pipe and Trunnion models (no sharedModel, no loads, P-8). */
export const TRUNNION_STARTERS: readonly TrunnionTemplate[] = [
  starter("Trunnion 508 on pipe 914 x 12.7", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.8886, wallThicknessM: 0.0127, lengthM: 3, nozzleOdM: 0.508, nozzleWallM: 0.00953, nozzleHeightM: 0.3, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 1.5, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("10in equal tee without pad", { ...CYL_BASE, name: "Equal tee", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.27305, nozzleWallM: 0.00927, nozzleHeightM: 0.25, attachmentKind: "nozzle", attachmentStationM: 0.6, designPressurePa: 0, corrosionAllowanceM: 0 }),
  starter("Trunnion 168.275 on pipe 228.7 x 27.8, pad 13 x 88", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.1731, wallThicknessM: 0.0278, lengthM: 1.46, nozzleOdM: 0.168275, nozzleWallM: 0.01097, nozzleHeightM: 0.3, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.73, repadThicknessM: 0.013, padUnrolledWidthM: 0.088, designPressurePa: 15000000, corrosionAllowanceM: 0.003, millTolerancePct: 12.5 }),
  starter("Trunnion 323.9 on pipe 610 x 9.53, pad 9.53 x 100", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.59094, wallThicknessM: 0.00953, lengthM: 2.4, nozzleOdM: 0.3239, nozzleWallM: 0.00953, nozzleHeightM: 0.3, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 1.2, repadThicknessM: 0.00953, padUnrolledWidthM: 0.1, designPressurePa: 3000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("Trunnion 508 on pipe 914 x 12.7, pad 12.7 x 150", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.8886, wallThicknessM: 0.0127, lengthM: 3, nozzleOdM: 0.508, nozzleWallM: 0.00953, nozzleHeightM: 0.3, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 1.5, repadThicknessM: 0.0127, padUnrolledWidthM: 0.15, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("Trunnion 88.9 on pipe 168.3 x 7.11, pad 7.11 x 40", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.15408, wallThicknessM: 0.00711, lengthM: 0.8, nozzleOdM: 0.0889, nozzleWallM: 0.00549, nozzleHeightM: 0.15, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.4, repadThicknessM: 0.00711, padUnrolledWidthM: 0.04, designPressurePa: 3000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("Trunnion 168.3 on pipe 273.05 x 9.27, pad 9.27 x 60", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.6, repadThicknessM: 0.00927, padUnrolledWidthM: 0.06, designPressurePa: 5000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("Trunnion 219.1 on pipe 508 x 9.53, pad 9.53 x 75", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.48894, wallThicknessM: 0.00953, lengthM: 2, nozzleOdM: 0.2191, nozzleWallM: 0.00818, nozzleHeightM: 0.25, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 1, repadThicknessM: 0.00953, padUnrolledWidthM: 0.075, designPressurePa: 3000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("Concentric reducer", { kind: "concentric_reducer", name: 'Reducer 6" × 4"', materialId: "mat_sa106_b", innerDiameterM: 0.15408, wallThicknessM: 0.00711, lengthM: 0.24, designPressurePa: 2500000, corrosionAllowanceM: 0.0015, additionalAttachments: [], hostShape: "CYLINDER", padUnrolledWidthM: 0, padSections: 32, sourceBasis: "" }),
  starter("Elbow 90 degrees", { kind: "pipe_elbow_90", name: '90° LR Elbow NPS 6"', materialId: "mat_sa106_b", innerDiameterM: 0.15408, wallThicknessM: 0.00711, lengthM: 0.6, designPressurePa: 2500000, corrosionAllowanceM: 0.0015, additionalAttachments: [], hostShape: "CYLINDER", padUnrolledWidthM: 0, padSections: 32, sourceBasis: "" }),
  starter("Straight pipe", { kind: "pipe_spool", name: 'Pipe Spool NPS 6" Sch 40', materialId: "mat_sa106_b", innerDiameterM: 0.15408, wallThicknessM: 0.00711, lengthM: 0.6, designPressurePa: 2500000, corrosionAllowanceM: 0.0015, additionalAttachments: [], hostShape: "CYLINDER", padUnrolledWidthM: 0, padSections: 32, sourceBasis: "" }),
  starter("Trunnion 168.3 on pipe 273.05 x 9.27", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.6, designPressurePa: 5000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("Trunnion 114.3 on pipe 219.1 x 8.18", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.20274, wallThicknessM: 0.00818, lengthM: 1, nozzleOdM: 0.1143, nozzleWallM: 0.00602, nozzleHeightM: 0.15, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.5, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("10in pipe with a solid round trunnion", { ...CYL_BASE, name: "Solid trunnion", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", attachmentStationM: 0.6, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("10in pipe with a thin branch", { ...CYL_BASE, name: "Thin branch", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1143, nozzleWallM: 0.0015, nozzleHeightM: 0.2, attachmentKind: "nozzle", attachmentStationM: 0.6, thinWallBranch: true, designPressurePa: 0, corrosionAllowanceM: 0 }),
  starter("Trunnion 273.05 on pipe 508 x 9.53", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.48894, wallThicknessM: 0.00953, lengthM: 2, nozzleOdM: 0.27305, nozzleWallM: 0.00927, nozzleHeightM: 0.25, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 1, designPressurePa: 3000000, corrosionAllowanceM: 0.002, millTolerancePct: 12.5 }),
  starter("10in pipe, trunnion with a round pad", { ...CYL_BASE, name: "Trunnion with round pad", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.6, padOdM: 0.26, repadThicknessM: 0.00927, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("10in pipe, trunnion turned 45 degrees and 150 mm off centre", { ...CYL_BASE, name: "Trunnion at 45 degrees, off centre", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.45, attachmentAngleDeg: 45, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
  starter("10in pipe with two opposite trunnions", { ...CYL_BASE, name: "Two opposite trunnions", innerDiameterM: 0.25451, wallThicknessM: 0.00927, lengthM: 1.2, nozzleOdM: 0.1683, nozzleWallM: 0.00711, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.6, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0, additionalAttachments: [{ id: "A2", kind: "trunnion", stationM: 0.6, angleDeg: 180, odM: 0.1683, wallM: 0.00711, heightM: 0.2, lugLengthM: 0.2, lugWidthM: 0.1, construction: "HOLLOW", loads: { P: 0, Vc: 0, Vl: 0, Mc: 0, Ml: 0, Mt: 0 } }] }),
  starter("Trunnion 219.1 on pipe 323.9 x 9.53", { ...CYL_BASE, name: "Trunnion", innerDiameterM: 0.30484, wallThicknessM: 0.00953, lengthM: 1.4, nozzleOdM: 0.2191, nozzleWallM: 0.00818, nozzleHeightM: 0.2, attachmentKind: "trunnion", trunnionConstruction: "HOLLOW", attachmentStationM: 0.7, designPressurePa: 0, corrosionAllowanceM: 0, millTolerancePct: 0 }),
];
