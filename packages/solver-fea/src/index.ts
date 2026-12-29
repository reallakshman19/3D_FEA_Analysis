export { FeaSolverClient } from "./feaSolverClient";
export {
  auditStudyPreFlight,
  BROWSER_PEAK_RAM_BUDGET_BYTES,
  DIRECT_SOLVER_DOF_CUTOFF,
  estimateStudyMemory,
  resolveStudyMaterial,
} from "./memoryEstimator";
export {
  buildRustGeneralShellConfig,
  buildRustModalConfig,
  buildRustShellNozzleConfig,
  buildRustSolveConfig,
  buildRustThermalConfig,
} from "./rustConfigAdapter";
export {
  evaluateWrc537Cylindrical,
  WRC_LOCATIONS,
  type WrcCylindricalEvaluation,
  type WrcCylindricalInput,
  type WrcCylindricalPoint,
  type WrcLocation,
} from "./wrc537Cylindrical";
export {evaluateWrc537Spherical,type SphereWrcInput,type SphereWrcPoint} from "./wrc537Spherical";

export {solveQuadraticBrowser} from "./quadraticBrowserClient";
