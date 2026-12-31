import { closedVesselError, defaultClosedVessel } from "./closedVessel";
import { pipeError } from "./pipeDrawing";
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
import { makeDefaultPvSpec } from "./pvPipingBuilder";
import type { PvComponentKind, PvComponentSpec } from "./pvPipingTypes";
import { vesselSkirtError } from "./vesselSkirtSpec";

export { MAX_TEMPLATE_BYTES, MAX_TEMPLATES, templateNameKey };
export type VesselTemplate = PartTemplate;

export const VESSEL_TEMPLATE_KEY = "g3d.vessel-templates";
export const VESSEL_TEMPLATE_SCHEMA = "vessel-templates/1";
export const VESSEL_TEMPLATE_KINDS: readonly PvComponentKind[] = [
  "closed_vessel",
  "nozzle_on_shell",
  "vessel_skirt",
  "pressure_vessel",
  "nozzle_tee",
  "pipe_spool",
  "weld_flange",
];

const DEFAULT_VESSEL_NAME = makeDefaultPvSpec("closed_vessel").name;

export function vesselTabError(spec: PvComponentSpec): string | null {
  if (spec.kind === "closed_vessel") return closedVesselError(spec);
  if (spec.kind === "nozzle_on_shell") return nozzleGeometryError(spec);
  if (spec.kind === "vessel_skirt") {
    const err = vesselSkirtError(spec);
    return err ? err.replace(/^Error:\s*/, "") : null;
  }
  if (spec.kind === "pipe_spool") return pipeError(spec);
  if (spec.kind === "pressure_vessel" || spec.kind === "nozzle_tee" || spec.kind === "weld_flange") {
    if (![spec.innerDiameterM, spec.wallThicknessM, spec.lengthM].every((v) => Number.isFinite(v) && v > 0)) {
      return "All geometry dimensions must be finite positive numbers.";
    }
    return null;
  }
  return "Unsupported part for Pressure Vessel.";
}

const OPTS = { kinds: VESSEL_TEMPLATE_KINDS, error: vesselTabError };

/** Reads one template in final or proposed-1 shape, stripping unknown fields and loads (P-1, P-7). */
export function parseVesselTemplate(value: unknown): VesselTemplate {
  return parsePartTemplate(value, OPTS);
}

/** Captures a Pressure Vessel component as a reloadable template without loads. */
export function toVesselTemplate(spec: PvComponentSpec, name: string): VesselTemplate {
  return toPartTemplate(spec, name, OPTS);
}

/** Applies a template onto current spec, keeping design data when template omits design (P-2). */
export function applyVesselTemplate(
  current: PvComponentSpec,
  t: VesselTemplate,
  knownNames: readonly string[] = [],
): PvComponentSpec {
  return applyPartTemplate(current, t, knownNames, DEFAULT_VESSEL_NAME);
}

export const exportVesselTemplates = (templates: readonly VesselTemplate[]) =>
  exportTemplates(VESSEL_TEMPLATE_SCHEMA, templates);

export function createVesselTemplateStore(
  storage: () => Pick<Storage, "getItem" | "setItem">,
): TemplateStore<VesselTemplate> {
  return createTemplateStore<VesselTemplate>({
    key: VESSEL_TEMPLATE_KEY,
    schema: VESSEL_TEMPLATE_SCHEMA,
    word: "vessel",
    parse: parseVesselTemplate,
    storage,
  });
}

export const vesselTemplateStore = createVesselTemplateStore(() => window.localStorage);

