import { flangeBoreM, hubOutsideM } from "@g3d/core-contracts";
import type {
  BoltTableRow,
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
import { DEFAULT_GASKET_BY_CLASS, FLANGE_TYPE_LABELS, flangeName, inches, toDensityObject } from "./flangeDefaults";
import { automaticMesh } from "./flangeAutoMesh";
import { bendingKnm, hasPiping, NO_PIPING, shearKn, solverPiping } from "./flangePiping";
import { boltMaterialAt, flangeMaterialAt } from "./flangeMaterialDb";
import { isApi6b, presetFor, ringGasket, usesRingJoint } from "./flangeRingJoint";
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

/** Wall needed for internal pressure, ASME B31.3 Eq. (3a) with E = W = 1 and Y = 0.4, as it has to be ordered. */
export function requiredPipeWallM(pressurePa: number, pipeOdM: number, allowablePa: number, corrosionM: number, millTolerancePct: number): number {
  return (Math.max(pressurePa, 0) * pipeOdM / (2 * (allowablePa + 0.4 * pressurePa)) + corrosionM) / (1 - millTolerancePct / 100);
}

export const DIMENSION_OVERRIDES: Record<FlangeDimensionKey, keyof FlangeCustomOverrides & keyof FlangeGeometrySpec> = {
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
  flangeBore: "socketBoreDiaM",
  pipeEnd: "socketAxialGapM",
  backWeld: "socketFilletLegM",
};

/** Dimensions or bolts were typed over those of the database or the design. A drawn flange has no others. */
export const isChanged = (f: CatalogFormState): boolean =>
  !f.sized?.drawn && (Object.keys(f.dimensionOverridesMm).length > 0 || f.boltCountTyped !== null || f.boltSizeTyped !== null ||
    (f.matingBlind && f.coverThicknessMm !== null));

/** Thickness of the blind cover before corrosion, or null without a cover. */
export const newCoverMm = (d: FlangeDesign): number | null =>
  d.spec.blindCover ? Number((d.spec.blindCover.thicknessM * 1e3 + d.corrosionMm).toFixed(2)) : null;

const boltTables = new WeakMap<object, Promise<BoltTableRow[]>>();

/** Every bolt size with its root area and wrench clearances. */
export function boltTable(actions: Pick<FlangeUiActions, "listReferenceTables">): Promise<BoltTableRow[]> {
  const known = boltTables.get(actions);
  if (known) return known;
  const loading = actions.listReferenceTables().then((t) => t.bolts);
  loading.catch(() => boltTables.delete(actions));
  boltTables.set(actions, loading);
  return loading;
}

interface TypedBolts { count: number; sizeIn: string; diaM: number; rootAreaM2: number; holeM: number }

/** The bolts of the form, or null while it keeps the given ones. */
async function typedBolts(actions: FlangeUiActions, form: CatalogFormState, given: { count: number; sizeIn: string }): Promise<TypedBolts | null> {
  if (form.boltCountTyped === null && form.boltSizeTyped === null) return null;
  const count = form.boltCountTyped ?? given.count;
  if (!Number.isInteger(count) || count < 4 || count > 120) throw new Error("Type a whole number of bolts from 4 to 120.");
  const sizeIn = form.boltSizeTyped ?? given.sizeIn;
  const row = (await boltTable(actions)).find((b) => b.sizeIn === sizeIn);
  if (!row) throw new Error(`${sizeIn} in. bolts are not in the table.`);
  const diaM = inches(sizeIn) * 0.0254;
  // Holes are 1/8 in. larger than the bolt, as in ASME B16.5.
  return { count, sizeIn, diaM, rootAreaM2: row.rootAreaMm2 * 1e-6, holeM: diaM + 0.125 * 0.0254 };
}

/** Bolts that cannot be made are an error; those without room for the usual wrench give a note. */
export function boltRoomNotes(spec: FlangeGeometrySpec, sizeIn: string, table: BoltTableRow[]): string[] {
  const { boltCircleCM: c, boltHoleDiaM: hole, outsideDiameterAM: a } = spec;
  const hubOd = hubOutsideM(spec);
  const spacing = c * Math.sin(Math.PI / spec.boltCount);
  const toHub = 0.5 * (c - hubOd);
  const toEdge = 0.5 * (a - c);
  if (spacing <= hole) throw new Error("The bolt holes run into each other. Use fewer or smaller bolts, or a larger bolt circle.");
  if (toEdge <= 0.5 * hole) throw new Error("The bolt holes cut the outside edge. Use a smaller bolt circle or a larger outside diameter.");
  if (toHub <= 0.5 * hole) throw new Error("The bolt holes cut the hub. Use a larger bolt circle or a thinner hub.");
  const row = table.find((b) => b.sizeIn === sizeIn);
  if (!row) return [];
  const mm = (m: number) => (m * 1e3).toFixed(0);
  return ([
    ["between bolts", spacing, row.spacingIn], ["from bolt to hub", toHub, row.toHubIn], ["from bolt to outside edge", toEdge, row.toEdgeIn],
  ] as const).filter(([, have, need]) => have < need * 0.0254 - 1e-4)
    .map(([what, have, need]) => `Little room for a wrench: ${mm(have)} mm ${what}, usually at least ${mm(need * 0.0254)} mm for ${sizeIn} in. bolts.`);
}

export function buildOverrides(form: CatalogFormState, bolts: TypedBolts | null = null, ringJoint = false): FlangeCustomOverrides | null {
  const out: Partial<Record<keyof FlangeCustomOverrides, number | string>> = {};
  if (ringJoint) out.facing = "ringTypeJoint";
  for (const [key, mm] of Object.entries(form.dimensionOverridesMm)) {
    if (mm !== undefined && Number.isFinite(mm)) out[DIMENSION_OVERRIDES[key as FlangeDimensionKey]] = mm * 1e-3;
  }
  if (bolts) {
    out.boltCount = bolts.count;
    out.boltNominalDiaM = bolts.diaM;
    out.singleBoltRootAreaM2 = bolts.rootAreaM2;
    out.boltHoleDiaM ??= bolts.holeM;
  }
  if (form.corrosionMm > 0) out.corrosionAllowanceM = form.corrosionMm * 1e-3;
  return Object.keys(out).length > 0 ? (out as FlangeCustomOverrides) : null;
}

function withTypedDimensions(
  spec: FlangeGeometrySpec, typedMm: CatalogFormState["dimensionOverridesMm"], bolts: TypedBolts | null,
): FlangeGeometrySpec {
  const out = {
    ...spec,
    ...(bolts ? { boltCount: bolts.count, boltNominalDiaM: bolts.diaM, singleBoltRootAreaM2: bolts.rootAreaM2, boltHoleDiaM: bolts.holeM } : {}),
  } as FlangeGeometrySpec & Record<string, unknown>;
  for (const [key, mm] of Object.entries(typedMm)) {
    if (mm !== undefined && Number.isFinite(mm)) out[DIMENSION_OVERRIDES[key as FlangeDimensionKey]] = (mm * 1e-3) as never;
  }
  return out;
}

function buildGasket(entry: CatalogPresetEntry | null, spec: FlangeGeometrySpec, form: CatalogFormState): GasketSpec416 {
  const preset = presetFor(form);
  if (spec.facing === "ringTypeJoint") return ringGasket(spec, preset);
  const base = DEFAULT_GASKET_BY_CLASS(spec.raisedFaceOdM, flangeBoreM(spec), preset);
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
  if (idM < flangeBoreM(spec) - 1e-9 || odM > spec.raisedFaceOdM + 1e-9) return base;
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
  boreLimited: boolean,
): Promise<{ label: string; spec: FlangeGeometrySpec }> {
  for (const schedule of ["sch40Std", "sch80Xs", "sch160"] as const) {
    let spec: FlangeGeometrySpec;
    try {
      spec = await resolve(schedule);
    } catch (err) {
      if (schedule === "sch160") break; // NPS 26 and larger have no Schedule 160.
      if (boreLimited) continue; // The bore of a light pipe can be above the API 6A limit.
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
  bolts: TypedBolts | null,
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
      overrides: buildOverrides(form, bolts, usesRingJoint(form, entry)),
    });
  if (form.pipeWall === "typed") {
    return { label: `${form.pipeWallMm} mm`, spec: await resolve("sch40Std", form.pipeWallMm * 1e-3) };
  }
  if (form.pipeWall !== "auto") return { label: SCHEDULE_LABELS[form.pipeWall], spec: await resolve(form.pipeWall) };
  const need = requiredPipeWallM(pressurePa, entry.pipeOdMm * 1e-3, allowable ?? 138e6, form.corrosionMm * 1e-3, form.millTolerancePct);
  const thickest = entry.ring?.maxBoreMm ? 0.5e-3 * (entry.pipeOdMm - entry.ring.maxBoreMm) : 0;
  return autoPipeWall(resolve, Math.max(need, thickest), form.corrosionMm * 1e-3, thickest > 0);
}

export async function resolveFlangeDesign(
  actions: FlangeUiActions,
  typed: CatalogFormState,
  presets: CatalogPresetEntry[],
): Promise<FlangeDesign> {
  // A blind cover holds no pipe, so nothing but the pressure and the bolts loads that joint.
  const form: CatalogFormState = typed.matingBlind ? { ...typed, ...NO_PIPING, sectorMode: "singleBoltHalfSector" } : typed;
  const { sized } = form;
  const entry = sized ? null : presets.find(
    (p) =>
      p.standard === form.standard && p.flangeType === form.flangeType &&
      p.npsInch === form.npsInch && p.pressureClass === form.pressureClass,
  );
  if (entry === undefined) throw new Error(`${flangeName(form)} is not in the flange database.`);
  if (!(form.millTolerancePct >= 0 && form.millTolerancePct <= 50)) throw new Error("Type a mill tolerance from 0 to 50 %.");
  const notes: string[] = [];
  if (typed.matingBlind && hasPiping(typed)) notes.push("The loads from the piping are left out: a blind cover holds no pipe, so nothing passes through this joint.");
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

  const given = { count: sized?.geometry.boltCount ?? entry!.boltCount, sizeIn: sized?.boltSizeIn ?? entry!.boltSizeIn };
  const bolts = await typedBolts(actions, form, given);
  const boltSizeIn = bolts?.sizeIn ?? given.sizeIn;
  const pipeWall = sized
    ? { label: "", spec: withTypedDimensions(sized.geometry, form.dimensionOverridesMm, bolts) }
    : await databaseFlange(actions, form, entry!, bolts, pressurePa, allowable);
  const { law } = presetFor(form);
  const corrosionMm = sized?.corrosionMm ?? form.corrosionMm;
  const spec: FlangeGeometrySpec = { ...pipeWall.spec, blindCover: null };
  const ringGroove = spec.facing === "ringTypeJoint" ? spec.rtjGroove : null;
  if (form.matingBlind) {
    const thicknessM = ((form.coverThicknessMm ?? entry?.blindThicknessMm ?? spec.ringThicknessTM * 1e3 + corrosionMm) - corrosionMm) * 1e-3;
    if (!(thicknessM >= 0.003)) throw new Error("The blind cover must be at least 3 mm thick after corrosion.");
    if (thicknessM >= spec.outsideDiameterAM) throw new Error("The blind cover must be thinner than its diameter.");
    spec.blindCover = { thicknessM, gapM: ringGroove ? ringGroove.flangeGapM : law.thicknessM };
    if (!entry && form.coverThicknessMm === null) notes.push("There is no standard cover for this flange, so it starts as thick as the ring. Type the thickness of yours.");
  }
  const changed = isChanged(form);
  // Another cover changes nothing around the bolts.
  if (isChanged({ ...form, coverThicknessMm: null }) || sized?.drawn) notes.push(...boltRoomNotes(spec, boltSizeIn, await boltTable(actions)));
  const neededWallM = allowable === null || pressurePa < 0 ? null
    : requiredPipeWallM(pressurePa, spec.boreDiameterBM + 2 * spec.hubSmallG0M, allowable, corrosionMm * 1e-3, form.millTolerancePct);

  const boltMaterial = boltMaterialAt(form.boltMaterialId, spec.boltNominalDiaM, form.temperatureC);
  if (boltMaterial.yieldPa === null) {
    notes.push(`${boltMaterial.label} is not listed for ${boltSizeIn} in. bolts.`);
  }
  const piping = solverPiping(form);
  if (form.sectorMode === "singleBoltHalfSector" && (piping.inPlaneBendingMyNm || piping.shearXN || piping.shearYN || piping.torsionTxNm)) {
    notes.push("Half a bolt pitch cannot carry a bending moment, a shear force or torsion. Set the mesh model to Auto.");
  } else if (form.sectorMode === "halfModel180" && (piping.shearYN || piping.torsionTxNm)) {
    notes.push("Half a flange cannot carry torsion, or a shear force across the bending. Set the mesh model to Auto.");
  }
  const gasket = buildGasket(entry, spec, form);
  if (presetFor(form).ring && spec.facing !== "ringTypeJoint") {
    notes.push("The database has no ring joint face for this flange. Only the factors of the ring are used, on the raised face.");
  }
  if (spec.flangeType === "slipOn" && gasket.gasketIdM < flangeBoreM(spec) + 1e-6) {
    notes.push("The standard spiral-wound gasket starts inside the bore of this slip-on flange. Only its part on the face is counted. Ask your gasket maker for one that fits.");
  }
  const gasketLaw = ringGroove ? { ...law, thicknessM: ringGroove.ringWidthAM } : law;
  const targetBoltStressPa = (form.boltPreloadPctSy / 100) * (boltMaterial.yieldPa ?? 0);
  const totalBoltPreloadN = targetBoltStressPa * spec.boltCount * spec.singleBoltRootAreaM2;
  const meshCfg: FlangeMeshConfig = {
    geometry: spec,
    gasket,
    sectorMode: form.sectorMode,
    loadHint: {
      internalPressurePa: pressurePa,
      boltPreloadN: totalBoltPreloadN,
      ...piping,
    },
    density: toDensityObject(form.density),
    pipeStubLengthM: null,
    wasmMemoryBudgetBytes: null,
    localRefinement: localRefinement(form),
    meshBoltHoles: form.meshBoltHoles,
  };

  return {
    entry,
    label: sized?.label ?? `${flangeName(form)}${form.flangeType === "weldNeck" ? "" : ` ${FLANGE_TYPE_LABELS[form.flangeType]?.toLowerCase()}`}`,
    fileName: sized?.fileName ??
      `flange_${isApi6b(form.standard) ? "api6b_" : "nps"}${form.npsInch.replace(/\D+/g, "_")}_${isApi6b(form.standard) ? "" : "cl"}${form.pressureClass}${spec.facing === "ringTypeJoint" && !isApi6b(form.standard) ? "_rtj" : ""}${{ slipOn: "_slip_on", socketWeld: "_socket_weld" }[form.flangeType as string] ?? ""}`,
    boltSizeIn,
    changed,
    drawn: !!sized?.drawn,
    corrosionMm,
    millTolerancePct: form.millTolerancePct,
    spec,
    pipeWallLabel: pipeWall.label,
    neededWallM,
    piping: { shearN: shearKn(form) * 1e3, torsionNm: Math.abs(form.torsionKnm) * 1e3 },
    flangeMaterial,
    boltMaterial,
    ratedPressurePa,
    pressurePa,
    gasket,
    gasketLaw,
    gasketLimits: {
      seatingMinPa: form.gasketSeatingMinMpa * 1e6, serviceMinPa: form.gasketServiceMinMpa * 1e6,
      maxPa: form.gasketMaxMpa * 1e6, relaxationPct: form.relaxationPct, friction: form.gasketFriction, confirmed: form.gasketLimitsConfirmed,
    },
    targetBoltStressPa,
    totalBoltPreloadN,
    notes,
    input416: {
      edition: "ed2023",
      designClass: spec.flangeType === "socketWeld" ? "optionalAsIntegral" : spec.flangeType === "slipOn" ? "looseWithHub" : "integral",
      geometry: spec,
      gasket,
      loads: {
        designPressurePa: pressurePa,
        designTemperatureC: form.temperatureC,
        externalAxialForceN: form.axialForceKn * 1e3,
        externalBendingMomentNm: bendingKnm(form) * 1e3,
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
