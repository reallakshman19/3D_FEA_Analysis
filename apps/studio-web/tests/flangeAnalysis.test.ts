import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  CitedAllowableRecord,
  FlangeViii2416Input,
  GasketContactLaw,
  GasketSpec416,
} from "@g3d/core-contracts";
import {
  FlangeAnalysisClient,
  FlangeKernelDirectApi,
  flangeMeshToViewportArtifacts,
  specialAssemblyToViewportArtifacts,
} from "@g3d/flange-analysis";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import { beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "../../..");

function makeClient(): FlangeAnalysisClient {
  return new FlangeAnalysisClient(new FlangeKernelDirectApi("test-wasm-sha"));
}

function citedRec(spec: string, pa: number): CitedAllowableRecord {
  return {
    materialSpec: spec,
    grade: "Standard",
    productForm: "Forging/Bolting",
    temperatureC: 200,
    basicAllowablePa: pa,
    sourceCitation: "ASME BPVC Sec. II-D Table 2A (2023)",
  };
}

const DEFAULT_GASKET_LAW: GasketContactLaw = {
  thicknessM: 0.0045,
  loadingModulusPa: 450.0e6,
  unloadingModulusPa: 2250.0e6,
  en13555UnloadingTable: [
    [20.0e6, 1500.0e6],
    [60.0e6, 3500.0e6],
    [120.0e6, 6000.0e6],
  ],
  gasketFactorM: 3.0,
  minSeatingStressYPa: 68.95e6,
};

