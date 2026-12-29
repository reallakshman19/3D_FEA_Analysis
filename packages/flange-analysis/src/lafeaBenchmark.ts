import type {
  FlangeAnalysisPort,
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
 * Repository accessed strictly read-only for cross-verification.
 */
export const LAFEA_FLANGE_REFERENCE = {
  repoUrl: "https://github.com/reallakshman19/LAFEA-Empirical-WRC",
  caseId: "flange",
  flangeLabel: "WN-RF-NPS18-CL300 (Sch STD)",
  commitRef: "main (public/calculix/results.json#flange)",
  youngsModulusPa: 200.0e9,
  poissonsRatio: 0.30,
  designPressurePa: 1.0e6,
  boltPreloadN: 2.0 * Math.PI * (0.5271 / 2) ** 2 * 1.0e6,
  gasketIdM: 0.4747,
  gasketOdM: 0.5271,
  boltUp: {
    shLargeEndOuterMpa: { app: 23.081, calculix: 23.077 },
    srHubOdFaceMpa: { app: -14.056, calculix: -14.059 },
    stBoreFaceMpa: { app: -21.196, calculix: -21.191 },
    ringRotationDeg: { app: 0.036067, calculix: 0.036067 },
  },
  operating: {
    shLargeEndOuterMpa: { app: 24.132, calculix: 24.128 },
    srHubOdFaceMpa: { app: -13.656, calculix: -13.659 },
    stBoreFaceMpa: { app: -24.365, calculix: -24.361 },
    ringRotationDeg: { app: 0.042466, calculix: 0.042466 },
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

  const s1Hub = findScl(contactReport.step1BoltSeating.part5SclResults, "SCL_WN_HUB_RING_JUNCTION");
  const s1Ring = findScl(contactReport.step1BoltSeating.part5SclResults, "SCL_RING_MIDPLANE");
  const s2Hub = findScl(contactReport.step2Operating.part5SclResults, "SCL_WN_HUB_RING_JUNCTION");
  const s2Ring = findScl(contactReport.step2Operating.part5SclResults, "SCL_RING_MIDPLANE");

  const s1ShOutMpa = s1Hub.cylMbEndRrTtZzPa[2] / 1e6;
  const s1SrFaceMpa = s1Ring.cylMbStartRrTtZzPa[0] / 1e6;
  const s1StFaceMpa = s1Ring.cylMbStartRrTtZzPa[1] / 1e6;
  const s2ShOutMpa = s2Hub.cylMbEndRrTtZzPa[2] / 1e6;
  const s2SrFaceMpa = s2Ring.cylMbStartRrTtZzPa[0] / 1e6;
  const s2StFaceMpa = s2Ring.cylMbStartRrTtZzPa[1] / 1e6;

  const op416 = viii2Report.operating;
  const rows: LafeaFlangeComparisonRow[] = [
    {
      loadStep: "BOLT_UP",
      metricLabel: "SH large end (sigma_z, outer side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.boltUp.shLargeEndOuterMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.boltUp.shLargeEndOuterMpa.calculix,
      rustWasm3dValue: s1ShOutMpa,
      asmeViii2416Value: null,
      pctDiffVsCalculix: relPctDiff(s1ShOutMpa, LAFEA_FLANGE_REFERENCE.boltUp.shLargeEndOuterMpa.calculix),
    },
    {
      loadStep: "BOLT_UP",
      metricLabel: "SR ring face (sigma_r, face side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.boltUp.srHubOdFaceMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.boltUp.srHubOdFaceMpa.calculix,
      rustWasm3dValue: s1SrFaceMpa,
      asmeViii2416Value: null,
      pctDiffVsCalculix: relPctDiff(s1SrFaceMpa, LAFEA_FLANGE_REFERENCE.boltUp.srHubOdFaceMpa.calculix),
    },
    {
      loadStep: "BOLT_UP",
      metricLabel: "ST ring face (sigma_theta, face side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.boltUp.stBoreFaceMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.boltUp.stBoreFaceMpa.calculix,
      rustWasm3dValue: s1StFaceMpa,
      asmeViii2416Value: null,
      pctDiffVsCalculix: relPctDiff(s1StFaceMpa, LAFEA_FLANGE_REFERENCE.boltUp.stBoreFaceMpa.calculix),
    },
    {
      loadStep: "BOLT_UP",
      metricLabel: "Flange ring rotation",
      unit: "deg",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.boltUp.ringRotationDeg.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.boltUp.ringRotationDeg.calculix,
      rustWasm3dValue: contactReport.step1BoltSeating.flangeRotationDeg,
      asmeViii2416Value: null,
      pctDiffVsCalculix: relPctDiff(
        contactReport.step1BoltSeating.flangeRotationDeg,
        LAFEA_FLANGE_REFERENCE.boltUp.ringRotationDeg.calculix,
      ),
    },
    {
      loadStep: "OPERATING",
      metricLabel: "SH large end (sigma_z, outer side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.operating.shLargeEndOuterMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.operating.shLargeEndOuterMpa.calculix,
      rustWasm3dValue: s2ShOutMpa,
      asmeViii2416Value: op416 ? op416.hubStressShPa / 1e6 : null,
      pctDiffVsCalculix: relPctDiff(s2ShOutMpa, LAFEA_FLANGE_REFERENCE.operating.shLargeEndOuterMpa.calculix),
    },
    {
      loadStep: "OPERATING",
      metricLabel: "SR ring face (sigma_r, face side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.operating.srHubOdFaceMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.operating.srHubOdFaceMpa.calculix,
      rustWasm3dValue: s2SrFaceMpa,
      asmeViii2416Value: op416 ? op416.radialStressSrPa / 1e6 : null,
      pctDiffVsCalculix: relPctDiff(s2SrFaceMpa, LAFEA_FLANGE_REFERENCE.operating.srHubOdFaceMpa.calculix),
    },
    {
      loadStep: "OPERATING",
      metricLabel: "ST ring face (sigma_theta, face side)",
      unit: "MPa",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.operating.stBoreFaceMpa.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.operating.stBoreFaceMpa.calculix,
      rustWasm3dValue: s2StFaceMpa,
      asmeViii2416Value: op416 ? op416.tangentialStressStPa / 1e6 : null,
      pctDiffVsCalculix: relPctDiff(s2StFaceMpa, LAFEA_FLANGE_REFERENCE.operating.stBoreFaceMpa.calculix),
    },
    {
      loadStep: "OPERATING",
      metricLabel: "Flange ring rotation",
      unit: "deg",
      lafeaAppValue: LAFEA_FLANGE_REFERENCE.operating.ringRotationDeg.app,
      lafeaCalculixValue: LAFEA_FLANGE_REFERENCE.operating.ringRotationDeg.calculix,
      rustWasm3dValue: contactReport.step2Operating.flangeRotationDeg,
      asmeViii2416Value: null,
      pctDiffVsCalculix: relPctDiff(
        contactReport.step2Operating.flangeRotationDeg,
        LAFEA_FLANGE_REFERENCE.operating.ringRotationDeg.calculix,
      ),
    },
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
    rows,
    modelingNotes: [
      "LAFEA-Empirical-WRC models an axisymmetric 2D solid with hard face-to-gasket contact and uniform bolt ring load W = 436.4 kN at P = 1.0 MPa.",
      "Rust/WASM 3D models a 3D curved quadratic Tet10 single-bolt sector (7.5 deg) with discrete bolt bearing preload, 4.5 mm deformable spiral-wound gasket (E_load = 450 MPa / E_unload = 2.25 GPa), and exact Schur-complement Cholesky contact.",
      "SCL_WN_HUB_RING_JUNCTION is evaluated at z = t_ring + min(fillet, 0.25*h) across the hub wall; SCL_RING_MIDPLANE is evaluated midway between hub OD and bolt circle C.",
    ],
  };
}
