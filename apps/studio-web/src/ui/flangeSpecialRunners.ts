import type {
  CatalogPresetEntry,
  FlangeTet10Mesh,
  FlangeUiActions,
  SpecialFlangeAssemblyConfig,
  SpecialFlangeSpec,
} from "@g3d/core-contracts";
import { useFlangeStore, type SpecialFormState } from "../state/useFlangeStore";
import {
  GASKET_PRESET_OPTIONS,
  downloadTextFile,
} from "./flangeDefaults";
import { boltMaterialAt, flangeMaterialAt, plasticitySpec } from "./flangeMaterialDb";

/** Takes the dimensions, bolting and preload of the special flange from a B16.5 weld neck. */
export async function fillSpecialFromDatabase(actions: FlangeUiActions, entry: CatalogPresetEntry): Promise<void> {
  const store = useFlangeStore.getState();
  try {
    const spec = await actions.resolveCatalogFlange({
      standard: entry.standard,
      flangeType: entry.flangeType,
      npsInch: entry.npsInch,
      pressureClass: entry.pressureClass,
      pipeSchedule: "sch40Std",
      overrides: null,
    });
    const mm = (m: number) => Number((m * 1e3).toFixed(2));
    const bolt = boltMaterialAt("sa193_b7", spec.boltNominalDiaM, 20);
    const preloadN = 0.5 * (bolt.yieldPa ?? 0) * spec.boltCount * spec.singleBoltRootAreaM2;
    store.patchSpecialForm({
      outerRadiusMm: entry.outsideDiameterMm / 2,
      boreMm: mm(spec.boreDiameterBM),
      boltCircleMm: entry.boltCircleMm,
      thicknessMm: store.specialForm.kind === "blind" ? entry.blindThicknessMm : entry.flangeThicknessMm,
      boltCount: entry.boltCount,
      boltSizeIn: entry.boltSizeIn,
      gasketIdMm: entry.gasketIdMm,
      gasketOdMm: entry.gasketOdMm,
      hubSmallG0Mm: mm(spec.hubSmallG0M),
      hubLargeG1Mm: mm(spec.hubLargeG1M),
      hubLengthMm: mm(spec.hubLengthHM),
      boltPreloadKn: Math.round(preloadN / 1e3),
      sourceFlange: `NPS ${entry.npsInch} Class ${entry.pressureClass}`,
    });
  } catch (err) {
    store.setError(err instanceof Error ? err.message : String(err));
  }
}

function buildSpecialPresetPayload(sf: SpecialFormState) {
  const rOut = sf.outerRadiusMm * 1e-3;
  const bore = sf.boreMm * 1e-3;
  const bc = sf.boltCircleMm * 1e-3;
  const t = sf.thicknessMm * 1e-3;
  if (sf.kind === "reverse") {
    const shellOd = bc + 0.14;
    return {
      kind: "reverse" as const,
      name: "Reverse Flange",
      flange_bore_b_m: Math.min(bore, bc - 0.06),
      bolt_circle_c_m: bc,
      shell_od_a_m: shellOd,
      shell_wall_g0_m: 0.01,
      hub_base_g1_m: 0.022,
      hub_length_h_m: 0.055,
      ring_thickness_t_m: t,
      bolt_count: sf.boltCount,
      bolt_size_in: sf.boltSizeIn,
    };
  }
  if (sf.kind === "blind") {
    return {
      kind: "blind" as const,
      name: "Blind Cover",
      outside_dia_a_m: rOut * 2,
      bolt_circle_c_m: bc,
      cover_thickness_t_m: t,
      gasket_id_m: sf.gasketIdMm * 1e-3,
      gasket_od_m: sf.gasketOdMm * 1e-3,
      raised_face_height_m: 0.002,
      bolt_count: sf.boltCount,
      bolt_size_in: sf.boltSizeIn,
    };
  }
  return {
    kind: "flatFaceMmc" as const,
    name: "Flat-Face MMC",
    bore_b_m: bore,
    bolt_circle_c_m: bc,
    outside_dia_a_m: rOut * 2,
    ring_thickness_t_m: t,
    g0_m: sf.hubSmallG0Mm * 1e-3,
    g1_m: sf.hubLargeG1Mm * 1e-3,
    hub_length_h_m: sf.hubLengthMm * 1e-3,
    gasket_id_m: sf.gasketIdMm * 1e-3,
    gasket_od_m: sf.gasketOdMm * 1e-3,
    bolt_count: sf.boltCount,
    bolt_size_in: sf.boltSizeIn,
  };
}

/** One config for the solve and the CalculiX export, so the deck is the model that was solved. */
function specialAssemblyConfig(
  sf: ReturnType<typeof useFlangeStore.getState>["specialForm"],
  specA: SpecialFlangeSpec,
  twoBody: boolean,
): SpecialFlangeAssemblyConfig {
  return {
    bodyAYoungsModulusPa: 183.0e9,
    bodyAPoissonsRatio: 0.3,
    bodyBYoungsModulusPa: twoBody ? 191.0e9 : null,
    bodyBPoissonsRatio: twoBody ? 0.3 : null,
    boltYoungsModulusPa: 200.0e9,
    boltCount: specA.boltCount,
    singleBoltRootAreaM2: specA.singleBoltRootAreaM2,
    effectiveBoltLengthM: specA.ringThicknessTM * (twoBody ? 2.2 : 1.1),
    totalBoltPreloadN: sf.boltPreloadKn * 1e3,
    internalPressurePa: sf.pressureMpa * 1e6,
    externalAxialForceN: 0,
    gasketLaw: GASKET_PRESET_OPTIONS[0].law,
    outerMmc: {
      enabled: specA.outerMmcBandRadiusM !== null,
      initialGapM: specA.mmcInitialGapM,
      contactStiffnessPaPerM: 5.0e13,
    },
    thermal: sf.thermalEnabled
      ? {
          ambientTempC: 20,
          bodyAOperatingTempC: sf.bodyATempC,
          bodyAAlphaPerC: 16.5e-6,
          bodyBOperatingTempC: twoBody ? sf.bodyBTempC : null,
          bodyBAlphaPerC: twoBody ? 12.1e-6 : null,
          boltOperatingTempC: sf.boltTempC,
          boltAlphaPerC: 12.0e-6,
        }
      : null,
    maxContactIterations: 25,
  };
}

