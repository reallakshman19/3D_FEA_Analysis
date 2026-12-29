import type {
  FlangeCustomOverrides,
  FlangeGeometrySpec,
  FlangeMeshConfig,
  FlangeUiActions,
  FlangeViii2416Input,
} from "@g3d/core-contracts";
import { useFlangeStore, type CatalogFormState } from "../state/useFlangeStore";
import {
  BOLT_SA193_B7,
  DEFAULT_GASKET_BY_CLASS,
  FLANGE_MATERIAL_OPTIONS,
  GASKET_PRESET_OPTIONS,
  downloadTextFile,
  toDensityObject,
} from "./flangeDefaults";

function resolveMaterial(materialId: string) {
  return FLANGE_MATERIAL_OPTIONS.find((m) => m.id === materialId) ?? FLANGE_MATERIAL_OPTIONS[0];
}

function resolveGasketPreset(presetId: string) {
  return GASKET_PRESET_OPTIONS.find((g) => g.id === presetId) ?? GASKET_PRESET_OPTIONS[0];
}

function buildCatalogOverrides(form: CatalogFormState): FlangeCustomOverrides | null {
  const caM = form.corrosionMm > 0 ? form.corrosionMm * 1e-3 : null;
  return caM !== null ? { corrosionAllowanceM: caM } : null;
}

function buildGasketSpec(spec: FlangeGeometrySpec, form: CatalogFormState) {
  const preset = resolveGasketPreset(form.gasketPresetId);
  if (form.useCustomGasket) {
    return {
      description: `${preset.label} (Custom ID/OD)`,
      gasketIdM: form.customGasketIdMm * 1e-3,
      gasketOdM: form.customGasketOdMm * 1e-3,
      facingColumn: (spec.facing === "ringTypeJoint"
        ? "ringJointOctagonalOrOval"
        : "columnIIFlatOrRf") as "ringJointOctagonalOrOval" | "columnIIFlatOrRf",
      customB0M: null,
      gasketFactorM: preset.m,
      seatingStressYPa: preset.yPa,
      selfEnergizing: false,
    };
  }
  return DEFAULT_GASKET_BY_CLASS(
    spec.raisedFaceOdM,
    spec.boreDiameterBM,
    preset,
    spec.facing === "ringTypeJoint" ? "ringJointOctagonalOrOval" : "columnIIFlatOrRf",
  );
}

function build416AndMeshConfig(spec: FlangeGeometrySpec, form: CatalogFormState) {
  const mat = resolveMaterial(form.materialId);
  const gasket = buildGasketSpec(spec, form);
  const gLaw = resolveGasketPreset(form.gasketPresetId).law;
  const designClass =
    spec.flangeType === "socketWeld" ? ("optionalAsIntegral" as const) : ("integral" as const);
  const targetBoltStressPa = (form.boltPreloadPctSy / 100) * 725.0e6;
  const totalBoltPreloadN =
    targetBoltStressPa * spec.boltCount * spec.singleBoltRootAreaM2;

  const input416: FlangeViii2416Input = {
    edition: "ed2023",
    designClass,
    geometry: spec,
    gasket,
    loads: {
      designPressurePa: form.pressureMpa * 1e6,
      designTemperatureC: form.temperatureC,
      externalAxialForceN: form.axialForceKn * 1e3,
      externalBendingMomentNm: form.bendingMomentKnm * 1e3,
      externalMomentMethod: "viii2Eq41616TorsionalReduction",
    },
    flangeAllowableOperating: mat.allowableOp,
    flangeAllowableSeating: mat.allowableAmb,
    boltAllowableOperating: BOLT_SA193_B7,
    boltAllowableSeating: BOLT_SA193_B7,
    neckAllowableOperating: null,
    flangeModulusOperatingPa: mat.youngsModulusOpPa,
    flangeModulusSeatingPa: mat.youngsModulusAmbPa,
    attachmentWeldQualified: form.attachmentWeldQualified,
    pcc1TargetBoltStressPa: targetBoltStressPa,
    pcc1NutFactorK: 0.17,
  };

  const meshCfg: FlangeMeshConfig = {
    geometry: spec,
    gasket,
    sectorMode: form.sectorMode,
    loadHint: {
      internalPressurePa: form.pressureMpa * 1e6,
      boltPreloadN: totalBoltPreloadN,
      axialForceN: form.axialForceKn * 1e3,
      inPlaneBendingMyNm: form.bendingMomentKnm * 1e3,
      outOfPlaneBendingMzNm: 0,
      torsionTxNm: 0,
    },
    density: toDensityObject(form.density),
    pipeStubLengthM: null,
    wasmMemoryBudgetBytes: null,
  };

  return { mat, gLaw, totalBoltPreloadN, input416, meshCfg };
}

