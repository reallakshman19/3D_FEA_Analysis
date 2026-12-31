import {parseShoe,shoeDesign,shoePad,shoeEndThrust,type ShoePressure,type SolidNode} from "@g3d/core-contracts";
import type {ServiceChoice} from "./pipeEnds";
/** The part of a shoe or trunnion study that holds the wall and pressure. */
type ServiceStudy={wallM?:number;pressure?:ShoePressure}|undefined;
export interface ShoeServiceForm{wall:boolean;pressure:boolean;endThrust:boolean}
/** The choice already applied to the study; a new study starts with neither. */
export const serviceOf=(s:ServiceStudy):ShoeServiceForm=>({wall:s?.wallM!==undefined,pressure:Boolean(s?.pressure),endThrust:s?.pressure?.endThrust??true});
const usable=(node:SolidNode)=>{const d=shoeDesign(node.metadata);return {d,wall:d.wallM>0&&d.wallM<d.nominalM,pressure:d.pressurePa>0};};
export function shoeService(f:ShoeServiceForm,node:SolidNode,material:{youngsModulusPa:number;poissonsRatio:number}|undefined):ServiceChoice{
 const can=usable(node);if(f.pressure&&can.pressure&&!material)throw Error("Choose a material with engineering values first.");
 return {reducedWall:f.wall&&can.wall,...(f.pressure&&can.pressure&&material?{pressure:{endThrust:f.endThrust,material}}:{})};
}
const padded=(node:SolidNode)=>{if(node.metadata?.pvKind==="nozzle_on_shell")return Number(node.metadata.pvPadUnrolledWidthM)>0;try{return Boolean(shoePad(parseShoe(node.metadata?.pvShoe)));}catch{return false;}};
const mm=(v:number)=>(1000*v).toFixed(2),MPa=(v:number)=>String(Number((v/1e6).toFixed(3)));
export function ShoeServiceFields({node,value,onChange,keeps="Plates and pad",form="shoe form"}:{keeps?:string;form?:string;node:SolidNode;value:ShoeServiceForm;onChange:(f:ShoeServiceForm)=>void}){
 const {d,wall,pressure}=usable(node),left=[wall&&!value.wall?`the full ${mm(d.nominalM)} mm wall`:"",pressure&&!value.pressure?"no pressure":""].filter(Boolean);
 return <div className="space-y-1 rounded border border-slate-700 p-1"><b>Pressure and wall in the FE model</b>
  {wall?<label className="block"><input type="checkbox" checked={value.wall} onChange={e=>onChange({...value,wall:e.target.checked})}/> Use the reduced pipe wall: {mm(d.wallM)} of {mm(d.nominalM)} mm</label>
   :<p>{d.wallM>0?"No corrosion allowance or mill tolerance is entered, so the FE model uses the full pipe wall.":<span role="alert" className="text-red-300">Corrosion allowance and mill tolerance use up the whole pipe wall.</span>}</p>}
  {wall&&value.wall&&<p>{1000*d.corrosionM>0?`${mm(d.corrosionM)} mm corrosion`:"No corrosion"} and {d.millTolerancePct===undefined?"no mill tolerance (none entered)":`${d.millTolerancePct}% mill tolerance`} come off the bore. {keeps} keep their full thickness.</p>}
  {pressure?<label className="block"><input type="checkbox" checked={value.pressure} onChange={e=>onChange({...value,pressure:e.target.checked})}/> Add the design pressure: {MPa(d.pressurePa)} MPa in the bore</label>:<p>No design pressure is entered, so the FE model has none.</p>}
  {pressure&&value.pressure&&<><label className="block">Pipe ends<select className="w-full bg-slate-950" value={value.endThrust?"closed":"anchored"} onChange={e=>onChange({...value,endThrust:e.target.value==="closed"})}><option value="closed">Closed pipe: the wall carries the end thrust</option><option value="anchored">Anchored: the anchors take the end thrust</option></select></label>
   <p>The ends may swell with the pressure. Movements and stresses then include the pressure{node.metadata?.pvKind==="pipe_shoe"?", and are not compared with CalculiX":""}.</p>
   {padded(node)&&<p className="text-amber-300">With a pad, pressure needs 3D Solid Tet10. Shell FE misses much of the stress at the pad edge.</p>}</>}
  {(!wall||!pressure)&&<p>Enter design data in Model, in the {form}.</p>}
  {left.length>0&&<p className="text-amber-300">Design data is entered, but this FE model has {left.join(" and ")}. The real pipe is more highly stressed.</p>}</div>;
}
/** Shows if the pipe wall really carried the closed-end thrust in this solve. */
export function ShoeEndPull({study,solved,node}:{study:ServiceStudy;solved:{endPullN?:number};node:SolidNode}){
 const p=study?.pressure,pull=solved.endPullN;if(!p||pull===undefined)return null;
 const d=shoeDesign(node.metadata),ri=Number(node.metadata?.pvIdM)/2+d.nominalM-(study.wallM??d.nominalM),thrust=shoeEndThrust(p.pressurePa,ri),kN=(v:number)=>(v/1000).toFixed(1),off=pull<.97*thrust||pull>1.1*thrust;
 return p.endThrust?<p className={off?"text-amber-300":""}>Pull in the pipe wall at the ends: {kN(pull)} kN, {(100*pull/thrust).toFixed(0)}% of the {kN(thrust)} kN end thrust.</p>:<p>Pull in the pipe wall at the ends: {kN(pull)} kN. The anchors take the rest of the {kN(thrust)} kN end thrust.</p>;
}
