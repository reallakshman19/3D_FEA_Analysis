import type { CatalogPresetEntry, FlangeGeometrySpec, FlangeStandard, GasketSpec416 } from "@g3d/core-contracts";
import type { CatalogFormState } from "../state/flangeTypes";
import { INITIAL_CATALOG_FORM } from "../state/useFlangeStore";
import { API_6A_RATING_MAX_C, FLANGE_MATERIALS } from "./flangeMaterialDb";
import { GASKET_PRESET_OPTIONS, type GasketPresetOption } from "./flangeDefaults";

/** Ring joints and API 6A type 6B flanges, which have no other face. */

export const isRingPreset = (id: string): boolean => GASKET_PRESET_OPTIONS.find((g) => g.id === id)?.ring === true;

export const isApi6b = (standard: FlangeStandard): boolean => standard === "api6aType6b";

/** Gaskets that go with a flange. API 6B takes rings only. */
export const gasketsFor = (standard: FlangeStandard): GasketPresetOption[] =>
  GASKET_PRESET_OPTIONS.filter((g) => !isApi6b(standard) || g.ring);

/** Gaskets to choose from. A flange of one's own that was copied with a ring groove keeps to rings. */
export const gasketChoices = (form: CatalogFormState): GasketPresetOption[] =>
  gasketsFor(!form.sized ? form.standard : form.sized.geometry.facing === "ringTypeJoint" ? "api6aType6b" : "custom");

/** The gasket used: API 6B flanges get a ring, whatever the form still says. */
export const presetFor = (form: CatalogFormState): GasketPresetOption => {
  const options = gasketChoices(form);
  return options.find((g) => g.id === form.gasketPresetId) ?? options[0];
};

/** The form asks for a ring joint and the database has one for this flange. */
export const usesRingJoint = (form: CatalogFormState, entry: CatalogPresetEntry | null): boolean =>
  !!entry?.ring && !!presetFor(form).ring;

type GasketLimits = Pick<CatalogFormState, "gasketSeatingMinMpa" | "gasketServiceMinMpa" | "gasketMaxMpa">;
const limitsOf = (f: GasketLimits): GasketLimits =>
  ({ gasketSeatingMinMpa: f.gasketSeatingMinMpa, gasketServiceMinMpa: f.gasketServiceMinMpa, gasketMaxMpa: f.gasketMaxMpa });

/** Another gasket. The example limits are for spiral-wound gaskets, so a ring starts without any. */
export function gasketChange(f: CatalogFormState, gasketPresetId: string): Partial<CatalogFormState> {
  if (isRingPreset(gasketPresetId) === isRingPreset(f.gasketPresetId)) return { gasketPresetId };
  const limits = isRingPreset(gasketPresetId) ? { gasketSeatingMinMpa: 0, gasketServiceMinMpa: 0, gasketMaxMpa: 0 } : limitsOf(INITIAL_CATALOG_FORM);
  return { gasketPresetId, ...limits, gasketLimitsConfirmed: false, useCustomGasket: false };
}

/** What has to change with the standard: API 6B needs a ring, an API material and a temperature within its rating. */
export function standardChange(f: CatalogFormState, standard: FlangeStandard): Partial<CatalogFormState> {
  const api = isApi6b(standard);
  if (api === isApi6b(f.standard)) return {};
  const apiMaterial = FLANGE_MATERIALS.find((m) => m.id === f.materialId)?.ptGroup === "API";
  return {
    ...(api && !isRingPreset(f.gasketPresetId) ? gasketChange(f, "rtj_soft_iron") : !api && isRingPreset(f.gasketPresetId) ? gasketChange(f, INITIAL_CATALOG_FORM.gasketPresetId) : {}),
    ...(api === apiMaterial ? {} : { materialId: api ? "api_45k" : INITIAL_CATALOG_FORM.materialId }),
    ...(api && f.temperatureC > API_6A_RATING_MAX_C ? { temperatureC: API_6A_RATING_MAX_C } : {}),
  };
}

export function ringGasket(spec: FlangeGeometrySpec, preset: GasketPresetOption): GasketSpec416 {
  const g = spec.rtjGroove!;
  return {
    description: `${preset.label}, ${g.ringNumber}`,
    gasketIdM: g.pitchDiameterPM - g.ringWidthAM,
    gasketOdM: g.pitchDiameterPM + g.ringWidthAM,
    facingColumn: "ringJointOctagonalOrOval",
    customB0M: null,
    gasketFactorM: preset.m,
    seatingStressYPa: preset.yPa,
    selfEnergizing: false,
  };
}
