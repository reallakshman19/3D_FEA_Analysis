import type { FlangeContactStudyReport, FlangeMeshConfig, FlangeTet10Mesh, FlangeUiActions, LocalMeshRefinement } from "@g3d/core-contracts";
import { useFlangeStore } from "../state/useFlangeStore";
import { downloadTextFile } from "./flangeDefaults";
import type { FlangeDesign, MeshCheckResult, PressureTest } from "../state/flangeTypes";
import { meshKey, resolveFlangeDesign, solveKey } from "./flangeDesign";
import { pressureLimits } from "./flangeLimits";
import { checkLoadCases, refreshLoadCases, runLoadCases3d } from "./flangeLoadCasesModel";
import { plasticitySpec } from "./flangeMaterialDb";
import { currentTestGroups, resolvePressureTest } from "./flangePressureTest";

const BOLT_MODULUS_PA = 200.0e9;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function currentDesign(actions: FlangeUiActions): Promise<FlangeDesign> {
  const { catalogForm, presets } = useFlangeStore.getState();
  return resolveFlangeDesign(actions, catalogForm, presets);
}

/** The pressure test of this design, or what is wrong with its inputs. */
async function pressureTestOf(actions: FlangeUiActions, design: FlangeDesign): Promise<[PressureTest | null, string | null]> {
  try {
    return [await resolvePressureTest(actions, useFlangeStore.getState().catalogForm, design), null];
  } catch (err) {
    return [null, message(err)];
  }
}

let refreshId = 0;

/** Fills the design in from the database and runs the VIII-2 4.16 check. Only the latest call is kept. */
export async function refreshFlangeDesign(actions: FlangeUiActions): Promise<void> {
  const id = ++refreshId;
  try {
    const design = await currentDesign(actions);
    const [report, estimate] = await Promise.all([
      actions.evaluateViii2416(design.input416),
      actions.estimateMeshMemory(design.meshCfg),
    ]);
    const limits = await pressureLimits(actions, design, report);
    const [test, problem] = await pressureTestOf(actions, design);
    if (id !== refreshId) return;
    useFlangeStore.getState().setDesign(design, report, estimate, limits);
    useFlangeStore.getState().setPressureTest(test, problem);
    await refreshLoadCases(actions);
  } catch (err) {
    if (id === refreshId) useFlangeStore.getState().setDesignError(message(err));
  }
}

/** The mesh of this design: the one already in the store if it still fits, else a new one. */
async function meshFor(actions: FlangeUiActions, design: FlangeDesign): Promise<FlangeTet10Mesh> {
  const store = useFlangeStore.getState();
  const key = meshKey(design);
  if (store.mesh && store.meshKey === key) return store.mesh;
  const mesh = await actions.generateTet10Mesh(design.meshCfg);
  useFlangeStore.getState().setMeshResult(key, mesh, actions.buildMeshOnlyArtifacts(mesh));
  return mesh;
}

