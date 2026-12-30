import type {
  CatalogPresetEntry,
  FlangeCustomOverrides,
  FlangeGeometrySpec,
  FlangeUiActions,
  FlangeMeshConfig,
  GasketSpec416,
  LocalMeshRefinement,
  PipeSchedule,
  ResolvedSectorMode,
} from "@g3d/core-contracts";
import type { CatalogFormState, FlangeDesign, FlangeDimensionKey, FlangeUnits } from "../state/flangeTypes";
import { DEFAULT_GASKET_BY_CLASS, GASKET_PRESET_OPTIONS, toDensityObject } from "./flangeDefaults";
import { automaticMesh } from "./flangeAutoMesh";
import { boltMaterialAt, flangeMaterialAt } from "./flangeMaterialDb";
import { showLength } from "./flangeUnits";

export const SCHEDULE_LABELS: Record<PipeSchedule, string> = {
  sch40Std: "STD",
  sch80Xs: "XS",
  sch160: "Sch 160",
};

/** The catalog keeps the pressure class and size where the new choice still has them. */
export function nearestCatalogChoice(
  presets: CatalogPresetEntry[],
  want: Pick<CatalogFormState, "standard" | "flangeType" | "npsInch" | "pressureClass">,
): Pick<CatalogFormState, "standard" | "flangeType" | "npsInch" | "pressureClass"> {
  const scored = presets
    .filter((p) => p.standard === want.standard)
    .map((p) => ({
      p,
      score:
        (p.flangeType === want.flangeType ? 4 : 0) +
        (p.npsInch === want.npsInch ? 2 : 0) +
        (p.pressureClass === want.pressureClass ? 1 : 0),
    }));
  const best = scored.reduce<(typeof scored)[number] | null>((a, b) => (a && a.score >= b.score ? a : b), null);
  if (!best) return want;
  const { standard, flangeType, npsInch, pressureClass } = best.p;
  return { standard, flangeType, npsInch, pressureClass };
}

/** Wall needed for internal pressure, ASME B31.3 Eq. (3a) with E = W = 1, Y = 0.4 and 12.5 % mill tolerance. */
export function requiredPipeWallM(pressurePa: number, pipeOdM: number, allowablePa: number, corrosionM: number): number {
  return (Math.max(pressurePa, 0) * pipeOdM / (2 * (allowablePa + 0.4 * pressurePa)) + corrosionM) / 0.875;
}

const DIMENSION_OVERRIDES: Record<FlangeDimensionKey, keyof FlangeCustomOverrides & keyof FlangeGeometrySpec> = {
  outsideDiameter: "outsideDiameterAM",
  bore: "boreDiameterBM",
  boltCircle: "boltCircleCM",
  ringThickness: "ringThicknessTM",
  raisedFaceOd: "raisedFaceOdM",
  raisedFaceHeight: "raisedFaceHeightM",
  hubSmallG0: "hubSmallG0M",
  hubLargeG1: "hubLargeG1M",
  hubLength: "hubLengthHM",
  hubFillet: "hubFilletRadiusM",
  boltHole: "boltHoleDiaM",
};

export function buildOverrides(form: CatalogFormState): FlangeCustomOverrides | null {
  const out: Partial<Record<keyof FlangeCustomOverrides, number>> = {};
  for (const [key, mm] of Object.entries(form.dimensionOverridesMm)) {
    if (mm !== undefined && Number.isFinite(mm)) out[DIMENSION_OVERRIDES[key as FlangeDimensionKey]] = mm * 1e-3;
  }
  if (form.corrosionMm > 0) out.corrosionAllowanceM = form.corrosionMm * 1e-3;
  return Object.keys(out).length > 0 ? (out as FlangeCustomOverrides) : null;
}

function withTypedDimensions(spec: FlangeGeometrySpec, typedMm: CatalogFormState["dimensionOverridesMm"]): FlangeGeometrySpec {
  const out = { ...spec } as FlangeGeometrySpec & Record<string, unknown>;
  for (const [key, mm] of Object.entries(typedMm)) {
    if (mm !== undefined && Number.isFinite(mm)) out[DIMENSION_OVERRIDES[key as FlangeDimensionKey]] = (mm * 1e-3) as never;
  }
  return out;
}

