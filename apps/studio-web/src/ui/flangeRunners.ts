import type { FlangeTet10Mesh, FlangeUiActions } from "@g3d/core-contracts";
import { useFlangeStore } from "../state/useFlangeStore";
import { downloadTextFile } from "./flangeDefaults";
import type { FlangeDesign } from "../state/flangeTypes";
import { meshKey, resolveFlangeDesign, solveKey } from "./flangeDesign";
import { plasticitySpec } from "./flangeMaterialDb";

const BOLT_MODULUS_PA = 200.0e9;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function currentDesign(actions: FlangeUiActions): Promise<FlangeDesign> {
  const { catalogForm, presets } = useFlangeStore.getState();
  return resolveFlangeDesign(actions, catalogForm, presets);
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
    if (id === refreshId) useFlangeStore.getState().setDesign(design, report, estimate);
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

export async function runCatalogContactSolve(actions: FlangeUiActions): Promise<void> {
  useFlangeStore.getState().setBusy("Meshing and solving bolt-up and operating steps...");
  try {
    const design = await currentDesign(actions);
    const material = design.flangeMaterial;
    if (material.modulusOperatingPa === null || material.yieldOperatingPa === null) {
      throw new Error(`${material.label} has no properties in the table at this temperature.`);
    }
    if (design.totalBoltPreloadN <= 0) {
      throw new Error("The bolt preload is zero. Choose a bolt material listed for this bolt size and a target above 0 %.");
    }
    const mesh = await meshFor(actions, design);
    useFlangeStore.getState().setBusy("Solving bolt-up and operating steps...");
    const { loadHint } = design.meshCfg;
    const contact = await actions.solve2StepContact(mesh, {
      geometry: design.spec,
      flangeYoungsModulusPa: material.modulusOperatingPa,
      flangePoissonsRatio: material.poissonsRatio,
      boltYoungsModulusPa: BOLT_MODULUS_PA,
      totalBoltPreloadN: design.totalBoltPreloadN,
      internalPressurePa: design.pressurePa,
      externalAxialForceN: loadHint.axialForceN,
      externalBendingMyNm: loadHint.inPlaneBendingMyNm,
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      gasketLaw: design.gasketLaw,
      maxContactIterations: 30,
      pcgTolerance: 1e-8,
      maxPcgIterations: 2000,
    });
    const viewport = actions.buildViewportArtifacts(mesh, contact.step2Operating, material.yieldOperatingPa);
    useFlangeStore.getState().setSolveResult(solveKey(design), contact, viewport);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}

const jobName = (d: FlangeDesign) =>
  `flange_nps${d.entry.npsInch.replace(/[^\d]+/g, "_")}_cl${d.entry.pressureClass}`;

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
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      collapseLoadFactor: method === "limitLoadPara523" ? 1.5 : 2.4,
      gasketLaw: design.gasketLaw,
    });
    downloadTextFile(`${jobName(design)}.inp`, bundle.inpContent);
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
    downloadTextFile(`${jobName(design)}_occ.py`, script);
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(message(err));
  }
}
