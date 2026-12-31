import type { CatalogPresetEntry, FlangeSizingCandidate, FlangeSizingRequest, FlangeUiActions } from "@g3d/core-contracts";
import type { CatalogFormState, DesignFormState, SizingOutcome, StandardFlangeMatch } from "../state/flangeTypes";
import { INITIAL_CATALOG_FORM, useFlangeStore } from "../state/useFlangeStore";
import { inches, BOLT_SIZES_IN } from "./flangeDefaults";
import { requiredPipeWallM, resolveFlangeDesign } from "./flangeDesign";
import { boltMaterialAt, flangeMaterialAt } from "./flangeMaterialDb";
import { bendingKnm, pipeWallStresses, pipingOf, shearKn } from "./flangePiping";

const MM = 1e-3;

/** Gasket for a pipe that is not in the database, close to the B16.20 sizes of its neighbours. */
export function gasketForPipe(pipeOdMm: number): { idMm: number; odMm: number } {
  const width = Math.min(20, Math.max(8, 8 + 0.035 * (pipeOdMm - 60)));
  const idMm = Math.ceil(pipeOdMm + 13);
  return { idMm, odMm: Math.ceil(idMm + 2 * width) };
}

/** Wall in whole millimetres for a pipe given by its bore. */
function wallForBoreMm(boreMm: number, pressurePa: number, allowablePa: number, corrosionMm: number, millTolerancePct: number): number {
  let wall = 3;
  for (let i = 0; i < 20; i++) {
    wall = Math.max(3, Math.ceil(1e3 * requiredPipeWallM(pressurePa, (boreMm + 2 * wall) * MM, allowablePa, corrosionMm * MM, millTolerancePct) - 1e-6));
  }
  return wall;
}

const catalogForm = (f: DesignFormState, entry: CatalogPresetEntry): CatalogFormState => ({
  ...INITIAL_CATALOG_FORM,
  standard: entry.standard,
  flangeType: entry.flangeType,
  npsInch: entry.npsInch,
  pressureClass: entry.pressureClass,
  pipeWall: "auto",
  pressureAuto: false,
  pressureMpa: f.pressureMpa,
  temperatureC: f.temperatureC,
  ...pipingOf(f),
  corrosionMm: f.corrosionMm,
  millTolerancePct: f.millTolerancePct,
  gasketPresetId: f.gasketPresetId,
  materialId: f.materialId,
  boltMaterialId: f.boltMaterialId,
  boltPreloadPctSy: f.tighteningPctSy,
});

/** Classes of the pipe, lowest first, and those rated for the pressure. */
async function classesFor(actions: FlangeUiActions, f: DesignFormState, presets: CatalogPresetEntry[], npsInch: string) {
  const all = presets
    .filter((p) => p.flangeType === "weldNeck" && p.standard !== "api6aType6b" && p.npsInch === npsInch)
    .sort((a, b) => a.pressureClass - b.pressureClass);
  const { ptGroup } = flangeMaterialAt(f.materialId, f.temperatureC).entry;
  const rated: CatalogPresetEntry[] = [];
  for (const p of all) {
    const pa = await actions.ratedWorkingPressure(p.pressureClass, ptGroup, f.temperatureC).catch(() => 0);
    if (pa >= f.pressureMpa * 1e6) rated.push(p);
  }
  return { all, rated };
}

const weighOnly = (input: FlangeSizingRequest["input"], flangeYieldAssemblyPa: number): FlangeSizingRequest =>
  ({ input, boltOptions: [], flangeYieldAssemblyPa, maxUtilization: 1, maxOutsideDiameterM: null, maxResults: 0 });

async function standardFlangeFor(
  actions: FlangeUiActions, f: DesignFormState, presets: CatalogPresetEntry[], rated: CatalogPresetEntry[], wallMm: number,
): Promise<StandardFlangeMatch | null> {
  for (const entry of rated) {
    const { input416, flangeMaterial } = await resolveFlangeDesign(
      actions, { ...catalogForm(f, entry), pipeWall: "typed", pipeWallMm: wallMm }, presets,
    );
    const report = await actions.evaluateViii2416(input416);
    const pt = report.b165PtRatingCheck;
    const withinRating = "rated_working_pressure_pa" in pt &&
      f.pressureMpa * 1e6 + pt.external_equivalent_pressure_pa <= pt.rated_working_pressure_pa;
    if (!withinRating && report.overallVerdict.status !== "pass") continue;
    const given = await actions.sizeWeldNeckFlange(weighOnly(input416, flangeMaterial.yieldAmbientPa));
    return {
      entry,
      weightKg: given.givenWeightKg,
      utilization: given.givenUtilization ?? NaN,
      tighteningUtilization: given.givenTighteningUtilization,
      withinRating,
    };
  }
  return null;
}

