import {exportBonded} from "./bondedBridge";
import {exportQuadraticSpool,inspectQuadraticCad,exportQuadraticShoe,exportQuadraticTrunnion} from "./quadraticSpoolBridge";
import {sampleTrunnionHotspots} from "./trunnionHotspotSampling";
import {closedTrunnionProjection} from "./trunnionShellRoute";
import {shoeMeshProfile} from "./shoeMeshProfile";
import {assertShoeRoute,shoeMethodLabel,shoeStressSupported} from "./shoeRoute";
import {assertShoeMatchesDimensions} from "../ui/shoeGeometryMatch";
import {sampleBranchStress} from "./branchStressSampling";
import {
  validateSkirtJunctionMesh,validatePhysicalSectorStudy,validatePhysicalSectorMesh,skirtImposedTemperature,validateSkirtBenchmark,createCancelToken,attachmentGeometryKey,projectHarmonicAmplitude,measureBranchFlex,measureBearing,meshZoneGeometryKey,validateMeshZone,
  createReqId,
  signalCancelToken,
  type FeaResultPayload,
  type FeaStudySpec,
  type Generic3dDocument,
  type SolidKernelPort,
  type Vec3,
  type VolumeMeshPayload,
  type WorkerCancelToken,
  type WorkerProgress,
} from "@g3d/core-contracts";
import type { SimulationActions, SimulationRunOutput } from "../ui/SimulateInspector";
import { WRC_BENCHMARK_PRESSURE_ID, WRC_BENCHMARK_WRENCH_ID } from "../ui/pvWrcFaceActions";
import { loadMesherOnDemand } from "./lazyMesher";
import { loadSolverOnDemand } from "./lazySolver";
import {curvedMeshProfile} from "./curvedMeshProfile";
import {nozzleMeshProfile} from "./nozzleMeshProfile";

function triggerBrowserDownload(filename: string, data: BlobPart, mimeType: string): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function collectReferencedFaceTags(study: FeaStudySpec): Record<number, string> {
  const faceTagMap: Record<number, string> = {};
  const putFace = (entityId: number, sig?: string) => {
    const base = `face_${entityId}`;
    const prev = faceTagMap[entityId];
    if (!prev || (sig && !prev.includes("|pt:"))) {
      faceTagMap[entityId] = sig ? `${base}|${sig}` : base;
    }
  };
  for (const c of study.constraints) {
    for (const t of c.targets) if (t.kind === "face") putFace(t.entityId, t.signature);
  }
  for (const l of study.loads) {
    if (l.kind === "gravity") continue;
    for (const t of l.targets) if (t.kind === "face") putFace(t.entityId, t.signature);
  }
  for (const tb of study.thermalSettings?.boundaries ?? []) {
    if(study.radialThermal&&study.meshSettings.formulation==="shell_5dof"&&tb.id==="radial_thermal_outer")continue;
    for (const t of tb.targets) if (t.kind === "face") putFace(t.entityId, t.signature);
  }
  return faceTagMap;
}