export async function runCatalogMesh(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  store.setBusy("Generating Tet10 mesh...");
  try {
    const design = await currentDesign(actions);
    const mesh = await actions.generateTet10Mesh(design.meshCfg);
    useFlangeStore
      .getState()
      .setMeshResult(meshKey(design), mesh, actions.buildMeshOnlyArtifacts(mesh));
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

function solveOn(actions: FlangeUiActions, design: FlangeDesign, mesh: FlangeTet10Mesh): Promise<FlangeContactStudyReport> {
  const material = design.flangeMaterial;
  if (material.modulusOperatingPa === null || material.yieldOperatingPa === null) {
    throw new Error(`${material.label} has no properties in the table at this temperature.`);
  }
  if (design.totalBoltPreloadN <= 0) {
    throw new Error("The bolt preload is zero. Choose a bolt material listed for this bolt size and a target above 0 %.");
  }
  const { loadHint } = design.meshCfg;
  return actions.solve2StepContact(mesh, {
    geometry: design.spec,
    flangeYoungsModulusPa: material.modulusOperatingPa,
    flangePoissonsRatio: material.poissonsRatio,
    boltYoungsModulusPa: BOLT_MODULUS_PA,
    totalBoltPreloadN: design.totalBoltPreloadN,
    internalPressurePa: design.pressurePa,
    externalAxialForceN: loadHint.axialForceN,
    externalBendingMyNm: loadHint.inPlaneBendingMyNm,
    externalBendingMzNm: loadHint.outOfPlaneBendingMzNm,
    externalTorsionTxNm: loadHint.torsionTxNm,
    externalShearXN: loadHint.shearXN,
    externalShearYN: loadHint.shearYN,
    gasketLaw: design.gasketLaw,
    maxContactIterations: 30,
    pcgTolerance: 1e-8,
    maxPcgIterations: 2000,
  });
}

/** The results of this design: those already in the store if they still fit, else a new run. */
async function resultsFor(actions: FlangeUiActions, design: FlangeDesign, reuse: boolean): Promise<FlangeContactStudyReport> {
  const store = useFlangeStore.getState();
  if (reuse && store.contactReport && store.solveKey === solveKey(design)) return store.contactReport;
  const mesh = await meshFor(actions, design);
  useFlangeStore.getState().setBusy("Solving bolt-up and operating steps...");
  const contact = await solveOn(actions, design, mesh);
  const viewport = actions.buildViewportArtifacts(mesh, contact.step2Operating, design.flangeMaterial.yieldOperatingPa ?? undefined);
  useFlangeStore.getState().setSolveResult(solveKey(design), contact, viewport);
  return contact;
}

export async function runCatalogContactSolve(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Meshing and solving bolt-up and operating steps...");
  try {
    await resultsFor(actions, await currentDesign(actions), false);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

/** Runs the 3D analysis for all load cases, one after the other. */
export async function runAllLoadCases(actions: FlangeUiActions): Promise<void> {
  try {
    await runLoadCases3d(actions, (design, mesh) => solveOn(actions, design, mesh));
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

/** Bolt-up and the test pressure in 3D. */
export async function runPressureTest3d(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Solving bolt-up and the pressure test...");
  try {
    const [test, problem] = await pressureTestOf(actions, await currentDesign(actions));
    if (!test) throw new Error(problem ?? "Switch the pressure test on first.");
    const mesh = await actions.generateTet10Mesh(test.design.meshCfg);
    useFlangeStore.getState().setPressureTest3d(test.key, await solveOn(actions, test.design, mesh));
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

const SMALLEST_LOCAL_M = 0.0005;
const LOCAL_START: LocalMeshRefinement = { hubCornerM: 0.002, gasketEdgeM: 0.003, boltSeatM: 0.003, growthRatio: 1.6, meshHubFillet: false };

function finerDensity({ density: d }: FlangeMeshConfig): FlangeMeshConfig["density"] {
  if (d.preset === "coarse") return { preset: "standard" };
  if (d.preset === "standard") return { preset: "fine" };
  return {
    preset: "custom", radial_wall_layers: 4, ring_axial_layers: 6, hub_axial_layers: 8,
    angular_steps_per_half_bolt_pitch: 6, pipe_stub_axial_layers: 12,
  };
}

type SecondMesh = Pick<MeshCheckResult, "second" | "where"> & { cfg: FlangeMeshConfig };

/** Meshes to compare a mesh with, the most useful first. The geometry stays the same. */
function secondMeshes(cfg: FlangeMeshConfig): SecondMesh[] {
  const local = cfg.localRefinement ?? null;
  const half = (m: number) => (m > 0 ? Math.max(0.5 * m, SMALLEST_LOCAL_M) : 0);
  const smaller: LocalMeshRefinement = local
    ? { ...local, hubCornerM: half(local.hubCornerM || LOCAL_START.hubCornerM), gasketEdgeM: half(local.gasketEdgeM), boltSeatM: half(local.boltSeatM) }
    : LOCAL_START;
  const hubOnly: LocalMeshRefinement = {
    ...smaller, hubCornerM: local ? smaller.hubCornerM : 0.003, gasketEdgeM: 0, boltSeatM: 0, growthRatio: Math.max(2, smaller.growthRatio),
  };
  const all = "at the hub corner, gasket and bolt seats";
  const meshes: SecondMesh[] = [
    { second: "finer", where: `everywhere, most ${all}`, cfg: { ...cfg, density: finerDensity(cfg), localRefinement: smaller } },
    { second: "finer", where: all, cfg: { ...cfg, localRefinement: smaller } },
    { second: "finer", where: "at the hub corner only", cfg: { ...cfg, localRefinement: hubOnly } },
  ];
  if (local) {
    const larger = { ...local, hubCornerM: 2 * local.hubCornerM, gasketEdgeM: 2 * local.gasketEdgeM, boltSeatM: 2 * local.boltSeatM };
    meshes.push({ second: "coarser", where: all, cfg: { ...cfg, localRefinement: larger } });
  }
  return meshes;
}

async function pickSecondMesh(actions: FlangeUiActions, cfg: FlangeMeshConfig): Promise<SecondMesh> {
  const run = await actions.estimateMeshMemory(cfg);
  for (const option of secondMeshes(cfg)) {
    const est = await actions.estimateMeshMemory(option.cfg);
    const ratio = est.estimatedDofCount / run.estimatedDofCount;
    if (est.fitsDirectSolver && (option.second === "finer" ? ratio > 1.2 : ratio < 0.8)) return option;
  }
  throw new Error(
    "The solver cannot take a second mesh that is different enough for this joint." +
      (run.resolvedSector === "singleBoltHalfSector"
        ? " Start from larger elements."
        : " Set the bending moment to 0 and the model to Auto, and check the same element sizes there."),
  );
}

/** Solves the joint again on a second mesh and compares the stresses. */
export async function runCatalogMeshCheck(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Checking the mesh: solving this mesh...");
  try {
    const design = await currentDesign(actions);
    const { cfg, ...picked } = await pickSecondMesh(actions, design.meshCfg);
    const run = await resultsFor(actions, design, true);
    useFlangeStore.getState().setBusy(`Checking the mesh: solving a ${picked.second} mesh...`);
    const second = await solveOn(actions, design, await actions.generateTet10Mesh(cfg));
    const surface = (r: FlangeContactStudyReport) =>
      new Map(r.step2Operating.part5SclResults.map((s) => [s.sclId, Math.max(s.membranePlusBendingStartPa, s.membranePlusBendingEndPa)]));
    const secondStress = surface(second);
    const errorPct = (r: FlangeContactStudyReport) => r.step2Operating.zzErrorAudit.globalEnergyErrorPercent;
    useFlangeStore.getState().setMeshCheck({
      ...picked,
      key: solveKey(design),
      equations: [run.dofCount, second.dofCount],
      meshErrorPct: [errorPct(run), errorPct(second)],
      lines: [...surface(run)].flatMap(([sclId, runPa]) => {
        const secondPa = secondStress.get(sclId);
        if (secondPa === undefined) return [];
        return [{ sclId, runPa, secondPa, change: (picked.second === "finer" ? secondPa / runPa : runPa / secondPa) - 1 }];
      }),
    });
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

const jobName = (d: FlangeDesign) => `${d.fileName}${d.spec.blindCover ? "_blind_cover" : ""}`;

export async function exportCatalogCcx(
  actions: FlangeUiActions,
  method: "limitLoadPara523" | "elasticPlasticPara524",
): Promise<void> {
  useFlangeStore.getState().setBusy("Exporting CalculiX Part 5 deck...");
  try {
    const design = await currentDesign(actions);
    const mesh = await meshFor(actions, design);
    const { loadHint } = design.meshCfg;
    const bundle = await actions.exportCalculixDeck(mesh, {
      jobName: jobName(design),
      geometry: design.spec,
      method,
      flangeMaterial: plasticitySpec(design.flangeMaterial),
      boltYoungsModulusPa: BOLT_MODULUS_PA,
      boltPoissonsRatio: 0.3,
      boltYieldStrengthPa: design.boltMaterial.yieldPa ?? 0,
      totalBoltPreloadN: design.totalBoltPreloadN,
      designPressurePa: design.pressurePa,
      externalAxialForceN: loadHint.axialForceN,
      externalBendingMyNm: loadHint.inPlaneBendingMyNm,
      externalBendingMzNm: loadHint.outOfPlaneBendingMzNm,
      externalTorsionTxNm: loadHint.torsionTxNm,
      externalShearXN: loadHint.shearXN,
      externalShearYN: loadHint.shearYN,
      collapseLoadFactor: method === "limitLoadPara523" ? 1.5 : 2.4,
      gasketLaw: design.gasketLaw,
    });
    downloadTextFile(`${jobName(design)}.inp`, bundle.inpContent);
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

/** The calculation report of the current inputs, with the 3D results where they still belong to them. */
export async function buildCatalogReport(actions: FlangeUiActions): Promise<{ fileName: string; html: string }> {
  const design = await currentDesign(actions);
  const report = await actions.evaluateViii2416(design.input416);
  const weightKg = design.spec.flangeType !== "weldNeck" ? null : (await actions.sizeWeldNeckFlange({
    input: design.input416, boltOptions: [], flangeYieldAssemblyPa: design.flangeMaterial.yieldAmbientPa,
    maxUtilization: 1, maxOutsideDiameterM: null, maxResults: 0,
  })).givenWeightKg;
  const s = useFlangeStore.getState();
  const contact = s.solveKey === solveKey(design) ? s.contactReport : null;
  const [test, testProblem] = await pressureTestOf(actions, design);
  const { buildFlangeReportHtml } = await import("./flangeReport");
  return {
    fileName: `${jobName(design)}_report.html`,
    html: buildFlangeReportHtml({
      info: s.reportInfo, design, report, contact, weightKg, date: new Date(), units: s.units,
      limits: await pressureLimits(actions, design, report),
      loadCases: await checkLoadCases(actions, s.loadCases), loadCase3d: s.loadCase3d,
      test, testProblem, testGroups: currentTestGroups(test, s.pressureTest3d, s.units),
      mesh: contact && s.meshKey === meshKey(design) ? s.mesh : null,
      meshCheck: contact && s.meshCheck?.key === s.solveKey ? s.meshCheck : null,
    }),
  };
}

/** The selected flange with its bolt holes as a STEP file for CAD. */
export async function exportCatalogStep(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Building the solid...");
  try {
    const design = await currentDesign(actions);
    downloadTextFile(`${design.fileName}.step`, await actions.exportFlangeStep(design.spec), "model/step");
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

/** Every value the app took from a standard, to be compared with the user's own copies. */
export async function exportDataSheet(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Collecting the values...");
  try {
    const { flangeDataSheet } = await import("./flangeDataSheet");
    downloadTextFile("flange_values_to_check.csv", flangeDataSheet(await actions.listCatalogFlanges(), await actions.listReferenceTables()), "text/csv");
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

export async function exportCatalogGmsh(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Generating Gmsh OCCT B-Rep script...");
  try {
    const design = await currentDesign(actions);
    const script = await actions.generateGmshScript(design.meshCfg, "flange_occt.msh");
    downloadTextFile(`${design.fileName}_occ.py`, script);
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}
