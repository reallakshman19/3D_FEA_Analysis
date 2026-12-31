import type { BooleanKind, DisplayUnit, FeaAnalysisType, FeaElementFormulation } from "@g3d/core-contracts";
import { DEMO_PRESET_META, type DemoPresetId } from "./demoModels";
import { PV_SCENARIO_META, type PvComponentKind, type PvScenarioId } from "./pvPipingBuilder";

export type WorkspaceTab = "model" | "simulate" | "flange" | "shoe" | "trunnion" | "vessel";
export type PrimitiveCreateKind = "box" | "cylinder" | "sphere" | "cone" | "torus";
export type ModifierCreateKind = "fillet" | "chamfer" | "shell" | "mirror" | "linearPattern";

export interface StudioRibbonProps {
  appName: string;
  workspace: WorkspaceTab;
  displayUnit: DisplayUnit;
  dirty: boolean;
  canBoolean: boolean;
  hasSelection: boolean;
  analysisType: FeaAnalysisType;
  formulation: FeaElementFormulation;
  simRunning: boolean;
  hasMesh: boolean;
  diagnosticsOpen: boolean;
  onSwitchWorkspace: (next: WorkspaceTab) => void;
  onChangeUnit: (unit: DisplayUnit) => void;
  onCreatePrimitive: (kind: PrimitiveCreateKind) => void;
  onOpenEquipmentBuilder?: () => void;
  onQuickCreatePv?: (kind: PvComponentKind) => void;
  onCreateBoolean: (op: BooleanKind) => void;
  onAddModifier: (kind: ModifierCreateKind) => void;
  onLoadDemo: (id: DemoPresetId) => void;
  onLoadPvScenario?: (id: PvScenarioId) => void;
  onOpenSketcher?: () => void;
  onTriggerImport?: () => void;
  onChangeAnalysisType: (type: FeaAnalysisType) => void;
  onChangeFormulation: (formulation: FeaElementFormulation) => void;
  onRunSimulation: () => void;
  onCancelSimulation: () => void;
  onExportStep: () => void;
  onExportInp: () => void;
  onExportVtu: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onToggleDiagnostics: () => void;
  onOpenLicences: () => void;
}

const BTN = "rounded px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-35";

