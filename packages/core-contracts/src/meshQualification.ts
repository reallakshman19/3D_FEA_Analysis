import type {FeaStudySpec,Generic3dDocument,TopoEntityRef} from "./sceneModel";
import type {FeaResultPayload,VolumeMeshPayload} from "./simulationPort";
import {analysisInputSha,normalizeAnalysisStudy} from "./engineeringReceipt";
import {faceBindingKey} from "./faceRevisionWitness";

export interface MeshTopologyScreen {
 status:"measured"|"not_verified"|"invalid"; method:"corner-topology-screen";
 nodes:number;elements:number;connectedComponents:number|null;unusedNodes:number|null;
 repeatedElements:number|null;nonManifoldIncidences:number|null;orientationConflicts:number|null;
 reasons:string[];
}
export interface NamedRegionScreen {
 actionId:string;nodeId:string;faceId:number;status:"bound"|"legacy_unverified"|"missing"|"ambiguous"|"stale";
 nodeCount:number;reason:string;
}
export interface ConvergenceMetric {id:string;unit:string;value:number;origin:string}
export interface MeshLevelReceipt {meshSha:string;elements:number;metrics:ConvergenceMetric[];/** Weld stress in MPa per named shoe station, only the recovered ones. */weldStress?:Record<string,number>}
export interface ConvergenceReceipt {
 status:"not_run"|"incomplete"|"last_change_screen"|"held";
 /** Signed change between the two finest meshes solved so far. */
 latest?:{fromElements:number;toElements:number;rows:{id:string;changePct:number|null}[];/** At the most stressed station that both meshes recovered. */weldStressPct?:number};
 levels:{meshSha:string;elements:number}[];
 metrics:{id:string;unit:string;values:(number|null)[];previousChangePct:number|null;lastChangePct:number|null;status:"within_3pct"|"over_3pct"|"near_zero_unverified"|"not_verified"}[];
 reason:string;
}
export interface MeshQualificationReceipt {topology:MeshTopologyScreen;regions:NamedRegionScreen[];convergence?:ConvergenceReceipt}