function buildGasket(entry: CatalogPresetEntry | null, spec: FlangeGeometrySpec, form: CatalogFormState): GasketSpec416 {
  const preset = GASKET_PRESET_OPTIONS.find((g) => g.id === form.gasketPresetId) ?? GASKET_PRESET_OPTIONS[0];
  const base = DEFAULT_GASKET_BY_CLASS(spec.raisedFaceOdM, spec.boreDiameterBM, preset);
  if (form.useCustomGasket) {
    return {
      ...base,
      description: `${preset.label} (custom size)`,
      gasketIdM: form.customGasketIdMm * 1e-3,
      gasketOdM: form.customGasketOdMm * 1e-3,
    };
  }
  if (!entry) return base;
  const idM = entry.gasketIdMm * 1e-3;
  const odM = entry.gasketOdMm * 1e-3;
  // A changed bore or raised face can leave the standard gasket off the face; then size it to the face.
  if (idM < spec.boreDiameterBM || odM > spec.raisedFaceOdM + 1e-9) return base;
  return { ...base, gasketIdM: idM, gasketOdM: odM };
}

/**
 * Local element sizes to start from. They follow the ring thickness; half and full flanges have many
 * times the elements, so they start with the hub corner only.
 */
export function startingLocalSizes(
  ringThicknessMm: number,
  sector: ResolvedSectorMode = "singleBoltHalfSector",
): Pick<CatalogFormState, "hubCornerMm" | "gasketEdgeMm" | "boltSeatMm" | "growthRatio"> {
  if (sector !== "singleBoltHalfSector") return { hubCornerMm: 3, gasketEdgeMm: 0, boltSeatMm: 0, growthRatio: 2 };
  const size = (share: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.round(2 * share * ringThicknessMm) / 2));
  return { hubCornerMm: size(1 / 20, 0.5, 2), gasketEdgeMm: size(1 / 12, 1, 3), boltSeatMm: size(1 / 12, 1, 3), growthRatio: 1.6 };
}

function localRefinement(form: CatalogFormState): LocalMeshRefinement | null {
  if (!form.localRefinement) return null;
  return {
    hubCornerM: form.hubCornerMm * 1e-3,
    gasketEdgeM: form.gasketEdgeMm * 1e-3,
    boltSeatM: form.boltSeatMm * 1e-3,
    growthRatio: form.growthRatio,
    meshHubFillet: form.meshHubFillet && form.flangeType === "weldNeck",
  };
}

async function autoPipeWall(
  resolve: (schedule: PipeSchedule, wallM?: number | null) => Promise<FlangeGeometrySpec>,
  needM: number,
  corrosionM: number,
): Promise<{ label: string; spec: FlangeGeometrySpec }> {
  for (const schedule of ["sch40Std", "sch80Xs", "sch160"] as const) {
    let spec: FlangeGeometrySpec;
    try {
      spec = await resolve(schedule);
    } catch (err) {
      if (schedule === "sch160") break; // NPS 26 and larger have no Schedule 160.
      throw err;
    }
    if (spec.hubSmallG0M + corrosionM >= needM) return { label: SCHEDULE_LABELS[schedule], spec };
  }
  const wallMm = Math.ceil(needM * 1e3);
  return { label: `${wallMm} mm`, spec: await resolve("sch40Std", wallMm * 1e-3) };
}

async function databaseFlange(
  actions: FlangeUiActions,
  form: CatalogFormState,
  entry: CatalogPresetEntry,
  pressurePa: number,
  allowable: number | null,
): Promise<{ label: string; spec: FlangeGeometrySpec }> {
  const resolve = (pipeSchedule: PipeSchedule, pipeWallM: number | null = null) =>
    actions.resolveCatalogFlange({
      standard: form.standard,
      flangeType: form.flangeType,
      npsInch: form.npsInch,
      pressureClass: form.pressureClass,
      pipeSchedule,
      pipeWallM,
      overrides: buildOverrides(form),
    });
  if (form.pipeWall === "typed") {
    return { label: `${form.pipeWallMm} mm`, spec: await resolve("sch40Std", form.pipeWallMm * 1e-3) };
  }
  if (form.pipeWall !== "auto") return { label: SCHEDULE_LABELS[form.pipeWall], spec: await resolve(form.pipeWall) };
  const need = requiredPipeWallM(pressurePa, entry.pipeOdMm * 1e-3, allowable ?? 138e6, form.corrosionMm * 1e-3);
  return autoPipeWall(resolve, need, form.corrosionMm * 1e-3);
}