export async function runSpecialAssemblySolve(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  const sf = store.specialForm;
  store.setBusy("Meshing special flange assembly & solving bilateral MMC/Thermal contact...");
  try {
    const specA: SpecialFlangeSpec = await actions.buildSpecialPreset(
      buildSpecialPresetPayload(sf),
    );
    const lhint = {
      internalPressurePa: sf.pressureMpa * 1e6,
      boltPreloadN: sf.boltPreloadKn * 1e3,
      axialForceN: 0,
      inPlaneBendingMyNm: 0,
      outOfPlaneBendingMzNm: 0,
      torsionTxNm: 0,
    };
    const meshA: FlangeTet10Mesh = await actions.generateSpecialMesh({
      spec: specA,
      sectorMode: "singleBoltHalfSector",
      loadHint: lhint,
      density: { preset: "coarse" },
      mirrorToBodyB: false,
    });

    let specB: SpecialFlangeSpec | null = null;
    let meshB: FlangeTet10Mesh | null = null;
    if (sf.twoBodyMating) {
      specB = await actions.buildSpecialPreset({
        kind: "blind",
        name: "Mating Blind Cover",
        outside_dia_a_m: specA.outerRadiusM * 2,
        bolt_circle_c_m: specA.boltCircleRadiusM * 2,
        cover_thickness_t_m: sf.thicknessMm * 1e-3,
        gasket_id_m: specA.gasketBandRadiusM[0] * 2,
        gasket_od_m: specA.gasketBandRadiusM[1] * 2,
        raised_face_height_m: sf.kind === "flatFaceMmc" ? 0 : specA.raisedFaceHeightM,
        bolt_count: specA.boltCount,
        bolt_size_in: sf.boltSizeIn,
      });
      meshB = await actions.generateSpecialMesh({
        spec: specB,
        sectorMode: "singleBoltHalfSector",
        loadHint: lhint,
        density: { preset: "coarse" },
        mirrorToBodyB: true,
      });
    }

    const cfg = specialAssemblyConfig(sf, specA, meshB !== null);

    const report = await actions.solveSpecialAssembly({
      bodyA: meshA,
      bodyBMating: meshB,
      config: cfg,
    });
    const viewport = actions.buildSpecialViewportArtifacts(
      meshA,
      meshB,
      report.step2Operating,
      221.0e6,
    );
    useFlangeStore
      .getState()
      .setSpecialResult(specA, specB, meshA, meshB, report, viewport);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}

export async function runLafeaBenchmarkSuite(actions: FlangeUiActions): Promise<void> {
  const store = useFlangeStore.getState();
  store.setBusy("Running LAFEA-Empirical-WRC NPS 18 Cl 300 benchmark...");
  try {
    const res = await actions.runLafeaBenchmark({ preset: store.lafeaDensity });
    const viewport = actions.buildViewportArtifacts(
      res.mesh,
      res.contactReport.step2Operating,
      250.0e6,
    );
    useFlangeStore.getState().setLafeaBenchmark(res, viewport);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}

export async function exportSpecialArtifacts(
  actions: FlangeUiActions,
  kind: "ccx" | "occ",
): Promise<void> {
  const store = useFlangeStore.getState();
  const sf = store.specialForm;
  if (!store.specialSpecA || !store.specialMeshA) {
    store.setError("Solve the Special Assembly first to generate its 1-body/2-body geometry & mesh.");
    return;
  }
  store.setBusy(kind === "ccx" ? "Exporting Special Assembly .INP..." : "Generating Special OCC .py...");
  try {
    if (kind === "occ") {
      const py = await actions.generateSpecialOccScript(
        store.specialSpecA,
        store.specialSpecB,
        "singleBoltHalfSector",
        {
          internalPressurePa: sf.pressureMpa * 1e6,
          boltPreloadN: sf.boltPreloadKn * 1e3,
          axialForceN: 0,
          inPlaneBendingMyNm: 0,
          outOfPlaneBendingMzNm: 0,
          torsionTxNm: 0,
        },
        "special_flange.msh",
      );
      downloadTextFile(`special_${sf.kind}_occ.py`, py);
    } else {
      const mat = plasticitySpec(flangeMaterialAt("sa105", 200));
      const inp = await actions.exportSpecialCcx({
        jobName: `special_${sf.kind}`,
        bodyA: store.specialMeshA,
        bodyBMating: store.specialMeshB,
        materialA: mat,
        method: "limitLoadPara523",
        config: specialAssemblyConfig(sf, store.specialSpecA, store.specialMeshB !== null),
      });
      downloadTextFile(`special_${sf.kind}.inp`, inp);
    }
    useFlangeStore.getState().setBusy(null);
  } catch (err) {
    useFlangeStore.getState().setError(err instanceof Error ? err.message : String(err));
  }
}
