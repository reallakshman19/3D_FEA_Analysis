import { createDefaultDocument, DEFAULT_MATERIAL_ID, validateDocument, type VolumeMeshPayload } from "@g3d/core-contracts";
import { exportCalculixInp, exportParaViewVtu } from "@g3d/exporter-fea";
import { buildRustGeneralShellConfig, buildRustShellNozzleConfig, buildRustSolveConfig, buildRustThermalConfig, evaluateWrc537Cylindrical } from "@g3d/solver-fea";
import { describe, expect, it } from "vitest";
import { findMaterialPreset, resolveAllowableStressPa } from "../src/ui/materialLibrary";
import { wrcLoadsToWorldWrench } from "../src/ui/pvNozzleBuilder";
import { applyFormulationChange, applyPvCreateToStudy, resolveStudyFormulation, syncStudyForAnalysisType } from "../src/ui/studioHelpers";
import {
  buildPvScenarioPreset,
  buildPvSolidNodes,
  makeDefaultPvSpec,
  PV_SCENARIO_META,
  readPvSpecFromNode,
  type PvComponentKind,
} from "../src/ui/pvPipingBuilder";
import {
  computeAsmePvCheck,
  computePipeEndCapThrustN,
  eulerDegToQuat,
  formatPressure,
  lookupPipeDimensionsM,
  paToPressure,
  pressureToPa,
  quatToEulerDeg,
} from "../src/ui/pvPipingLibrary";