export async function resolveFlangeDesign(
  actions: FlangeUiActions,
  form: CatalogFormState,
  presets: CatalogPresetEntry[],
): Promise<FlangeDesign> {
  const { sized } = form;
  const entry = sized ? null : presets.find(
    (p) =>
      p.standard === form.standard && p.flangeType === form.flangeType &&
      p.npsInch === form.npsInch && p.pressureClass === form.pressureClass,
  );
  if (entry === undefined) throw new Error(`NPS ${form.npsInch} Class ${form.pressureClass} is not in the flange database.`);
  const notes: string[] = [];
  const flangeMaterial = flangeMaterialAt(form.materialId, form.temperatureC);
  const allowable = flangeMaterial.operating.basicAllowablePa;
  if (allowable === null) {
    notes.push(`${flangeMaterial.label} has no allowable stress in the table at ${form.temperatureC} C.`);
  }

  let ratedPressurePa: number | null = null;
  if (entry) {
    try {
      ratedPressurePa = await actions.ratedWorkingPressure(
        entry.pressureClass, flangeMaterial.entry.ptGroup, form.temperatureC,
      );
    } catch (err) {
      notes.push(err instanceof Error ? err.message : String(err));
    }
  }
  const pressurePa = form.pressureAuto && ratedPressurePa !== null ? ratedPressurePa : form.pressureMpa * 1e6;

  const pipeWall = sized
    ? { label: "", spec: withTypedDimensions(sized.geometry, form.dimensionOverridesMm) }
    : await databaseFlange(actions, form, entry!, pressurePa, allowable);
  const boltSizeIn = sized?.boltSizeIn ?? entry!.boltSizeIn;
  const { spec } = pipeWall;

  const boltMaterial = boltMaterialAt(form.boltMaterialId, spec.boltNominalDiaM, form.temperatureC);
  if (boltMaterial.yieldPa === null) {
    notes.push(`${boltMaterial.label} is not listed for ${boltSizeIn} in. bolts.`);
  }
  if (form.bendingMomentKnm !== 0 && form.sectorMode === "singleBoltHalfSector") {
    notes.push("Half a bolt pitch cannot carry a bending moment. Set the mesh model to Auto or Half flange.");
  }
  const gasket = buildGasket(entry, spec, form);
  const gasketLaw = (GASKET_PRESET_OPTIONS.find((g) => g.id === form.gasketPresetId) ?? GASKET_PRESET_OPTIONS[0]).law;
  const targetBoltStressPa = (form.boltPreloadPctSy / 100) * (boltMaterial.yieldPa ?? 0);
  const totalBoltPreloadN = targetBoltStressPa * spec.boltCount * spec.singleBoltRootAreaM2;
  const meshCfg: FlangeMeshConfig = {
    geometry: spec,
    gasket,
    sectorMode: form.sectorMode,
    loadHint: {
      internalPressurePa: pressurePa,
      boltPreloadN: totalBoltPreloadN,
      axialForceN: form.axialForceKn * 1e3,
      // The joint is the same all round, so only the size counts. A positive moment pulls on the
      // side where the stress lines are.
      inPlaneBendingMyNm: Math.abs(form.bendingMomentKnm) * 1e3,
      outOfPlaneBendingMzNm: 0,
      torsionTxNm: 0,
    },
    density: toDensityObject(form.density),
    pipeStubLengthM: null,
    wasmMemoryBudgetBytes: null,
    localRefinement: localRefinement(form),
    meshBoltHoles: form.meshBoltHoles,
  };

  return {
    entry,
    label: sized?.label ?? `NPS ${form.npsInch} Class ${form.pressureClass}`,
    fileName: sized?.fileName ?? `flange_nps${form.npsInch.replace(/\D+/g, "_")}_cl${form.pressureClass}`,
    boltSizeIn,
    corrosionMm: sized?.corrosionMm ?? form.corrosionMm,
    spec,
    pipeWallLabel: pipeWall.label,
    flangeMaterial,
    boltMaterial,
    ratedPressurePa,
    pressurePa,
    gasket,
    gasketLaw,
    gasketLimits: {
      seatingMinPa: form.gasketSeatingMinMpa * 1e6, serviceMinPa: form.gasketServiceMinMpa * 1e6,
      maxPa: form.gasketMaxMpa * 1e6, relaxationPct: form.relaxationPct, confirmed: form.gasketLimitsConfirmed,
    },
    targetBoltStressPa,
    totalBoltPreloadN,
    notes,
    input416: {
      edition: "ed2023",
      designClass: spec.flangeType === "socketWeld" ? "optionalAsIntegral" : "integral",
      geometry: spec,
      gasket,
      loads: {
        designPressurePa: pressurePa,
        designTemperatureC: form.temperatureC,
        externalAxialForceN: form.axialForceKn * 1e3,
        externalBendingMomentNm: form.bendingMomentKnm * 1e3,
        externalMomentMethod: "viii2Eq41616TorsionalReduction",
      },
      flangeAllowableOperating: flangeMaterial.operating,
      flangeAllowableSeating: flangeMaterial.ambient,
      boltAllowableOperating: boltMaterial.operating,
      boltAllowableSeating: boltMaterial.ambient,
      neckAllowableOperating: null,
      flangeModulusOperatingPa: flangeMaterial.modulusOperatingPa,
      flangeModulusSeatingPa: flangeMaterial.modulusAmbientPa,
      attachmentWeldQualified: form.attachmentWeldQualified,
      pcc1TargetBoltStressPa: targetBoltStressPa > 0 ? targetBoltStressPa : null,
      pcc1NutFactorK: 0.17,
      ptMaterialGroup: flangeMaterial.entry.ptGroup,
    },
    meshCfg: form.meshAuto ? await automaticMesh(actions, meshCfg) : meshCfg,
  };
}

