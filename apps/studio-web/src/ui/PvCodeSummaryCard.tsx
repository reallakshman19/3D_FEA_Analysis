import {useState} from "react";
import {evaluatePressureClause,pressureClauseKey,type PressureClauseInput,type DisplayUnit,type MaterialSpec} from "@g3d/core-contracts";
import type { PvComponentSpec } from "./pvPipingBuilder";
import type { AsmeCodeBasis,PressureUnit } from "./pvPipingLibrary";
import {saveCodeReceipt} from "./CodeQualificationPanel";
export interface PvCodeSummaryCardProps {spec:PvComponentSpec;material:MaterialSpec|undefined;displayUnit:DisplayUnit;pressureUnit:PressureUnit}
/** Legacy basis labels are only source locators, not evidence of applicability. */
export function resolveCodeBasis(spec:PvComponentSpec):AsmeCodeBasis{
 if(spec.kind==="pressure_vessel"&&spec.headType==="ellipsoidal_2_1")return "ug32_ellipsoidal";
 if(spec.kind==="pipe_spool"||spec.kind==="pipe_elbow_90"||spec.kind==="concentric_reducer")return "b31_3_pipe";
 return "ug27_shell";
}
type Entry=Pick<PressureClauseInput,"millTolerancePct"|"temperatureC"|"allowableMpa"|"weldW"|"coefficientY"|"edition"|"materialSpec"|"grade"|"productForm"|"allowableCitation"|"factorCitation"> & {otherLossMm:number};
const empty:Entry={millTolerancePct:NaN,temperatureC:NaN,allowableMpa:NaN,weldW:NaN,coefficientY:NaN,otherLossMm:NaN,edition:"",materialSpec:"",grade:"",productForm:"",allowableCitation:"",factorCitation:""};
function StraightPipeClause({spec,material}:PvCodeSummaryCardProps){
 const [v,V]=useState<Entry>(empty),[attested,A]=useState(""),[receipt,R]=useState<{key:string;input:PressureClauseInput;result:ReturnType<typeof evaluatePressureClause>}>();
 const input:PressureClauseInput={...v,scope:"straight_pipe",odMm:(spec.innerDiameterM+2*spec.wallThicknessM)*1000,nominalWallMm:spec.wallThicknessM*1000,pressureMpa:spec.designPressurePa/1e6,allowanceMm:spec.corrosionAllowanceM*1000+v.otherLossMm,qualityE:spec.jointEfficiency,provenance:"owner_entered"};
 const {otherLossMm:_,...canonical}=input as PressureClauseInput&{otherLossMm:number};
 const key=JSON.stringify([material?.id,material?.name,material?.engineering,pressureClauseKey(canonical)]);
 const record={...canonical,attestedKey:attested===key?pressureClauseKey(canonical):undefined};
 const current=receipt?.key===key?receipt:undefined;
 const set=(p:Partial<Entry>)=>{V({...v,...p});A("");R(undefined);};
 return <details className="space-y-1 rounded border border-amber-800 p-2 text-[11px]"><summary className="font-semibold text-amber-300">Straight pipe pressure · source evidence required</summary>
 <p>Code status: UNVERIFIED. Historical straight-pipe equation arithmetic only, not a qualified current-edition MAWP. CAD OD, nominal wall, pressure, corrosion and E are linked; no default allowable, W, Y, mill tolerance or other loss is used.</p>
 <p>CAD: OD {input.odMm.toFixed(3)} mm; nominal wall {input.nominalWallMm.toFixed(3)} mm; P {input.pressureMpa.toFixed(3)} MPa; CA {(spec.corrosionAllowanceM*1000).toFixed(3)} mm; E {input.qualityE}; selected material {material?.name??"missing"}.</p>
 <div className="grid grid-cols-2 gap-1">{([["edition","Pressure code edition"],["materialSpec","Pressure material specification"],["grade","Pressure grade"],["productForm","Pressure product form"],["allowableCitation","Pressure allowable source"],["factorCitation","Pressure factor source"]] as const).map(([k,label])=><label key={k}>{label}<input className="w-full bg-slate-950" aria-label={label} value={v[k]} onChange={e=>set({[k]:e.target.value})}/></label>)}</div>
 <div className="grid grid-cols-2 gap-1">{([["temperatureC","Pressure temperature (°C)"],["allowableMpa","Pressure allowable S (MPa)"],["weldW","Pressure weld W"],["coefficientY","Pressure coefficient Y"],["millTolerancePct","Pressure mill tolerance (%)"],["otherLossMm","Other mechanical / erosion loss (mm)"]] as const).map(([k,label])=><label key={k}>{label}<input className="w-full bg-slate-950" type="number" step="any" aria-label={label} value={typeof v[k]==="number"&&Number.isFinite(v[k])?v[k]:""} onChange={e=>set({[k]:e.target.value.trim()===""?NaN:Number(e.target.value)})}/></label>)}</div>
 <label className="block"><input type="checkbox" checked={attested===key} onChange={e=>{A(e.target.checked?key:"");R(undefined);}}/> I confirm these exact CAD, material and source inputs apply to this straight-pipe case</label>
 <button className="w-full bg-sky-800 p-1" onClick={()=>R({key,input:record,result:evaluatePressureClause(record)})}>Evaluate typed pressure screen</button>
 {receipt&&!current&&<p>Inputs changed; prior screen is stale. Reconfirm.</p>}
 {current&&<div role="status"><b>Code status: UNVERIFIED</b><p>{current.result.status==="HOLD"?"HOLD — missing or invalid evidence":current.result.status==="WITHIN_ENTERED_LIMIT"?"Within entered limit (arithmetic only)":"Exceeds entered limit (arithmetic only)"}</p>{current.result.values&&<p>Required nominal wall {current.result.values.requiredNominalMm.toFixed(5)} mm; effective wall {current.result.values.effectiveWallMm.toFixed(5)} mm; ratio {current.result.values.utilization.toPrecision(5)}; formula-only pressure capacity {current.result.values.capacityMpa?.toFixed(5)??"outside qualified domain"} MPa.</p>}<ul>{current.result.blockers.map(x=><li key={x}>{x}</li>)}</ul><button className="w-full bg-slate-800 p-1" onClick={()=>saveCodeReceipt("pressure-clause-screen.json",{schema:"g3d-pressure-clause-screen/1",selectedMaterial:material?.id,...current})}>Export pressure screen receipt</button></div>}
 </details>;
}
export function PvCodeSummaryCard(props:PvCodeSummaryCardProps){
 if(props.spec.kind==="pipe_spool"&&(!props.spec.sectorAngleDeg||props.spec.sectorAngleDeg===360)&&(!props.spec.hostShape||props.spec.hostShape==="CYLINDER"))return <StraightPipeClause {...props}/>;
 return <div className="rounded border border-amber-800 p-2 text-[11px] text-amber-200"><b>Pressure code status: UNVERIFIED</b><p>{props.spec.kind==="pressure_vessel"||props.spec.kind==="closed_vessel"?"Shell and formed heads require separately qualified geometry-specific checks.":"Straight-pipe pressure arithmetic is not qualified for this component geometry."} Licensed governing edition, temperature-specific allowable and all applicability conditions are required. No automatic PASS or MAWP.</p></div>;
}
