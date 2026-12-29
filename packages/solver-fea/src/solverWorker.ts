import {buildShellThermalConfig} from "./shellThermalConfig";
import {radialExpansionLoad} from "./radialThermalResult";
import {solveCylinderBuckling} from "./bucklingResult";
import {radialShellResult,annotateRadialSolid} from "./radialThermalResult";
import {decodeShellStressLayer} from "@g3d/core-contracts";
import {
  isCancelBufferTriggered,
  postWorkerMessage,
  type FeaResultPayload,
  type FeaStudySpec,
  type Generic3dDocument,
  type ModalResultPayload,
  type StressLinearizationPayload,
  type ThermalResultPayload,
  type Vec3,
  type VolumeMeshPayload,
  type VolumetricSlicePayload,
  type WorkerProgress,
  type WorkerRequest,
  type WorkerResponse,
  type WrcBenchmarkSummary,
  type WrcPointRow,
} from "@g3d/core-contracts";
import { assertAnalysisMeshGeometry, auditStudyPreFlight, resolveStudyMaterial } from "./memoryEstimator";
import {
  buildRustGeneralShellConfig,
  buildRustModalConfig,
  buildRustShellNozzleConfig,
  buildRustSolveConfig,
  buildRustThermalConfig,
} from "./rustConfigAdapter";
import { evaluateWrc537Cylindrical,evaluateWrcRoundAttachment } from "./wrc537Cylindrical";
import {makeWrcSignedWitness} from "./wrcSignedWitness";
import {
  ensureRustFeaWasm,loadedKernelWasmSha256,
  executeRustStaticSolve,
  linearize_stress_wasm,
  run_general_shell_wasm,
  run_modal_wasm,run_shell_modal_wasm,
  run_shell_nozzle_wasm,
  run_thermal_wasm,run_shell_thermal_wasm,
  slice_mesh_wasm,
} from "./wasmSolverWorker";

export type SolverWorkerReq =
  | WorkerRequest<"init", null>
  | WorkerRequest<"solveStudy", { doc: Generic3dDocument; study: FeaStudySpec; mesh: VolumeMeshPayload; thermalFieldF64?: Float64Array }>
  | WorkerRequest<"solveShellNozzle", { doc: Generic3dDocument; study: FeaStudySpec }>
  | WorkerRequest<"solveGeneralShell", { doc: Generic3dDocument; study: FeaStudySpec; mesh: VolumeMeshPayload;thermalFieldF64?:Float64Array }>
  | WorkerRequest<"solveModal", { doc: Generic3dDocument; study: FeaStudySpec; mesh: VolumeMeshPayload }>
  | WorkerRequest<"solveThermal", { doc: Generic3dDocument; study: FeaStudySpec; mesh: VolumeMeshPayload }>
  | WorkerRequest<"sliceVolumeMesh", { mesh: VolumeMeshPayload; result: FeaResultPayload; scalarArray: Float32Array; planeNormal: Vec3; planeOffset: number }>
  | WorkerRequest<"linearizeStress", { mesh: VolumeMeshPayload; result: FeaResultPayload; pointA: Vec3; pointB: Vec3; numSamples?: number }>
  | WorkerRequest<"dispose", null>;

