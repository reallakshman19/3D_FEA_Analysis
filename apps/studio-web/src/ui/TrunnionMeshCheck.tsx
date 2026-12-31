import {resolveStudyFormulation} from "./studioHelpers";
import {sameMesh} from "./shoeStressMesh";
import {trunnionSize,trunnionStressMesh} from "./trunnionStressMesh";
import type {FeaStudySpec,SolidNode} from "@g3d/core-contracts";
/** Tells the user what the present mesh means for the toe stresses and offers the stress mesh. */
export default function TrunnionMeshCheck({node,study,onChange}:{node:SolidNode;study:FeaStudySpec;onChange:(s:FeaStudySpec)=>void}){
 const q=trunnionSize(node),form=resolveStudyFormulation(study);if(!q)return null;
 if(form==="tet4")return <div aria-label="Trunnion mesh check" className="rounded border border-amber-700 p-2 space-y-1"><b>Mesh check</b><p>Tet4 elements give no trunnion toe stresses. Choose Tet10.</p></div>;
 const s=study.meshSettings,shell=form==="shell_5dof",stress=trunnionStressMesh(q,shell),set=sameMesh(s,stress);
 return <div aria-label="Trunnion mesh check" className="rounded border border-slate-700 p-2 space-y-1"><b>Mesh check</b>
  <p>{set?<>Stress mesh is set. Press {shell?"Solve Shell FE":<>Mesh &amp; Solve</>} to use it.{!shell&&" It often takes 20 to 60 seconds."}</>:shell?"The plain shell mesh was up to 15% away from CalculiX's shell in the checked trunnions. The stress mesh was within 11%.":"The plain solid mesh was up to 23% away from CalculiX in the checked trunnions. The stress mesh was within 5%, apart from very small stresses."}</p>
  {!set&&<button type="button" className="w-full rounded bg-emerald-900 p-1" onClick={()=>onChange({...study,meshSettings:{...s,...stress}})}>Use stress mesh ({(1000*stress.localJunctionElementSizeM!).toFixed(1)} mm at the toe)</button>}
  {shell&&<p>A shell has no wall thickness at the toe. In the checked trunnions it read the inside surface up to 22% below the solid. Use Tet10 for the final stresses.</p>}
 </div>;
}
