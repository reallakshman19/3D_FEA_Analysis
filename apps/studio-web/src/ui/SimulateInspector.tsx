import {CodeQualificationPanel} from "./CodeQualificationPanel"; import {BondedCutPanel} from "./BondedCutPanel"; import {QuadraticTrunnionPanel} from "./QuadraticTrunnionPanel"; import {QuadraticShoePanel} from "./QuadraticShoePanel"; import {QuadraticCadPanel} from "./QuadraticCadPanel"; import {QuadraticSpoolPanel} from "./QuadraticSpoolPanel"; import {BucklingCylinderPanel} from "./BucklingCylinderPanel";
import {SpoolRestraintPanel,SpoolThermalEndPanel} from "./SpoolRestraintPanel";
import {BearingStudyPanel} from "./BearingStudyPanel";
import {ShoeStudyPanel} from "./ShoeStudyPanel";
import {AxisymmetricSectorPanel} from "./AxisymmetricSectorPanel";
import {RadialThermalPanel} from "./RadialThermalPanel";
import {HarmonicCylinderPanel} from "./HarmonicCylinderPanel";
import { faceBindingKey } from "@g3d/core-contracts";
import type {
  BondedOptions,BondedExport,QuadraticSolvePort,SpoolMeshOptions,QuadraticSpoolExport,QuadraticCadReport,ShoeMeshOptions,QuadraticShoeExport,TrunnionMeshOptions,QuadraticTrunnionExport,QuadraticTrunnionMomentExport,SolidKernelPort,SphereWrcInput,SphereWrcEvaluation,FeaConstraint,
  FeaLoad,
  FeaResultPayload,
  FeaStudySpec,
  Generic3dDocument,
  MaterialSpec,
  ModalResultPayload,
  StressLinearizationPayload,
  ThermalBoundaryCondition,
  ThermalResultPayload,
  Vec3,
  VolumeMeshPayload,
  VolumetricSlicePayload,
  WorkerProgress,
} from "@g3d/core-contracts";
import type { ViewportPickHit } from "@g3d/viewport-gpu";
import { lazy,Suspense,useState } from "react";
import { MATERIAL_PRESETS, studyTargetMaterial,nominalYieldPa } from "./materialLibrary";
import { computePipeEndCapThrustN, paToPressure, pressureToPa, type PressureUnit } from "./pvPipingLibrary";
import { wrcLoadsToWorldWrench } from "./pvNozzleBuilder";
import { ShellNozzleStudyPanel } from "./ShellNozzleStudyPanel";
import { MeshSolverSection } from "./MeshSolverSection";
import { applyFormulationChange, resolveStudyFormulation } from "./studioHelpers";

const ExternalPressurePanel=lazy(()=>import("./ExternalPressurePanel")),FacePickerPanel=lazy(()=>import("./FacePickerPanel"));
const SkirtBenchmarkPanel=lazy(()=>import("./SkirtBenchmarkPanel").then(m=>({default:m.SkirtBenchmarkPanel})));
export interface SimulationRunOutput {
  mesh: VolumeMeshPayload;
  staticResult?: FeaResultPayload;
  modalResult?: ModalResultPayload;
  thermalResult?: ThermalResultPayload;
}

