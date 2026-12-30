import { OcctKernelClient } from "@g3d/kernel-occt";
import { useEffect, useMemo } from "react";
import { App } from "../App";
import { getFlangeUiActions } from "./lazyFlange";
import { registerOfflineServiceWorker } from "./registerSw";
import { createSimulationBridge } from "./simulationBridge";

export function StudioRoot() {
  const kernel = useMemo(() => new OcctKernelClient(), []);
  const simulationActions = useMemo(() => createSimulationBridge(kernel), [kernel]);

  const loadFlangeActions = useMemo(() => () => getFlangeUiActions(kernel), [kernel]);

  useEffect(() => {
    registerOfflineServiceWorker();
    return () => { void kernel.dispose(); };
  }, [kernel]);

  return (
    <App
      kernel={kernel}
      simulationActions={simulationActions}
      loadFlangeActions={loadFlangeActions}
    />
  );
}