describe("@g3d/flange-analysis Rust/WASM Integration & LAFEA Benchmark", () => {
  beforeAll(() => {
    const wasmBytes = readFileSync(
      resolve(REPO_ROOT, "packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm"),
    );
    initSync({ module: wasmBytes });
  });

  it("Module 1: lists catalog incl. NPS 18 and enforces VIII-2 Para. 4.16 provenance gates", async () => {
    const client = makeClient();
    const presets = await client.listCatalogFlanges();
    expect(presets.some((p) => p.npsInch === "18" && p.pressureClass === 300)).toBe(true);

    const spec = await client.resolveCatalogFlange({
      standard: "asmeB165Ed2020",
      flangeType: "weldNeck",
      npsInch: "12",
      pressureClass: 300,
      pipeSchedule: "sch40Std",
      overrides: null,
    });
    expect(spec.provenance.kind).toBe("standardCatalog");

    const gasket: GasketSpec416 = {
      description: "Spiral-wound Graphite",
      gasketOdM: 0.3778,
      gasketIdM: 0.3397,
      facingColumn: "columnIIFlatOrRf",
      customB0M: null,
      gasketFactorM: 3.0,
      seatingStressYPa: 68.95e6,
      selfEnergizing: false,
    };

    const baseInput: FlangeViii2416Input = {
      edition: "ed2023",
      designClass: "integral",
      geometry: spec,
      gasket,
      loads: {
        designPressurePa: 4.0e6,
        designTemperatureC: 200,
        externalAxialForceN: 15_000,
        externalBendingMomentNm: 10_000,
        externalMomentMethod: "viii2Eq41616TorsionalReduction",
      },
      flangeAllowableOperating: citedRec("SA-105", 138.0e6),
      flangeAllowableSeating: citedRec("SA-105", 138.0e6),
      boltAllowableOperating: citedRec("SA-193 B7", 172.0e6),
      boltAllowableSeating: citedRec("SA-193 B7", 172.0e6),
      neckAllowableOperating: null,
      flangeModulusOperatingPa: 191.0e9,
      flangeModulusSeatingPa: 202.0e9,
      attachmentWeldQualified: true,
      pcc1TargetBoltStressPa: 345.0e6,
      pcc1NutFactorK: 0.17,
    };

    const rep = await client.evaluateViii2416(baseInput);
    expect(rep.overallVerdict.status).toBe("pass");
    // 4.0 MPa is within the 4.38 MPa rating; with these piping loads the joint is above it.
    expect(rep.b165PtRatingCheck.status).toBe("exceedsClassRating");
    const pressureOnly = await client.evaluateViii2416({
      ...baseInput,
      loads: { ...baseInput.loads, externalAxialForceN: 0, externalBendingMomentNm: 0 },
    });
    expect(pressureOnly.b165PtRatingCheck.status).toBe("compliant");
    expect(rep.pcc1AssemblyPreload?.targetTorqueNm).toBeGreaterThan(200);

    const blocked = await client.evaluateViii2416({
      ...baseInput,
      flangeModulusOperatingPa: null,
    });
    expect(blocked.overallVerdict.status).toBe("indeterminate");
  });

  it("Modules 2, 3 & 3.5: meshes WN/SW, solves 2-step Schur contact, adapts viewport, and exports CCX", async () => {
    const client = makeClient();
    const specSw = await client.resolveCatalogFlange({
      standard: "asmeB165Ed2020",
      flangeType: "socketWeld",
      npsInch: "2",
      pressureClass: 600,
      pipeSchedule: "sch80Xs",
      overrides: null,
    });
    const swGasket: GasketSpec416 = {
      description: "SW 2in",
      gasketOdM: 0.0859,
      gasketIdM: 0.0699,
      facingColumn: "columnIIFlatOrRf",
      customB0M: null,
      gasketFactorM: 3.0,
      seatingStressYPa: 68.95e6,
      selfEnergizing: false,
    };
    const swMeshCfg = {
      geometry: specSw,
      gasket: swGasket,
      sectorMode: "singleBoltHalfSector" as const,
      loadHint: {
        internalPressurePa: 5.0e6,
        boltPreloadN: 180_000,
        axialForceN: 0,
        inPlaneBendingMyNm: 0,
        outOfPlaneBendingMzNm: 0,
        torsionTxNm: 0,
      },
      density: { preset: "coarse" as const },
      pipeStubLengthM: null,
      wasmMemoryBudgetBytes: null,
    };
    const swMesh = await client.generateTet10Mesh(swMeshCfg);
    expect(swMesh.qualityAudit.swGapVerifiedUnfused).toBe(true);
    expect(swMesh.qualityAudit.invertedTetCount).toBe(0);

    const gmshPy = await client.generateGmshScript(swMeshCfg, "sw.msh");
    expect(gmshPy).toContain("gmsh.model.occ");

    const contact = await client.solve2StepContact(swMesh, {
      geometry: specSw,
      flangeYoungsModulusPa: 195.0e9,
      flangePoissonsRatio: 0.3,
      boltYoungsModulusPa: 200.0e9,
      totalBoltPreloadN: 180_000,
      internalPressurePa: 5.0e6,
      externalAxialForceN: 0,
      externalBendingMyNm: 0,
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      gasketLaw: DEFAULT_GASKET_LAW,
      maxContactIterations: 25,
      pcgTolerance: 1e-8,
      maxPcgIterations: 2000,
    });
    expect(contact.step1BoltSeating.equilibriumResidual).toBeLessThan(1e-9);
    expect(contact.step2Operating.equilibriumResidual).toBeLessThan(1e-9);

    const vp = flangeMeshToViewportArtifacts(swMesh, contact.step2Operating, 221e6, "test-sha");
    expect(vp.mesh.elementType).toBe("tet10");
    expect(vp.mesh.boundaryTriToElement.length).toBe(swMesh.boundaryTriIndices.length / 3);
    expect(vp.result.nodalVonMisesPaF32.length).toBe(swMesh.qualityAudit.nodeCount);

    const ccx = await client.exportCalculixDeck(swMesh, {
      jobName: "sw_2in",
      geometry: specSw,
      method: "elasticPlasticPara524",
      flangeMaterial: {
        materialName: "SA-105",
        youngsModulusPa: 195.0e9,
        poissonsRatio: 0.3,
        basicAllowableSmPa: 138.0e6,
        yieldStrengthSyPa: 221.0e6,
        ultimateTensileSuPa: 485.0e6,
        sourceCitation: "ASME II-D",
      },
      boltYoungsModulusPa: 200.0e9,
      boltPoissonsRatio: 0.3,
      boltYieldStrengthPa: 725.0e6,
      totalBoltPreloadN: 180_000,
      designPressurePa: 5.0e6,
      externalAxialForceN: 0,
      externalBendingMyNm: 0,
      externalBendingMzNm: 0,
      externalTorsionTxNm: 0,
      collapseLoadFactor: 2.4,
      gasketLaw: DEFAULT_GASKET_LAW,
    });
    expect(ccx.inpContent).toContain("*ELEMENT, TYPE=C3D10");

    const passSta = await client.parseCalculixSta(
      " 1 1 1 0 1.0 0.5 0.5\n 1 2 1 0 1.0 1.0 1.0\n 2 1 1 0 1.0 0.5 0.5\n 2 2 1 0 1.0 1.0 1.0",
      2.4,
    );
    expect(passSta.status).toBe("pass");
    expect(passSta.achievedLoadFactor).toBeCloseTo(2.4, 6);
  });

  it("Module 4: solves 2-body Flat-Face MMC + thermal expansion and adapts combined viewport", async () => {
    const client = makeClient();
    const specA = await client.buildSpecialPreset({
      kind: "flatFaceMmc",
      name: "FF MMC",
      bore_b_m: 0.2,
      bolt_circle_c_m: 0.3,
      outside_dia_a_m: 0.38,
      ring_thickness_t_m: 0.03,
      g0_m: 0.01,
      g1_m: 0.02,
      hub_length_h_m: 0.045,
      gasket_id_m: 0.22,
      gasket_od_m: 0.26,
      bolt_count: 8,
      bolt_size_in: "3/4",
    });
    const specB = await client.buildSpecialPreset({
      kind: "blind",
      name: "Blind B",
      outside_dia_a_m: 0.38,
      bolt_circle_c_m: 0.3,
      cover_thickness_t_m: 0.032,
      gasket_id_m: 0.22,
      gasket_od_m: 0.26,
      raised_face_height_m: 0.0,
      bolt_count: 8,
      bolt_size_in: "3/4",
    });
    const hint = {
      internalPressurePa: 2.0e6,
      boltPreloadN: 240_000,
      axialForceN: 0,
      inPlaneBendingMyNm: 0,
      outOfPlaneBendingMzNm: 0,
      torsionTxNm: 0,
    };
    const meshA = await client.generateSpecialMesh({
      spec: specA,
      sectorMode: "singleBoltHalfSector",
      loadHint: hint,
      density: { preset: "coarse" },
      mirrorToBodyB: false,
    });
    const meshB = await client.generateSpecialMesh({
      spec: specB,
      sectorMode: "singleBoltHalfSector",
      loadHint: hint,
      density: { preset: "coarse" },
      mirrorToBodyB: true,
    });
    const rep = await client.solveSpecialAssembly({
      bodyA: meshA,
      bodyBMating: meshB,
      config: {
        bodyAYoungsModulusPa: 183.0e9,
        bodyAPoissonsRatio: 0.3,
        bodyBYoungsModulusPa: 191.0e9,
        bodyBPoissonsRatio: 0.3,
        boltYoungsModulusPa: 200.0e9,
        boltCount: 8,
        singleBoltRootAreaM2: specA.singleBoltRootAreaM2,
        effectiveBoltLengthM: 0.065,
        totalBoltPreloadN: 240_000,
        internalPressurePa: 2.0e6,
        externalAxialForceN: 0,
        gasketLaw: DEFAULT_GASKET_LAW,
        outerMmc: { enabled: true, initialGapM: 0.0, contactStiffnessPaPerM: 5.0e13 },
        thermal: {
          ambientTempC: 20,
          bodyAOperatingTempC: 160,
          bodyAAlphaPerC: 16.5e-6,
          bodyBOperatingTempC: 140,
          bodyBAlphaPerC: 12.1e-6,
          boltOperatingTempC: 100,
          boltAlphaPerC: 12.0e-6,
        },
        maxContactIterations: 25,
      },
    });
    expect(rep.isTwoBodyAssembly).toBe(true);
    expect(rep.step2Operating.outerMmc.totalMmcReactionN).toBeGreaterThan(0);
    expect(rep.boltLoadDeltaN).toBeGreaterThan(0);

    const vp = specialAssemblyToViewportArtifacts(meshA, meshB, rep.step2Operating, 221e6);
    expect(vp.mesh.qualityStats.nodeCount).toBe(
      meshA.qualityAudit.nodeCount + meshB.qualityAudit.nodeCount,
    );
    expect(vp.result.nodalDisplacementF32.length).toBe(vp.mesh.qualityStats.nodeCount * 3);
  });

  it("Benchmarks live Rust/WASM WN-RF-NPS18-CL300 against reallakshman19/LAFEA-Empirical-WRC", async () => {
    const client = makeClient();
    const bench = await client.runLafeaBenchmark({ preset: "standard" });
    expect(bench.caseId).toBe("flange");
    expect(bench.viii2Report.overallVerdict.status).toBe("pass");
    expect(bench.contactReport.step1BoltSeating.equilibriumResidual).toBeLessThan(1e-9);
    expect(bench.contactReport.step2Operating.equilibriumResidual).toBeLessThan(1e-9);

    // Reference-equivalent loading: uniform gasket pressure and constant bolt load.
    const refGasket = bench.referenceLoadReport.step1BoltSeating.gasket;
    expect(refGasket.maxContactPressurePa / refGasket.minContactPressurePa).toBeLessThan(1.01);
    expect(bench.referenceLoadReport.step2Operating.boltPryingRatio).toBeCloseTo(1, 4);

    expect(bench.rows).toHaveLength(8);
    for (const row of bench.rows) {
      const label = `${row.loadStep} ${row.metricLabel}`;
      // Same geometry idealisation as the 3D mesh: solver agreement.
      expect(Math.abs(row.pctDiffVsMatched), `${label} vs matched`).toBeLessThan(5);
      // Published case, which also has the hub fillet and bolt holes the 3D mesh omits.
      const publishedLimit = row.metricLabel.startsWith("SR ") ? 20 : 8;
      expect(Math.abs(row.pctDiffVsCalculix), `${label} vs published`).toBeLessThan(publishedLimit);
    }

    console.info("[LAFEA-Empirical-WRC vs Rust/WASM Flange Benchmark]");
    for (const row of bench.rows) {
      console.info(
        `  ${row.loadStep} | ${row.metricLabel}: LAFEA App=${row.lafeaAppValue.toFixed(4)}, CCX=${row.lafeaCalculixValue.toFixed(4)}, matched=${row.matchedReferenceValue.toFixed(4)}, Rust/WASM 3D=${row.rustWasm3dValue.toFixed(4)} ${row.unit} (4.16=${row.asmeViii2416Value?.toFixed(2) ?? "N/A"})`,
      );
    }
  });
});