export async function runCatalogCodeCheck(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  const f = store.catalogForm;
  store.setBusy("Evaluating ASME VIII-2 Para. 4.16...");
  try {
    const spec = await actions.resolveCatalogFlange({
      standard: f.standard,
      flangeType: f.flangeType,
      npsInch: f.npsInch,
      pressureClass: f.pressureClass,
      pipeSchedule: f.pipeSchedule,
      overrides: buildCatalogOverrides(f),
    });
    const { input416, meshCfg } = build416AndMeshConfig(spec, f);
    const [report, est] = await Promise.all([
      actions.evaluateViii2416(input416),
      actions.estimateMeshMemory(meshCfg),
    ]);
    useFlangeStore.getState().setCatalogCheckResult(spec, report, est);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}

export async function runCatalogContactSolve(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  const f = store.catalogForm;
  store.setBusy("Generating Tet10 mesh & solving 2-step Schur contact...");
  try {
    const spec = await actions.resolveCatalogFlange({
      standard: f.standard,
      flangeType: f.flangeType,
      npsInch: f.npsInch,
      pressureClass: f.pressureClass,
      pipeSchedule: f.pipeSchedule,
      overrides: buildCatalogOverrides(f),
    });
    const { mat, gLaw, totalBoltPreloadN, input416, meshCfg } = build416AndMeshConfig(spec, f);
    const report416 = await actions.evaluateViii2416(input416);
    const mesh = await actions.generateTet10Mesh(meshCfg);
    const contact = await actions.solve2StepContact(mesh, {
      geometry: spec,
      flangeYoungsModulusPa: mat.youngsModulusOpPa,
      flangePoissonsRatio: mat.poissonsRatio,
      boltYoungsModulusPa: 200.0e9,
      totalBoltPreloadN,
      internalPressurePa: f.pressureMpa * 1e6,
      externalAxialForceN: f.axialForceKn * 1e3,
      externalBendingMyNm: f.bendingMomentKnm * 1e3,
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      gasketLaw: gLaw,
      maxContactIterations: 30,
      pcgTolerance: 1e-8,
      maxPcgIterations: 2000,
    });
    const viewport = actions.buildViewportArtifacts(
      mesh,
      contact.step2Operating,
      mat.plasticity.yieldStrengthSyPa,
    );
    useFlangeStore
      .getState()
      .setCatalogSolveResult(spec, report416, mesh, contact, viewport);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}

export async function exportCatalogCcx(
  actions: FlangeUiActions,
  method: "limitLoadPara523" | "elasticPlasticPara524",
): Promise<void> {
  const store = useFlangeStore.getState();
  const f = store.catalogForm;
  store.setBusy("Exporting CalculiX Part 5 deck...");
  try {
    const spec =
      store.resolvedSpec ??
      (await actions.resolveCatalogFlange({
        standard: f.standard,
        flangeType: f.flangeType,
        npsInch: f.npsInch,
        pressureClass: f.pressureClass,
        pipeSchedule: f.pipeSchedule,
        overrides: buildCatalogOverrides(f),
      }));
    const { mat, gLaw, totalBoltPreloadN, meshCfg } = build416AndMeshConfig(spec, f);
    const mesh = store.mesh ?? (await actions.generateTet10Mesh(meshCfg));
    const jobName = `flange_nps${f.npsInch.replace("/", "_")}_cl${f.pressureClass}`;
    const bundle = await actions.exportCalculixDeck(mesh, {
      jobName,
      geometry: spec,
      method,
      flangeMaterial: mat.plasticity,
      boltYoungsModulusPa: 200.0e9,
      boltPoissonsRatio: 0.3,
      boltYieldStrengthPa: 725.0e6,
      totalBoltPreloadN,
      designPressurePa: f.pressureMpa * 1e6,
      externalAxialForceN: f.axialForceKn * 1e3,
      externalBendingMyNm: f.bendingMomentKnm * 1e3,
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      collapseLoadFactor: method === "limitLoadPara523" ? 1.5 : 2.4,
      gasketLaw: gLaw,
    });
    downloadTextFile(`${jobName}.inp`, bundle.inpContent);
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}

export async function exportCatalogGmsh(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  const f = store.catalogForm;
  store.setBusy("Generating Gmsh OCCT B-Rep script...");
  try {
    const spec =
      store.resolvedSpec ??
      (await actions.resolveCatalogFlange({
        standard: f.standard,
        flangeType: f.flangeType,
        npsInch: f.npsInch,
        pressureClass: f.pressureClass,
        pipeSchedule: f.pipeSchedule,
        overrides: buildCatalogOverrides(f),
      }));
    const { meshCfg } = build416AndMeshConfig(spec, f);
    const script = await actions.generateGmshScript(meshCfg, "flange_occt.msh");
    downloadTextFile(`flange_nps${f.npsInch.replace("/", "_")}_occ.py`, script);
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}