function starter(name: string, spec: Partial<PvComponentSpec> & { kind: PvComponentKind; materialId: string }): VesselTemplate {
  const { designPressurePa, corrosionAllowanceM, millTolerancePct, ...cleanSpec } = spec;
  return parseVesselTemplate({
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

const DEF_V = defaultClosedVessel();

/** Starters: the three closed vessels plus the Pressure Vessel tab attachments and skirt example (V-1). */
export const VESSEL_STARTERS: readonly VesselTemplate[] = [
  starter("Closed vessel, 2:1 head", {
    kind: "closed_vessel", name: "Closed vessel, 2:1 head", materialId: "mat_skirt_t3_ref",
    innerDiameterM: DEF_V.insideDiameterM, wallThicknessM: DEF_V.shellWallM, lengthM: DEF_V.shellLengthM,
    vessel: DEF_V, designPressurePa: 2_000_000, corrosionAllowanceM: 0,
  }),
  starter("Closed vessel, hemispherical head", {
    kind: "closed_vessel", name: "Closed vessel, hemispherical head", materialId: "mat_skirt_t3_ref",
    innerDiameterM: DEF_V.insideDiameterM, wallThicknessM: DEF_V.shellWallM, lengthM: DEF_V.shellLengthM,
    vessel: { ...DEF_V, top: { kind: "hemispherical", wallM: 0.016 } }, designPressurePa: 2_000_000, corrosionAllowanceM: 0,
  }),
  starter("Closed vessel, flat head", {
    kind: "closed_vessel", name: "Closed vessel, flat head", materialId: "mat_skirt_t3_ref",
    innerDiameterM: DEF_V.insideDiameterM, wallThicknessM: DEF_V.shellWallM, lengthM: DEF_V.shellLengthM,
    vessel: { ...DEF_V, top: { kind: "flat", wallM: 0.04 } }, designPressurePa: 2_000_000, corrosionAllowanceM: 0,
  }),
  starter("Nozzle at the centre of a 2:1 head", {
    kind: "nozzle_on_shell", name: "Nozzle on 2:1 head", materialId: "mat_sa516_70",
    innerDiameterM: 2, wallThicknessM: 0.016, lengthM: 3, nozzleOdM: 0.2191, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    attachmentKind: "nozzle", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "ELLIPSOIDAL_HEAD", headInsideDepthM: 0.5, headEquivalentRadiusM: 1.8, polarAngleDeg: 0, sphereSupportCutDepthM: 0,
    designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Solid trunnion on a 2:1 head", {
    kind: "nozzle_on_shell", name: "Trunnion on 2:1 head", materialId: "mat_sa516_70",
    innerDiameterM: 2, wallThicknessM: 0.016, lengthM: 3, nozzleOdM: 0.1683, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    attachmentKind: "trunnion", trunnionConstruction: "SOLID", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "ELLIPSOIDAL_HEAD", headInsideDepthM: 0.5, headEquivalentRadiusM: 1.8, polarAngleDeg: 0, sphereSupportCutDepthM: 0,
    designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Nozzle 20 degrees off centre on a hemispherical head", {
    kind: "nozzle_on_shell", name: "Nozzle on hemispherical head", materialId: "mat_sa516_70",
    innerDiameterM: 1.2, wallThicknessM: 0.014, lengthM: 3, nozzleOdM: 0.2191, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    attachmentKind: "nozzle", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "HEMISPHERE", headInsideDepthM: 0, headEquivalentRadiusM: 0, polarAngleDeg: 20, sphereSupportCutDepthM: 0,
    designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Nozzle on a sphere", {
    kind: "nozzle_on_shell", name: "Nozzle on sphere", materialId: "mat_sa516_70",
    innerDiameterM: 2, wallThicknessM: 0.02, lengthM: 3, nozzleOdM: 0.31, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    attachmentKind: "nozzle", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "SPHERE", headInsideDepthM: 0, headEquivalentRadiusM: 0, polarAngleDeg: 0, sphereSupportCutDepthM: 0.2,
    designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Nozzle on a cylinder with a round pad", {
    kind: "nozzle_on_shell", name: "Nozzle with round pad", materialId: "mat_sa516_70",
    innerDiameterM: 0.976, wallThicknessM: 0.012, lengthM: 3, nozzleOdM: 0.2191, nozzleWallM: 0.01, nozzleHeightM: 0.2,
    attachmentKind: "nozzle", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0.4, repadThicknessM: 0.012,
    hostShape: "CYLINDER", designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("App example: nozzle on a cylinder (WRC 537 example 1)", {
    kind: "nozzle_on_shell", name: "WRC 537 Ex.1 Vessel Ø1000×12", materialId: "mat_default_neutral",
    innerDiameterM: 0.976, wallThicknessM: 0.012, lengthM: 3, nozzleOdM: 0.2191, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    attachmentKind: "nozzle", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "CYLINDER", designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Rectangular lug on a cylinder", {
    kind: "nozzle_on_shell", name: "Lug on cylinder", materialId: "mat_sa516_70",
    innerDiameterM: 0.976, wallThicknessM: 0.012, lengthM: 3, nozzleOdM: 0.2191, nozzleWallM: 0.01, nozzleHeightM: 0.18,
    lugLengthAlongM: 0.2, lugWidthAroundM: 0.1,
    attachmentKind: "lug", attachmentStationM: 1.5, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "CYLINDER", designPressurePa: 0, corrosionAllowanceM: 0,
  }),
  starter("Two nozzles and a lug on one cylinder", {
    kind: "nozzle_on_shell", name: "Three attachments", materialId: "mat_sa516_70",
    innerDiameterM: 0.96, wallThicknessM: 0.02, lengthM: 3, nozzleOdM: 0.18, nozzleWallM: 0.012, nozzleHeightM: 0.15,
    attachmentKind: "nozzle", attachmentStationM: 0.65, attachmentAngleDeg: 0, padOdM: 0, repadThicknessM: 0,
    hostShape: "CYLINDER", designPressurePa: 0, corrosionAllowanceM: 0,
    additionalAttachments: [
      { id: "A2", kind: "nozzle", stationM: 1.5, angleDeg: 90, odM: 0.16, wallM: 0.01, heightM: 0.15, lugLengthM: 0.2, lugWidthM: 0.1, construction: "SOLID", loads: { P: 0, Vc: 0, Vl: 0, Mc: 0, Ml: 0, Mt: 0 } },
      { id: "A3", kind: "lug", stationM: 2.35, angleDeg: 180, odM: 0.16, wallM: 0.01, heightM: 0.12, lugLengthM: 0.2, lugWidthM: 0.1, construction: "SOLID", loads: { P: 0, Vc: 0, Vl: 0, Mc: 0, Ml: 0, Mt: 0 } },
    ],
  }),
  starter("Vessel, head and skirt junction, 2 degree slice, hot vessel", {
    kind: "vessel_skirt", name: "Vessel skirt junction", materialId: "mat_skirt_j1_ref",
    innerDiameterM: 2, wallThicknessM: 0.018, lengthM: 0.808598788,
    headWallM: 0.018, skirtInsideRadiusM: 1.018, skirtWallM: 0.018, skirtHeightM: 3.25, junctionDepthM: 0.018, sectorAngleDeg: 2,
    designPressurePa: 0, corrosionAllowanceM: 0,
  }),
];