export function auditCornerTopology(mesh:VolumeMeshPayload,maxElements=160_000):MeshTopologyScreen{
 const shell=Boolean(mesh.shellMeta?.isShellMesh),width=shell?3:mesh.elementType==="tet10"?10:4;
 const conn=shell?mesh.boundaryTriIndices:mesh.elementConn,n=mesh.nodeCoordsF64.length/3,e=conn.length/width;
 const result:MeshTopologyScreen={status:"measured",method:"corner-topology-screen",nodes:n,elements:e,connectedComponents:null,unusedNodes:null,repeatedElements:null,nonManifoldIncidences:null,orientationConflicts:null,reasons:[]};
 if(!Number.isInteger(n)||!Number.isInteger(e)||!n||!e){result.status="invalid";result.reasons.push("Missing or malformed mesh connectivity");return result;}
 if(e>maxElements||n>maxElements*6){result.status="not_verified";result.reasons.push("Topology audit memory guard; refine region selectively or reduce mesh.");return result;}
 const parents=new Int32Array(n).fill(-1),active=new Uint8Array(n),keys=new Set<string>(),incidence=new Map<string,{count:number;firstSign:number;conflict:boolean}>();
 const root=(a:number):number=>{let x=a;while(parents[x]>=0)x=parents[x];while(parents[a]>=0){const p=parents[a];parents[a]=x;a=p;}return x;};
 const union=(a:number,b:number)=>{a=root(a);b=root(b);if(a===b)return;if(parents[a]>parents[b])[a,b]=[b,a];parents[a]+=parents[b];parents[b]=a;};
 const face=(ids:number[])=>{
  const sorted=[...ids].sort((a,b)=>a-b);let inversions=0;for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)if(ids[i]>ids[j])inversions++;
  const sign=inversions%2?-1:1,key=sorted.join(","),v=incidence.get(key);
  if(v){v.count++;if(v.count===2&&v.firstSign===sign)v.conflict=true;}else incidence.set(key,{count:1,firstSign:sign,conflict:false});
 };
 let repeats=0;
 for(let i=0;i<conn.length;i+=width){
  const ids=Array.from(conn.subarray(i,i+width));
  if(ids.some(j=>!Number.isInteger(j)||j<0||j>=n)||new Set(ids).size!==width){result.status="invalid";result.reasons.push("Out-of-range or repeated element node");return result;}
  const corner=ids.slice(0,shell?3:4),key=[...corner].sort((a,b)=>a-b).join(",");
  if(keys.has(key))repeats++;keys.add(key);
  ids.forEach(j=>{active[j]=1;union(ids[0],j);});
  if(shell){face([corner[0],corner[1]]);face([corner[1],corner[2]]);face([corner[2],corner[0]]);}
  else{const [a,b,c,d]=corner;face([a,c,b]);face([a,b,d]);face([b,c,d]);face([c,a,d]);}
 }
 result.connectedComponents=0;result.unusedNodes=0;
 for(let i=0;i<n;i++)if(!active[i])result.unusedNodes++;else if(parents[i]<0)result.connectedComponents++;
 result.repeatedElements=repeats;result.nonManifoldIncidences=0;result.orientationConflicts=0;
 for(const v of incidence.values()){if(v.count>2)result.nonManifoldIncidences++;if(v.count===2&&v.conflict)result.orientationConflicts++;}
 if(repeats||result.orientationConflicts)result.reasons.push("Repeated or inconsistently oriented corner topology; inspect mesh.");
 if(result.connectedComponents!==1)result.reasons.push("Multiple connected components: attachment/contact continuity needs review.");
 if(result.nonManifoldIncidences)result.reasons.push("Nonmanifold incidence; shell junctions may be deliberate. Review connectivity.");
 if(result.unusedNodes)result.reasons.push("Unused mesh nodes; review DOF allocation.");
 if(repeats||mesh.qualityStats.invertedElementCount>0)result.status="invalid";
 result.reasons.push("Corner incidence is a diagnostic, not a quadratic determinant/CAD-distance certificate.");
 return result;
}
export function auditNamedRegions(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload):NamedRegionScreen[]{
 const rows:NamedRegionScreen[]=[];
 const inspect=(id:string,t:TopoEntityRef)=>{
  const name=`face_${t.entityId}`,hits=mesh.physicalGroups.filter(g=>g.name===name||g.name===`${t.nodeId}:${name}`||g.name===t.signature);
  const stale=!!t.bindingGeometryKey&&t.bindingGeometryKey!==faceBindingKey(doc,t.nodeId);
  const valid=hits.length===1&&hits[0].nodeIndices.length>0&&hits[0].nodeIndices.every(i=>i<mesh.nodeCoordsF64.length/3);
  const status=stale?"stale":hits.length>1?"ambiguous":!valid?"missing":t.bindingGeometryKey?"bound":"legacy_unverified";
  rows.push({actionId:id,nodeId:t.nodeId,faceId:t.entityId,status,nodeCount:valid?hits[0].nodeIndices.length:0,
    reason:status==="bound"?"Current revision + unique face group (not operation-history proof)":status==="legacy_unverified"?"Existing source/legacy target; group present but no authored revision witness":status==="ambiguous"?"Multiple groups; no automatic selection":status==="stale"?"CAD changed; rebind explicitly":"No usable mesh group"});
 };
 study.constraints.forEach(c=>c.targets.forEach(t=>inspect(c.id,t)));
 study.loads.forEach(l=>{if(l.kind!=="gravity")l.targets.forEach(t=>inspect(l.id,t));});
 (study.thermalSettings?.boundaries??[]).forEach(b=>b.targets.forEach(t=>inspect(b.id,t)));
 return rows;
}
/** Exclude only meshing controls; retain formulation, CAD, materials, loads and
 * physical mesh representation. Comparisons remain diagnostics, not mesh-independence proof. */