export function StudioRibbon(props: StudioRibbonProps) {
  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-xs select-none">
      {/* Left: Brand + Workspace Tabs + Undo/Redo + Scenarios */}
      <div className="flex items-center gap-2">
        <span className="font-semibold tracking-tight text-white">{props.appName}</span>
        <span className="rounded bg-amber-950 px-1.5 text-[10px] text-amber-200">DEVELOPMENT PREVIEW{new URLSearchParams(location.search).get("kernel")==="current-source"?" · CURRENT-SOURCE ST CANDIDATE":""}</span>
        <div className="flex overflow-hidden rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("model")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "model" ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Model
          </button>
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("simulate")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "simulate" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Simulate
          </button>
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("flange")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "flange" ? "bg-violet-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Flange Analysis
          </button>
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("shoe")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "shoe" ? "bg-sky-700 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Shoe
          </button>
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("trunnion")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "trunnion" ? "bg-sky-700 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Pipe and Trunnion
          </button>
          <button
            type="button"
            onClick={() => props.onSwitchWorkspace("vessel")}
            className={`rounded px-2.5 py-0.5 font-medium ${props.workspace === "vessel" ? "bg-sky-700 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Pressure Vessel
          </button>
        </div>

        <div className="mx-0.5 h-4 w-px bg-slate-800" />
        <button type="button" onClick={props.onUndo} title="Undo (Ctrl+Z)" className={`${BTN} bg-slate-800 text-slate-200 hover:bg-slate-700`}>Undo</button>
        <button type="button" onClick={props.onRedo} title="Redo (Ctrl+Y)" className={`${BTN} bg-slate-800 text-slate-200 hover:bg-slate-700`}>Redo</button>

        <select
          aria-label="Load demo model"
          defaultValue=""
          onChange={(e) => {
            const val = e.target.value;
            if (!val) return;
            if (val.startsWith("pv_")) props.onLoadPvScenario?.(val as PvScenarioId);
            else props.onLoadDemo(val as DemoPresetId);
            e.target.value = "";
          }}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-sky-300"
        >
          <option value="" disabled>Load Demo...</option>
          <optgroup label="Pressure Vessel &amp; Piping">
            {PV_SCENARIO_META.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </optgroup>
          <optgroup label="General Mechanics">
            {DEMO_PRESET_META.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </optgroup>
        </select>
      </div>

      {/* Center: Context-sensitive Command Ribbon */}
      {props.workspace === "model" ? (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={props.onOpenEquipmentBuilder} className={`${BTN} bg-sky-600 text-white hover:bg-sky-500`}>
            + PV / Piping
          </button>
          <button type="button" onClick={() => props.onQuickCreatePv?.("pipe_spool")} className={`${BTN} bg-slate-800 text-sky-300 hover:bg-slate-700`}>
            + Pipe
          </button>
          <button type="button" onClick={() => props.onQuickCreatePv?.("pressure_vessel")} className={`${BTN} bg-slate-800 text-sky-300 hover:bg-slate-700`}>
            + Vessel
          </button>
          <button type="button" onClick={props.onOpenSketcher} className={`${BTN} bg-emerald-700/85 text-white hover:bg-emerald-600`}>2D Sketch</button>
          <button type="button" onClick={props.onTriggerImport} className={`${BTN} bg-slate-800 text-slate-200 hover:bg-slate-700`}>Import</button>

          <select
            aria-label="Add raw shape"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) {
                props.onCreatePrimitive(e.target.value as PrimitiveCreateKind);
                e.target.value = "";
              }
            }}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-300"
          >
            <option value="" disabled>+ Raw Shape</option>
            <option value="box">Box</option>
            <option value="cylinder">Cylinder</option>
            <option value="sphere">Sphere</option>
            <option value="cone">Cone</option>
            <option value="torus">Torus</option>
          </select>

          <span className="mx-1 h-4 w-px bg-slate-800" />
          <span className="mr-1 text-[10px] uppercase tracking-wider text-slate-500">Boolean</span>
          {(["union", "subtract", "intersect"] as const).map((op) => (
            <button key={op} type="button" disabled={!props.canBoolean} onClick={() => props.onCreateBoolean(op)}
              title="Select 2+ bodies in Feature Tree (Ctrl+Click)"
              className={`${BTN} bg-indigo-700/80 text-white hover:bg-indigo-600 capitalize`}>
              {op}
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-slate-800" />
          <span className="mr-1 text-[10px] uppercase tracking-wider text-slate-500">Modify</span>
          {(["fillet", "chamfer", "shell", "mirror", "linearPattern"] as const).map((m) => (
            <button key={m} type="button" disabled={!props.hasSelection} onClick={() => props.onAddModifier(m)}
              className={`${BTN} bg-slate-800 text-slate-200 hover:bg-slate-700`}>
              {m === "linearPattern" ? "Pattern" : m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      ) : props.workspace === "flange" ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded bg-violet-950/80 px-2 py-0.5 font-medium text-violet-200">
            Rust/WASM Flange Workbench
          </span>
          <span className="text-slate-400">
            ASME B16.5/B16.47 · API 6A · VIII-2 Para. 4.16 · 3D Tet10 Contact · Special MMC · LAFEA Benchmark
          </span>
        </div>
      ) : props.workspace === "shoe" ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded bg-sky-950/80 px-2 py-0.5 font-medium text-sky-200">
            2D Pipe Shoe Drawing &amp; Templates
          </span>
          <span className="text-slate-400">
            Drag points or click sizes · Starters, pads, custom plates &amp; weld profiles
          </span>
        </div>
      ) : props.workspace === "trunnion" ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded bg-sky-950/80 px-2 py-0.5 font-medium text-sky-200">
            2D Pipe &amp; Trunnion Drawing &amp; Templates
          </span>
          <span className="text-slate-400">
            Trunnions, branches, wrapped/round pads, straight pipes, reducers &amp; 90° elbows
          </span>
        </div>
      ) : props.workspace === "vessel" ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded bg-sky-950/80 px-2 py-0.5 font-medium text-sky-200">
            2D Pressure Vessel Drawing &amp; Templates
          </span>
          <span className="text-slate-400">
            Closed vessels, heads &amp; curved-shell nozzles, lugs, round pads &amp; skirt junction
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-slate-500">Study</span>
          <select
            aria-label="Analysis study type"
            value={props.analysisType === "shell_nozzle" ? "linear_static" : props.analysisType}
            onChange={(e) => props.onChangeAnalysisType(e.target.value as FeaAnalysisType)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-medium text-emerald-300"
          >
            <option value="linear_static">Linear Static</option>
            <option value="modal">Modal Frequencies</option>
            <option value="buckling">Linear Buckling</option>
            <option value="thermal_steady">Steady-State Thermal</option>
            <option value="coupled_thermal_static">Coupled Thermal-Stress</option>
          </select>

          <select
            aria-label="Solver element formulation"
            value={props.formulation}
            disabled={props.simRunning}
            onChange={(e) => props.onChangeFormulation(e.target.value as FeaElementFormulation)}
            title="Switch between 5-DOF Thin Shell (CST+DKT) and 3D Solid (Tet10 / Tet4)"
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-medium text-sky-300 disabled:opacity-45"
          >
            <option value="shell_5dof">5-DOF Shell (CST+DKT)</option>
            <option value="tet10">3D Solid Tet10</option>
            <option value="tet4">3D Solid Tet4 (Draft)</option>
          </select>

          <button
            type="button"
            disabled={props.simRunning}
            onClick={props.onRunSimulation}
            className={`${BTN} bg-emerald-600 px-3 text-white hover:bg-emerald-500`}
          >
            {props.simRunning ? "Solving..." : props.formulation === "shell_5dof" && (props.analysisType === "linear_static" || props.analysisType === "shell_nozzle") ? "Solve Shell FE" : "Mesh & Solve"}
          </button>
          {props.simRunning && (
            <button type="button" onClick={props.onCancelSimulation} className={`${BTN} bg-rose-600 text-white hover:bg-rose-500`}>
              Cancel
            </button>
          )}

          <span className="mx-1 h-4 w-px bg-slate-800" />
          <button type="button" onClick={props.onExportStep} className={`${BTN} bg-slate-800 font-mono text-slate-200 hover:bg-slate-700`}>.STEP</button>
          <button type="button" disabled={!props.hasMesh} onClick={props.onExportInp} className={`${BTN} bg-slate-800 font-mono text-slate-200 hover:bg-slate-700`}>.INP</button>
          <button type="button" disabled={!props.hasMesh} onClick={props.onExportVtu} className={`${BTN} bg-slate-800 font-mono text-slate-200 hover:bg-slate-700`}>.VTU</button>
        </div>
      )}

      {/* Right: Units, Save, Diagnostics & Licences */}
      <div className="flex items-center gap-1.5">
        <select
          aria-label="Display units"
          value={props.displayUnit}
          onChange={(e) => props.onChangeUnit(e.target.value as DisplayUnit)}
          className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-200"
        >
          <option value="mm">mm</option>
          <option value="cm">cm</option>
          <option value="m">m</option>
          <option value="in">in</option>
        </select>
        <button type="button" onClick={props.onSave} className={`${BTN} bg-slate-800 text-emerald-300 hover:bg-slate-700`}>
          {props.dirty ? "Save *" : "Saved"}
        </button>
        <button
          type="button"
          onClick={props.onToggleDiagnostics}
          className={`${BTN} ${props.diagnosticsOpen ? "bg-amber-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}
        >
          Perf
        </button>
        <button type="button" onClick={props.onOpenLicences} className={`${BTN} bg-slate-800 text-slate-400 hover:bg-slate-700`}>
          Licences
        </button>
      </div>
    </header>
  );
}
