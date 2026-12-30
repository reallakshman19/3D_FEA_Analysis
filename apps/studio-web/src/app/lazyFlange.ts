import type {
  FlangeContactStepResult,
  FlangeGeometrySpec,
  FlangeTet10Mesh,
  FlangeUiActions,
  SpecialAssemblyStepResult,
} from "@g3d/core-contracts";

let cachedActions: Promise<FlangeUiActions> | null = null;

/** Lazily loads `@g3d/flange-analysis` + its Rust WASM worker only when entering the Flange Analysis tab. */
export function getFlangeUiActions(kernel: { exportFlangeStep(spec: FlangeGeometrySpec): Promise<Uint8Array> }): Promise<FlangeUiActions> {
  if (!cachedActions) {
    cachedActions = import("@g3d/flange-analysis").then((mod) => {
      const client = new mod.FlangeAnalysisClient();
      return {
        listCatalogFlanges: () => client.listCatalogFlanges(),
        listReferenceTables: () => client.listReferenceTables(),
        resolveCatalogFlange: (req) => client.resolveCatalogFlange(req),
        ratedWorkingPressure: (cls, group, tempC) => client.ratedWorkingPressure(cls, group, tempC),
        evaluateViii2416: (input) => client.evaluateViii2416(input),
        sizeWeldNeckFlange: (req) => client.sizeWeldNeckFlange(req),
        estimateMeshMemory: (cfg) => client.estimateMeshMemory(cfg),
        generateTet10Mesh: (cfg) => client.generateTet10Mesh(cfg),
        buildOcctRecipe: (cfg) => client.buildOcctRecipe(cfg),
        generateGmshScript: (cfg, outMshPath) => client.generateGmshScript(cfg, outMshPath),
        solve2StepContact: (mesh, config) => client.solve2StepContact(mesh, config),
        exportCalculixDeck: (mesh, config) => client.exportCalculixDeck(mesh, config),
        parseCalculixSta: (staText, requiredLoadFactor) =>
          client.parseCalculixSta(staText, requiredLoadFactor),
        buildSpecialPreset: (req) => client.buildSpecialPreset(req),
        generateSpecialMesh: (req) => client.generateSpecialMesh(req),
        solveSpecialAssembly: (req) => client.solveSpecialAssembly(req),
        generateSpecialOccScript: (bodyA, bodyB, sectorMode, loadHint, outMshPath) =>
          client.generateSpecialOccScript(bodyA, bodyB, sectorMode, loadHint, outMshPath),
        exportSpecialCcx: (req) => client.exportSpecialCcx(req),
        runLafeaBenchmark: (density) => client.runLafeaBenchmark(density),
        dispose: () => client.dispose(),
        exportFlangeStep: (spec) => kernel.exportFlangeStep(spec),
        buildMeshOnlyArtifacts: (mesh: FlangeTet10Mesh) => mod.flangeMeshOnlyArtifacts(mesh),
        buildViewportArtifacts: (
          mesh: FlangeTet10Mesh,
          step: FlangeContactStepResult,
          yieldStrengthPa?: number,
        ) => mod.flangeMeshToViewportArtifacts(mesh, step, yieldStrengthPa),
        buildSpecialViewportArtifacts: (
          bodyA: FlangeTet10Mesh,
          bodyBMating: FlangeTet10Mesh | null,
          step: SpecialAssemblyStepResult,
          yieldStrengthPa?: number,
        ) => mod.specialAssemblyToViewportArtifacts(bodyA, bodyBMating, step, yieldStrengthPa),
      };
    });
  }
  return cachedActions;
}