export function convergenceStudySha(doc:Generic3dDocument,study:FeaStudySpec){
 const s=normalizeAnalysisStudy(doc,study);
 const {preset:_preset,maxElementSizeM:_max,minElementSizeM:_min,localJunctionElementSizeM:_local,autoMesh:_auto,
   refinementZones:_zones,bearingSolidRadialLayers:_layers,...physical}=s.meshSettings;
 return analysisInputSha(doc,{...s,meshSettings:{...physical,preset:"custom"}});
}
export function convergenceMetrics(result:FeaResultPayload):ConvergenceMetric[]{
 const rows:ConvergenceMetric[]=[];
 const put=(id:string,unit:string,value:number|null|undefined,origin:string)=>{if(value!=null&&Number.isFinite(value))rows.push({id,unit,value,origin});};
 put("max displacement (diagnostic)","m",result.maxDisplacementM,"global-magnitude");
 if(result.branchFlexResult)put("branch/trunnion flexibility k","",result.branchFlexResult.flexibilityK,result.branchFlexResult.key);
 if(result.shoeStudyResult?.movementUm)put("shoe movement","µm",result.shoeStudyResult.movementUm,result.shoeStudyResult.key);
 if(result.shoeStudyResult?.rotationUrad)put("shoe rotation","µrad",result.shoeStudyResult.rotationUrad,result.shoeStudyResult.key);
 for(const r of result.trunnionHotspotResult?.rows??[])put(`trunnion ${r.location} ${r.direction}`,"MPa",r.hotSpotMpa,
   JSON.stringify([result.trunnionHotspotResult?.key,result.trunnionHotspotResult?.method,r.samples.map(s=>s?.recoveryMethod??null)]));
 for(const r of result.wrcPhysicalStations?.rows??[]){
  if(!r.point||!r.targetPointsM||r.targetPointsM.some(x=>x===null))continue;
  const key=JSON.stringify([result.wrcPhysicalStations?.method,result.wrcPhysicalStations?.key,r.targetPointsM,r.samples.map(s=>s?.recoveryMethod??null)]);
  put(`WRC ${r.location} circumferential`,"MPa",r.point.circumferentialMpa,key);
  put(`WRC ${r.location} longitudinal`,"MPa",r.point.longitudinalMpa,key);
  put(`WRC ${r.location} shear`,"MPa",r.point.shearMpa,key);
 }
 return rows;
}
export function shoeWeldStress(result:FeaResultPayload):Record<string,number>|undefined{
 const rows=(result.shoeStudyResult?.hotSpots??[]).flatMap((r,i):[string,number][]=>r.hotSpotMpa===null?[]:[[`${i} ${r.id} ${r.face}`,r.hotSpotMpa]]);
 return rows.length?Object.fromEntries(rows):undefined;
}
export function compareMeshLevels(levels:MeshLevelReceipt[]):ConvergenceReceipt{
 const distinct=[...new Map(levels.map(l=>[l.meshSha,l])).values()].sort((a,b)=>a.elements-b.elements).slice(-3);
 const out:ConvergenceReceipt={status:"incomplete",levels:distinct.map(({meshSha,elements})=>({meshSha,elements})),metrics:[],reason:"Need three distinct increasingly populated meshes of identical study physics."};
 const [from,to]=distinct.slice(-2);
 const change=(was:number|undefined,now:number)=>was&&Math.abs(was)>1e-10?100*(now-was)/Math.abs(was):null;
 const [worst]=Object.entries(to?.weldStress??{}).filter(([k])=>from.weldStress?.[k]!==undefined).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])),weld=worst?change(from.weldStress![worst[0]],worst[1]):null;
 if(to&&from.elements<to.elements)out.latest={...(weld===null?{}:{weldStressPct:weld}),fromElements:from.elements,toElements:to.elements,rows:to.metrics.map(m=>{
  return {id:m.id,changePct:change(from.metrics.find(x=>x.id===m.id&&x.unit===m.unit&&x.origin===m.origin)?.value,m.value)};
 })};
 if(distinct.length!==3||!(distinct[0].elements<distinct[1].elements&&distinct[1].elements<distinct[2].elements))return out;
 const ids=[...new Set(distinct.flatMap(l=>l.metrics.map(m=>m.id)))];
 const delta=(a:number,b:number)=>100*Math.abs(b-a)/Math.abs(a);
 for(const id of ids){
  const rows=distinct.map(l=>l.metrics.find(m=>m.id===id)),values=rows.map(m=>m?.value??null);
  let status:ConvergenceReceipt["metrics"][number]["status"]="not_verified",previousChangePct:number|null=null,lastChangePct:number|null=null;
  if(rows.every(r=>r&&r.unit===rows[0]?.unit&&r.origin===rows[0]?.origin)&&values.every(v=>v!==null&&Number.isFinite(v))){
   const [a,b,c]=values as number[];const floor=rows[0]?.unit==="m"?1e-10:1e-8;
   if(Math.abs(a)<floor||Math.abs(b)<floor||Math.abs(c)<floor)status="near_zero_unverified";
   else{previousChangePct=delta(a,b);lastChangePct=delta(b,c);status=lastChangePct<=3?"within_3pct":"over_3pct";}
  }
  out.metrics.push({id,unit:rows.find(Boolean)?.unit??"",values,previousChangePct,lastChangePct,status});
 }
 out.status=out.metrics.length>0&&out.metrics.every(r=>r.status==="within_3pct")?"last_change_screen":"held";
 out.reason="Three distinct observed meshes; <=3% last change is a screening criterion, not proof of geometry fidelity, stress convergence or code compliance.";
 return out;
}