/** Changes whenever the mesh would change. */
export const meshKey = (d: FlangeDesign): string => JSON.stringify(d.meshCfg);

/** The mesh configuration a `meshKey` was made from. */
export const meshConfigOf = (key: string): FlangeMeshConfig => JSON.parse(key) as FlangeMeshConfig;

/** Changes whenever the solved result would change. */
export const solveKey = (d: FlangeDesign): string =>
  JSON.stringify([d.meshCfg, d.gasketLaw, d.flangeMaterial.modulusOperatingPa, d.flangeMaterial.poissonsRatio]);

/** Form values that give the same mesh, to start changing it by hand. */
export function typedMeshSizes(cfg: FlangeMeshConfig): Partial<CatalogFormState> {
  const mm = (m: number) => Number((m * 1e3).toFixed(2));
  const { localRefinement: local, density } = cfg;
  return {
    density: density.preset === "custom" ? "standard" : density.preset,
    meshBoltHoles: !!cfg.meshBoltHoles,
    localRefinement: !!local,
    ...(local ? {
      hubCornerMm: mm(local.hubCornerM), gasketEdgeMm: mm(local.gasketEdgeM), boltSeatMm: mm(local.boltSeatM),
      growthRatio: local.growthRatio, meshHubFillet: local.meshHubFillet,
    } : {}),
  };
}

/** What a mesh has in it, in one or two sentences. */
export function describeMesh(cfg: FlangeMeshConfig, units: FlangeUnits): string {
  const local = cfg.localRefinement;
  const places = local
    ? ([["hub corner", local.hubCornerM], ["gasket edges", local.gasketEdgeM], ["bolt seats", local.boltSeatM]] as const)
      .filter(([, m]) => m > 0).map(([place, m]) => `${showLength(m, units)} at the ${place}`)
    : [];
  const fillet = cfg.geometry.flangeType !== "weldNeck" ? "" : local?.meshHubFillet ? "The hub fillet is modelled." : "The hub corner is sharp.";
  return [
    places.length > 0 ? `First elements of ${places.join(", ")}.` : "The same element size everywhere.",
    cfg.meshBoltHoles ? "The bolt holes are modelled." : "The bolt holes are left out, which makes the ring a little too stiff.",
    fillet,
  ].filter(Boolean).join(" ");
}
