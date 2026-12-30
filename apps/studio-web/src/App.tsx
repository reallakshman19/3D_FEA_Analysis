import {nominalYieldPa,studyTargetMaterial} from "./ui/materialLibrary"; import {
  APP_NAME,
  DEFAULT_MATERIAL_ID,
  IDENTITY_TRANSFORM,selectShellStressSurface,
  type BooleanKind,
  type DisplayUnit,
  type FeaResultPayload,
  type FeaStudySpec,
  type MaterialSpec,
  type ModalResultPayload,
  type SolidKernelPort,
  type SolidNode,
  type StressLinearizationPayload,
  type ThermalResultPayload,
  type Vec3,
  type VolumeMeshPayload,
  type VolumetricSlicePayload,
  type WorkerProgress,
} from "@g3d/core-contracts";
import { createPinnedProbeFromHit, type FeaAnimationMode, type PinnedFeaProbe, type ViewportPickHit } from "@g3d/viewport-gpu";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { historyManager, PersistenceClient, useSceneStore } from "./state";
import { importCadBytes } from "./ui/cadImporter";
import {readBenchmarkProject,withActiveStudy} from "./ui/benchmarkProjectIo";
import { buildDemoPreset, type DemoPresetId } from "./ui/demoModels";
import { DiagnosticsDrawer } from "./ui/DiagnosticsDrawer";
import { FeaLegendHud, type FeaDisplayControls } from "./ui/FeaLegendHud";
import { FeatureBrowser } from "./ui/FeatureBrowser";
import { LicenceNoticeModal } from "./ui/LicenceNoticeModal";
import { MATERIAL_PRESETS } from "./ui/materialLibrary";
import { PropertiesInspector } from "./ui/PropertiesInspector";
import { buildPvScenarioPreset, makeDefaultPvSpec, type PvComponentKind, type PvComponentSpec, type PvScenarioId } from "./ui/pvPipingBuilder";
import { shoeWeldLines } from "./ui/shoeWeldLines";
import type { SimulationActions } from "./ui/SimulateInspector";
import { SimulateRightPane } from "./ui/SimulateRightPane";
import type { SketchCommitPayload } from "./ui/SketchEditorModal";
import {
  applyFormulationChange, assignStudyMaterialCommand,
  applyPvCreateToStudy,
  buildCreatePvCommand,
  buildModalOverlay, buildRebuildPvCommand, buildStaticViewportStyle, buildThermalOverlay,
  extractActiveScalarArray, makeDefaultModifier, makeDefaultPrimitiveOp,
  resolveStudyFormulation,
  syncStudyForAnalysisType,
} from "./ui/studioHelpers";
import { StudioRibbon, type ModifierCreateKind, type PrimitiveCreateKind } from "./ui/StudioRibbon";
import { useStudioHotkeys } from "./ui/useStudioHotkeys";
import { resolveSlicePlaneEquation, type SlicePlaneState } from "./ui/VolumetricSlicePanel";
import { ViewportCanvas, type ViewportCanvasHandle } from "./viewport/ViewportCanvas";
export interface AppProps {
  kernel?: SolidKernelPort;
  simulationActions?: SimulationActions;
  loadFlangeActions?: () => Promise<import("@g3d/core-contracts").FlangeUiActions>;
}
const SketchEditorModal=lazy(()=>import("./ui/SketchEditorModal").then(m=>({default:m.SketchEditorModal})));
const EquipmentBuilderModal=lazy(()=>import("./ui/EquipmentBuilderModal").then(m=>({default:m.EquipmentBuilderModal})));
const FlangeViewport=lazy(()=>import("./ui/FlangeViewport").then(m=>({default:m.FlangeViewport})));
const FlangeLeftPanel=lazy(()=>import("./ui/FlangeLeftPanel").then(m=>({default:m.FlangeLeftPanel})));
const FlangeRightPanel=lazy(()=>import("./ui/FlangeRightPanel").then(m=>({default:m.FlangeRightPanel})));
const FALLBACK_FLANGE_LOADER=()=>Promise.reject(new Error("Flange runtime loader was not provided."));
export function App({ kernel, simulationActions, loadFlangeActions = FALLBACK_FLANGE_LOADER }: AppProps = {}) {
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;
  const doc = useSceneStore((s) => s.document);
  const dirty = useSceneStore((s) => s.dirty);
  const markSaved = useSceneStore((s) => s.markSaved);
  const loadDocument = useSceneStore((s) => s.loadDocument);

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);
  const pinCounterRef = useRef(0);

  const [workspace, setWorkspace] = useState<"model" | "simulate" | "flange">("model");
  const [leftWidthPx, setLeftWidthPx] = useState(258);
  const [rightWidthPx, setRightWidthPx] = useState(296);
  const [licencesOpen, setLicencesOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false),[sketchSeen,setSketchSeen]=useState(false);
  const [equipmentOpen, setEquipmentOpen] = useState(false),[equipmentMounted,setEquipmentMounted]=useState(false);
  useEffect(()=>{if(equipmentOpen)setEquipmentMounted(true)},[equipmentOpen]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState("Initializing storage...");
  const [storageBackend, setStorageBackend] = useState<"opfs" | "idb-fallback">("idb-fallback");
  const [selectedHit, setSelectedHit] = useState<ViewportPickHit | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [benchActive, setBenchActive] = useState(false);
  const [orbitSpin, setOrbitSpin] = useState(false);

  const [simRunning, setSimRunning] = useState(false);
  const [simProgress, setSimProgress] = useState<WorkerProgress | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [activeMesh, setActiveMesh] = useState<VolumeMeshPayload | null>(null);
  const [activeResult, setActiveResult] = useState<FeaResultPayload | null>(null);
  const [activeModal, setActiveModal] = useState<ModalResultPayload | null>(null);
  const [activeThermal, setActiveThermal] = useState<ThermalResultPayload | null>(null);
  const [activeModeIndex, setActiveModeIndex] = useState(0);
  const [pinnedProbes, setPinnedProbes] = useState<PinnedFeaProbe[]>([]);
  const [pinModeEnabled, setPinModeEnabled] = useState(true);
  const [animationMode, setAnimationMode] = useState<FeaAnimationMode>("off");
  const [feaDisplay, setFeaDisplay] = useState<FeaDisplayControls>({
    field: "von_mises", deformScale: 25, isoBands: 10,
    showYieldExceedance: true, showMeshWireframe: false, showHotspots: true,
  });

  const [sliceState, setSliceState] = useState<SlicePlaneState>({ enabled: false, axis: "y", flipped: false, fraction: 0.5 });
  const [activeSlice, setActiveSlice] = useState<VolumetricSlicePayload | null>(null);
  const [sliceBusy, setSliceBusy] = useState(false);
  const [linearization, setLinearization] = useState<StressLinearizationPayload | null>(null);
  const [linBusy, setLinBusy] = useState(false);
  const [linError, setLinError] = useState<string | null>(null);

  const [study, setStudy] = useState<FeaStudySpec>({
    id: "study_default", name: "Static Structural 1", analysisType: "linear_static",
    targetNodeIds: [], meshSettings: { preset: "standard", elementOrder: 2, curvatureRefinement: true },
    constraints: [], loads: [], modalSettings: { numModes: 6, shiftOmegaSq: 0 },
    thermalSettings: { referenceTempC: 20, boundaries: [] },
  });

  const runEpoch=useRef(0);
  useEffect(()=>{runEpoch.current++;simulationActions?.cancelActiveJob();setActiveMesh(null);setActiveResult(null);setActiveModal(null);setActiveThermal(null);setLinearization(null);setSimError(null);setPinnedProbes([]);viewportRef.current?.setPinnedProbes([]);viewportRef.current?.clearFeaResult();},[study,doc.nodes,doc.materials,doc.workplanes,doc.parameters,doc.rootNodeIds]);
  const crossOriginIsolated = typeof globalThis.crossOriginIsolated === "boolean" && globalThis.crossOriginIsolated;
  const persistence = useMemo(() => new PersistenceClient({ getBaseDocument: () => useSceneStore.getState().document }), []);

  useEffect(() => {
    let mounted = true;
    const unsub = historyManager.subscribeDeltas((docId, ops) => { persistence.enqueueDeltas(docId, ops); setStatus(`Queued ${ops.length} delta(s)`); });
    void (async () => {
      try {
        await persistence.init();
        await persistence.saveBaseSnapshot(useSceneStore.getState().document, 0);
        const quota = await persistence.getQuotaStatus();
        if (mounted) { setStorageBackend(quota.backend); setStatus("Ready"); }
      } catch (err) { if (mounted) setStatus(err instanceof Error ? err.message : "Storage init error"); }
    })();
    return () => { mounted = false; unsub(); void persistence.dispose(); };
  }, [persistence]);

  useEffect(() => {
    viewportRef.current?.setBoundaryConditionGlyphs(study.constraints, study.loads, workspace === "simulate");
  }, [study.constraints, study.loads, workspace]);
  const [flangeViewport, setFlangeViewport] = useState<import("@g3d/core-contracts").FlangeViewportArtifacts | null>(null);

  useEffect(() => {
    if (!sliceState.enabled || !activeMesh || !activeResult || !simulationActions?.sliceVolumeMesh) {
      viewportRef.current?.setClipPlane(false, 0); viewportRef.current?.setVolumetricSliceCap(null); setActiveSlice(null); return;
    }
    let cancelled = false;
    const { normal, offset } = resolveSlicePlaneEquation(activeMesh, sliceState);
    viewportRef.current?.setClipPlane(true, offset, normal);
    setSliceBusy(true);
    const scalars = extractActiveScalarArray(activeMesh, selectShellStressSurface(activeResult,feaDisplay.shellSurface), feaDisplay.field);
    void simulationActions.sliceVolumeMesh(activeMesh, activeResult, scalars, normal, offset)
      .then((cap) => { if (!cancelled) { setActiveSlice(cap); viewportRef.current?.setVolumetricSliceCap(cap); } })
      .catch((err) => { if (!cancelled) setStatus(`Slice error: ${err instanceof Error ? err.message : String(err)}`); })
      .finally(() => { if (!cancelled) setSliceBusy(false); });
    return () => { cancelled = true; };
  }, [sliceState, activeMesh, activeResult, feaDisplay.field,feaDisplay.shellSurface, simulationActions]);

  const syncPins = (next: PinnedFeaProbe[]) => { setPinnedProbes(next); viewportRef.current?.setPinnedProbes(next); };

  const showModalMode = (mesh: VolumeMeshPayload, modal: ModalResultPayload, modeIdx: number) => {
    const { result, style } = buildModalOverlay(study.id, modal, modeIdx);
    viewportRef.current?.setFeaResult(mesh, result, style);
    setAnimationMode("off"); viewportRef.current?.setFeaAnimationMode("off");
  };

  const handleCreatePrimitive = (kind: PrimitiveCreateKind) => {
    const idx = Object.keys(doc.nodes).length;
    const id = `${kind}_${Date.now().toString(36)}`;
    const node: SolidNode = {
      id, type: "primitive", name: `${kind[0].toUpperCase() + kind.slice(1)} ${idx + 1}`, visible: true,
      transform: { ...IDENTITY_TRANSFORM, position: [idx * 0.75, 0.25, 0] },
      materialId: DEFAULT_MATERIAL_ID, op: makeDefaultPrimitiveOp(kind), modifiers: [],
    };
    historyManager.execute({ id: `cmd_${id}`, label: `Create ${kind}`, forwardOps: [{ type: "setNode", node, appendToRoot: true }], inverseOps: [{ type: "deleteNode", nodeId: id }] });
    setSelectedNodeIds([id]); setSelectedHit({ nodeId: id, faceId: 0 }); viewportRef.current?.setSelection(id, 0);
  };

  const handleCreatePvComponent = (spec: PvComponentSpec) => {
    const { rootNodeId, command } = buildCreatePvCommand(doc, spec);
    historyManager.execute(command);
    setStudy((s) => applyPvCreateToStudy(useSceneStore.getState().document, s, spec, rootNodeId));
    setSelectedNodeIds([rootNodeId]); setSelectedHit({ nodeId: rootNodeId, faceId: 0 });
    viewportRef.current?.setSelection(rootNodeId, 0); setEquipmentOpen(false);
    setStatus(`Created ${spec.name}`);
  };

  const handleRebuildPvSpec = (node: SolidNode, nextSpec: PvComponentSpec) => {
    try{historyManager.execute(buildRebuildPvCommand(doc, node, nextSpec));}catch(e){setStatus(String(e));}
  };

  const handleCommitSketch = (p: SketchCommitPayload) => {
    const id = `sk_${p.mode}_${Date.now().toString(36)}`;
    const node: SolidNode = {
      id, type: "primitive", name: p.name, visible: true, transform: IDENTITY_TRANSFORM, materialId: DEFAULT_MATERIAL_ID,
      op: p.mode === "extrude" ? { kind: "extrude", workplaneId: p.workplaneId, outerLoop2d: p.points, depth: p.depthM } : { kind: "revolve", workplaneId: p.workplaneId, profile2d: p.points, angleDeg: p.revolveAngleDeg, segments: 48 },
      modifiers: [],
    };
    historyManager.execute({ id: `cmd_${id}`, label: `Sketch ${p.mode}`, forwardOps: [{ type: "setNode", node, appendToRoot: true }], inverseOps: [{ type: "deleteNode", nodeId: id }] });
    setSelectedNodeIds([id]); setSelectedHit({ nodeId: id, faceId: 0 }); setSketchOpen(false);
  };

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const file = files[0];
      if(file.name.toLowerCase().endsWith(".g3d.json")){const p=readBenchmarkProject(await file.text());applyLoadedScenario(file.name,p.document,p.study);return;}
      const art = importCadBytes(file.name, new Uint8Array(await file.arrayBuffer()));
      historyManager.execute({ id: `imp_${art.node.id}`, label: `Import ${file.name}`, forwardOps: [{ type: "setNode", node: art.node, appendToRoot: true }], inverseOps: [{ type: "deleteNode", nodeId: art.node.id }] });
      if (art.displayMesh) viewportRef.current?.upsertImportedMesh(art.node.id, art.displayMesh);
      setSelectedNodeIds([art.node.id]); setStatus(art.summary);
    } catch (err) { setStatus(err instanceof Error ? err.message : "Import failed"); }
  };

  const handleCreateBoolean = (op: BooleanKind) => {
    if (selectedNodeIds.length < 2) return;
    const id = `bool_${op}_${Date.now().toString(36)}`;
    const node: SolidNode = {
      id, type: "boolean", name: `${op[0].toUpperCase() + op.slice(1)} ${Object.keys(doc.nodes).length + 1}`,
      visible: true, transform: IDENTITY_TRANSFORM, materialId: DEFAULT_MATERIAL_ID, booleanOp: op, operandIds: [...selectedNodeIds], modifiers: [],
    };
    historyManager.execute({ id: `cmd_${id}`, label: `Boolean ${op}`, forwardOps: [{ type: "setNode", node, appendToRoot: true }], inverseOps: [{ type: "deleteNode", nodeId: id }] });
    setSelectedNodeIds([id]); setSelectedHit({ nodeId: id, faceId: 0 });
  };

  const handleAddModifier = (kind: ModifierCreateKind) => {
    const targetId = selectedNodeIds[0] ?? selectedHit?.nodeId;
    const prev = targetId ? doc.nodes[targetId] : undefined;
    if (!prev || (prev.type !== "primitive" && prev.type !== "boolean")) return;
    historyManager.execute({ id: `mod_${Date.now().toString(36)}`, label: `Add ${kind}`, forwardOps: [{ type: "setNode", node: { ...prev, modifiers: [...prev.modifiers, makeDefaultModifier(kind)] } }], inverseOps: [{ type: "setNode", node: prev }] });
  };

  const handleUpdateNode = (nextNode: SolidNode, label: string) => {
    const prev = doc.nodes[nextNode.id];
    if (!prev) return;
    historyManager.execute({ id: `upd_${Date.now().toString(36)}`, label, forwardOps: [{ type: "setNode", node: nextNode }], inverseOps: [{ type: "setNode", node: prev }] });
  };

  const handleDeleteNode = (nodeId: string) => {
    const prev = doc.nodes[nodeId];
    if (!prev) return;
    historyManager.execute({ id: `del_${Date.now().toString(36)}`, label: `Delete ${prev.name}`, forwardOps: [{ type: "deleteNode", nodeId }], inverseOps: [{ type: "setNode", node: prev, appendToRoot: true }] });
    setSelectedNodeIds((ids) => ids.filter((i) => i !== nodeId));
    if (selectedHit?.nodeId === nodeId) setSelectedHit(null);
  };

  const applyLoadedScenario = (title: string, nextDoc: typeof doc, nextStudy: FeaStudySpec) => {
    historyManager.clear();loadDocument(nextDoc, 0); setStudy(nextStudy);
    setActiveMesh(null); setActiveResult(null); setActiveModal(null); setActiveThermal(null);
    setLinearization(null); setActiveSlice(null); setSliceState((s) => ({ ...s, enabled: false }));
    syncPins([]); viewportRef.current?.clearFeaResult();
    if (nextDoc.activeCamera) viewportRef.current?.setCamera(nextDoc.activeCamera);
    const primary = nextStudy.targetNodeIds[0];
    setSelectedNodeIds(primary ? [primary] : []); setSelectedHit(primary ? { nodeId: primary, faceId: 0 } : null);
    setStatus(`Loaded scenario: ${title}`);
  };

  const handleLoadDemo = (id: DemoPresetId) => { const d = buildDemoPreset(id); applyLoadedScenario(d.title, d.document, d.study); };
  const handleLoadPvScenario = (id: PvScenarioId) => { const d = buildPvScenarioPreset(id); applyLoadedScenario(d.title, d.document, d.study); };

  const handleRunSimulation = async () => {
    if (!simulationActions) return;
    const epoch=++runEpoch.current;setSimRunning(true); setSimError(null); setLinearization(null);
    setSimProgress({ reqId: "ui", kind: "progress", progress: 2, stage: "prepare", detail: "Starting lazy WASM workers..." });
    try {
      const targets = study.targetNodeIds.length > 0 ? study.targetNodeIds : doc.rootNodeIds.slice(-1);
      const out = await simulationActions.runStudy(doc, { ...study, targetNodeIds: targets }, progress=>{if(epoch===runEpoch.current)setSimProgress(progress)}); if(epoch!==runEpoch.current)return;
      setActiveMesh(out.mesh); syncPins([]);
      if (out.staticResult) {
        const nextStyleCtrl = out.staticResult.solverUsed === "rust_shell_cst_dkt" || out.staticResult.solverUsed === "rust_general_shell_cst_dkt" ? { ...feaDisplay, field: "tresca" as const,shellSurface:"envelope" as const } : nominalYieldPa(studyTargetMaterial(doc,study))===null&&feaDisplay.field==="safety_factor"?{...feaDisplay,field:"von_mises" as const}:feaDisplay;
        if (nextStyleCtrl !== feaDisplay) setFeaDisplay(nextStyleCtrl);
        setActiveResult(out.staticResult); setActiveModal(null); setActiveThermal(out.thermalResult ?? null);
        setAnimationMode("off"); viewportRef.current?.setFeaAnimationMode("off");
        viewportRef.current?.setFeaResult(out.mesh, selectShellStressSurface(out.staticResult,nextStyleCtrl.shellSurface), buildStaticViewportStyle(doc, nextStyleCtrl, out.staticResult, out.mesh, study));
      } else if (out.modalResult) {
        setActiveModal(out.modalResult); setActiveResult(null); setActiveThermal(null); setActiveModeIndex(0);
        showModalMode(out.mesh, out.modalResult, 0);
      } else if (out.thermalResult) {
        setActiveThermal(out.thermalResult); setActiveResult(null); setActiveModal(null);
        const { result, style } = buildThermalOverlay(study.id, out.thermalResult);
        viewportRef.current?.setFeaResult(out.mesh, result, style);
      }
    } catch (err) { if(epoch===runEpoch.current)setSimError(err instanceof Error ? err.message : String(err)); }
    finally { setSimRunning(false); }
  };

  const handleRunLinearization = async (pointA: Vec3, pointB: Vec3, numSamples: number) => {
    if (!activeMesh || !activeResult || !simulationActions?.linearizeStress) return;
    setLinBusy(true); setLinError(null); setLinearization(null);
    try { setLinearization(await simulationActions.linearizeStress(activeMesh, activeResult, pointA, pointB, numSamples)); }
    catch (err) { setLinError(err instanceof Error ? err.message : String(err)); }
    finally { setLinBusy(false); }
  };

  const primaryNodeId = study.targetNodeIds[0] ?? selectedNodeIds[0] ?? doc.rootNodeIds[doc.rootNodeIds.length - 1];

  useStudioHotkeys(useMemo(() => ({
    onUndo: () => historyManager.undo(), onRedo: () => historyManager.redo(),
    onFitView: () => viewportRef.current?.fitToScene(), onSnapView: (p) => viewportRef.current?.snapToView(p),
    onSetGizmo: (m) => viewportRef.current?.setGizmoMode(m),
    onDeleteSelected: () => { if (selectedNodeIds[0]) handleDeleteNode(selectedNodeIds[0]); },
    onEscape: () => { viewportRef.current?.setGizmoMode("off"); setSelectedHit(null); setSelectedNodeIds([]); },
  }), [selectedNodeIds, doc]));

  const startResize = (side: "left" | "right", startX: number) => {
    const startW = side === "left" ? leftWidthPx : rightWidthPx;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(200, Math.min(440, side === "left" ? startW + (ev.clientX - startX) : startW - (ev.clientX - startX)));
      if (side === "left") setLeftWidthPx(next); else setRightWidthPx(next);
    };
    const onUp = () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
    window.addEventListener("mousemove", onMove); window.addEventListener("mouseup", onUp);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <StudioRibbon
        appName={APP_NAME} workspace={workspace} displayUnit={doc.displayUnit} dirty={dirty}
        canBoolean={selectedNodeIds.length >= 2} hasSelection={Boolean(selectedNodeIds[0] || selectedHit?.nodeId)}
        analysisType={study.analysisType} formulation={resolveStudyFormulation(study)} simRunning={simRunning} hasMesh={Boolean(activeMesh)} diagnosticsOpen={diagnosticsOpen}
        onSwitchWorkspace={(next) => {
          setWorkspace(next);
          if (next === "model") { setAnimationMode("off"); viewportRef.current?.setFeaAnimationMode("off"); viewportRef.current?.clearFeaResult(); }
          else if (next === "simulate" && activeMesh && activeResult) viewportRef.current?.setFeaResult(activeMesh, selectShellStressSurface(activeResult,feaDisplay.shellSurface), buildStaticViewportStyle(doc, feaDisplay, activeResult, activeMesh, study));
        }}
        onChangeUnit={(u: DisplayUnit) => historyManager.execute({ id: `unit_${Date.now().toString(36)}`, label: `Units ${u}`, forwardOps: [{ type: "setDocMeta", patch: { displayUnit: u } }], inverseOps: [{ type: "setDocMeta", patch: { displayUnit: doc.displayUnit } }] })}
        onCreatePrimitive={handleCreatePrimitive}
        onOpenEquipmentBuilder={() => setEquipmentOpen(true)}
        onQuickCreatePv={(k: PvComponentKind) => handleCreatePvComponent(makeDefaultPvSpec(k))}
        onCreateBoolean={handleCreateBoolean} onAddModifier={handleAddModifier}
        onLoadDemo={handleLoadDemo} onLoadPvScenario={handleLoadPvScenario}
        onOpenSketcher={() => {setSketchSeen(true);setSketchOpen(true)}} onTriggerImport={() => fileInputRef.current?.click()}
        onChangeAnalysisType={(t) => setStudy(syncStudyForAnalysisType(doc, study, t))}
        onChangeFormulation={(f) => setStudy(applyFormulationChange(doc, study, f))}
        onRunSimulation={() => void handleRunSimulation()} onCancelSimulation={() => simulationActions?.cancelActiveJob()}
        onExportStep={() => primaryNodeId && void simulationActions?.exportStep(doc, primaryNodeId)}
        onExportInp={() => activeMesh && void simulationActions?.exportCalculixInp(doc, study, activeMesh,activeResult??undefined).then(setStatus).catch(err=>setStatus(String(err)))}
        onExportVtu={() => activeMesh && void simulationActions?.exportParaViewVtu(activeMesh, activeResult ?? undefined)}
        onUndo={() => historyManager.undo()} onRedo={() => historyManager.redo()}
        onSave={async () => { await persistence.flushPendingDeltas(doc.id, true); const m = await persistence.saveProjectToLocalFile(withActiveStudy(doc,study)); markSaved(); setStatus(`Saved via ${m}`); }}
        onToggleDiagnostics={() => setDiagnosticsOpen((v) => !v)} onOpenLicences={() => setLicencesOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <aside style={{ width: workspace === "flange" ? Math.max(leftWidthPx, 300) : leftWidthPx }} className="flex shrink-0 flex-col border-r border-slate-800 bg-slate-900/80">
          {workspace === "flange" ? (
            <Suspense fallback={<p className="p-3 text-xs text-slate-400">Loading flange module...</p>}><FlangeLeftPanel loadFlangeActions={loadFlangeActions} /></Suspense>
          ) : (
            <FeatureBrowser
              workspace={workspace} doc={doc} selectedNodeIds={selectedNodeIds} study={study}
              activeMesh={activeMesh} activeResult={activeResult} activeModal={activeModal} activeThermal={activeThermal}
              activeModeIndex={activeModeIndex} modalPlaying={animationMode==="modal_harmonic"} onToggleModalPlayback={()=>{const next=animationMode==="modal_harmonic"?"off":"modal_harmonic";setAnimationMode(next);viewportRef.current?.setFeaAnimationMode(next);}}
              onSelectNode={(id, add) => {
                const next = add ? (selectedNodeIds.includes(id) ? selectedNodeIds.filter((x) => x !== id) : [...selectedNodeIds, id]) : [id];
                setSelectedNodeIds(next); setSelectedHit({ nodeId: id, faceId: 0 }); viewportRef.current?.setSelection(id, 0);
              }}
              onToggleVisibility={(id) => { const n = doc.nodes[id]; if (n) handleUpdateNode({ ...n, visible: !n.visible }, `Toggle ${n.name}`); }}
              onDeleteNode={handleDeleteNode}
              onRemoveConstraint={(id) => setStudy({ ...study, constraints: study.constraints.filter((c) => c.id !== id) })}
              onRemoveLoad={(id) => setStudy({ ...study, loads: study.loads.filter((l) => l.id !== id) })}
              onRemoveThermalBc={(id) => setStudy({ ...study, thermalSettings: { ...(study.thermalSettings ?? { referenceTempC: 20, boundaries: [] }), boundaries: (study.thermalSettings?.boundaries ?? []).filter((b) => b.id !== id) } })}
              onSelectModeIndex={(idx) => { setActiveModeIndex(idx); if (activeMesh && activeModal) showModalMode(activeMesh, activeModal, idx); }}
            />
          )}
        </aside>
        <div onMouseDown={(e) => startResize("left", e.clientX)} className="w-1 cursor-col-resize bg-slate-900 hover:bg-sky-600/60" />

        <main className="relative min-w-0 flex-1" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void handleImportFiles(e.dataTransfer.files); }}>
          <ViewportCanvas
            ref={viewportRef} kernel={kernel} meshZones={study.meshSettings.refinementZones} weldLines={workspace === "model" ? shoeWeldLines(doc) : undefined} hideViewCube={workspace === "simulate" && Boolean(activeResult)}
            onPickSelect={(hit, add) => {
              setSelectedHit(hit);
              if (!hit) { if (!add) setSelectedNodeIds([]); return; }
              setSelectedNodeIds((prev) => (add ? (prev.includes(hit.nodeId) ? prev : [...prev, hit.nodeId]) : [hit.nodeId]));
            }}
            onFeaPinRequest={(hit, mesh) => {
              if (!pinModeEnabled) return;
              pinCounterRef.current += 1;
              const pin = createPinnedProbeFromHit(`pin_${pinCounterRef.current}`, `P${pinCounterRef.current}`, hit, mesh);
              if (pin) syncPins([...pinnedProbes, pin]);
            }}
            onStatusMessage={setStatus}
          />
          {workspace === "flange" && <Suspense fallback={null}><FlangeViewport loadActions={loadFlangeActions} viewportRef={viewportRef} doc={doc} feaDisplay={feaDisplay} study={study} onShow={setFlangeViewport} /></Suspense>}
          {(workspace === "simulate" || (workspace === "flange" && flangeViewport && !flangeViewport.meshOnly)) && (
            <FeaLegendHud
              result={workspace === "flange" ? (flangeViewport?.result ?? null) : activeResult}
              mesh={workspace === "flange" ? (flangeViewport?.mesh ?? null) : activeMesh}
              strengthAvailable={workspace === "flange" ? true : nominalYieldPa(studyTargetMaterial(doc,study))!==null}
              controls={feaDisplay} animationMode={animationMode}
              onChange={(next) => { setFeaDisplay(next); const m = workspace === "flange" ? flangeViewport?.mesh : activeMesh; const r = workspace === "flange" ? flangeViewport?.result : activeResult; if (r && m) { const style = buildStaticViewportStyle(doc,next,r,m,study); if (next.shellSurface!==feaDisplay.shellSurface) { syncPins([]); viewportRef.current?.setFeaResult(m,selectShellStressSurface(r,next.shellSurface),style); } else viewportRef.current?.updateFeaStyle(style); } }}
              onChangeAnimation={(m) => { setAnimationMode(m); viewportRef.current?.setFeaAnimationMode(m); }}
            />
          )}
          <DiagnosticsDrawer
            open={diagnosticsOpen} reactRenders={renderCountRef.current} crossOriginIsolated={crossOriginIsolated}
            storageBackend={storageBackend} status={status} benchActive={benchActive} orbitSpin={orbitSpin}
            onToggleBench={async () => {
              if (benchActive) { viewportRef.current?.clearBenchmark(); setBenchActive(false); return; }
              await viewportRef.current?.loadBenchmark1M(); setBenchActive(true);
            }}
            onToggleSpin={() => { const n = !orbitSpin; setOrbitSpin(n); viewportRef.current?.setOrbitBenchmark(n); }}
            onClose={() => setDiagnosticsOpen(false)}
          />
        </main>

        <div onMouseDown={(e) => startResize("right", e.clientX)} className="w-1 cursor-col-resize bg-slate-900 hover:bg-sky-600/60" />
        <aside style={{ width: workspace === "flange" ? Math.max(rightWidthPx, 380) : rightWidthPx }} className="flex shrink-0 flex-col border-l border-slate-800 bg-slate-900/80">
          {workspace === "flange" ? (
            <Suspense fallback={<p className="p-3 text-xs text-slate-400">Loading flange results...</p>}><FlangeRightPanel loadFlangeActions={loadFlangeActions} /></Suspense>
          ) : workspace === "model" ? (
            <PropertiesInspector
              doc={doc} selectedNodeId={selectedNodeIds[0] ?? selectedHit?.nodeId ?? null} selectedFaceId={selectedHit?.faceId ?? 0} selectedEdgeId={selectedHit?.edgeId ?? 0}
              onUpdateNode={handleUpdateNode} onRebuildPvSpec={handleRebuildPvSpec} onOpenEquipmentBuilder={() => setEquipmentOpen(true)}
              onAssignMaterialToNode={(nodeId, matId) => {
                const node = doc.nodes[nodeId]; if (!node || !("materialId" in node)) return;
                const preset = MATERIAL_PRESETS.find((m) => m.id === matId);
                historyManager.execute({ id: `mat_${Date.now().toString(36)}`, label: "Assign Material", forwardOps: [...(preset && !(matId in doc.materials) ? [{ type: "setMaterial" as const, material: preset }] : []), { type: "setNode" as const, node: { ...node, materialId: matId } }], inverseOps: [{ type: "setNode", node }] });
              }}
            />
          ) : (
            <SimulateRightPane
              doc={doc} selectedHit={selectedHit} kernel={kernel} study={study} progress={simProgress} errorText={simError}
              activeMesh={activeMesh} activeResult={activeResult} activeModal={activeModal} activeThermal={activeThermal}
              deformScale={feaDisplay.deformScale} simRunning={simRunning} simulationActions={simulationActions}
              sliceState={sliceState} activeSlice={activeSlice} sliceBusy={sliceBusy} linearization={linearization}
              linBusy={linBusy} linError={linError} pinnedProbes={pinnedProbes} pinModeEnabled={pinModeEnabled}
              onChooseFace={(hit) => { setSelectedHit(hit); viewportRef.current?.setSelection(hit.nodeId, hit.faceId); }}
              onStudyChange={setStudy} onRunSimulation={() => void handleRunSimulation()}
              onCancelSimulation={() => simulationActions?.cancelActiveJob()}
              onAssignMaterial={(material: MaterialSpec) => historyManager.execute(assignStudyMaterialCommand(doc, study, material))}
              onSliceChange={setSliceState} onRunLinearization={(a, b, n) => void handleRunLinearization(a, b, n)}
              onTogglePinMode={setPinModeEnabled}
              onRenamePin={(id, label) => syncPins(pinnedProbes.map((p) => (p.id === id ? { ...p, label } : p)))}
              onRemovePin={(id) => syncPins(pinnedProbes.filter((p) => p.id !== id))}
              onClearPins={() => syncPins([])}
            />
          )}
        </aside>
      </div>

      <input ref={fileInputRef} type="file" accept=".stl,.step,.stp,.brep,.g3d.json" className="hidden" onChange={(e) => { void handleImportFiles(e.target.files); e.target.value = ""; }} />
      {(equipmentOpen||equipmentMounted)&&<Suspense fallback={<p role="status">Loading engineering component form…</p>}><EquipmentBuilderModal open={equipmentOpen} displayUnit={doc.displayUnit} onCancel={() => setEquipmentOpen(false)} onCreate={handleCreatePvComponent}/></Suspense>}
      {sketchSeen&&<Suspense fallback={null}><SketchEditorModal open={sketchOpen} displayUnit={doc.displayUnit} onCancel={() => setSketchOpen(false)} onCommit={handleCommitSketch}/></Suspense>}
      <LicenceNoticeModal open={licencesOpen} onClose={() => setLicencesOpen(false)} />
    </div>
  );
}
