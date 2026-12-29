import type {
  FeaResultPayload,
  FeaStudySpec,
  Generic3dDocument,
  MaterialSpec,
  ModalResultPayload,
  SolidKernelPort,
  StressLinearizationPayload,
  ThermalResultPayload,
  Vec3,
  VolumeMeshPayload,
  VolumetricSlicePayload,
  WorkerProgress,
} from "@g3d/core-contracts";
import type { PinnedFeaProbe, ViewportPickHit } from "@g3d/viewport-gpu";
import { lazy, Suspense } from "react";
import { PostProcessDrawer } from "./PostProcessDrawer";
import type { SimulationActions } from "./SimulateInspector";
import type { SlicePlaneState } from "./VolumetricSlicePanel";

const SimulateInspector = lazy(() =>
  import("./SimulateInspector").then((m) => ({ default: m.SimulateInspector })),
);

export interface SimulateRightPaneProps {
  doc: Generic3dDocument;
  selectedHit: ViewportPickHit | null;
  kernel?: SolidKernelPort;
  study: FeaStudySpec;
  progress: WorkerProgress | null;
  errorText: string | null;
  activeMesh: VolumeMeshPayload | null;
  activeResult: FeaResultPayload | null;
  activeModal: ModalResultPayload | null;
  activeThermal: ThermalResultPayload | null;
  deformScale: number;
  simRunning: boolean;
  simulationActions?: SimulationActions;
  sliceState: SlicePlaneState;
  activeSlice: VolumetricSlicePayload | null;
  sliceBusy: boolean;
  linearization: StressLinearizationPayload | null;
  linBusy: boolean;
  linError: string | null;
  pinnedProbes: PinnedFeaProbe[];
  pinModeEnabled: boolean;
  onChooseFace: (hit: ViewportPickHit) => void;
  onStudyChange: (next: FeaStudySpec) => void;
  onRunSimulation: () => void;
  onCancelSimulation: () => void;
  onAssignMaterial: (material: MaterialSpec) => void;
  onSliceChange: (next: SlicePlaneState) => void;
  onRunLinearization: (a: Vec3, b: Vec3, numSamples: number) => void;
  onTogglePinMode: (enabled: boolean) => void;
  onRenamePin: (id: string, label: string) => void;
  onRemovePin: (id: string) => void;
  onClearPins: () => void;
}

export function SimulateRightPane(p: SimulateRightPaneProps) {
  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <Suspense fallback={<p className="p-3 text-xs text-slate-400">Loading analysis inspector...</p>}>
        <SimulateInspector
          doc={p.doc}
          selectedHit={p.selectedHit}
          kernel={p.kernel}
          onChooseFace={p.onChooseFace}
          study={p.study}
          progress={p.progress}
          errorText={p.errorText}
          activeMesh={p.activeMesh}
          activeResult={p.activeResult}
          activeThermal={p.activeThermal}
          simRunning={p.simRunning}
          evaluateSphericalWrc={p.simulationActions?.evaluateSphericalWrc}
          exportQuadraticSpool={p.simulationActions?.exportQuadraticSpool}
          inspectQuadraticCad={p.simulationActions?.inspectQuadraticCad}
          exportQuadraticShoe={p.simulationActions?.exportQuadraticShoe}
          exportQuadraticTrunnion={p.simulationActions?.exportQuadraticTrunnion}
          solveQuadratic={p.simulationActions?.solveQuadratic}
          exportBonded={p.simulationActions?.exportBonded}
          onStudyChange={p.onStudyChange}
          onRunSimulation={p.onRunSimulation}
          onCancelSimulation={p.onCancelSimulation}
          onAssignMaterial={p.onAssignMaterial}
        />
      </Suspense>
      {p.activeMesh && (
        <PostProcessDrawer
          doc={p.doc}
          study={p.study}
          mesh={p.activeMesh}
          staticResult={p.activeResult}
          modalResult={p.activeModal}
          thermalResult={p.activeThermal}
          deformScale={p.deformScale}
          sliceState={p.sliceState}
          activeSlice={p.activeSlice}
          sliceBusy={p.sliceBusy}
          onSliceChange={p.onSliceChange}
          linearization={p.linearization}
          linBusy={p.linBusy}
          linError={p.linError}
          onRunLinearization={p.onRunLinearization}
          pinnedProbes={p.pinnedProbes}
          pinModeEnabled={p.pinModeEnabled}
          onTogglePinMode={p.onTogglePinMode}
          onRenamePin={p.onRenamePin}
          onRemovePin={p.onRemovePin}
          onClearPins={p.onClearPins}
        />
      )}
    </div>
  );
}
