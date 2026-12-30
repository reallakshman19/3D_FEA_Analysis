import {MeshZonesPanel} from "./MeshZonesPanel";
import {lazy,Suspense,useState} from "react";
import {decodePvAttachments,meshZoneGeometryKey} from "@g3d/core-contracts";
import type { FeaElementFormulation, FeaMeshPreset, FeaStudySpec, Generic3dDocument } from "@g3d/core-contracts";
import { extractShellNozzleSettingsFromNode } from "./pvNozzleBuilder";
import { applyFormulationChange, resolveStudyFormulation } from "./studioHelpers";

const EngineeringQualificationPanel=lazy(()=>import("./EngineeringQualificationPanel").then(m=>({default:m.EngineeringQualificationPanel})));
const ReferenceComparisonPanel=lazy(()=>import("./ReferenceComparisonPanel"));
const MeshRefinementAdvisor=lazy(()=>import("./MeshRefinementAdvisor").then(m=>({default:m.MeshRefinementAdvisor})));
export interface MeshSolverSectionProps {
  doc: Generic3dDocument;
  study: FeaStudySpec;
  onStudyChange: (next: FeaStudySpec) => void;
  pickedPoint?:import("@g3d/core-contracts").Vec3;
  mesh?:import("@g3d/core-contracts").VolumeMeshPayload|null;result?:import("@g3d/core-contracts").FeaResultPayload|null;errorText?:string|null;busy?:boolean;
}