describe("Pressure Vessel & Piping Domain Library and Revamped Studio", () => {
  it("resolves ASME B36.10M pipe schedules and converts engineering pressure units accurately", () => {
    const nps6 = lookupPipeDimensionsM('6"', "Sch 40");
    expect(nps6.odM).toBeCloseTo(0.1683, 4);
    expect(nps6.wtM).toBeCloseTo(0.00711, 5);
    expect(nps6.idM).toBeCloseTo(0.1683 - 2 * 0.00711, 5);

    const nps8 = lookupPipeDimensionsM('8"', "Sch 80");
    expect(nps8.odM).toBeCloseTo(0.2191, 4);
    expect(nps8.wtM).toBeCloseTo(0.0127, 4);

    expect(pressureToPa(25, "bar")).toBeCloseTo(2.5e6, 2);
    expect(paToPressure(2.5e6, "psi")).toBeCloseTo(362.594, 1);
    expect(formatPressure(1.5e6, "bar", 1)).toBe("15.0 bar");
    expect(computePipeEndCapThrustN(1e6, 0.2)).toBeCloseTo(Math.PI * 0.01 * 1e6, 1);
  });

  it("evaluates ASME VIII-1 UG-27, UG-32(d), and B31.3 minimum wall checks including failure falsifier", () => {
    const sa516 = findMaterialPreset("mat_sa516_70");
    const sAllow = resolveAllowableStressPa(sa516);
    expect(sAllow).toBeCloseTo(138e6, 1);

    const passShell = computeAsmePvCheck({
      basis: "ug27_shell",
      innerDiameterM: 0.5,
      wallThicknessM: 0.016,
      designPressurePa: 2.5e6,
      allowableStressPa: sAllow,
      jointEfficiency: 0.85,
      corrosionAllowanceM: 0.0015,
    });
    expect(passShell.pass).toBe(true);
    expect(passShell.mawpPa).toBeGreaterThan(2.5e6);

    const failThinWall = computeAsmePvCheck({
      basis: "ug32_ellipsoidal",
      innerDiameterM: 1.2,
      wallThicknessM: 0.004,
      designPressurePa: 4.0e6,
      allowableStressPa: sAllow,
      jointEfficiency: 0.85,
      corrosionAllowanceM: 0.0015,
    });
    expect(failThinWall.pass).toBe(false);
    expect(failThinWall.utilizationRatio).toBeGreaterThan(1.0);
  });

  it("round-trips Euler orientation angles cleanly via quaternions", () => {
    for (const [rx, ry, rz] of [[0, 45, -90], [25, 40, -65], [-30, 0, 90]] as const) {
      const q = eulerDegToQuat(rx, ry, rz);
      const e = quatToEulerDeg(q);
      expect(e[0]).toBeCloseTo(rx, 3);
      expect(e[1]).toBeCloseTo(ry, 3);
      expect(e[2]).toBeCloseTo(rz, 3);
    }
  });

  it("constructs all 6 PV & piping components and round-trips spec metadata", () => {
    const kinds: PvComponentKind[] = [
      "pipe_spool",
      "weld_flange",
      "concentric_reducer",
      "pressure_vessel",
      "pipe_elbow_90",
      "nozzle_tee",
      "nozzle_on_shell",
    ];
    for (const kind of kinds) {
      const spec = makeDefaultPvSpec(kind);
      const doc = createDefaultDocument("Test PV");
      const built = buildPvSolidNodes(spec, `test_${kind}`, DEFAULT_MATERIAL_ID);
      for (const n of built.nodes) doc.nodes[n.id] = n;
      doc.rootNodeIds = built.nodes.map((n) => n.id);

      const check = validateDocument(doc);
      expect(check.ok).toBe(true);

      const rootNode = doc.nodes[built.rootNodeId];
      expect(rootNode).toBeDefined();
      const restored = readPvSpecFromNode(rootNode);
      expect(restored?.kind).toBe(kind);
      expect(restored?.innerDiameterM).toBeCloseTo(spec.innerDiameterM, 6);
    }
  });

  it("builds valid schema documents and Rust solver configs for all PV & piping scenarios", () => {
    expect(PV_SCENARIO_META.length).toBe(4);
    for (const meta of PV_SCENARIO_META) {
      const bundle = buildPvScenarioPreset(meta.id);
      const check = validateDocument(bundle.document);
      expect(check.ok).toBe(true);
      expect(bundle.study.targetNodeIds.length).toBeGreaterThan(0);
    }

    const steam = buildPvScenarioPreset("pv_pipe_thermal_expansion");
    const mockMesh: VolumeMeshPayload = {
      nodeCoordsF64: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      elementConn: new Int32Array([0, 1, 2, 3]),
      elementType: "tet4",
      boundaryTriIndices: new Uint32Array([0, 1, 2]),
      boundaryTriToElement: new Uint32Array([0]),
      elementQuality: new Float32Array([0.9]),
      physicalGroups: [
        { tag: 1, name: "face_1", dim: 2, nodeIndices: new Uint32Array([0, 1, 2]), surfaceTris: new Uint32Array([0, 1, 2]), nodesPerSurfaceTri: 3 },
        { tag: 2, name: "face_2", dim: 2, nodeIndices: new Uint32Array([0, 2, 3]), surfaceTris: new Uint32Array([0, 2, 3]), nodesPerSurfaceTri: 3 },
        { tag: 3, name: "face_3", dim: 2, nodeIndices: new Uint32Array([0, 1, 3]), surfaceTris: new Uint32Array([0, 1, 3]), nodesPerSurfaceTri: 3 },
        { tag: 4, name: "face_4", dim: 2, nodeIndices: new Uint32Array([1, 2, 3]), surfaceTris: new Uint32Array([1, 2, 3]), nodesPerSurfaceTri: 3 },
      ],
      qualityStats: { elementCount: 1, nodeCount: 4, minScaledJacobian: 0.9, maxAspectRatio: 1.2, invertedElementCount: 0 },
    };

    const therm = buildRustThermalConfig(steam.document, steam.study, mockMesh);
    expect(therm.conductivity_w_mk).toBeCloseTo(50, 2);
    expect(therm.boundaries.length).toBe(2);

    const staticCfg = buildRustSolveConfig(steam.document, steam.study, mockMesh, new Float64Array([260, 220, 200, 260]));
    expect(staticCfg.loads.length).toBe(2);
    expect(staticCfg.thermal_field?.reference_temp).toBe(20);
  });

  it("reproduces WRC 537 Example 1 analytical stresses and maps 6-DOF wrench and Shell FE configs", () => {
    const ex1 = buildPvScenarioPreset("pv_wrc537_ex1");
    expect(ex1.study.analysisType).toBe("linear_static");
    expect(resolveStudyFormulation(ex1.study)).toBe("shell_5dof");
    expect(ex1.study.meshSettings.useWrcPolarBenchmark).toBe(true);
    const sh = ex1.study.shellNozzleSettings!;
    expect(sh.shellOdM).toBeCloseTo(1.0, 5);
    expect(sh.shellThicknessM).toBeCloseTo(0.012, 5);
    expect(sh.cylinderLengthM).toBeCloseTo(3.0, 5);
    expect(sh.attachmentOdM).toBeCloseTo(0.2191, 5);

    const wrc = evaluateWrc537Cylindrical({
      shellOdM: sh.shellOdM,
      shellThicknessM: sh.shellThicknessM,
      corrosionAllowanceM: sh.corrosionAllowanceM,
      attachmentOdM: sh.attachmentOdM,
      loads: sh.wrcLoads,
      coordinate: "LINEAR_GAMMA",
    });
    expect(wrc.ok).toBe(true);
    expect(wrc.rmM).toBeCloseTo(0.494, 5);
    expect(wrc.gamma).toBeCloseTo(41.1667, 3);
    expect(wrc.beta).toBeCloseTo(0.19404, 4);
    expect(wrc.governingLocation).toBe("Du");
    expect(wrc.governingSiMpa!).toBeCloseTo(62.699, 2);
    expect(wrc.governingPlMpa!).toBeCloseTo(20.819, 2);
    expect(wrc.rows.find((r) => r.location === "Au")?.stressIntensityMpa).toBeCloseTo(59.246, 2);
    expect(wrc.rows.find((r) => r.location === "Cu")?.stressIntensityMpa).toBeCloseTo(48.338, 2);

    const rustShell = buildRustShellNozzleConfig(ex1.document, ex1.study);
    expect(rustShell.elasticModulusPa).toBeCloseTo(200e9, 0);
    expect(rustShell.wrcLoads.Mc).toBe(1500);

    const wrench = wrcLoadsToWorldWrench(sh.wrcLoads, 0);
    expect(wrench.forceN).toEqual([800, 2000, 500]);
    expect(wrench.momentNm).toEqual([-1500, -1000, 2500]);

    const wrenchDoc = buildPvScenarioPreset("pv_vessel_hydrotest");
    const mockMesh: VolumeMeshPayload = {
      nodeCoordsF64: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      elementConn: new Int32Array([0, 1, 2, 3]),
      elementType: "tet4",
      boundaryTriIndices: new Uint32Array([0, 1, 2]),
      boundaryTriToElement: new Uint32Array([0]),
      elementQuality: new Float32Array([0.9]),
      physicalGroups: [
        { tag: 2, name: "face_2", dim: 2, nodeIndices: new Uint32Array([0, 2, 3]), surfaceTris: new Uint32Array([0, 2, 3]), nodesPerSurfaceTri: 3 },
      ],
      qualityStats: { elementCount: 1, nodeCount: 4, minScaledJacobian: 0.9, maxAspectRatio: 1.2, invertedElementCount: 0 },
    };
    const wStudy = {
      ...wrenchDoc.study,
      loads: [{ id: "lw", kind: "wrench" as const, targets: [{ nodeId: wrenchDoc.study.targetNodeIds[0], kind: "face" as const, entityId: 2 }], ...wrench }],
    };
    expect(() => buildRustSolveConfig(wrenchDoc.document, wStudy, mockMesh)).toThrow(/c_drain_anchor.*face 22/);
    const supportedMesh: VolumeMeshPayload = {
      ...mockMesh,
      physicalGroups: [...mockMesh.physicalGroups, { tag: 22, name: "face_22", dim: 2, nodeIndices: Uint32Array.of(0, 1, 2) }],
    };
    const wCfg = buildRustSolveConfig(wrenchDoc.document, wStudy, supportedMesh);
    expect(wCfg.constraints).toMatchObject([{ kind: "fixed", node_indices: [0, 1, 2] }]);
    expect(wCfg.loads[0]).toMatchObject({ kind: "force_and_moment", force_n: [800, 2000, 500], moment_nm: [-1500, -1000, 2500] });
  });

  it("auto-selects 5-DOF Shell for thin PV equipment (gamma > 15), switches formulations cleanly, and adapts Tri3 shell configs and exports", () => {
    const hydro = buildPvScenarioPreset("pv_vessel_hydrotest");
    expect(resolveStudyFormulation(hydro.study)).toBe("shell_5dof");
    expect(hydro.study.meshSettings.shellThicknessM).toBeCloseTo(0.016, 5);

    const toggledTet10 = applyFormulationChange(hydro.document, hydro.study, "tet10");
    expect(resolveStudyFormulation(toggledTet10)).toBe("tet10");
    expect(toggledTet10.meshSettings.elementOrder).toBe(2);

    const toggledTet4 = applyFormulationChange(hydro.document, toggledTet10, "tet4");
    expect(resolveStudyFormulation(toggledTet4)).toBe("tet4");
    expect(toggledTet4.meshSettings.elementOrder).toBe(1);

    const syncedBack = syncStudyForAnalysisType(hydro.document, applyFormulationChange(hydro.document, toggledTet4, "shell_5dof"), "linear_static");
    expect(resolveStudyFormulation(syncedBack)).toBe("shell_5dof");

    const ex1 = buildPvScenarioPreset("pv_wrc537_ex1");
    const ex1Tet10 = applyFormulationChange(ex1.document, ex1.study, "tet10");
    const ex1BackToShell = applyFormulationChange(ex1.document, ex1Tet10, "shell_5dof");
    expect(ex1BackToShell.meshSettings.useWrcPolarBenchmark).toBe(true);

    const thickFlangeSpec = makeDefaultPvSpec("weld_flange");
    const afterFlange = applyPvCreateToStudy(hydro.document, hydro.study, thickFlangeSpec, hydro.study.targetNodeIds[0]);
    expect(afterFlange.meshSettings.formulation).not.toBe("shell_5dof");

    const thinTeeSpec = { ...makeDefaultPvSpec("nozzle_tee"), innerDiameterM: 0.6, wallThicknessM: 0.008 };
    const afterThinTee = applyPvCreateToStudy(hydro.document, afterFlange, thinTeeSpec, hydro.study.targetNodeIds[0]);
    expect(resolveStudyFormulation(afterThinTee)).toBe("shell_5dof");
    expect(afterThinTee.meshSettings.useWrcPolarBenchmark).toBe(false);

    const triShellMesh: VolumeMeshPayload = {
      nodeCoordsF64: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      elementConn: new Int32Array([]),
      elementType: "tet4",
      boundaryTriIndices: new Uint32Array([0, 1, 2]),
      boundaryTriToElement: new Uint32Array([0]),
      elementQuality: new Float32Array([1]),
      physicalGroups: [
        { tag: 22, name: "face_22", dim: 2, nodeIndices: new Uint32Array([0, 1]), surfaceTris: new Uint32Array([]), edgeSegments: new Uint32Array([0, 1]), nodesPerSurfaceTri: 3 },
        { tag: 2, name: "face_2", dim: 2, nodeIndices: new Uint32Array([0, 1, 2]), surfaceTris: new Uint32Array([0, 1, 2]), shellOutwardPressure: true, nodesPerSurfaceTri: 3 },
      ],
      shellMeta: { isShellMesh: true, defaultThicknessM: 0.016 },
      qualityStats: { elementCount: 1, nodeCount: 3, minScaledJacobian: 1.0, maxAspectRatio: 1.0, invertedElementCount: 0 },
    };
    expect(() => buildRustGeneralShellConfig(hydro.document, hydro.study, triShellMesh)).toThrow(/l_shell_p.*face 1/);
    const [pressure] = hydro.study.loads;
    if (pressure.kind !== "pressure") throw new Error("Expected vessel pressure.");
    const mappedStudy = { ...hydro.study, loads: [{ ...pressure, targets: pressure.targets.filter(target => target.entityId === 2) }] };
    const genCfg = buildRustGeneralShellConfig(hydro.document, mappedStudy, triShellMesh);
    expect(genCfg.default_thickness_m).toBeCloseTo(0.016, 5);
    expect(genCfg.loads[0]).toMatchObject({ kind: "pressure", pressure_pa: 2.5e6, along_normal: true });

    const inp = exportCalculixInp(hydro.document, hydro.study, triShellMesh);
    expect(inp).toContain("*ELEMENT, TYPE=S3, ELSET=EALL");
    expect(inp).toContain("GEOMETRY_ONLY");
    expect(inp).not.toContain("*STEP");
    const vtu = exportParaViewVtu(triShellMesh);
    expect(vtu).toContain("NumberOfCells=\"1\"");
    expect(vtu).toContain("5");
  });
});