/** Finds the lightest weld neck flanges for the loads, and the standard flange that would also do. */
export async function sizeFlange(
  actions: FlangeUiActions, f: DesignFormState, presets: CatalogPresetEntry[],
): Promise<SizingOutcome> {
  const material = flangeMaterialAt(f.materialId, f.temperatureC);
  const allowable = material.operating.basicAllowablePa;
  if (allowable === null) throw new Error(`${material.label} has no allowable stress in the table at ${f.temperatureC} °C.`);
  const pressurePa = f.pressureMpa * 1e6;
  if (!(pressurePa >= 0)) throw new Error("Type the design pressure.");
  if (f.npsInch === null && !(f.boreMm >= 10)) throw new Error("Type a bore of at least 10 mm.");
  if (!f.wallAuto && !(f.wallMm > f.corrosionMm)) throw new Error("The wall must be thicker than the corrosion allowance.");

  // The nearest pipe in the database gives the raised face height and, for a listed pipe, the gasket.
  const weldNecks = presets.filter((p) => p.flangeType === "weldNeck" && p.standard !== "api6aType6b");
  const typedOdMm = f.boreMm + 2 * wallForBoreMm(f.boreMm, pressurePa, allowable, f.corrosionMm, f.millTolerancePct);
  const nps = f.npsInch ??
    weldNecks.reduce((a, b) => (Math.abs(b.pipeOdMm - typedOdMm) < Math.abs(a.pipeOdMm - typedOdMm) ? b : a)).npsInch;
  const { all, rated } = await classesFor(actions, f, presets, nps);
  const entry = rated[0] ?? all[all.length - 1];
  if (!entry) throw new Error(`NPS ${nps} is not in the flange database.`);
  const base = await resolveFlangeDesign(actions, catalogForm(f, entry), presets);

  const corrosion = f.corrosionMm;
  const wallMm = !f.wallAuto
    ? f.wallMm
    : f.npsInch === null ? wallForBoreMm(f.boreMm, pressurePa, allowable, corrosion, f.millTolerancePct) : base.spec.hubSmallG0M / MM + corrosion;
  const pipeOdMm = f.npsInch === null ? f.boreMm + 2 * wallMm : entry.pipeOdMm;
  const boreMm = pipeOdMm - 2 * wallMm;
  const g0Mm = wallMm - corrosion;
  if (!(boreMm > 0)) throw new Error("The wall is too thick for this pipe.");

  const own = f.npsInch === null || entry.gasketIdMm <= boreMm + 2 * corrosion
    ? gasketForPipe(pipeOdMm)
    : { idMm: entry.gasketIdMm, odMm: entry.gasketOdMm };
  const { idMm, odMm } = f.gasketAuto ? own : { idMm: f.gasketIdMm, odMm: f.gasketOdMm };
  if (!(idMm > boreMm + 2 * corrosion && odMm > idMm)) {
    throw new Error("The gasket must be larger than the bore, and its outside diameter larger than its inside diameter.");
  }

  const result = await actions.sizeWeldNeckFlange({
    input: {
      ...base.input416,
      geometry: {
        ...base.spec,
        boreDiameterBM: (boreMm + 2 * corrosion) * MM,
        hubSmallG0M: g0Mm * MM,
        pipeOdM: pipeOdMm * MM,
        raisedFaceOdM: f.npsInch === null || !f.gasketAuto ? (odMm + 7) * MM : base.spec.raisedFaceOdM,
      },
      gasket: { ...base.gasket, gasketIdM: idMm * MM, gasketOdM: odMm * MM },
      pcc1TargetBoltStressPa: null,
    },
    boltOptions: BOLT_SIZES_IN.filter((size) => inches(size) >= inches(f.minBoltSizeIn) - 1e-9).flatMap((sizeIn) => {
      const bolt = boltMaterialAt(f.boltMaterialId, inches(sizeIn) * 0.0254, f.temperatureC);
      return bolt.operating.basicAllowablePa === null || bolt.ambient.basicAllowablePa === null
        ? []
        : [{
          sizeIn, allowableOperating: bolt.operating, allowableSeating: bolt.ambient,
          assemblyStressPa: f.tighteningPctSy > 0 && bolt.yieldPa !== null ? (f.tighteningPctSy / 100) * bolt.yieldPa : null,
        }];
    }),
    flangeYieldAssemblyPa: material.yieldAmbientPa,
    maxUtilization: f.maxUsePct / 100,
    maxOutsideDiameterM: f.maxOutsideMm > 0 ? f.maxOutsideMm * MM : null,
    maxResults: 8,
  });

  return {
    label: f.npsInch === null ? `Designed flange, bore ${f.boreMm} mm` : `Designed flange, NPS ${f.npsInch} pipe`,
    fileName: f.npsInch === null ? `flange_designed_bore${Math.round(f.boreMm)}` : `flange_designed_nps${f.npsInch.replace(/\D+/g, "_")}`,
    form: f,
    pipeOdM: pipeOdMm * MM,
    pipeWallM: wallMm * MM,
    pipeWallUse: pipeWallStresses((boreMm + 2 * corrosion) * MM, g0Mm * MM, {
      pressurePa, axialN: f.axialForceKn * 1e3, bendingNm: bendingKnm(f) * 1e3, shearN: shearKn(f) * 1e3, torsionNm: f.torsionKnm * 1e3,
    }).highest / allowable,
    gasketIdMm: idMm,
    gasketOdMm: odMm,
    result,
    standard: f.npsInch === null ? null : await standardFlangeFor(actions, f, presets, rated, wallMm),
  };
}

