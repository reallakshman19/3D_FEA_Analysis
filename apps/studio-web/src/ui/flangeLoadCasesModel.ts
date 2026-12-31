import type { FlangeUiActions } from "@g3d/core-contracts";
import type { CatalogFormState, FlangeDesign, LoadCase, LoadCase3d, LoadCaseCheck } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { buildCodeComparison, ruleLabel } from "./flangeCodeComparison";
import { isChanged, meshKey, resolveFlangeDesign, solveKey } from "./flangeDesign";
import { slipUse } from "./flangeGasketCheck";
import { ruleUse } from "./flangeLimits";
import { NO_PIPING, pipeWallCheck, pipingOf } from "./flangePiping";

/** Loads of a case, or of the form. */
export const loadsOf = (l: Omit<LoadCase, "id" | "name">): Omit<LoadCase, "id" | "name"> =>
  ({ pressureMpa: l.pressureMpa, temperatureC: l.temperatureC, ...pipingOf(l) });

/** The loads in the form as a load case. */
export function currentLoads(form: CatalogFormState, design: FlangeDesign | null): Omit<LoadCase, "id" | "name"> {
  const pressureMpa = form.pressureAuto && design ? Number((design.pressurePa / 1e6).toFixed(3)) : form.pressureMpa;
  return loadsOf({ ...form, pressureMpa });
}

/**
 * One design for each load case, all with the same joint. The pipe wall follows the pressure where it is
 * automatic, so the thickest one is taken for all.
 */
export async function loadCaseDesigns(actions: FlangeUiActions, cases: LoadCase[]): Promise<FlangeDesign[]> {
  const { catalogForm, presets } = useFlangeStore.getState();
  const resolve = (form: CatalogFormState) =>
    Promise.all(cases.map((c) => resolveFlangeDesign(actions, { ...form, pressureAuto: false, ...loadsOf(c) }, presets)));
  const designs = await resolve(catalogForm);
  if (catalogForm.sized || catalogForm.pipeWall !== "auto") return designs;
  const walls = designs.map((d) => d.spec.hubSmallG0M);
  const thickest = Math.max(...walls);
  if (walls.every((w) => thickest - w < 1e-9)) return designs;
  return resolve({ ...catalogForm, pipeWall: "typed", pipeWallMm: Number((thickest * 1e3 + catalogForm.corrosionMm).toFixed(4)) });
}

async function checkCase(actions: FlangeUiActions, c: LoadCase, design: FlangeDesign): Promise<LoadCaseCheck> {
  const report = await actions.evaluateViii2416(design.input416);
  const worst = ruleUse(report);
  const rating = buildCodeComparison(design, report, null).find((g) => g.id === "rating");
  const ratingUse = rating ? Math.max(...rating.rows.map((r) => r.utilization ?? Infinity)) : null;
  // A pressure above the rating is not allowed for a standard flange, whatever 4.16 gives.
  const overRated = rating?.rows[0].status === "fail";
  // A standard flange within its rating needs no 4.16 calculation.
  const withinRating = ratingUse !== null && ratingUse <= 1 + 1e-9 && !isChanged(useFlangeStore.getState().catalogForm);
  const wall = pipeWallCheck(design);
  const pipeUse = wall === null ? null : wall.limitPa === null ? Infinity : wall.stressPa / wall.limitPa;
  const slip = slipUse(design);
  const joint: LoadCaseCheck["status"] = overRated ? "fail" : withinRating || (worst !== null && worst.use <= 1 + 1e-9) ? "pass" : worst === null ? "open" : "fail";
  const slips = slip !== null && slip > 1;
  return {
    id: c.id, name: c.name, loads: design.spec.blindCover ? { ...loadsOf(c), ...NO_PIPING } : loadsOf(c), key: solveKey(design), ratingUse, pipeUse, slipUse: slip,
    use: worst?.use ?? null,
    governing: worst ? `${ruleLabel(worst.ruleId)}, ${worst.when === "seating" ? "gasket seating" : "operating"}` : "",
    // Friction gives a verdict only once the user has confirmed its value.
    status: joint === "fail" || (pipeUse !== null && pipeUse > 1 + 1e-9) || (slips && design.gasketLimits.confirmed) ? "fail" : slips ? "open" : joint,
  };
}

export async function checkLoadCases(actions: FlangeUiActions, cases: LoadCase[]): Promise<LoadCaseCheck[]> {
  if (cases.length === 0) return [];
  const designs = await loadCaseDesigns(actions, cases);
  return Promise.all(cases.map((c, i) => checkCase(actions, c, designs[i])));
}

let checkId = 0;

/** Checks every load case for the joint in the form. Only the latest call is kept. */
export async function refreshLoadCases(actions: FlangeUiActions): Promise<void> {
  const id = ++checkId;
  try {
    const checks = await checkLoadCases(actions, useFlangeStore.getState().loadCases);
    if (id === checkId) useFlangeStore.getState().setLoadCaseChecks(checks);
  } catch {
    // The joint itself is wrong; the form already says so.
    if (id === checkId) useFlangeStore.getState().setLoadCaseChecks([]);
  }
}

/** Runs the 3D analysis for every load case that has no result yet. */
export async function runLoadCases3d(
  actions: FlangeUiActions, solve: (design: FlangeDesign, mesh: Awaited<ReturnType<FlangeUiActions["generateTet10Mesh"]>>) => ReturnType<FlangeUiActions["solve2StepContact"]>,
): Promise<void> {
  const store = useFlangeStore.getState;
  const { loadCases: cases } = store();
  const designs = await loadCaseDesigns(actions, cases);
  let kept = null as { key: string; mesh: Awaited<ReturnType<FlangeUiActions["generateTet10Mesh"]>> } | null;
  for (const [i, design] of designs.entries()) {
    const key = solveKey(design);
    if (store().loadCase3d[key]) continue;
    store().setBusy(`Load case ${i + 1} of ${cases.length}, ${cases[i].name}: solving...`);
    // The mesh depends on the loads only through the part of the flange it covers.
    const { resolvedSector } = await actions.estimateMeshMemory(design.meshCfg);
    const meshId = JSON.stringify({ ...JSON.parse(meshKey(design)), loadHint: null, sectorMode: null }) + resolvedSector;
    if (kept?.key !== meshId) kept = { key: meshId, mesh: await actions.generateTet10Mesh(design.meshCfg) };
    const contact = await solve(design, kept.mesh);
    const report = await actions.evaluateViii2416(design.input416);
    const rows = buildCodeComparison(design, report, contact).filter((g) => g.id.startsWith("fea"))
      .flatMap((g) => g.rows.map((r) => ({ ...r, when: g.id === "feaSeating" ? "bolt-up" : "operating" })));
    const worst = rows.reduce((a, b) => ((b.utilization ?? 0) > (a.utilization ?? 0) ? b : a));
    const result: LoadCase3d = {
      status: rows.some((r) => r.status === "fail") ? "fail" : rows.some((r) => r.status === "open") ? "open" : "pass",
      use: worst.utilization,
      governing: `${worst.label}, ${worst.when}`,
      rotationDeg: Math.max(contact.step1BoltSeating.flangeRotationDeg, contact.step2Operating.flangeRotationDeg),
      boltLoadN: contact.step2Operating.full360BoltLoadN,
      gasketMeanPa: contact.step2Operating.gasket.meanContactPressurePa,
      meshErrorPct: Math.max(...[contact.step1BoltSeating, contact.step2Operating].map((s) => s.zzErrorAudit.globalEnergyErrorPercent)),
    };
    store().setLoadCase3d(key, result);
  }
}
