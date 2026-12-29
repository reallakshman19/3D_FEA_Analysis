import type {
  FlangeAnalysisPort,
  FlangeContactStepResult,
  FlangeContactStudyConfig,
  FlangeCustomOverrides,
  FlangeMeshConfig,
  FlangeMeshDensity,
  FlangeViii2416Input,
  GasketContactLaw,
  GasketSpec416,
  LafeaFlangeBenchmarkResult,
  LafeaFlangeComparisonRow,
  Part5SclLinearizedResult,
} from "@g3d/core-contracts";

/**
 * Exact pinned benchmark values from `reallakshman19/LAFEA-Empirical-WRC`
 * (`public/calculix/results.json`, benchmark id `"flange"`, `WN-RF-NPS18-CL300` Sch STD).
 * `matched` is the same axisymmetric model without the hub fillet and the bolt-hole modulus
 * reduction, i.e. the geometry the 3D kernel meshes. Reproduce it with
 * `node scripts/flange_lafea_reference.mjs <Advanced_Analysis checkout>`.
 */
export const LAFEA_FLANGE_REFERENCE = {
  repoUrl: "https://github.com/reallakshman19/LAFEA-Empirical-WRC",
  caseId: "flange",
  flangeLabel: "WN-RF-NPS18-CL300 (Sch STD)",
  commitRef: "a99edb1 (public/calculix/results.json#flange)",
  youngsModulusPa: 200.0e9,
  poissonsRatio: 0.30,
  designPressurePa: 1.0e6,
  boltPreloadN: 2.0 * Math.PI * (0.5271 / 2) ** 2 * 1.0e6,
  gasketIdM: 0.4747,
  gasketOdM: 0.5271,
  boltUp: {
    shLargeEndOuterMpa: { app: 23.081, calculix: 23.077, matched: 22.755 },
    srHubOdFaceMpa: { app: -14.056, calculix: -14.059, matched: -16.91 },
    stBoreFaceMpa: { app: -21.196, calculix: -21.191, matched: -20.191 },
    ringRotationDeg: { app: 0.036067, calculix: 0.036067, matched: 0.035235 },
  },
  operating: {
    shLargeEndOuterMpa: { app: 24.132, calculix: 24.128, matched: 23.734 },
    srHubOdFaceMpa: { app: -13.656, calculix: -13.659, matched: -16.488 },
    stBoreFaceMpa: { app: -24.365, calculix: -24.361, matched: -23.392 },
    ringRotationDeg: { app: 0.042466, calculix: 0.042466, matched: 0.04158 },
  },
} as const;

export const LAFEA_BENCHMARK_OVERRIDES: FlangeCustomOverrides = {
  outsideDiameterAM: 0.710,
  boreDiameterBM: 0.43794,
  boltCircleCM: 0.6286,
  ringThicknessTM: 0.0568,
  raisedFaceOdM: 0.5334,
  raisedFaceHeightM: 0.002,
  hubSmallG0M: 0.00953,
  hubLargeG1M: 0.5 * (0.533 - 0.43794),
  hubLengthHM: 0.157 - 0.0588,
  hubFilletRadiusM: 0.0142,
  boltHoleDiaM: 0.034925,
};

export const LAFEA_BENCHMARK_GASKET: GasketSpec416 = {
  description: "LAFEA WN-RF-NPS18-CL300 Raised-Face Gasket (474.7..527.1 mm)",
  gasketOdM: LAFEA_FLANGE_REFERENCE.gasketOdM,
  gasketIdM: LAFEA_FLANGE_REFERENCE.gasketIdM,
  facingColumn: "columnIIFlatOrRf",
  customB0M: null,
  gasketFactorM: 3.0,
  seatingStressYPa: 68.95e6,
  selfEnergizing: false,
};

export const LAFEA_BENCHMARK_GASKET_LAW: GasketContactLaw = {
  thicknessM: 0.0045,
  loadingModulusPa: 450.0e6,
  unloadingModulusPa: 2250.0e6,
  en13555UnloadingTable: null,
  gasketFactorM: 3.0,
  minSeatingStressYPa: 68.95e6,
};

interface LafeaReferenceValue {
  app: number;
  calculix: number;
  matched: number;
}

interface LafeaReferenceStep {
  shLargeEndOuterMpa: LafeaReferenceValue;
  srHubOdFaceMpa: LafeaReferenceValue;
  stBoreFaceMpa: LafeaReferenceValue;
  ringRotationDeg: LafeaReferenceValue;
}

