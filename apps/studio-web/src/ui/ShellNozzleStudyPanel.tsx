import {lazy,Suspense,useState} from "react";
const PhysicalStations=lazy(()=>import("./WrcPhysicalStationPanel"));
const RectangularFactors=lazy(()=>import("./WrcRectangularFactorInput"));
const TrunnionHandPanel=lazy(()=>import("./TrunnionHandPanel"));
const TrunnionHotspotPanel=lazy(()=>import("./TrunnionHotspotPanel"));
import {BranchFlexPanel} from "./BranchFlexPanel";
import {MultiAttachmentStudyPanel} from "./MultiAttachmentStudyPanel";
const CurvedShellStudyPanel=lazy(()=>import("./CurvedShellStudyPanel").then(m=>({default:m.CurvedShellStudyPanel})));
import {attachmentGeometryKey} from "@g3d/core-contracts";
import type { FeaResultPayload,FeaStudySpec, Generic3dDocument, ShellNozzleStudySettings, ShellWrcLoadSet,SphereWrcInput,SphereWrcEvaluation } from "@g3d/core-contracts";
import { extractShellNozzleSettingsFromNode } from "./pvNozzleBuilder";
import { readPvSpecFromNode } from "./pvPipingBuilder";
import {WrcGlobalLoadPanel} from "./WrcGlobalLoadPanel";
import { buildWrcBenchmarkFaceActions, WRC_BENCHMARK_WRENCH_ID,WRC_BENCHMARK_PRESSURE_ID } from "./pvWrcFaceActions";

export interface ShellNozzleStudyPanelProps {
  doc?: Generic3dDocument;
  result?:FeaResultPayload|null;
  study: FeaStudySpec;
  onStudyChange: (next: FeaStudySpec) => void;
  evaluateSphericalWrc?:(x:SphereWrcInput)=>Promise<SphereWrcEvaluation>;
}

const DEFAULT_WRC_EX1_LOADS: ShellWrcLoadSet = {
  P: -2000,
  Vc: 500,
  Vl: -800,
  Mc: 1500,
  Ml: -2500,
  Mt: 1000,
};