export function MeshSolverSection({ doc, study, onStudyChange,pickedPoint,mesh,result,errorText,busy }: MeshSolverSectionProps) {
  const [showReferenceComparison,setShowReferenceComparison]=useState(false);
  const formulation = resolveStudyFormulation(study);
  const targetId = study.targetNodeIds[0] ?? doc.rootNodeIds[doc.rootNodeIds.length - 1];
  const targetNode = targetId ? doc.nodes[targetId] : undefined;
  const pvWtM = typeof targetNode?.metadata?.pvWtM === "number" ? targetNode.metadata.pvWtM : undefined;
  const pvIdM = typeof targetNode?.metadata?.pvIdM === "number" ? targetNode.metadata.pvIdM : undefined;
  const shellThicknessM =
    study.meshSettings.shellThicknessM ?? pvWtM ?? study.shellNozzleSettings?.shellThicknessM ?? 0.012;
  const pvOdM =
    typeof targetNode?.metadata?.pvOdM === "number"
      ? targetNode.metadata.pvOdM
      : pvIdM !== undefined
        ? pvIdM + 2 * (pvWtM ?? shellThicknessM)
        : undefined;
  const additional=decodePvAttachments(targetNode?.metadata?.pvAttachments);
  const multi=additional.length>0;
  const solidAttachment=additional.some(r=>r.kind==="lug"||r.kind==="trunnion"&&r.construction==="SOLID")||targetNode?.metadata?.pvKind==="nozzle_on_shell"&&(targetNode.metadata.pvAttachmentKind==="lug"||targetNode.metadata.pvAttachmentKind==="trunnion"&&targetNode.metadata.pvTrunnionConstruction!=="HOLLOW");
  const curved=Boolean(targetNode?.metadata?.pvHostShape&&targetNode.metadata.pvHostShape!=="CYLINDER");
  const hasNozzleMeta = targetNode?.metadata?.pvKind === "nozzle_on_shell" || Boolean(study.shellNozzleSettings);
  const odM = pvOdM ?? study.shellNozzleSettings?.shellOdM;
  const gamma =
    odM && shellThicknessM > 0 ? Math.max(1e-4, 0.5 * (odM - shellThicknessM)) / shellThicknessM : undefined;

  const isWrcPolar =
    !curved&&!multi&&!study.branchFlex&&formulation === "shell_5dof" &&
    (study.analysisType === "shell_nozzle" || Boolean(study.analysisType==="linear_static"&&study.meshSettings.useWrcPolarBenchmark && hasNozzleMeta));

  const updateThicknessMm = (mm: number) => {
    if (!Number.isFinite(mm) || mm <= 0) return;
    const tM = mm * 0.001;
    onStudyChange({
      ...study,
      meshSettings: { ...study.meshSettings, shellThicknessM: tM },
      shellNozzleSettings: study.shellNozzleSettings
        ? { ...study.shellNozzleSettings, shellThicknessM: tM }
        : undefined,
    });
  };

  const toggleWrcPolar = (checked: boolean) => {
    const shellNozzleSettings =
      checked && targetNode?.metadata?.pvKind === "nozzle_on_shell"
        ? extractShellNozzleSettingsFromNode(targetNode, study.shellNozzleSettings)
        : study.shellNozzleSettings;
    onStudyChange({
      ...study,
      analysisType: "linear_static",
      meshSettings: {
        ...study.meshSettings,
        formulation: "shell_5dof",
        useWrcPolarBenchmark: checked,
        shellThicknessM,
      },
      shellNozzleSettings,
    });
  };

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">4. Mesh &amp; Solver</div>
        {gamma !== undefined && (
          <span className="font-mono text-[9px] text-sky-300">{curved?"Host Rm/T":"Rm/T γ"}={gamma.toFixed(1)}</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <select
          aria-label="Mesh density preset"
          disabled={isWrcPolar}
          value={study.meshSettings.preset}
          onChange={(e) =>
            onStudyChange({ ...study, meshSettings: { ...study.meshSettings, preset: e.target.value as FeaMeshPreset,...(e.target.value!=="custom"?{minElementSizeM:undefined,maxElementSizeM:undefined,localJunctionElementSizeM:undefined}:{}) } })
          }
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] disabled:opacity-50"
        >
          <option value="draft">Draft (Fast)</option>
          <option value="standard">Standard</option>
          <option value="fine">Fine (Stress)</option>
          <option value="custom">Custom mesh</option>
        </select>

        <select
          aria-label="Section solver formulation"
          value={formulation}
          onChange={(e) => onStudyChange(applyFormulationChange(doc, study, e.target.value as FeaElementFormulation))}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-emerald-200"
        >
          <option value="shell_5dof">5-DOF Shell (CST+DKT)</option>
          <option value="tet10">3D Solid Tet10 (Rec.)</option>
          <option value="tet4">3D Solid Tet4 (Coarse)</option>
        </select>
      </div>

      <Suspense fallback={<p className="text-xs text-slate-400">Loading mesh advisor…</p>}><MeshRefinementAdvisor key={JSON.stringify([study.id,targetId,targetId?meshZoneGeometryKey(doc,targetId):null,formulation,study.trunnionHotspot,targetNode&&"materialId" in targetNode?doc.materials[targetNode.materialId]:null])} doc={doc} study={study} targetId={targetId} mesh={mesh} result={result} errorText={errorText} busy={busy} onChange={onStudyChange}/></Suspense>
      <MeshZonesPanel doc={doc} study={study} targetId={targetId} pickedPoint={pickedPoint} onChange={onStudyChange}/>
      {!isWrcPolar&&study.meshSettings.preset==="custom"&&<div className="space-y-1 rounded border border-slate-700 p-2">
        <div className="grid grid-cols-3 gap-1 text-[10px]">{([["minElementSizeM","Min size (mm)"],["maxElementSizeM","Max size (mm)"],["localJunctionElementSizeM","Junction size (mm)"]] as const).map(([key,label])=><label key={key}>{label}<input aria-label={label} type="number" min={0} step={1} value={study.meshSettings[key]===undefined?"":study.meshSettings[key]!*1000} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,[key]:Number(e.target.value)>0?Number(e.target.value)/1000:undefined}})} className="w-full rounded bg-slate-950 p-1"/></label>)}</div>
        <label className="text-[10px]"><input type="checkbox" checked={study.meshSettings.curvatureRefinement} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,curvatureRefinement:e.target.checked}})}/> Curvature refinement</label>
        {formulation==="tet10"&&study.bearingStudy&&study.bearingStudy.mode!=="pinch"&&<div className="text-[10px]"><label><input type="checkbox" aria-label={study.bearingStudy?.mode==="band"?"Use conformal full band Tet10":"Use conformal bearing patch Tet10"} checked={study.meshSettings.bearingConformalSolid===true} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,bearingConformalSolid:e.target.checked}})}/> Use conformal bearing Tet10 (verified annular CAD and exact load boundaries)</label>{study.meshSettings.bearingConformalSolid&&<label>Radial layers<input aria-label="Band radial layers" type="number" min={1} max={3} value={study.meshSettings.bearingSolidRadialLayers??1} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,bearingSolidRadialLayers:Number(e.target.value)}})}/></label>}</div>}
        {formulation==="tet10"&&<label className="block text-[10px]"><input type="checkbox" aria-label="Retain Tet10 curvature during healing" checked={study.meshSettings.retainTet10Curvature===true} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,retainTet10Curvature:e.target.checked}})}/> Retain Tet10 curvature during healing (diagnostic; verify mesh)</label>}
        {formulation==="tet10"&&<label className="block text-[10px]"><input type="checkbox" aria-label="Minimize Tet10 boundary motion" checked={study.meshSettings.selectiveTet10Healing===true} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,selectiveTet10Healing:e.target.checked}})}/> Minimize Tet10 boundary motion during healing (diagnostic)</label>}
        {(formulation==="shell_5dof"||formulation==="tet10")&&study.branchFlex?.connection==="branch"&&<label className="block text-[10px]"><input aria-label="Refine exact saddle ring" type="checkbox" checked={study.meshSettings.useSaddleRingRefinement===true} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,useSaddleRingRefinement:e.target.checked}})}/> Refine exact saddle ring (local stress stations; diagnostic)</label>}
        <p className="text-[10px] text-amber-300">Blank = automatic; junction size sets the elements at round attachments and shoe welds. Verify quality and convergence, especially through thin walls.</p>
      </div>}
      {formulation === "shell_5dof" ? (
        <div className="space-y-1.5 rounded border border-sky-900/60 bg-sky-950/25 p-2 text-[10px]">
          {isWrcPolar ? (
            <div className="font-mono text-sky-300">
              Graded polar shell patch (5-DOF CST+DKT; mesh size varies by geometry)
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sky-200">Gmsh 2D Midsurface Tri3 (6-DOF/node)</span>
              <label className="flex items-center gap-1 text-slate-300">
                <span>t</span>
                <input
                  aria-label="Shell wall thickness (mm)"
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={Number((shellThicknessM * 1000).toFixed(2))}
                  onChange={(e) => updateThicknessMm(Number(e.target.value))}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-100"
                />
                <span>mm</span>
              </label>
            </div>
          )}
          {!isWrcPolar&&solidAttachment&&<label className="block text-slate-200"><input aria-label="Equivalent stiff footprint shell" type="checkbox" checked={Boolean(study.meshSettings.useEquivalentRigidFootprint)} onChange={e=>onStudyChange({...study,meshSettings:{...study.meshSettings,useEquivalentRigidFootprint:e.target.checked}})}/> Equivalent stiff footprint shell (host stress only)<p className="text-amber-300">{curved?"Curved host: 10× thickness stiff footprint is an unvalidated engineering surrogate; local source has no spherical FE witness.":"Cylindrical host: LAFEA 4× or 10× thickness surrogate."} Use Tet10 for physical attachment stress.</p></label>}
          {hasNozzleMeta && !curved && !multi && !study.branchFlex && (
            <label className="flex items-center gap-1.5 text-slate-200">
              <input
                type="checkbox"
                checked={isWrcPolar}
                onChange={(e) => toggleWrcPolar(e.target.checked)}
              />
              <span>WRC 537 Cross-Check (Polar Patch)</span>
            </label>
          )}
        </div>
      ) : (
        gamma !== undefined &&
        gamma > 15 && (
          <div className="flex items-center justify-between gap-2 rounded border border-sky-800/70 bg-sky-950/30 px-2 py-1 text-[10px] text-sky-200">
            <span>Thin shell (host Rm/T={gamma.toFixed(1)} &gt; 15)</span>
            <button
              type="button"
              onClick={() => onStudyChange(applyFormulationChange(doc, study, "shell_5dof"))}
              className="rounded bg-sky-700 px-1.5 py-0.5 font-medium text-white hover:bg-sky-600"
            >
              Use 5-DOF Shell
            </button>
          </div>
        )
      )}
      {mesh&&<Suspense fallback={null}><EngineeringQualificationPanel mesh={mesh}/></Suspense>}
      <button type="button" className="rounded border border-slate-700 px-2 py-1" onClick={()=>setShowReferenceComparison(v=>!v)}>{showReferenceComparison?"Hide reference comparison":"Reference comparison"}</button>
      {showReferenceComparison&&<Suspense fallback={<p>Loading reference comparison…</p>}><ReferenceComparisonPanel/></Suspense>}
    </>
  );
}