export interface SimulationActions {
  exportBonded?:(doc:Generic3dDocument,o:BondedOptions)=>Promise<BondedExport>; solveQuadratic?:QuadraticSolvePort; evaluateSphericalWrc?:(x:SphereWrcInput)=>Promise<SphereWrcEvaluation>; exportQuadraticSpool?:(doc:Generic3dDocument,id:string,options:SpoolMeshOptions)=>Promise<QuadraticSpoolExport>; inspectQuadraticCad?:(doc:Generic3dDocument,id:string,n:number)=>Promise<QuadraticCadReport>; exportQuadraticShoe?:(doc:Generic3dDocument,id:string,o:ShoeMeshOptions)=>Promise<QuadraticShoeExport>; exportQuadraticTrunnion?:(doc:Generic3dDocument,id:string,o:TrunnionMeshOptions,action?:"FA"|"ML"|"MC"|"MT")=>Promise<QuadraticTrunnionExport|QuadraticTrunnionMomentExport>;
  runStudy: (doc: Generic3dDocument, study: FeaStudySpec, onProgress: (ev: WorkerProgress) => void) => Promise<SimulationRunOutput>;
  sliceVolumeMesh?: (mesh: VolumeMeshPayload, result: FeaResultPayload, scalarArray: Float32Array, planeNormal: Vec3, planeOffset: number) => Promise<VolumetricSlicePayload>;
  linearizeStress?: (mesh: VolumeMeshPayload, result: FeaResultPayload, pointA: Vec3, pointB: Vec3, numSamples?: number) => Promise<StressLinearizationPayload>;
  cancelActiveJob: () => void;
  exportStep: (doc: Generic3dDocument, nodeId: string) => Promise<void>;
  exportCalculixInp: (doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,result?:FeaResultPayload) => Promise<string>;
  exportParaViewVtu: (mesh: VolumeMeshPayload, result?: FeaResultPayload) => Promise<void>;
}

export interface SimulateInspectorProps {
  doc?: Generic3dDocument;
  selectedHit: ViewportPickHit | null; kernel?:SolidKernelPort; onChooseFace?:(hit:ViewportPickHit)=>void;
  study: FeaStudySpec;
  progress: WorkerProgress | null;
  errorText: string | null;
  activeResult: FeaResultPayload | null; activeMesh?:VolumeMeshPayload|null;
  activeThermal?:ThermalResultPayload|null;
  simRunning?: boolean;
  exportBonded?:(doc:Generic3dDocument,o:BondedOptions)=>Promise<BondedExport>; solveQuadratic?:QuadraticSolvePort; evaluateSphericalWrc?:(x:SphereWrcInput)=>Promise<SphereWrcEvaluation>; exportQuadraticSpool?:(doc:Generic3dDocument,id:string,options:SpoolMeshOptions)=>Promise<QuadraticSpoolExport>; inspectQuadraticCad?:(doc:Generic3dDocument,id:string,n:number)=>Promise<QuadraticCadReport>; exportQuadraticShoe?:(doc:Generic3dDocument,id:string,o:ShoeMeshOptions)=>Promise<QuadraticShoeExport>; exportQuadraticTrunnion?:(doc:Generic3dDocument,id:string,o:TrunnionMeshOptions,action?:"FA"|"ML"|"MC"|"MT")=>Promise<QuadraticTrunnionExport|QuadraticTrunnionMomentExport>;
  onStudyChange: (next: FeaStudySpec) => void;
  onAssignMaterial: (material: MaterialSpec) => void;
  onRunSimulation?: () => void;
  onCancelSimulation?: () => void;
}

