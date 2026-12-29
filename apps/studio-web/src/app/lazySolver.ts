import type { FeaSolverPort } from "@g3d/core-contracts";

let cachedSolver: Promise<FeaSolverPort> | null = null;

export function loadSolverOnDemand(): Promise<FeaSolverPort> {
  if (!cachedSolver) {
    cachedSolver = import("@g3d/solver-fea").then(async ({ FeaSolverClient }) => {
      const candidate = new URLSearchParams(location.search).get("kernel")==="current-source";
      const client = new FeaSolverClient(candidate?new URL("./quadratic-runtime/manifest.json",document.baseURI).href:undefined);
      await client.init();
      return client;
    });
  }
  return cachedSolver;
}