export function ShellNozzleStudyPanel(props:ShellNozzleStudyPanelProps){
 const node=props.doc?.nodes[props.study.targetNodeIds[0]],spec=node?readPvSpecFromNode(node):null;
 const [handOpen,setHandOpen]=useState(false);
 if(node&&spec?.additionalAttachments?.length)return <MultiAttachmentStudyPanel node={node} spec={spec} study={props.study} onStudyChange={props.onStudyChange}/>;
 const shape=props.study.shellNozzleSettings?.hostShape;
 if(shape&&shape!=="CYLINDER")return <Suspense fallback={<p>Loading curved-shell study…</p>}><CurvedShellStudyPanel {...props}/></Suspense>;
 return <>{node&&spec?.attachmentKind==="trunnion"&&<><button type="button" className="w-full rounded border border-amber-700 p-1 text-[11px]" onClick={()=>setHandOpen(!handOpen)}>{handOpen?"Close trunnion hand check":"Open trunnion hand check"}</button>{handOpen&&<Suspense fallback={<p>Loading hand calculation…</p>}><TrunnionHandPanel key={node.id} node={node}/></Suspense>}</>}{node&&props.doc&&(spec?.attachmentKind==="nozzle"||spec?.attachmentKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW")&&<BranchFlexPanel node={node} doc={props.doc} study={props.study} result={props.result} onChange={props.onStudyChange}/>}{node&&props.doc&&spec?.attachmentKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW"&&<Suspense fallback={<p>Loading trunnion loads…</p>}><TrunnionHotspotPanel key={node.id+attachmentGeometryKey(node)} node={node} doc={props.doc} study={props.study} result={props.result} onChange={props.onStudyChange}/></Suspense>}{spec?.padUnrolledWidthM?<p className="text-[11px] text-amber-300">Wrapped pad is not equivalent to a circular WRC polar footprint. Physical Tet10 or the explicit centred equivalent shell study only.</p>:!props.study.branchFlex&&<CylindricalNozzleStudyPanel {...props}/>}</>;
}
function CylindricalNozzleStudyPanel({ doc, study, result, onStudyChange }: ShellNozzleStudyPanelProps) {
  const targetNode = doc && study.targetNodeIds[0] ? doc.nodes[study.targetNodeIds[0]] : undefined;
  const sh: ShellNozzleStudySettings =
    study.shellNozzleSettings ?? extractShellNozzleSettingsFromNode(targetNode);

  const [setupError,SE]=useState("");
  const managedWrench = study.loads.some(l=>l.id===WRC_BENCHMARK_WRENCH_ID);
  const cadSpec = targetNode ? readPvSpecFromNode(targetNode) : null;
  const updateShell = (patch: Partial<ShellNozzleStudySettings>) => {
    const nextShell={...sh,...patch};
    // Only refresh an explicitly preset-managed wrench. Custom/removed loads
    // are not silently replaced and polar geometry edits do not rebuild CAD.
    const updated=managedWrench&&(patch.wrcLoads||patch.designPressurePa!==undefined)&&cadSpec&&targetNode?buildWrcBenchmarkFaceActions(targetNode.id,cadSpec,nextShell.wrcLoads,targetNode.transform,nextShell.designPressurePa??0).loads:undefined;
    onStudyChange({
      ...study,
      meshSettings:
        typeof patch.shellThicknessM === "number"
          ? { ...study.meshSettings, shellThicknessM: patch.shellThicknessM }
          : study.meshSettings,
      shellNozzleSettings: nextShell,
      loads:updated?[...study.loads.filter(l=>![WRC_BENCHMARK_WRENCH_ID,WRC_BENCHMARK_PRESSURE_ID].includes(l.id)),...updated]:study.loads,
    });
  };
  const updateLoad = (key: keyof ShellWrcLoadSet, val: number) => {
    updateShell({ wrcLoads: { ...sh.wrcLoads, [key]: Number.isFinite(val) ? val : 0 } });
  };

  const tEff = Math.max(1e-4, sh.shellThicknessM - sh.corrosionAllowanceM);
  const rmM = 0.5 * (sh.shellOdM - tEff);
  const gamma = rmM / tEff;
  const r0 = sh.padOdM && sh.padOdM > sh.attachmentOdM && (sh.padThicknessM ?? 0) > 0
    ? 0.5 * sh.padOdM
    : 0.5 * sh.attachmentOdM;
  const beta = sh.attachmentKind === "lug" ? (0.5 * (sh.lugWidthAroundM ?? 0.1)) / rmM : (0.875 * r0) / rmM;

  return (
    <section className="space-y-2 rounded-md border border-sky-800/70 bg-sky-950/20 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
          Shell FE &amp; WRC 537 Loads
        </span>
        <button
          type="button"
          onClick={() => {
            if (targetNode) updateShell(extractShellNozzleSettingsFromNode(targetNode, sh));
          }}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-sky-300 hover:bg-slate-700"
        >
          Sync Geometry
        </button>
      </div>

      {cadSpec&&targetNode&&<div className="space-y-1">
        <button type="button" onClick={()=>{try{
          const actions=buildWrcBenchmarkFaceActions(targetNode.id,cadSpec,sh.wrcLoads,targetNode.transform,sh.designPressurePa??0);
          onStudyChange({...study,constraints:[...study.constraints.filter(c=>c.id!=="wrc_benchmark_end_clamps"),...actions.constraints],loads:[...study.loads.filter(l=>![WRC_BENCHMARK_WRENCH_ID,WRC_BENCHMARK_PRESSURE_ID].includes(l.id)),...actions.loads]});
          SE("");
        }catch(e){SE(String(e))}}} className="w-full rounded bg-sky-800 py-1 text-[11px]">Apply benchmark restraints and WRC wrench from CAD</button>
        {setupError&&<p role="alert" className="text-rose-300">{setupError}</p>}
      </div>}
      {result?.wrcPhysicalStations&&targetNode&&result.wrcPhysicalStations.key===JSON.stringify([attachmentGeometryKey(targetNode),study.constraints,study.loads,study.meshSettings])&&<Suspense fallback={<p>Loading station witness…</p>}><PhysicalStations receipt={result.wrcPhysicalStations}/></Suspense>}
      {sh.attachmentKind==="lug"&&<Suspense fallback={<p>Loading factor controls…</p>}><RectangularFactors settings={sh} onChange={rectangularFactors=>updateShell({rectangularFactors})}/></Suspense>}
      {gamma<=15&&<p className="text-amber-300 text-[10px]">Thick-shell zone: polar / Kirchhoff thin-shell is a comparison only. Prefer Tet10 for physical through-thickness response.</p>}
      {cadSpec?.sourceBasis&&<p className="text-[10px] text-amber-200">Source basis: {cadSpec.sourceBasis}</p>}
      {managedWrench && <p className="text-[10px] text-sky-200">Benchmark setup: both end faces fixed; WRC wrench transported from shell midsurface to CAD nozzle tip. WRC load edits refresh the preset wrench. Polar geometry entries are independent; use Sync Geometry before comparing to CAD.</p>}
      <div className="grid grid-cols-3 gap-1 rounded bg-slate-950/80 p-1.5 text-center font-mono text-[9px] text-slate-300">
        <div>Rm/T γ = <span className="text-sky-300">{gamma.toFixed(1)}</span></div>
        <div>β = <span className="text-sky-300">{beta.toFixed(3)}</span></div>
        <div className="uppercase text-emerald-300">{sh.attachmentKind}</div>
      </div>

      <div className="grid grid-cols-3 gap-1.5 text-[10px]">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Shell OD (mm)</span>
          <input type="number" step={10} value={Number((sh.shellOdM * 1000).toFixed(1))}
            onChange={(e) => Number(e.target.value) > 0 && updateShell({ shellOdM: Number(e.target.value) * 0.001 })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Wall T (mm)</span>
          <input type="number" step={0.5} value={Number((sh.shellThicknessM * 1000).toFixed(2))}
            onChange={(e) => Number(e.target.value) > 0 && updateShell({ shellThicknessM: Number(e.target.value) * 0.001 })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Att. OD (mm)</span>
          <input type="number" step={5} value={Number((sh.attachmentOdM * 1000).toFixed(1))}
            onChange={(e) => Number(e.target.value) > 0 && updateShell({ attachmentOdM: Number(e.target.value) * 0.001 })}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-slate-100" />
        </label>
      </div>

      <div className="grid grid-cols-3 gap-1.5 text-[10px]">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">P Radial (N)</span>
          <input type="number" step={100} value={sh.wrcLoads.P} onChange={(e) => updateLoad("P", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Vc Circ (N)</span>
          <input type="number" step={100} value={sh.wrcLoads.Vc} onChange={(e) => updateLoad("Vc", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Vl Long (N)</span>
          <input type="number" step={100} value={sh.wrcLoads.Vl} onChange={(e) => updateLoad("Vl", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Mc Circ (N·m)</span>
          <input type="number" step={100} value={sh.wrcLoads.Mc} onChange={(e) => updateLoad("Mc", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Ml Long (N·m)</span>
          <input type="number" step={100} value={sh.wrcLoads.Ml} onChange={(e) => updateLoad("Ml", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Mt Tors (N·m)</span>
          <input type="number" step={100} value={sh.wrcLoads.Mt} onChange={(e) => updateLoad("Mt", Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-amber-200" />
        </label>
      </div>

      <WrcGlobalLoadPanel loads={sh.wrcLoads} angleDeg={sh.attachmentAngleDeg} onApply={wrcLoads=>updateShell({wrcLoads})}/>
      <div className="grid grid-cols-3 gap-1 text-[10px]">
        <label>Design P (MPa)<input type="number" min={0} step={.1} value={(sh.designPressurePa??0)/1e6} onChange={e=>updateShell({designPressurePa:Number(e.target.value)*1e6})} className="w-full rounded bg-slate-950 p-1"/></label>
        <label>Kn<input type="number" min={1} step={.1} value={sh.Kn??1} onChange={e=>updateShell({Kn:Number(e.target.value)})} className="w-full rounded bg-slate-950 p-1"/></label>
        <label>Kb<input type="number" min={1} step={.1} value={sh.Kb??1} onChange={e=>updateShell({Kb:Number(e.target.value)})} className="w-full rounded bg-slate-950 p-1"/></label>
      </div>
      {(sh.designPressurePa??0)>0&&<p className="text-[10px] text-amber-300">Polar pressure result adds closed-end nominal membrane to external FE WRC points, not the contour. Physical shell/solid benchmark setup applies wetted surface pressure on the represented open-ended geometry without inferred pressure-end thrust. SCFs apply to analytical WRC only.</p>}
      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={sh.runConvergence ?? true} onChange={(e) => updateShell({ runConvergence: e.target.checked })} />
          3-Mesh GCI
        </label>
        <select value={sh.coordinate ?? "LINEAR_GAMMA"} onChange={(e) => updateShell({ coordinate: e.target.value as "LINEAR_GAMMA" | "LOG_GAMMA" })}
          className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 font-mono text-[10px] text-sky-300">
          <option value="LINEAR_GAMMA">Linear γ</option>
          <option value="LOG_GAMMA">Log γ</option>
        </select>
        <button type="button" onClick={() => updateShell({ wrcLoads: { ...DEFAULT_WRC_EX1_LOADS } })}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-200 hover:bg-slate-700">
          Ex. 1 Loads
        </button>
      </div>
    </section>
  );
}