self.onmessage = async (ev: MessageEvent<SolverWorkerReq>) => {
  const req = ev.data;
  if (isCancelBufferTriggered(req.cancelBuffer)) {
    self.postMessage({ reqId: req.reqId, kind: "response", ok: false, error: { code: "CANCELLED", message: "Solver job cancelled." } } satisfies WorkerResponse);
    return;
  }
  const emit = (progress: number, stage: string, detail: string) =>
    self.postMessage({ reqId: req.reqId, kind: "progress", progress, stage, detail } satisfies WorkerProgress);

  try {
    if (req.type === "init" || req.type === "dispose") {
      if (req.type === "init") await ensureRustFeaWasm();
      self.postMessage({ reqId: req.reqId, kind: "response", ok: true } satisfies WorkerResponse);
      return;
    }

    if (req.type === "solveStudy") {
      const { doc, study, mesh, thermalFieldF64 } = req.payload;
      assertAnalysisMeshGeometry(mesh);
      emit(10, "audit", "Running pre-flight quality & memory guardrails");
      const { materialName, props } = resolveStudyMaterial(doc, study);
      const warnings = auditStudyPreFlight(study, mesh, materialName, props);
      for(const z of mesh.meshZoneAudit??[])if(z.status!=="resolved")warnings.push({severity:"warning",code:"MESH_ZONE_UNRESOLVED",message:`Zone ${z.name}: ${z.status}; actual local p90 edge ${z.edgeP90M===null?"not available":(z.edgeP90M*1000).toFixed(2)+" mm"}, target ${(z.requestedSizeM*1000).toFixed(2)} mm.`});
      const fatal = warnings.find((w) => w.severity === "error");
      if (fatal) throw new Error(`[${fatal.code}] ${fatal.message}`);

      emit(25, "solve", thermalFieldF64 ? "Solving coupled thermo-mechanical elasticity" : "Running Rust faer supernodal Cholesky");
      const rustConfig = buildRustSolveConfig(doc, study, mesh, thermalFieldF64);
      const connU32 = new Uint32Array(mesh.elementConn.buffer, mesh.elementConn.byteOffset, mesh.elementConn.length);
      const solved = await executeRustStaticSolve(mesh.nodeCoordsF64, connU32, rustConfig);
      const s = solved.summary;
      const result: FeaResultPayload = {
        kernelWasmSha256:loadedKernelWasmSha256(),
        studyId: study.id, solverUsed: "rust_faer_cholesky", dofCount: s.dof_count, nnzLower: s.nnz_lower, solveTimeMs: s.solve_time_ms,
        nodalDisplacementF32: solved.buffers.displacements, nodalStressTensorPaF32: solved.buffers.stressTensor,
        nodalPrincipalsPaF32: solved.buffers.principals, nodalVonMisesPaF32: solved.buffers.vonMises,
        nodalTrescaPaF32: solved.buffers.tresca, nodalSafetyFactorF32: solved.buffers.safetyFactor, nodalStressErrorPaF32: solved.buffers.stressError,
        maxDisplacementM: s.max_displacement_m, maxVonMisesPa: s.max_von_mises_pa, maxPrincipalPa: s.max_principal_pa,
        minPrincipalPa: s.min_principal_pa, minSafetyFactor: s.min_safety_factor, reactionForceN: s.audit.total_reaction_force_n,
        equilibriumAudit: {
          supportReactions:s.audit.support_reactions??undefined,
          totalAppliedForceN: s.audit.total_applied_force_n, totalReactionForceN: s.audit.total_reaction_force_n,
          forceBalanceRelError: s.audit.force_balance_rel_error,forceBalanceScaleN:s.audit.force_balance_scale_n,momentBalanceScaleNm:s.audit.moment_balance_scale_nm, totalAppliedMomentNm: s.audit.total_applied_moment_nm,
          totalReactionMomentNm: s.audit.total_reaction_moment_nm, momentBalanceRelError: s.audit.moment_balance_rel_error,
          maxStressDiscontinuityPa: s.audit.max_stress_discontinuity_pa, meanStressDiscontinuityRatio: s.audit.mean_stress_discontinuity_ratio,
        },
        contactAudit:s.contact?{iterations:s.contact.iterations,activeNodes:s.contact.active_nodes,totalNodes:s.contact.total_nodes,maxPenetrationM:s.contact.max_penetration_m,totalCompressionN:s.contact.total_compression_n,maxTensileN:s.contact.max_tensile_n}:undefined,
        warnings,
      };
      emit(100, "done", `Solved ${result.dofCount.toLocaleString()} DOFs in ${result.solveTimeMs} ms`);
      postWorkerMessage({ reqId: req.reqId, kind: "response", ok: true, result } satisfies WorkerResponse<FeaResultPayload>, solved.transferables);
      return;
    }

    if (req.type === "solveShellNozzle") {
      await ensureRustFeaWasm();
      const { doc, study } = req.payload;
      const sh = study.shellNozzleSettings;
      if (!sh) throw new Error("shellNozzleSettings are required for shell_nozzle analysis.");
      emit(20, "shell", "Building graded polar-patch 5-DOF CST+DKT shell mesh & solving");
      const t0 = performance.now();
      const rustCfg = buildRustShellNozzleConfig(doc, study);
      const handle = run_shell_nozzle_wasm(rustCfg);
      try {
        const s = handle.summary();
        const nodeCoordsF64 = handle.take_node_coords();
        const boundaryTriIndices = handle.take_boundary_tri_indices();
        const boundaryTriToElement = handle.take_boundary_tri_to_element();
        const elementQuality = handle.take_element_quality();
        const nodalDisplacementF32 = handle.take_displacements();
        const nodalStressTensorPaF32 = handle.take_stress_tensor();
        const nodalPrincipalsPaF32 = handle.take_principals();
        const nodalVonMisesPaF32 = handle.take_von_mises();
        const nodalTrescaPaF32 = handle.take_tresca();
        const nodalSafetyFactorF32 = handle.take_safety_factor();
        const nodalStressErrorPaF32 = handle.take_stress_error();
        const shellSolveTimeMs = Number((performance.now() - t0).toFixed(2));

        const rect=sh.attachmentKind==="lug"?{alongM:sh.lugLengthAlongM??0,aroundM:sh.lugWidthAroundM??0,factors:sh.rectangularFactors}:undefined;
        const wrc = sh.attachmentKind === "lug"&&!sh.rectangularFactors
          ? null
          : evaluateWrc537Cylindrical({
              shellOdM: sh.shellOdM,
              shellThicknessM: sh.shellThicknessM,
              corrosionAllowanceM: sh.corrosionAllowanceM,
              attachmentOdM: sh.attachmentOdM,
              padOdM: sh.padOdM,
              padThicknessM: sh.padThicknessM,
              rectangular:rect,loads: sh.wrcLoads,
              coordinate: sh.coordinate ?? "LINEAR_GAMMA",
            });
        const wrcByLoc = new Map(wrc?.ok ? wrc.rows.map((r) => [r.location, r]) : []);
        const rows: WrcPointRow[] = (s.wrcPoints as Array<Record<string, unknown>>).map((fe) => {
          const loc = fe.location as WrcPointRow["location"];
          const w = wrcByLoc.get(loc);
          const feSi = fe.stressIntensityMpa as number;
          return {
            location: loc,
            wrcCircMpa: w?.circumferentialMpa,
            wrcLongMpa: w?.longitudinalMpa,
            wrcShearMpa: w?.shearMpa,
            wrcSiMpa: w?.stressIntensityMpa,
            wrcPlMpa: w?.membraneIntensityMpa,
            feCircMpa: fe.circumferentialMpa as number,
            feLongMpa: fe.longitudinalMpa as number,
            feShearMpa: fe.shearMpa as number,
            feSiMpa: feSi,
            ratio: w && w.stressIntensityMpa > 1e-6 ? feSi / w.stressIntensityMpa : null,
          };
        });
        const notes = [...(s.notes as string[]), ...(wrc?.notes ?? [])];
        if (sh.attachmentKind === "lug"&&!sh.rectangularFactors) notes.push("Rectangular lug: WRC 537 Bijlaard ratio factors not active; 5-DOF Shell FE stands alone.");
        const pressurePoints=(s.pressurePlusExternalPoints??[]) as Array<{location:string;stressIntensityMpa:number}>;
        const pressureGov=pressurePoints.length?pressurePoints.reduce((a,b)=>b.stressIntensityMpa>a.stressIntensityMpa?b:a):null;
        const combinedWrc=sh.attachmentKind!=="lug"||sh.rectangularFactors?evaluateWrcRoundAttachment({rectangular:rect,shellOdM:sh.shellOdM,shellThicknessM:sh.shellThicknessM,corrosionAllowanceM:sh.corrosionAllowanceM,attachmentOdM:sh.attachmentOdM,padOdM:sh.padOdM,padThicknessM:sh.padThicknessM,loads:sh.wrcLoads,coordinate:sh.coordinate,designPressurePa:sh.designPressurePa,Kn:sh.Kn,Kb:sh.Kb}):[];
        const wrcBenchmark: WrcBenchmarkSummary = {
          attachmentKind: sh.attachmentKind,
          gamma: s.gamma,
          beta: s.beta,
          shellRmM: s.shellRmM,
          shellThickM: s.shellThickM,
          r0M: s.effectiveR0M,
          shellDofs: s.dofCount,
          shellNodes: s.nodeCount,
          shellElements: s.elementCount,
          shellSolveTimeMs,
          wrcTier: wrc?.ok ? wrc.tier : sh.attachmentKind === "lug"&&!sh.rectangularFactors ? "FE_ONLY (LUG)" : "BLOCKED",
          wrcGoverningLocation: wrc?.ok ? wrc.governingLocation : null,
          wrcGoverningSiMpa: wrc?.ok ? wrc.governingSiMpa : null,
          wrcGoverningPlMpa: wrc?.ok ? wrc.governingPlMpa : null,
          feGoverningLocation: s.governingLocation,
          feGoverningSiMpa: s.governingSiMpa,
          feOverWrcRatio: wrc?.ok && wrc.governingSiMpa && wrc.governingSiMpa > 1e-6 ? s.governingSiMpa / wrc.governingSiMpa : null,
          ...(pressureGov?{pressureComparison:{pressurePa:sh.designPressurePa??0,hoopMpa:s.pressureHoopMpa,feCombinedSiMpa:pressureGov.stressIntensityMpa,feLocation:pressureGov.location,wrcLocations:combinedWrc.map(x=>({locationId:x.locationId,governingSiMpa:x.result.governingSiMpa,governingLocation:x.result.governingLocation}))}}:{}),
          signedWitness:makeWrcSignedWitness(sh,rustCfg,combinedWrc,pressurePoints),
          convergenceGciPct: s.gciPct ?? null,
          convergenceWord: s.convergenceWord ?? null,
          rows,
          notes,
        };
        const mesh: VolumeMeshPayload = {
          nodeCoordsF64,
          elementConn: new Int32Array(0),
          elementType: "tet4",
          boundaryTriIndices,
          boundaryTriToElement,
          elementQuality,
          physicalGroups: [],
          shellMeta: { isShellMesh: true, defaultThicknessM: s.shellThickM },
          qualityStats: { elementCount: s.elementCount, nodeCount: s.nodeCount, minScaledJacobian: 1.0, maxAspectRatio: 3.5, invertedElementCount: 0 },
        };
        const result: FeaResultPayload = {
        kernelWasmSha256:loadedKernelWasmSha256(),
          studyId: study.id,
          solverUsed: "rust_shell_cst_dkt",
          dofCount: s.dofCount,
          solveTimeMs: shellSolveTimeMs,
          nodalDisplacementF32,
          nodalStressTensorPaF32,
          nodalPrincipalsPaF32,
          nodalVonMisesPaF32,
          nodalTrescaPaF32,
          nodalSafetyFactorF32,
          nodalStressErrorPaF32,
          maxDisplacementM: s.maxDisplacementM,
          maxVonMisesPa: s.maxVonMisesPa,
          maxPrincipalPa: s.maxPrincipalPa,
          minPrincipalPa: s.minPrincipalPa,
          minSafetyFactor: s.minSafetyFactor,
          reactionForceN: s.audit.total_reaction_force_n,
          equilibriumAudit: {
          supportReactions:s.audit.support_reactions??undefined,
            totalAppliedForceN: s.audit.total_applied_force_n,
            totalReactionForceN: s.audit.total_reaction_force_n,
            forceBalanceRelError: s.audit.force_balance_rel_error,forceBalanceScaleN:s.audit.force_balance_scale_n,momentBalanceScaleNm:s.audit.moment_balance_scale_nm,
            totalAppliedMomentNm: s.audit.total_applied_moment_nm,
            totalReactionMomentNm: s.audit.total_reaction_moment_nm,
            momentBalanceRelError: s.audit.moment_balance_rel_error,
            maxStressDiscontinuityPa: s.audit.max_stress_discontinuity_pa,
            meanStressDiscontinuityRatio: s.audit.mean_stress_discontinuity_ratio,
          },
          wrcBenchmark,
          warnings: [],
        };
        emit(100, "done", `Solved ${s.dofCount.toLocaleString()} Shell DOFs in ${shellSolveTimeMs} ms`);
        postWorkerMessage({ reqId: req.reqId, kind: "response", ok: true, result: { mesh, result } }, [
          nodeCoordsF64.buffer as ArrayBuffer, boundaryTriIndices.buffer as ArrayBuffer, boundaryTriToElement.buffer as ArrayBuffer,
          elementQuality.buffer as ArrayBuffer, nodalDisplacementF32.buffer as ArrayBuffer, nodalStressTensorPaF32.buffer as ArrayBuffer,
          nodalPrincipalsPaF32.buffer as ArrayBuffer, nodalVonMisesPaF32.buffer as ArrayBuffer, nodalTrescaPaF32.buffer as ArrayBuffer,
          nodalSafetyFactorF32.buffer as ArrayBuffer, nodalStressErrorPaF32.buffer as ArrayBuffer,
        ]);
      } finally { handle.free(); }
      return;
    }

    if (req.type === "solveGeneralShell") {
      await ensureRustFeaWasm();
      const { doc, study, mesh,thermalFieldF64 } = req.payload;
      const { materialName, props } = resolveStudyMaterial(doc, study);
      const warnings = auditStudyPreFlight(study, mesh, materialName, props);
      for(const z of mesh.meshZoneAudit??[])if(z.status!=="resolved")warnings.push({severity:"warning",code:"MESH_ZONE_UNRESOLVED",message:`Zone ${z.name}: ${z.status}; actual local p90 edge ${z.edgeP90M===null?"not available":(z.edgeP90M*1000).toFixed(2)+" mm"}, target ${(z.requestedSizeM*1000).toFixed(2)} mm.`});
      for(const message of mesh.shellMeta?.approximationNotes??[])warnings.push({severity:"warning",code:"SHELL_GEOMETRY_APPROXIMATION",message});
      const fatal = warnings.find((w) => w.severity === "error");
      if (fatal) throw new Error(`[${fatal.code}] ${fatal.message}`);

      emit(30, "shell", "Solving general 3D CST+DKT Shell FE via Rust faer Cholesky");
      const t0 = performance.now();
      const rustCfg = buildRustGeneralShellConfig(doc, study, mesh);
      if(study.analysisType==="coupled_thermal_static"){const alpha=props.thermalExpansionCoeff??0,ref=study.thermalSettings?.referenceTempC??20;if(!Number.isFinite(alpha)||alpha<=0)throw Error("Shell thermal expansion coefficient required.");if(study.radialThermal)rustCfg.loads.push(radialExpansionLoad(study.radialThermal,alpha,ref));else{if(!thermalFieldF64||thermalFieldF64.length!==mesh.nodeCoordsF64.length/3)throw Error("Missing solved shell temperature field.");rustCfg.loads.push({kind:"thermal_nodal",alpha,reference_c:ref,temperatures_c:Array.from(thermalFieldF64)});}warnings.push({severity:"warning",code:"SHELL_THERMAL_SCOPE",message:study.radialThermal?"Radial layer FE integrated into membrane and bending; thin homogeneous cylinder only.":"Midsurface thermal FE, symmetric through-thickness temperature; no normal thermal gradient assumed."});}
      const handle = run_general_shell_wasm(mesh.nodeCoordsF64, mesh.boundaryTriIndices, rustCfg);
      try {
        const s = handle.summary();
        const nodalDisplacementF32 = handle.take_displacements();
        const nodalStressTensorPaF32 = handle.take_stress_tensor();
        const nodalPrincipalsPaF32 = handle.take_principals();
        const nodalVonMisesPaF32 = handle.take_von_mises();
        const nodalTrescaPaF32 = handle.take_tresca();
        const nodalSafetyFactorF32 = handle.take_safety_factor();
        const nodalStressErrorPaF32 = handle.take_stress_error();
        const shellStressLayers={top:decodeShellStressLayer(handle.take_shell_layer(0)),mid:decodeShellStressLayer(handle.take_shell_layer(1)),bottom:decodeShellStressLayer(handle.take_shell_layer(2))};
        const shellElementSurfaceTensors=study.branchFlex?.connection==="branch"||Boolean(study.trunnionHotspot)||Boolean(study.shoeStudy)||Boolean(study.skirtBenchmark?.decayM)||Boolean(study.bearingStudy&&study.bearingStudy.mode!=="pinch")?{top:handle.take_element_surface_tensor(0),bottom:handle.take_element_surface_tensor(1)}:undefined;
        const solveTimeMs = Number((performance.now() - t0).toFixed(2));

        const result: FeaResultPayload = {
        kernelWasmSha256:loadedKernelWasmSha256(),
          studyId: study.id,
          solverUsed: "rust_general_shell_cst_dkt",
          shellStressLayers,shellElementSurfaceTensors,
          dofCount: s.dof_count,
          nnzLower: s.nnz_lower,
          solveTimeMs,
          nodalDisplacementF32,
          nodalStressTensorPaF32,
          nodalPrincipalsPaF32,
          nodalVonMisesPaF32,
          nodalTrescaPaF32,
          nodalSafetyFactorF32,
          nodalStressErrorPaF32,
          maxDisplacementM: s.max_displacement_m,
          maxVonMisesPa: s.max_von_mises_pa,
          maxPrincipalPa: s.max_principal_pa,
          minPrincipalPa: s.min_principal_pa,
          minSafetyFactor: s.min_safety_factor,
          reactionForceN: s.audit.total_reaction_force_n,
          equilibriumAudit: {
          supportReactions:s.audit.support_reactions??undefined,
            totalAppliedForceN: s.audit.total_applied_force_n,
            totalReactionForceN: s.audit.total_reaction_force_n,
            forceBalanceRelError: s.audit.force_balance_rel_error,forceBalanceScaleN:s.audit.force_balance_scale_n,momentBalanceScaleNm:s.audit.moment_balance_scale_nm,
            totalAppliedMomentNm: s.audit.total_applied_moment_nm,
            totalReactionMomentNm: s.audit.total_reaction_moment_nm,
            momentBalanceRelError: s.audit.moment_balance_rel_error,
            maxStressDiscontinuityPa: s.audit.max_stress_discontinuity_pa,
            meanStressDiscontinuityRatio: s.audit.mean_stress_discontinuity_ratio,
          },
          contactAudit:s.contact?{iterations:s.contact.iterations,activeNodes:s.contact.active_nodes,totalNodes:s.contact.total_nodes,maxPenetrationM:s.contact.max_penetration_m,totalCompressionN:s.contact.total_compression_n,maxTensileN:s.contact.max_tensile_n}:undefined,
          warnings,
        };
        emit(100, "done", `Solved ${result.dofCount.toLocaleString()} Shell DOFs in ${solveTimeMs} ms`);
        postWorkerMessage(
          { reqId: req.reqId, kind: "response", ok: true, result } satisfies WorkerResponse<FeaResultPayload>,
          [
            nodalDisplacementF32.buffer as ArrayBuffer, nodalStressTensorPaF32.buffer as ArrayBuffer,
            nodalPrincipalsPaF32.buffer as ArrayBuffer, nodalVonMisesPaF32.buffer as ArrayBuffer,
            nodalTrescaPaF32.buffer as ArrayBuffer, nodalSafetyFactorF32.buffer as ArrayBuffer, nodalStressErrorPaF32.buffer as ArrayBuffer,
            ...Object.values(shellStressLayers).flatMap(l=>Object.values(l).map(a=>a.buffer as ArrayBuffer)),...(shellElementSurfaceTensors?Object.values(shellElementSurfaceTensors).map(a=>a.buffer as ArrayBuffer):[]),
          ]
        );
      } finally { handle.free(); }
      return;
    }

    if (req.type === "solveModal") {
      await ensureRustFeaWasm();
      const { doc, study, mesh } = req.payload;
      assertAnalysisMeshGeometry(mesh);
      if(study.analysisType==="buckling"){emit(25,"buckling","Solving reference prestress and geometric stiffness eigenmodes");const result={...solveCylinderBuckling(doc,study,mesh),kernelWasmSha256:loadedKernelWasmSha256()};emit(100,"done","Buckling eigenmodes extracted");postWorkerMessage({reqId:req.reqId,kind:"response",ok:true,result},[result.modeShapesF32.buffer as ArrayBuffer]);return;}
      const shell=Boolean(mesh.shellMeta?.isShellMesh);
      emit(25,"modal",shell?"Running Shell CST+DKT consistent-mass shift-invert":"Running Shift-Invert Subspace Iteration (faer + Duffy mass)");
      const connU32 = new Uint32Array(mesh.elementConn.buffer, mesh.elementConn.byteOffset, mesh.elementConn.length);
      const mc=buildRustModalConfig(doc,study,mesh);
      const handle=shell?run_shell_modal_wasm(mesh.nodeCoordsF64,mesh.boundaryTriIndices,{...mc,shell:buildRustGeneralShellConfig(doc,{...study,loads:[]},mesh)}):run_modal_wasm(mesh.nodeCoordsF64,connU32,mc);
      try {
        const s = handle.summary();
        const modeShapesF32 = handle.take_mode_shapes();
        const payload: ModalResultPayload = {
          kernelWasmSha256:loadedKernelWasmSha256(),
          dofCount: s.dof_count, equationDofCount:shell?s.dof_count*2:s.dof_count, formulation:shell?"shell_cst_dkt":"solid", totalMassKg: s.total_mass_kg, iterations: s.iterations, converged: s.converged,
          modes: s.modes.map((m: Record<string, unknown>) => ({
            modeIndex: m.mode_index as number, frequencyHz: m.frequency_hz as number, omegaRadS: m.omega_rad_s as number,
            participationFactors: m.participation_factors as Vec3, effectiveMassKg: m.effective_mass_kg as Vec3,
            effectiveMassRatio: m.effective_mass_ratio as Vec3,
          })),
          modeShapesF32,
        };
        emit(100, "done", `Extracted ${payload.modes.length} natural modes`);
        postWorkerMessage({ reqId: req.reqId, kind: "response", ok: true, result: payload } satisfies WorkerResponse<ModalResultPayload>, [modeShapesF32.buffer as ArrayBuffer]);
      } finally { handle.free(); }
      return;
    }

    if (req.type === "solveThermal") {
      await ensureRustFeaWasm();
      const { doc, study, mesh } = req.payload;
      assertAnalysisMeshGeometry(mesh);
      const shell=Boolean(mesh.shellMeta?.isShellMesh);
      if(shell&&study.radialThermal){const result={...radialShellResult(study.radialThermal,mesh),kernelWasmSha256:loadedKernelWasmSha256()};postWorkerMessage({reqId:req.reqId,kind:"response",ok:true,result});return;}
      emit(25, "thermal", "Solving steady-state 3D heat conduction & convection");
      const connU32 = new Uint32Array(mesh.elementConn.buffer, mesh.elementConn.byteOffset, mesh.elementConn.length);
      const handle=shell?run_shell_thermal_wasm(mesh.nodeCoordsF64,mesh.boundaryTriIndices,buildShellThermalConfig(doc,study,mesh)):run_thermal_wasm(mesh.nodeCoordsF64,connU32,buildRustThermalConfig(doc,study,mesh));
      try {
        const s = handle.summary();
        const nodalTempF32 = handle.take_temperatures_f32();
        const nodalTempF64 = handle.take_temperatures_f64();
        const nodalFluxVecF32 = handle.take_flux_vectors();
        const nodalFluxMagF32 = handle.take_flux_magnitudes();
        const payload: ThermalResultPayload = {
          kernelWasmSha256:loadedKernelWasmSha256(),
          formulation:shell?"shell_in_plane":"solid",nodeCount: s.node_count, nodalTempF32, nodalTempF64, nodalFluxVecF32, nodalFluxMagF32,
          minTemp: s.min_temp, maxTemp: s.max_temp, maxFluxWm2: s.max_flux_w_m2,
          totalHeatInW: s.audit.total_heat_in_w, totalHeatOutW: s.audit.total_heat_out_w,
          energyBalanceRelError: s.audit.energy_balance_rel_error,
        };
        if(study.radialThermal)annotateRadialSolid(study.radialThermal,mesh,payload);
        emit(100, "done", `Thermal range ${payload.minTemp.toFixed(1)}..${payload.maxTemp.toFixed(1)} °C`);
        postWorkerMessage(
          { reqId: req.reqId, kind: "response", ok: true, result: payload } satisfies WorkerResponse<ThermalResultPayload>,
          [nodalTempF32.buffer as ArrayBuffer, nodalTempF64.buffer as ArrayBuffer, nodalFluxVecF32.buffer as ArrayBuffer, nodalFluxMagF32.buffer as ArrayBuffer]
        );
      } finally { handle.free(); }
      return;
    }

    if (req.type === "sliceVolumeMesh") {
      await ensureRustFeaWasm();
      const { mesh, result, scalarArray, planeNormal, planeOffset } = req.payload;
      const connU32 = new Uint32Array(mesh.elementConn.buffer, mesh.elementConn.byteOffset, mesh.elementConn.length);
      const handle = slice_mesh_wasm(mesh.nodeCoordsF64, connU32, mesh.elementType === "tet10", result.nodalDisplacementF32, scalarArray, planeNormal[0], planeNormal[1], planeNormal[2], planeOffset);
      try {
        const basePositionsF32 = handle.take_base_positions(), displacementsF32 = handle.take_displacements();
        const scalarsF32 = handle.take_scalars(), triElementIds = handle.take_tri_element_ids();
        const payload: VolumetricSlicePayload = {
          basePositionsF32, displacementsF32, scalarsF32, triElementIds,
          triangleCount: handle.triangle_count(), cutAreaM2: handle.cut_area_m2(), minScalar: handle.min_scalar(), maxScalar: handle.max_scalar(),
        };
        postWorkerMessage(
          { reqId: req.reqId, kind: "response", ok: true, result: payload } satisfies WorkerResponse<VolumetricSlicePayload>,
          [basePositionsF32.buffer as ArrayBuffer, displacementsF32.buffer as ArrayBuffer, scalarsF32.buffer as ArrayBuffer, triElementIds.buffer as ArrayBuffer]
        );
      } finally { handle.free(); }
      return;
    }

    if (req.type === "linearizeStress") {
      await ensureRustFeaWasm();
      const { mesh, result, pointA, pointB, numSamples } = req.payload;
      if (!result.nodalStressTensorPaF32) throw new Error("Full 6-component Cauchy stress tensor is required for ASME linearization.");
      const connU32 = new Uint32Array(mesh.elementConn.buffer, mesh.elementConn.byteOffset, mesh.elementConn.length);
      const raw = linearize_stress_wasm(mesh.nodeCoordsF64, connU32, mesh.elementType === "tet10", result.nodalStressTensorPaF32, pointA[0], pointA[1], pointA[2], pointB[0], pointB[1], pointB[2], numSamples ?? 41);
      const payload: StressLinearizationPayload = {
        pointA: raw.point_a, pointB: raw.point_b, thicknessM: raw.thickness_m,
        samples: raw.samples.map((p: Record<string, unknown>) => ({
          distanceM: p.distance_m as number, position: p.position as Vec3, insideSolid: p.inside_solid as boolean,
          stressTensorPa: p.stress_tensor_pa as [number, number, number, number, number, number],
          vonMisesPa: p.von_mises_pa as number, trescaPa: p.tresca_pa as number, principalsPa: p.principals_pa as Vec3,
        })),
        membraneTensorPa: raw.membrane_tensor_pa, bendingTensorPa: raw.bending_tensor_pa,
        membraneVonMisesPa: raw.membrane_von_mises_pa, membraneTrescaPa: raw.membrane_tresca_pa,
        bendingVonMisesPa: raw.bending_von_mises_pa,
        membranePlusBendingAVonMisesPa: raw.membrane_plus_bending_a_von_mises_pa,
        membranePlusBendingBVonMisesPa: raw.membrane_plus_bending_b_von_mises_pa,
        peakAVonMisesPa: raw.peak_a_von_mises_pa, peakBVonMisesPa: raw.peak_b_von_mises_pa,
      };
      self.postMessage({ reqId: req.reqId, kind: "response", ok: true, result: payload } satisfies WorkerResponse<StressLinearizationPayload>);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      reqId: req.reqId, kind: "response", ok: false,
      error: { code: message.includes("[CANCELLED]") ? "CANCELLED" : message.includes("[MEMORY_BUDGET_EXCEEDED]") ? "MEMORY_LIMIT" : "SOLVER_ERROR", message },
    } satisfies WorkerResponse);
  }
};