function findScl(scls: Part5SclLinearizedResult[], id: string): Part5SclLinearizedResult {
  const found = scls.find((s) => s.sclId === id);
  if (!found) {
    throw new Error(`Missing expected Part 5 SCL '${id}' in flange contact results.`);
  }
  return found;
}

function relPctDiff(actual: number, ref: number): number {
  const denom = Math.abs(ref) > 1e-9 ? Math.abs(ref) : 1;
  return ((actual - ref) / denom) * 100;
}

/**
 * Executes Modules 1, 2, and 3/3.5 on the pinned `WN-RF-NPS18-CL300` Sch STD benchmark case
 * and formats a side-by-side comparison against `LAFEA-Empirical-WRC`.
 */
export async function executeLafeaBenchmark(
  port: FlangeAnalysisPort,
  density: FlangeMeshDensity = { preset: "standard" },
): Promise<LafeaFlangeBenchmarkResult> {
  const spec = await port.resolveCatalogFlange({
    standard: "asmeB165Ed2020",
    flangeType: "weldNeck",
    npsInch: "18",
    pressureClass: 300,
    pipeSchedule: "sch40Std",
    overrides: LAFEA_BENCHMARK_OVERRIDES,
  });

  const rec = (mat: string, pa: number) => ({
    materialSpec: mat,
    grade: "Standard",
    productForm: "Forging/Bolting",
    temperatureC: 20,
    basicAllowablePa: pa,
    sourceCitation: "ASME BPVC Sec. II-D Table 2A (LAFEA E=200 GPa Benchmark)",
  });

  const input416: FlangeViii2416Input = {
    edition: "ed2023",
    designClass: "integral",
    geometry: spec,
    gasket: LAFEA_BENCHMARK_GASKET,
    loads: {
      designPressurePa: LAFEA_FLANGE_REFERENCE.designPressurePa,
      designTemperatureC: 20,
      externalAxialForceN: 0,
      externalBendingMomentNm: 0,
      externalMomentMethod: "viii2Eq41616TorsionalReduction",
    },
    flangeAllowableOperating: rec("SA-105", 138.0e6),
    flangeAllowableSeating: rec("SA-105", 138.0e6),
    boltAllowableOperating: rec("SA-193 B7", 172.0e6),
    boltAllowableSeating: rec("SA-193 B7", 172.0e6),
    neckAllowableOperating: null,
    flangeModulusOperatingPa: LAFEA_FLANGE_REFERENCE.youngsModulusPa,
    flangeModulusSeatingPa: LAFEA_FLANGE_REFERENCE.youngsModulusPa,
    attachmentWeldQualified: true,
    pcc1TargetBoltStressPa: null,
    pcc1NutFactorK: null,
  };

  const viii2Report = await port.evaluateViii2416(input416);

  const meshCfg: FlangeMeshConfig = {
    geometry: spec,
    gasket: LAFEA_BENCHMARK_GASKET,
    sectorMode: "singleBoltHalfSector",
    loadHint: {
      internalPressurePa: LAFEA_FLANGE_REFERENCE.designPressurePa,
      boltPreloadN: LAFEA_FLANGE_REFERENCE.boltPreloadN,
      axialForceN: 0,
      inPlaneBendingMyNm: 0,
      outOfPlaneBendingMzNm: 0,
      torsionTxNm: 0,
    },
    density,
    pipeStubLengthM: null,
    wasmMemoryBudgetBytes: null,
  };

  const mesh = await port.generateTet10Mesh(meshCfg);

  const contactCfg: FlangeContactStudyConfig = {
    geometry: spec,
    flangeYoungsModulusPa: LAFEA_FLANGE_REFERENCE.youngsModulusPa,
    flangePoissonsRatio: LAFEA_FLANGE_REFERENCE.poissonsRatio,
    boltYoungsModulusPa: LAFEA_FLANGE_REFERENCE.youngsModulusPa,
    totalBoltPreloadN: LAFEA_FLANGE_REFERENCE.boltPreloadN,
    internalPressurePa: LAFEA_FLANGE_REFERENCE.designPressurePa,
    externalAxialForceN: 0,
    externalBendingMyNm: 0,
    externalBendingMzNm: 0,
    externalTorsionTxNm: 0,
    gasketLaw: LAFEA_BENCHMARK_GASKET_LAW,
    maxContactIterations: 30,
    pcgTolerance: 1e-8,
    maxPcgIterations: 2000,
  };

  const contactReport = await port.solve2StepContact(mesh, contactCfg);

  // Same loading as the reference: a compliant gasket gives uniform gasket pressure and compliant
  // bolts keep the bolt load constant when the pressure comes on.
  const referenceLoadReport = await port.solve2StepContact(mesh, {
    ...contactCfg,
    boltYoungsModulusPa: 1.0e3,
    gasketLaw: {
      ...LAFEA_BENCHMARK_GASKET_LAW,
      loadingModulusPa: 4.8e5,
      unloadingModulusPa: 4.8e5,
    },
  });

  const op416 = viii2Report.operating;
  const rowsForStep = (
    loadStep: LafeaFlangeComparisonRow["loadStep"],
    step: FlangeContactStepResult,
    ref: LafeaReferenceStep,
    rule: { sh: number; sr: number; st: number } | null,
  ): LafeaFlangeComparisonRow[] => {
    const scl = (id: string) => findScl(step.part5SclResults, id);
    const row = (
      metricLabel: string,
      unit: LafeaFlangeComparisonRow["unit"],
      value: number,
      pinned: LafeaReferenceValue,
      rulePa: number | undefined,
    ): LafeaFlangeComparisonRow => ({
      loadStep,
      metricLabel,
      unit,
      lafeaAppValue: pinned.app,
      lafeaCalculixValue: pinned.calculix,
      rustWasm3dValue: value,
      matchedReferenceValue: pinned.matched,
      asmeViii2416Value: rulePa === undefined ? null : rulePa / 1e6,
      pctDiffVsCalculix: relPctDiff(value, pinned.calculix),
      pctDiffVsMatched: relPctDiff(value, pinned.matched),
    });
    return [
      row("SH hub large end (sigma_z, outer side)", "MPa",
        scl("SCL_WN_HUB_RING_JUNCTION").cylMbEndRrTtZzPa[2] / 1e6, ref.shLargeEndOuterMpa, rule?.sh),
      row("SR ring at hub OD (sigma_r, face side)", "MPa",
        scl("SCL_RING_AT_HUB_OD").cylMbStartRrTtZzPa[0] / 1e6, ref.srHubOdFaceMpa, rule?.sr),
      row("ST ring at bore (sigma_theta, face side)", "MPa",
        scl("SCL_RING_AT_BORE").cylMbStartRrTtZzPa[1] / 1e6, ref.stBoreFaceMpa, rule?.st),
      row("Flange ring rotation", "deg", step.flangeRotationDeg, ref.ringRotationDeg, undefined),
    ];
  };
  const rows = [
    ...rowsForStep("BOLT_UP", referenceLoadReport.step1BoltSeating, LAFEA_FLANGE_REFERENCE.boltUp, null),
    ...rowsForStep(
      "OPERATING",
      referenceLoadReport.step2Operating,
      LAFEA_FLANGE_REFERENCE.operating,
      op416 ? { sh: op416.hubStressShPa, sr: op416.radialStressSrPa, st: op416.tangentialStressStPa } : null,
    ),
  ];

  return {
    caseId: LAFEA_FLANGE_REFERENCE.caseId,
    flangeLabel: LAFEA_FLANGE_REFERENCE.flangeLabel,
    sourceRepo: LAFEA_FLANGE_REFERENCE.repoUrl,
    sourceCommitRef: LAFEA_FLANGE_REFERENCE.commitRef,
    spec,
    viii2Report,
    mesh,
    contactReport,
    referenceLoadReport,
    rows,
    modelingNotes: [
      "The reference is an axisymmetric Q8 model with uniform gasket pressure and constant bolt load W = 436.4 kN at P = 1.0 MPa. The table uses a 3D solve with the same loading; the viewport shows the physical spiral-wound gasket (E = 450 MPa) and elastic bolts.",
      "The reference counts the 2 mm raised face inside the B16.5 thickness, so its ring (56.8 mm) is 2 mm thinner than the catalog flange (58.9 mm). The benchmark keeps the reference's geometry.",
      "The 3D mesh has no hub fillet and no bolt holes. 'Matched' is the reference model with both removed, so it isolates solver differences; the difference to the published values also contains those two geometry simplifications.",
      "SH is linearized at the top of the hub fillet, SR on the ring at the hub outside radius and ST at the bore. Rotation is the chord of the ring back face from hub to flange OD.",
    ],
  };
}