let sizingId = 0;

/** Sizes the flange of the current design form. Only the latest call is kept. */
export async function refreshSizing(actions: FlangeUiActions): Promise<void> {
  const id = ++sizingId;
  const { designForm, presets, setSizing } = useFlangeStore.getState();
  try {
    const outcome = await sizeFlange(actions, designForm, presets);
    if (id === sizingId) setSizing(outcome, null);
  } catch (err) {
    if (id === sizingId) setSizing(null, err instanceof Error ? err.message : String(err));
  }
}

/** Opens a designed flange in the code check, the mesh and the 3D analysis. */
export function openSizedFlange(outcome: SizingOutcome, candidate: FlangeSizingCandidate): void {
  const { form } = outcome;
  const { patchCatalogForm, setSubMode, catalogForm: current } = useFlangeStore.getState();
  patchCatalogForm({
    sized: { label: outcome.label, fileName: outcome.fileName, boltSizeIn: candidate.boltSizeIn, geometry: candidate.geometry, corrosionMm: form.corrosionMm },
    flangeType: "weldNeck",
    pressureAuto: false,
    pressureMpa: form.pressureMpa,
    temperatureC: form.temperatureC,
    ...pipingOf(form),
    corrosionMm: 0,
    millTolerancePct: form.millTolerancePct,
    materialId: form.materialId,
    boltMaterialId: form.boltMaterialId,
    gasketPresetId: form.gasketPresetId,
    useCustomGasket: true,
    customGasketIdMm: outcome.gasketIdMm,
    customGasketOdMm: outcome.gasketOdMm,
    boltPreloadPctSy: form.tighteningPctSy || current.boltPreloadPctSy,
    dimensionOverridesMm: {},
    boltCountTyped: null,
    boltSizeTyped: null,
    matingBlind: false,
    coverThicknessMm: null,
    testCoverMm: null,
    meshAuto: true,
  });
  setSubMode("catalog");
}

/** Opens the standard flange with the same loads and pipe. */
export function openStandardFlange(outcome: SizingOutcome, match: StandardFlangeMatch): void {
  const { patchCatalogForm, setSubMode, catalogForm: current } = useFlangeStore.getState();
  patchCatalogForm({
    ...catalogForm(outcome.form, match.entry),
    pipeWall: "typed",
    pipeWallMm: Number((outcome.pipeWallM / MM).toFixed(2)),
    boltPreloadPctSy: outcome.form.tighteningPctSy || current.boltPreloadPctSy,
    sectorMode: current.sectorMode,
    meshAuto: true,
  });
  setSubMode("catalog");
}