export function SimulateInspector({
  doc, selectedHit, kernel,onChooseFace,study, progress, errorText, activeResult,activeMesh,activeThermal, simRunning = false,
  onStudyChange, onAssignMaterial, onRunSimulation, onCancelSimulation,evaluateSphericalWrc,exportQuadraticSpool,inspectQuadraticCad,exportQuadraticShoe,exportQuadraticTrunnion,solveQuadratic,exportBonded,
}: SimulateInspectorProps) {
  const pressureNodeId=study.targetNodeIds[0]??selectedHit?.nodeId??doc?.rootNodeIds.at(-1);
  const [selectedMatId, setSelectedMatId] = useState(MATERIAL_PRESETS[2]?.id ?? MATERIAL_PRESETS[0].id);
  const [bcKind, setBcKind] = useState<"fixed" | "sliding" | "cylindrical" | "elastic" | "prescribed">("fixed");
  const [cylAxis, setCylAxis] = useState<"x" | "y" | "z">("y");
  const [stiffnessNm3, setStiffnessNm3] = useState(1e8);
  const [prescribedMm, setPrescribedMm] = useState(1.0);
  const [fixAxial, setFixAxial] = useState(true);

  const [loadKind, setLoadKind] = useState<"pressure" | "force" | "wrench" | "gravity">("pressure");
  const [pUnit, setPUnit] = useState<PressureUnit>("bar");
  const [pressurePa, setPressurePa] = useState(2.5e6);
  const [forceVec, setForceVec] = useState<Vec3>([0, -1000, 0]);
  const [momentVec, setMomentVec] = useState<Vec3>([0, 0, 0]);
  const [thrustDiaMm, setThrustDiaMm] = useState(154);

  const [thermKind, setThermKind] = useState<"fixed_temp" | "convection" | "heat_flux">("fixed_temp");
  const [tempC, setTempC] = useState(260);
  const [convH, setConvH] = useState(25);
  const [ambientC, setAmbientC] = useState(20);
  const [fluxWm2, setFluxWm2] = useState(5000);

  const canBindFace = Boolean(selectedHit && selectedHit.faceId > 0);
  const formulation = resolveStudyFormulation(study);
  const isShellNozzle =
    formulation === "shell_5dof" &&
    (study.analysisType === "shell_nozzle" || Boolean(study.analysisType==="linear_static"&&study.meshSettings.useWrcPolarBenchmark && study.shellNozzleSettings));
  const isThermal = study.analysisType === "thermal_steady" || study.analysisType === "coupled_thermal_static";
  const isModal = study.analysisType === "modal"||study.analysisType==="buckling";
  const thermalBcs = study.thermalSettings?.boundaries ?? [];
  const activeMat = studyTargetMaterial(doc,study)??MATERIAL_PRESETS.find((m) => m.id === selectedMatId) ?? MATERIAL_PRESETS[0];
  const matSelection=MATERIAL_PRESETS.find(m=>m.id===activeMat.id||m.name===activeMat.name)?.id??activeMat.id;

  const hasSupport = study.analysisType==="thermal_steady"||isShellNozzle || study.constraints.length > 0;
  const hasLoad = isShellNozzle || study.analysisType === "modal"
    ? true
    : study.analysisType === "thermal_steady"
      ? thermalBcs.length > 0
      : study.loads.length > 0 || thermalBcs.length > 0;

  const buildFaceTargets = (hit: ViewportPickHit) => {
    const signature = hit.worldPoint
      ? `pt:${hit.worldPoint.map((v) => v.toFixed(5)).join(",")}|n:${(hit.worldNormal ?? [0, 1, 0]).map((v) => v.toFixed(4)).join(",")}`
      : undefined;
    return [{ nodeId: hit.nodeId, kind: "face" as const, entityId: hit.faceId, signature, bindingGeometryKey:doc?faceBindingKey(doc,hit.nodeId):undefined }];
  };

  const addSupport = () => {
    if (!selectedHit || selectedHit.faceId <= 0) return;
    const targets = buildFaceTargets(selectedHit);
    const id = `bc_${bcKind}_${Date.now().toString(36)}`;
    const axisVec: Vec3 = cylAxis === "x" ? [1, 0, 0] : cylAxis === "z" ? [0, 0, 1] : [0, 1, 0];
    let next: FeaConstraint;
    if (bcKind === "fixed") next = { id, kind: "fixed", targets };
    else if (bcKind === "sliding") next = { id, kind: "sliding", targets, normalOverride: selectedHit.worldNormal };
    else if (bcKind === "cylindrical") {
      next = { id, kind: "cylindrical", targets, axisOrigin: selectedHit.worldPoint ?? [0, 0, 0], axisDir: axisVec, fixAxial, fixTangential: false };
    } else if (bcKind === "elastic") {
      next = { id, kind: "elastic", targets, stiffnessNm3 };
    } else {
      next = { id, kind: "prescribed", targets, direction: selectedHit.worldNormal ?? [0, 1, 0], valueM: prescribedMm * 0.001 };
    }
    onStudyChange({ ...study, constraints: [...study.constraints, next] });
  };

  const addLoad = () => {
    const id = `ld_${loadKind}_${Date.now().toString(36)}`;
    let next: FeaLoad;
    if (loadKind === "gravity") {
      next = { id, kind: "gravity", accelerationMs2: [0, -9.81, 0] };
    } else {
      if (!selectedHit || selectedHit.faceId <= 0) return;
      const targets = buildFaceTargets(selectedHit);
      next = loadKind === "pressure"
        ? { id, kind: "pressure", targets, pressurePa }
        : loadKind === "wrench"
          ? { id, kind: "wrench", targets, forceN: [...forceVec] as Vec3, momentNm: [...momentVec] as Vec3 }
          : { id, kind: "force", targets, vectorN: [...forceVec] as Vec3 };
    }
    onStudyChange({ ...study, loads: [...study.loads, next] });
  };

  const addThermalBc = () => {
    if (!selectedHit || selectedHit.faceId <= 0) return;
    const targets = buildFaceTargets(selectedHit);
    const id = `tb_${thermKind}_${Date.now().toString(36)}`;
    const nextBc: ThermalBoundaryCondition =
      thermKind === "fixed_temp" ? { id, kind: "fixed_temp", targets, temperatureC: tempC }
      : thermKind === "convection" ? { id, kind: "convection", targets, hWm2K: convH, ambientTempC: ambientC }
      : { id, kind: "heat_flux", targets, fluxWm2 };
    const prev = study.thermalSettings ?? { referenceTempC: 20, boundaries: [] };
    onStudyChange({ ...study, thermalSettings: { ...prev, boundaries: [...prev.boundaries, nextBc] } });
  };

  return (
    <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3 text-xs">
      {/* Guided Workflow Checklist */}
      <div className="grid grid-cols-4 gap-1 rounded-md border border-slate-800 bg-slate-950 p-1.5 text-center font-mono text-[9px]">
        <div className="rounded bg-emerald-950/60 px-1 py-1 text-emerald-300">1. Mat ✓</div>
        <div className={`rounded px-1 py-1 ${hasSupport ? "bg-emerald-950/60 text-emerald-300" : "bg-slate-900 text-amber-300"}`}>
          2. Fix ({study.constraints.length})
        </div>
        <div className={`rounded px-1 py-1 ${hasLoad ? "bg-emerald-950/60 text-emerald-300" : "bg-slate-900 text-amber-300"}`}>
          3. Load ({study.loads.length + thermalBcs.length})
        </div>
        <div className={`rounded px-1 py-1 ${activeResult ? "bg-sky-900/70 text-sky-200" : "bg-slate-900 text-slate-400"}`}>
          4. Solve {activeResult ? "✓" : ""}
        </div>
      </div>

      {/* Face Target Indicator */}
      <div className={`rounded-md border px-2.5 py-1.5 font-mono text-[10px] ${
        canBindFace
          ? "border-orange-500/60 bg-orange-950/25 text-orange-200"
          : "border-slate-800 bg-slate-950/80 text-slate-400"
      }`}>
        {canBindFace
          ? `Target Picked: ${selectedHit!.nodeId} · Face #${selectedHit!.faceId}`
          : "Click any 3D face (shell inner wall, pipe bore, flange face) to bind loads or supports."}
      </div>

      {/* 1. Material */}
      <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">1. Code Material</span>
          <span className="font-mono text-[9px] text-amber-300">Code allowable: UNVERIFIED</span>
        </div>
        <select
          value={matSelection}
          onChange={(e) => {
            setSelectedMatId(e.target.value);
            const p = MATERIAL_PRESETS.find((m) => m.id === e.target.value);
            if (p) onAssignMaterial(p);
          }}
          className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
        >
          {!MATERIAL_PRESETS.some(m=>m.id===matSelection)&&<option value={matSelection}>{activeMat.name}</option>}
          {MATERIAL_PRESETS.map((m) => (
            <option key={m.id} value={m.id}>{m.name} ({nominalYieldPa(m)===null?"elastic only; strength held":"nominal Sy "+(nominalYieldPa(m)!/1e6).toFixed(0)+" MPa"})</option>
          ))}
        </select>
      </section>

      {/* 2 & 3: Shell FE + WRC Inputs OR 3D Solid Face Restraints & Loads */}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_shoe"&&<ShoeStudyPanel doc={doc} node={doc.nodes[study.targetNodeIds[0]]} study={study} result={activeResult} mesh={activeMesh} errorText={errorText} onChange={onStudyChange}/>}
      <CodeQualificationPanel/> {doc&&exportBonded&&solveQuadratic&&<BondedCutPanel doc={doc} build={exportBonded} solve={solveQuadratic} busy={simRunning}/>} {doc&&pressureNodeId&&doc.nodes[pressureNodeId]?.metadata?.pvAttachmentKind==="trunnion"&&exportQuadraticTrunnion&&<QuadraticTrunnionPanel key={"trunnion-"+pressureNodeId} doc={doc} nodeId={pressureNodeId} run={exportQuadraticTrunnion} busy={simRunning} solve={solveQuadratic}/>} {doc&&pressureNodeId&&doc.nodes[pressureNodeId]?.metadata?.pvKind==="pipe_shoe"&&exportQuadraticShoe&&<QuadraticShoePanel key={"shoe-"+pressureNodeId} doc={doc} nodeId={pressureNodeId} run={exportQuadraticShoe} busy={simRunning} solve={solveQuadratic}/>} {doc&&pressureNodeId&&inspectQuadraticCad&&<QuadraticCadPanel key={"cad-"+pressureNodeId} doc={doc} nodeId={pressureNodeId} run={inspectQuadraticCad} busy={simRunning}/>} {doc&&pressureNodeId&&doc.nodes[pressureNodeId]?.metadata?.pvKind==="pipe_spool"&&exportQuadraticSpool&&<QuadraticSpoolPanel key={"spool-"+pressureNodeId} doc={doc} nodeId={pressureNodeId} run={exportQuadraticSpool} busy={simRunning} solve={solveQuadratic}/>} {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<BucklingCylinderPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} onChange={onStudyChange}/>}
      {pressureNodeId&&doc?.nodes[pressureNodeId]&&kernel&&onChooseFace&&<Suspense fallback={null}><FacePickerPanel doc={doc} nodeId={pressureNodeId} kernel={kernel} onChoose={onChooseFace} selected={selectedHit}/></Suspense>}
      {pressureNodeId&&doc?.nodes[pressureNodeId]&&<details className="rounded border border-sky-800 p-2 text-xs"><summary className="font-semibold text-sky-300">External pressure code screening</summary><Suspense fallback={<p>Loading pressure checks...</p>}><ExternalPressurePanel node={doc.nodes[pressureNodeId]} study={study} onChange={onStudyChange}/></Suspense></details>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<SpoolRestraintPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} onChange={onStudyChange}/>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<BearingStudyPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} result={activeResult} onChange={onStudyChange}/>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<SpoolThermalEndPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} onChange={onStudyChange}/>}
      {(doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"||doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="vessel_skirt")&&<Suspense fallback={<p>Loading skirt qualification…</p>}><SkirtBenchmarkPanel key={study.targetNodeIds[0]} doc={doc} node={doc.nodes[study.targetNodeIds[0]]} study={study} mesh={activeMesh} thermal={activeThermal} result={activeResult} onChange={onStudyChange}/></Suspense>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvSectorAngleDeg!==undefined&&<AxisymmetricSectorPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} mesh={activeMesh} onChange={onStudyChange}/>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<RadialThermalPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} result={activeThermal} onChange={onStudyChange}/>}
      {doc?.nodes[study.targetNodeIds[0]]?.metadata?.pvKind==="pipe_spool"&&<HarmonicCylinderPanel node={doc.nodes[study.targetNodeIds[0]]} study={study} result={activeResult} onChange={onStudyChange}/> }
      {study.shellNozzleSettings&&<ShellNozzleStudyPanel doc={doc} study={study} result={activeResult} onStudyChange={onStudyChange} evaluateSphericalWrc={evaluateSphericalWrc} />}
      {!isShellNozzle&& (
        <>
          {formulation !== "shell_5dof" && study.shellNozzleSettings && ((study.shellNozzleSettings.shellOdM-study.shellNozzleSettings.shellThicknessM) / (2 * Math.max(1e-4, study.shellNozzleSettings.shellThicknessM))) > 15 && (
            <div className="rounded border border-sky-800/80 bg-sky-950/35 p-2 text-[10px] text-sky-200">
              Thin shell (host Rm/T={((0.5 * (study.shellNozzleSettings.shellOdM - study.shellNozzleSettings.shellThicknessM)) / study.shellNozzleSettings.shellThicknessM).toFixed(1)}): Actual Tet10 DOFs and memory depend on mesh and geometry. Consider{" "}
              <button type="button" onClick={() => onStudyChange(applyFormulationChange(doc!, study, "shell_5dof"))}
                className="underline font-semibold text-amber-300 hover:text-amber-200">
                5-DOF Shell (CST+DKT)
              </button>{" "}
              for a separately qualified shell comparison.
            </div>
          )}
          {study.analysisType !== "thermal_steady" && (
        <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">2. Restraints &amp; Supports</div>
          <select value={bcKind} onChange={(e) => setBcKind(e.target.value as typeof bcKind)} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100">
            <option value="fixed">Pipe Anchor / Skirt Fixed Weld (u=0)</option>
            <option value="sliding">Axial Pipe Guide / Symmetry Plane</option>
            <option value="cylindrical">Cylindrical Saddle / Trunnion Bore</option>
            <option value="elastic">Pipe Shoe / Elastic Bed (N/m³)</option>
            <option value="prescribed">Displacement Boundary (mm)</option>
          </select>
          {bcKind === "cylindrical" && (
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={fixAxial} onChange={(e) => setFixAxial(e.target.checked)} />
                Lock axial
              </label>
              <div className="flex items-center gap-1">
                <span>Axis:</span>
                {(["x", "y", "z"] as const).map((ax) => (
                  <button key={ax} type="button" onClick={() => setCylAxis(ax)}
                    className={`rounded px-1.5 py-0.5 font-mono uppercase ${cylAxis === ax ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400"}`}>
                    {ax}
                  </button>
                ))}
              </div>
            </div>
          )}
          {bcKind === "elastic" && (
            <input type="number" value={stiffnessNm3} onChange={(e) => setStiffnessNm3(Number(e.target.value))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px]" placeholder="Stiffness N/m³" />
          )}
          {bcKind === "prescribed" && (
            <input type="number" step={0.1} value={prescribedMm} onChange={(e) => setPrescribedMm(Number(e.target.value))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px]" placeholder="Displacement (mm)" />
          )}
          <button type="button" disabled={!canBindFace} onClick={addSupport} className="w-full rounded bg-emerald-700/90 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:opacity-35">
            + Apply Support to Selected Face
          </button>
        </section>
      )}

      {/* 3. Process Pressure & Nozzle Loads */}
      {(study.analysisType === "linear_static" || study.analysisType === "coupled_thermal_static") && (
        <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">3. Pressure &amp; Piping Loads</div>
          <select value={loadKind} onChange={(e) => setLoadKind(e.target.value as typeof loadKind)} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100">
            <option value="pressure">Internal / Fluid Design Pressure</option>
            <option value="force">Nozzle / Anchor Force Vector (N)</option>
            <option value="wrench">Nozzle / Piping 6-DOF Wrench (F + M)</option>
            <option value="gravity">Self-Weight &amp; Contents (Gravity)</option>
          </select>
          {loadKind === "pressure" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <select value={pUnit} onChange={(e) => setPUnit(e.target.value as PressureUnit)} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-sky-300">
                  <option value="bar">bar</option>
                  <option value="psi">psi</option>
                  <option value="MPa">MPa</option>
                  <option value="kPa">kPa</option>
                </select>
                <input
                  type="number" step={pUnit === "MPa" ? 0.5 : 1}
                  value={Number(paToPressure(pressurePa, pUnit).toFixed(2))}
                  onChange={(e) => setPressurePa(Math.max(0, pressureToPa(Number(e.target.value), pUnit)))}
                  className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-slate-100"
                />
              </div>
              <div className="flex gap-1 font-mono text-[9px]">
                <button type="button" onClick={() => setPressurePa(2.5e6)} className="flex-1 rounded bg-slate-800 py-0.5 text-slate-300 hover:bg-slate-700">25 bar</button>
                <button type="button" onClick={() => setPressurePa((p) => Number((p * 1.3).toFixed(0)))} className="flex-1 rounded bg-slate-800 py-0.5 text-amber-300 hover:bg-slate-700">×1.3 VIII</button>
                <button type="button" onClick={() => setPressurePa((p) => Number((p * 1.5).toFixed(0)))} className="flex-1 rounded bg-slate-800 py-0.5 text-rose-300 hover:bg-slate-700">×1.5 Hydro</button>
              </div>
            </div>
          )}
          {(loadKind === "force" || loadKind === "wrench") && (
            <div className="space-y-1.5">
              <div className="grid grid-cols-3 gap-1">
                {(["Fx", "Fy", "Fz"] as const).map((lbl, idx) => (
                  <label key={lbl} className="flex flex-col gap-0.5 text-[9px] text-slate-400">
                    <span>{lbl} (N)</span>
                    <input type="number" value={forceVec[idx]} aria-label={lbl}
                      onChange={(e) => { const v: Vec3 = [...forceVec]; v[idx] = Number(e.target.value); setForceVec(v); }}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
                  </label>
                ))}
              </div>
              {loadKind === "wrench" && (
                <div className="grid grid-cols-3 gap-1">
                  {(["Mx", "My", "Mz"] as const).map((lbl, idx) => (
                    <label key={lbl} className="flex flex-col gap-0.5 text-[9px] text-amber-300">
                      <span>{lbl} (N·m)</span>
                      <input type="number" value={momentVec[idx]} aria-label={lbl}
                        onChange={(e) => { const v: Vec3 = [...momentVec]; v[idx] = Number(e.target.value); setMomentVec(v); }}
                        className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
                    </label>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-1 text-[9px] text-slate-400">
                <span>ID mm:</span>
                <input type="number" value={thrustDiaMm} onChange={(e) => setThrustDiaMm(Number(e.target.value))} className="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 font-mono text-slate-200" />
                {loadKind === "wrench" && study.shellNozzleSettings ? (
                  <button type="button" onClick={() => {
                    const w = wrcLoadsToWorldWrench(study.shellNozzleSettings!.wrcLoads, study.shellNozzleSettings!.attachmentAngleDeg);
                    setForceVec(w.forceN); setMomentVec(w.momentNm);
                  }} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-amber-300 hover:bg-slate-700">
                    From WRC Loads
                  </button>
                ) : (
                  <button type="button" onClick={() => setForceVec([0, Math.round(computePipeEndCapThrustN(pressurePa, thrustDiaMm * 0.001)), 0])}
                    className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-sky-300 hover:bg-slate-700">
                    Set End-Cap Thrust
                  </button>
                )}
              </div>
            </div>
          )}
          <button type="button" disabled={loadKind !== "gravity" && !canBindFace} onClick={addLoad} className="w-full rounded bg-amber-700/90 py-1 text-[11px] font-medium text-white hover:bg-amber-600 disabled:opacity-35">
            + Apply Load
          </button>
        </section>
      )}
        </>
      )}

      {/* Thermal Conditions */}
      {isThermal && (
        <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">Process Thermal Field</span>
            <label className="flex items-center gap-1 font-mono text-[10px] text-slate-400">
              <span>T<sub>ref</sub>:</span>
              <input type="number" value={study.thermalSettings?.referenceTempC ?? 20}
                onChange={(e) => onStudyChange({ ...study, thermalSettings: { ...(study.thermalSettings ?? { referenceTempC: 20, boundaries: [] }), referenceTempC: Number(e.target.value) } })}
                className="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-right text-slate-100" />°C
            </label>
          </div>
          <select value={thermKind} onChange={(e) => setThermKind(e.target.value as typeof thermKind)} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100">
            <option value="fixed_temp">Process Fluid / Wall Temp (°C)</option>
            <option value="convection">Insulation / Air Convection (h, T∞)</option>
            <option value="heat_flux">Heat Flux (W/m²)</option>
          </select>
          {thermKind === "fixed_temp" && (
            <label className="flex items-center justify-between text-[11px]"><span>Temp (°C)</span><input type="number" value={tempC} onChange={(e) => setTempC(Number(e.target.value))} className="w-20 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono" /></label>
          )}
          {thermKind === "convection" && (
            <div className="grid grid-cols-2 gap-1.5">
              <input type="number" value={convH} onChange={(e) => setConvH(Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px]" placeholder="h W/m²K" />
              <input type="number" value={ambientC} onChange={(e) => setAmbientC(Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px]" placeholder="T_amb °C" />
            </div>
          )}
          {thermKind === "heat_flux" && (
            <label className="flex items-center justify-between text-[11px]"><span>Flux (W/m²)</span><input type="number" value={fluxWm2} onChange={(e) => setFluxWm2(Number(e.target.value))} className="w-24 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono" /></label>
          )}
          <button type="button" disabled={!canBindFace} onClick={addThermalBc} className="w-full rounded bg-rose-700/85 py-1 text-[11px] font-medium text-white hover:bg-rose-600 disabled:opacity-35">
            + Apply Thermal Boundary
          </button>
        </section>
      )}

      {/* 4. Mesh & Solve CTA */}
      <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
        {doc ? (
          <MeshSolverSection doc={doc} study={study} onStudyChange={onStudyChange} pickedPoint={selectedHit?.worldPoint} mesh={activeMesh} result={activeResult} errorText={errorText} busy={simRunning} />
        ) : (
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">4. Mesh &amp; Solver</div>
        )}
        {isModal && (
          <label className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Modes to extract</span>
            <input type="number" min={1} max={24} value={study.modalSettings?.numModes ?? 6}
              onChange={(e) => onStudyChange({ ...study, modalSettings: { ...(study.modalSettings ?? { numModes: 6 }), numModes: Math.max(1, Math.min(24, Number(e.target.value))) } })}
              className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono" />
          </label>
        )}
        {onRunSimulation && (
          <div className="flex gap-1.5 pt-1">
            <button type="button" disabled={simRunning} onClick={onRunSimulation}
              className="flex-1 rounded bg-emerald-600 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45">
              {simRunning ? "Solving Mesh + FEA..." : "Mesh & Run Simulation"}
            </button>
            {simRunning && onCancelSimulation && (
              <button type="button" onClick={onCancelSimulation} className="rounded bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500">
                Cancel
              </button>
            )}
          </div>
        )}
      </section>

      {progress && (
        <div className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-sky-500 transition-all" style={{ width: `${Math.min(100, Math.max(0, progress.progress))}%` }} />
          </div>
          <div className="truncate font-mono text-[10px] text-slate-400">{progress.stage}: {progress.detail ?? `${progress.progress}%`}</div>
        </div>
      )}
      {errorText && <div className="rounded border border-rose-800 bg-rose-950/60 p-2 font-mono text-[10px] text-rose-200">{errorText}</div>}
      {activeResult && activeResult.warnings.length > 0 && (
        <div className="space-y-1">
          {activeResult.warnings.map((w, idx) => (
            <div key={`${w.code}_${idx}`} className="rounded border border-amber-800/70 bg-amber-950/50 p-2 text-[10px] text-amber-200">
              <span className="font-mono font-semibold">{w.code}: </span>{w.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