export function createSimulationBridge(kernel: SolidKernelPort): SimulationActions {
  let tracker: ReturnType<typeof import("./analysisQualificationTracker")["createQualificationTracker"]> | undefined;
  let activeCancelToken: WorkerCancelToken | null = null;

  const actions: SimulationActions = {
    exportBonded, solveQuadratic:async(...args)=>(await import("@g3d/solver-fea")).solveQuadraticBrowser(...args), exportQuadraticSpool:(doc,id,options)=>exportQuadraticSpool(kernel,doc,id,options), inspectQuadraticCad:(doc,id,n)=>inspectQuadraticCad(kernel,doc,id,n), exportQuadraticShoe:(doc,id,o)=>exportQuadraticShoe(kernel,doc,id,o), exportQuadraticTrunnion:(doc,id,o,action)=>exportQuadraticTrunnion(kernel,doc,id,o,action),
    async evaluateSphericalWrc(input){const {evaluateWrc537Spherical}=await import("@g3d/solver-fea");return evaluateWrc537Spherical(input);},
    async runStudy(
      doc: Generic3dDocument,
      study: FeaStudySpec,
      onProgress: (ev: WorkerProgress) => void
    ): Promise<SimulationRunOutput> {
      const targetNodeId = study.targetNodeIds[0] ?? doc.rootNodeIds[doc.rootNodeIds.length - 1];
      if (!targetNodeId) throw new Error("Add at least one solid body before running a simulation.");

      const reqId = createReqId("sim");
      activeCancelToken = createCancelToken(reqId);

      try {
        for(const z of study.meshSettings.refinementZones??[]){if(!z.enabled)continue;validateMeshZone(z);if(z.targetNodeId!==targetNodeId||z.geometryKey!==meshZoneGeometryKey(doc,targetNodeId))throw Error("Stale mesh zone; rebind it to the current geometry: "+z.name);}
        const useWrcPolar =
          study.analysisType === "shell_nozzle" ||
          (study.meshSettings.formulation === "shell_5dof" &&
            study.analysisType === "linear_static" &&
            Boolean(study.meshSettings.useWrcPolarBenchmark && study.shellNozzleSettings));

        if (useWrcPolar) {
          const unsupportedLoad = study.loads.find(load => load.id !== WRC_BENCHMARK_WRENCH_ID && load.id !== WRC_BENCHMARK_PRESSURE_ID);
          if (unsupportedLoad) throw Error(`Load "${unsupportedLoad.id}" requires General Shell or Tet10. The WRC polar study uses its configured nozzle loads and pressure.`);
          if(study.meshSettings.refinementZones?.some(z=>z.enabled))throw Error("WRC Polar patch uses its own qualified mesh. Switch to General Shell or Tet10 for local zones.");
          if(Number(doc.nodes[targetNodeId]?.metadata?.pvPadUnrolledWidthM)>0)throw Error("Wrapped pad is not equivalent to the WRC circular projected patch. Use physical Tet10 or the explicit closed-trunnion shell setup.");
          if(doc.nodes[targetNodeId]?.metadata?.pvAttachments)throw Error("Polar patch is an isolated attachment model, not a shared-shell assembly solution.");
          const shape=study.shellNozzleSettings?.hostShape;if(shape&&shape!=="CYLINDER")throw Error("Cylindrical polar patch cannot solve a sphere or head.");
          const solver = await loadSolverOnDemand();
          if (!solver.solveShellNozzle) throw new Error("Active solver does not support shell_nozzle FE.");
          onProgress({ reqId, kind: "progress", progress: 15, stage: "shell", detail: "Solving 5-DOF CST+DKT Shell FE + WRC 537" });
          const out = await solver.solveShellNozzle(
            doc, study,
            (ev) => onProgress({ ...ev, progress: Math.round(15 + ev.progress * 0.85) }),
            activeCancelToken
          );
          return { mesh: out.mesh, staticResult: out.result };
        }

        const isGeneralShell = study.meshSettings.formulation === "shell_5dof" && (study.analysisType === "linear_static"||study.analysisType==="modal"||study.analysisType==="buckling"||study.analysisType==="thermal_steady"||study.analysisType==="coupled_thermal_static");
        const targetNode = doc.nodes[targetNodeId];
        validateSkirtBenchmark(doc,study);validatePhysicalSectorStudy(targetNode,study);
        if(targetNode?.metadata?.pvAttachments&&(!study.loads.some(l=>l.id.startsWith("multi_wrc_"))||study.managedAttachmentGeometry!==attachmentGeometryKey(targetNode)))throw Error("Apply all attachment wrenches and end restraints again for current geometry.");
        if(study.bucklingCylinder&&(!targetNode||study.bucklingCylinder.geometryKey!==attachmentGeometryKey(targetNode)||study.analysisType!=="buckling"))throw Error("Reapply buckling cylinder setup to the current CAD.");
        if(study.harmonicCylinder&&(!targetNode||study.harmonicCylinder.geometryKey!==attachmentGeometryKey(targetNode)))throw Error("Reapply harmonic setup for current CAD geometry.");
        const branchMaterial=targetNode&&"materialId" in targetNode?doc.materials[targetNode.materialId]?.engineering:undefined;
        if(study.branchFlex&&(!branchMaterial||branchMaterial.youngsModulusPa!==study.branchFlex.elasticModulusPa||branchMaterial.poissonsRatio!==study.branchFlex.poissonsRatio||!targetNode||study.branchFlex.geometryKey!==attachmentGeometryKey(targetNode)||study.analysisType!=="linear_static"||study.constraints.filter(c=>c.kind==="rigid_ring").length!==(study.branchFlex.connection==="trunnion"||study.branchFlex.runEnds==="both"?1:2)||study.branchFlex.runEnds!==undefined&&study.branchFlex.runEnds!=="one"&&study.branchFlex.runEnds!=="both"||study.branchFlex.actionKey!==undefined&&study.branchFlex.actionKey!==JSON.stringify([study.constraints,study.loads])||study.loads.length!==1||study.loads[0].id!=="branch_unit_wrench"))throw Error("Reapply branch setup to current CAD and material; rigid-ring setup requires linear static.");
        if(study.trunnionHotspot&&(!targetNode||!branchMaterial||study.trunnionHotspot.geometryKey!==attachmentGeometryKey(targetNode)||study.trunnionHotspot.actionKey!==JSON.stringify([study.constraints,study.loads])||branchMaterial.youngsModulusPa!==study.trunnionHotspot.elasticModulusPa||branchMaterial.poissonsRatio!==study.trunnionHotspot.poissonsRatio||study.analysisType!=="linear_static"))throw Error("Reapply signed trunnion hot-spot setup to current geometry, material and actions.");
        if(study.radialThermal&&(!targetNode||study.radialThermal.geometryKey!==attachmentGeometryKey(targetNode)||study.analysisType!=="thermal_steady"&&study.analysisType!=="coupled_thermal_static"))throw Error("Reapply radial thermal geometry.");
        if(study.shoeStudy&&(!targetNode||study.shoeStudy.geometryKey!==attachmentGeometryKey(targetNode)||study.analysisType!=="linear_static"))throw Error("Reapply shoe setup to current CAD.");
        if(study.bearingStudy&&(!targetNode||study.bearingStudy.geometryKey!==attachmentGeometryKey(targetNode)||study.analysisType!=="linear_static"))throw Error("Reapply bearing setup for current CAD.");
        const pvThick = typeof targetNode?.metadata?.pvWtM === "number" ? targetNode.metadata.pvWtM : undefined;
        const nozzleProfile=nozzleMeshProfile(targetNode,isGeneralShell&&Boolean(study.meshSettings.useEquivalentRigidFootprint),!isGeneralShell);
        // Source-bound open branch identity is needed for the physical Tet10 cap audit even without saddle refinement.
        if(nozzleProfile&&study.branchFlex?.connection==="branch"&&(isGeneralShell||study.meshSettings.elementOrder===2))nozzleProfile.exactBranchMidsurface=true;
        if(nozzleProfile&&isGeneralShell&&(!nozzleProfile.padThicknessM||nozzleProfile.padUnrolledWidthM))nozzleProfile.trunnionProjectionM=closedTrunnionProjection(targetNode,study);
        if(isGeneralShell&&nozzleProfile?.padUnrolledWidthM&&!nozzleProfile.trunnionProjectionM)throw Error("Wrapped-pad shell FE requires centred hollow trunnion with source end/cap groups and cap wrench; other load configurations require qualification.");
        // Shell mesh, shoe loads and stress stations come from the dimensions, not the drawn plates.
        if(isGeneralShell||study.shoeStudy)assertShoeMatchesDimensions(doc,targetNode);
        const shoeProfile=shoeMeshProfile(targetNode);
        if(shoeProfile)assertShoeRoute(shoeProfile.dimensions,isGeneralShell,study.meshSettings.elementOrder);
        const curvedProfile=curvedMeshProfile(targetNode,isGeneralShell&&Boolean(study.meshSettings.useEquivalentRigidFootprint));
        if(isGeneralShell&&targetNode?.metadata?.pvKind==="nozzle_on_shell"&&!nozzleProfile&&!curvedProfile){
          if(study.branchFlex?.connection==="branch")throw Error("Open branch CAD dimensions could not produce an exact shell meshing profile. Verify the geometry and do not use a surrogate.");
          throw Error("General shell cannot represent a solid lug/trunnion as a thin attachment. Select the explicit equivalent stiff-footprint shell option, or use WRC polar and physical Tet10.");
        }
        if(isGeneralShell&&curvedProfile?.solidAttachment&&!curvedProfile.equivalentFootprint)throw Error("Solid curved attachment requires explicit unvalidated equivalent footprint shell or physical Tet10.");
        const effectiveMeshSettings = isGeneralShell
          ? { ...study.meshSettings, shellThicknessM: study.meshSettings.shellThicknessM ?? pvThick, cylindricalNozzleProfile:nozzleProfile,curvedAttachmentProfile:curvedProfile,shoeProfile,bearingProfile:study.bearingStudy,radialThermalProfile:study.analysisType==="thermal_steady"&&study.radialThermal&&(study.radialThermal.outerM+study.radialThermal.innerM)/(2*(study.radialThermal.outerM-study.radialThermal.innerM))<5?study.radialThermal:undefined }
          : { ...study.meshSettings, formulation: undefined,cylindricalNozzleProfile:nozzleProfile,curvedAttachmentProfile:curvedProfile,shoeProfile,bearingProfile:study.bearingStudy };

        onProgress({ reqId, kind: "progress", progress: 5, stage: "brep", detail: "Exporting lossless .brep from OCCT" });
        if (!kernel.exportBRep) throw new Error("Active solid kernel does not support lossless B-Rep export.");
        const brepBytes = await kernel.exportBRep(doc, targetNodeId, "brep");

        const mesher = await loadMesherOnDemand();
        const mesh = await mesher.generateVolumeMesh(
          brepBytes, effectiveMeshSettings, collectReferencedFaceTags(study),
          (ev) => onProgress({ ...ev, progress: Math.round(10 + ev.progress * 0.4) }),
          activeCancelToken
        );
        validatePhysicalSectorMesh(targetNode,study,mesh);validateSkirtJunctionMesh(study,mesh);

        const solver = await loadSolverOnDemand();

        if (isGeneralShell&&study.analysisType==="linear_static") {
          if (!solver.solveGeneralShell) throw new Error("Active solver does not support general 5-DOF shell FE.");
          const staticResult = await solver.solveGeneralShell(
            doc, study, mesh,
            (ev) => onProgress({ ...ev, progress: Math.round(50 + ev.progress * 0.5) }),
            activeCancelToken
          );
          if(study.bearingStudy)staticResult.bearingSummary=measureBearing(study.bearingStudy,mesh,staticResult);
          if(study.harmonicCylinder){staticResult.harmonicRadialAmplitudeM=projectHarmonicAmplitude(study.harmonicCylinder,mesh,staticResult);staticResult.harmonicSettingsKey=JSON.stringify([study.harmonicCylinder,study.meshSettings]);}
          if(study.shoeStudy){const g=mesh.physicalGroups.find(g=>g.name==="face_950003");if(!g?.nodeIndices.length)throw Error("Missing rigid shoe base.");const u=staticResult.nodalDisplacementF32;let m=0,weight=0;const disp=(i:number)=>study.shoeStudy!.unitDirection.reduce((sum,v,k)=>sum+v*u[3*i+k],0);if(shoeProfile?.dimensions.arrangement&&g.edgeSegments?.length){for(let j=0;j<g.edgeSegments.length;j+=2){const a=g.edgeSegments[j],b=g.edgeSegments[j+1],l=Math.hypot(...[0,1,2].map(k=>mesh.nodeCoordsF64[3*a+k]-mesh.nodeCoordsF64[3*b+k]));m+=l*(disp(a)+disp(b))/2;weight+=l;}}else{for(const i of g.nodeIndices)m+=disp(i);weight=g.nodeIndices.length;}if(!(weight>0))throw Error("Invalid rigid shoe base integration.");staticResult.shoeStudyResult={movementUm:1e6*m/weight,key:JSON.stringify(study.shoeStudy),method:shoeMethodLabel(shoeProfile?.dimensions,isGeneralShell?"Parametric shell":"Physical Tet10"),hotSpots:shoeProfile&&shoeStressSupported(shoeProfile.dimensions)?(await import("./shoeStressSampling")).sampleShoeStress(shoeProfile,study.shoeStudy,mesh,staticResult):undefined};}
          if(study.trunnionHotspot&&targetNode)staticResult.trunnionHotspotResult=sampleTrunnionHotspots(targetNode,study.trunnionHotspot,mesh,staticResult,study.analysisType);
          if(targetNode&&study.shellNozzleSettings&&study.loads.some(l=>l.id===WRC_BENCHMARK_WRENCH_ID))staticResult.wrcPhysicalStations=(await import("./wrcPhysicalStationRecovery")).recoverWrcPhysicalStations(targetNode,study,mesh,staticResult,branchMaterial?{elasticModulusPa:branchMaterial.youngsModulusPa,poissonsRatio:branchMaterial.poissonsRatio}:undefined);
          if(study.branchFlex&&targetNode){staticResult.branchFlexResult=measureBranchFlex(study.branchFlex,mesh,staticResult);if(study.branchFlex.connection==="branch")staticResult.branchFlexResult.stressIndex=sampleBranchStress(targetNode,study.branchFlex,mesh,staticResult,study.analysisType);}
          return { mesh, staticResult };
        }

        if (study.analysisType === "modal"||study.analysisType==="buckling") {
          if (!solver.solveModal) throw new Error("Active solver does not support modal analysis.");
          const modalResult = await solver.solveModal(
            doc, study, mesh,
            (ev) => onProgress({ ...ev, progress: Math.round(50 + ev.progress * 0.5) }),
            activeCancelToken
          );
          return { mesh, modalResult };
        }

        if (study.analysisType === "thermal_steady") {
          if (!solver.solveThermal) throw new Error("Active solver does not support thermal analysis.");
          const thermalResult = await solver.solveThermal(
            doc, study, mesh,
            (ev) => onProgress({ ...ev, progress: Math.round(50 + ev.progress * 0.5) }),
            activeCancelToken
          );
          return { mesh, thermalResult };
        }

        if(study.skirtBenchmark?.decayM){
          if(!isGeneralShell||!solver.solveGeneralShell)throw Error("T4 requires 5-DOF shell mechanical FE.");
          const field=skirtImposedTemperature(study.skirtBenchmark,mesh);
          const staticResult=await solver.solveGeneralShell(doc,study,mesh,(ev)=>onProgress({...ev,progress:Math.round(50+ev.progress*.5)}),activeCancelToken,field);
          return {mesh,staticResult};
        }
        if (study.analysisType === "coupled_thermal_static") {
          if (!solver.solveThermal) throw new Error("Active solver does not support coupled thermal solve.");
          const thermalResult = await solver.solveThermal(
            doc, study, mesh,
            (ev) => onProgress({ ...ev, progress: Math.round(50 + ev.progress * 0.25) }),
            activeCancelToken
          );
          const staticResult = isGeneralShell&&solver.solveGeneralShell?await solver.solveGeneralShell(doc,study,mesh,(ev)=>onProgress({...ev,progress:Math.round(75+ev.progress*.25)}),activeCancelToken,thermalResult.nodalTempF64):await solver.solveStudy(
            doc, study, mesh,
            (ev) => onProgress({ ...ev, progress: Math.round(75 + ev.progress * 0.25) }),
            activeCancelToken,
            thermalResult.nodalTempF64
          );
          return { mesh, thermalResult, staticResult };
        }

        const staticResult = await solver.solveStudy(
          doc, study, mesh,
          (ev) => onProgress({ ...ev, progress: Math.round(50 + ev.progress * 0.5) }),
          activeCancelToken
        );
        if(study.bearingStudy)staticResult.bearingSummary=measureBearing(study.bearingStudy,mesh,staticResult);
          if(study.harmonicCylinder){staticResult.harmonicRadialAmplitudeM=projectHarmonicAmplitude(study.harmonicCylinder,mesh,staticResult);staticResult.harmonicSettingsKey=JSON.stringify([study.harmonicCylinder,study.meshSettings]);}
          if(study.shoeStudy){const g=mesh.physicalGroups.find(g=>g.name==="face_950003");if(!g?.nodeIndices.length)throw Error("Missing rigid shoe base.");const u=staticResult.nodalDisplacementF32;let m=0,weight=0;const disp=(i:number)=>study.shoeStudy!.unitDirection.reduce((sum,v,k)=>sum+v*u[3*i+k],0);if(shoeProfile?.dimensions.arrangement&&g.edgeSegments?.length){for(let j=0;j<g.edgeSegments.length;j+=2){const a=g.edgeSegments[j],b=g.edgeSegments[j+1],l=Math.hypot(...[0,1,2].map(k=>mesh.nodeCoordsF64[3*a+k]-mesh.nodeCoordsF64[3*b+k]));m+=l*(disp(a)+disp(b))/2;weight+=l;}}else{for(const i of g.nodeIndices)m+=disp(i);weight=g.nodeIndices.length;}if(!(weight>0))throw Error("Invalid rigid shoe base integration.");const movement=g.qualifiedShoeFootprint?(await import("./shoePhysicalMovement")).shoePhysicalMovement(shoeProfile!,study.shoeStudy,mesh,staticResult,g):m/weight;staticResult.shoeStudyResult={movementUm:1e6*movement,key:JSON.stringify(study.shoeStudy),method:shoeMethodLabel(shoeProfile?.dimensions,"Physical Tet10"),hotSpots:shoeProfile&&shoeStressSupported(shoeProfile.dimensions)?(await import("./shoeStressSampling")).sampleShoeStress(shoeProfile,study.shoeStudy,mesh,staticResult):undefined};}
          if(study.trunnionHotspot&&targetNode)staticResult.trunnionHotspotResult=sampleTrunnionHotspots(targetNode,study.trunnionHotspot,mesh,staticResult,study.analysisType);
          if(targetNode&&study.shellNozzleSettings&&study.loads.some(l=>l.id===WRC_BENCHMARK_WRENCH_ID))staticResult.wrcPhysicalStations=(await import("./wrcPhysicalStationRecovery")).recoverWrcPhysicalStations(targetNode,study,mesh,staticResult,branchMaterial?{elasticModulusPa:branchMaterial.youngsModulusPa,poissonsRatio:branchMaterial.poissonsRatio}:undefined);
          if(study.branchFlex&&targetNode){staticResult.branchFlexResult=measureBranchFlex(study.branchFlex,mesh,staticResult);if(study.branchFlex.connection==="branch")staticResult.branchFlexResult.stressIndex=sampleBranchStress(targetNode,study.branchFlex,mesh,staticResult,study.analysisType);}
        return { mesh, staticResult };
      } finally {
        activeCancelToken = null;
      }
    },

    async sliceVolumeMesh(mesh: VolumeMeshPayload, result: FeaResultPayload, scalarArray: Float32Array, planeNormal: Vec3, planeOffset: number) {
      const solver = await loadSolverOnDemand();
      if (!solver.sliceVolumeMesh) throw new Error("Volumetric slicing unavailable on current solver.");
      return solver.sliceVolumeMesh(mesh, result, scalarArray, planeNormal, planeOffset);
    },

    async linearizeStress(mesh: VolumeMeshPayload, result: FeaResultPayload, pointA: Vec3, pointB: Vec3, numSamples = 41) {
      const solver = await loadSolverOnDemand();
      if (!solver.linearizeStress) throw new Error("ASME stress linearization unavailable on current solver.");
      return solver.linearizeStress(mesh, result, pointA, pointB, numSamples);
    },

    cancelActiveJob() {
      if (activeCancelToken) signalCancelToken(activeCancelToken);
    },

    async exportStep(doc: Generic3dDocument, nodeId: string) {
      if (!kernel.exportBRep) throw new Error("STEP export unavailable on current kernel.");
      const bytes = await kernel.exportBRep(doc, nodeId, "step");
      const safe = new Uint8Array(bytes.byteLength);
      safe.set(bytes);
      triggerBrowserDownload(`${doc.name.replace(/\s+/g, "_")}.step`, safe, "application/step");
    },

    async exportCalculixInp(doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload,result?:FeaResultPayload) {
      const {createCalculixDeck}=await import("@g3d/exporter-fea");
      let resolved,reason;
      try{resolved=await (await import("./resolvedEngineeringExport")).resolveEngineeringExport(doc,study,mesh);}catch(err){reason=err instanceof Error?err.message:String(err);}
      const deck=createCalculixDeck(doc,study,mesh,resolved,reason);
      const suffix=deck.status==="geometry_only"?"_GEOMETRY_ONLY":deck.status==="mapped_shell_alternative"?"_SHELL_ALTERNATIVE":"_STATIC";
      triggerBrowserDownload(`${study.id}${suffix}.inp`,deck.text,"text/plain;charset=utf-8");
      triggerBrowserDownload(`${study.id}${suffix}.receipt.json`,JSON.stringify({status:deck.status,reasons:deck.reasons,audit:deck.audit,receipt:deck.receipt,solverEquilibrium:deck.status!=="geometry_only"?result?.equilibriumAudit:undefined,solverSummary:deck.status!=="geometry_only"&&result?{maxDisplacementM:result.maxDisplacementM,maxVonMisesPa:result.maxVonMisesPa,solverUsed:result.solverUsed}:undefined,resolvedSupportIds:resolved?.supportIds},null,2),"application/json");
      return deck.status==="geometry_only"?"Geometry-only export: "+deck.reasons[0]:"Mapped analysis deck exported; independent CalculiX result not yet verified.";
    },

    async exportParaViewVtu(mesh: VolumeMeshPayload, result?: FeaResultPayload) {
      const { exportParaViewVtu } = await import("@g3d/exporter-fea");
      triggerBrowserDownload("fea_results.vtu", exportParaViewVtu(mesh, result), "application/xml;charset=utf-8");
    },
  };
  return {...actions, async runStudy(doc,study,onProgress) {
    const {beginEngineeringReceipt,finishEngineeringReceipt,createQualificationTracker}=await import("./analysisQualificationTracker");
    tracker??=createQualificationTracker();
    const {normalized,inputSha256}=await beginEngineeringReceipt(doc,study);
    const out=await actions.runStudy(doc,normalized,onProgress);
    await finishEngineeringReceipt(normalized,inputSha256,out);
    await tracker(doc,normalized,out);
    return out;
  }};
}
