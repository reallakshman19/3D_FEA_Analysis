import {useState} from "react";
import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,parseShoe,type SolidNode,type FeaStudySpec,type FeaResultPayload,type ShoeStudySettings,type Vec3} from "@g3d/core-contracts";
export function shoeSetup(node:SolidNode,direction:ShoeStudySettings["direction"],forceN:number):Pick<FeaStudySpec,"shoeStudy"|"loads"|"constraints">{
 const m=node.metadata;if(m?.pvKind!=="pipe_shoe"||!(forceN>0))throw Error("Select a physical pipe shoe and positive source force.");
 const d=parseShoe(m.pvShoe),ri=Number(m.pvIdM)/2,t=Number(m.pvWtM),L=Number(m.pvLengthM),ro=ri+t;
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),tol=Math.min(t,d.webThicknessM,d.gussetThicknessM)*.15;
 const face=(entityId:number,point:Vec3,n:Vec3)=>({nodeId:node.id,kind:"face" as const,entityId,signature:`pt:${p(point).join(",")}|n:${dir(n).join(",")}|tol:${tol}`});
 const left=face(950001,[0,0,ri+t/2],[-1,0,0]),right=face(950002,[L,0,ri+t/2],[1,0,0]),base=face(950003,[L/2,ro+d.heightM,0],[0,1,0]);
 const unitDirection=dir(direction==="toward"?[0,-1,0]:direction==="along"?[1,0,0]:[0,0,1]);
 return {shoeStudy:{geometryKey:attachmentGeometryKey(node),direction,forceN,unitDirection},constraints:[{id:"shoe_end_clamps",kind:"fixed",targets:[left,right]},{id:"shoe_base_rigid",kind:"rigid_ring",targets:[base]}],loads:[{id:"shoe_source_force",kind:"force",targets:[base],vectorN:unitDirection.map(x=>x*forceN) as Vec3}]};
}
export function ShoeStudyPanel({node,study,result,onChange}:{node:SolidNode;study:FeaStudySpec;result:FeaResultPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const [direction,D]=useState<ShoeStudySettings["direction"]>(study.shoeStudy?.direction??"toward"),[F,S]=useState(study.shoeStudy?.forceN??1000),[err,E]=useState("");
 return <section className="space-y-1 rounded border border-sky-800 p-2 text-[11px]"><b>Pipe shoe · rigid base load</b><p>Both carrier ends fixed, shoe base rigid, unit movement along selected force. Source hot-spot weld stresses not qualified without explicit weld geometry and station convergence.</p>
 <label>Shoe load direction<select className="w-full bg-slate-950" value={direction} onChange={e=>D(e.target.value as ShoeStudySettings["direction"])}><option value="toward">W toward pipe</option><option value="along">WL along pipe</option><option value="across">WC across pipe</option></select></label><label>Shoe force (N)<input type="number" className="w-full bg-slate-950" value={F} onChange={e=>S(Number(e.target.value))}/></label>
 <button className="w-full rounded bg-sky-800 p-1" type="button" onClick={()=>{try{onChange({...study,...shoeSetup(node,direction,F),analysisType:"linear_static",branchFlex:undefined,harmonicCylinder:undefined,radialThermal:undefined,meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}});E("");}catch(e){E(String(e))}}}>Apply shoe load and rigid base</button>
 {result?.shoeStudyResult?.key===JSON.stringify(study.shoeStudy)&&result?.shoeStudyResult&&<p>Directional movement: {result.shoeStudyResult.movementUm.toFixed(6)} µm ({result.shoeStudyResult.method}).</p>}
 {result?.shoeStudyResult?.key===JSON.stringify(study.shoeStudy)&&result?.shoeStudyResult?.hotSpots&&<div>Source stress stations (provisional, no weld-resolved qualification):<table className="w-full"><thead><tr><th>Point</th><th>0.4t MPa</th><th>1.0t MPa</th><th>Toe MPa</th></tr></thead><tbody>{result.shoeStudyResult.hotSpots.map(r=><tr key={r.id+r.face}><td>{r.id} {r.face}</td>{r.samples.map((s,i)=><td key={i} title={s?((s.pointM?.join(", ")??"")+" m; surface gap "+((s.surfaceGapM??0)*1000).toFixed(4)+" mm"):"Station held"}>{s?.stressMpa.toFixed(6)??"Held"}</td>)}<td>{r.hotSpotMpa?.toFixed(6)??"Held"}</td></tr>)}</tbody></table></div>}
 {err&&<p role="alert">{err}</p>}</section>;
}
