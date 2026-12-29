import type { DeckLoadAudit, FeaStudySpec, Freshness, Generic3dDocument, Vec3, VolumeMeshPayload } from "@g3d/core-contracts";
import {normalizeAnalysisStudy,canonicalEngineeringJson} from "@g3d/core-contracts";
import {addNodal,integrateSurfacePressure,integrateSurfaceWrench,integrateEdgeWrench,nodalWrench,point,type NodalActions} from "./ccxSurfaceLoads";
import {gravityWrench} from "./ccxGravity";
import {renderConstraints,type ConstraintRecord} from "./ccxConstraints";

interface Config {
 material:{youngs_modulus_pa:number;poissons_ratio:number;density_kg_m3:number};
 constraints:ConstraintRecord[];
 loads:unknown[];
 default_thickness_m?:number; element_thicknesses_m?:number[]|null;
}
interface LoadRecord{
 kind:string; surface_tris?:number[];nodes_per_tri?:number;pressure_pa?:number;
 along_normal?:boolean;reference_coords?:number[]|null;edge_segments?:number[];
 force_n?:Vec3;moment_nm?:Vec3;acceleration_m_s2?:Vec3;
}
export interface ResolvedDeckInput {config:unknown; loads:{id:string;value:unknown}[]; supportIds:string[]; freshness:Freshness}
export interface CalculixDeckArtifact {
 text:string; status:"mapped_static"|"mapped_shell_alternative"|"geometry_only";
 reasons:string[]; audit:DeckLoadAudit; receipt:VolumeMeshPayload["engineeringReceipt"];
}
const clean=(s:string)=>s.replace(/[\r\n]/g," ").slice(0,180);
const number=(n:number)=>{if(!Number.isFinite(n))throw Error("Nonfinite deck value");return n.toExponential(11);};
// CCX free-field numeric parser has a finite field width. Use 12 significant digits,
// rather than an overlong JavaScript double representation (actual CCX 2.21 regression).
function meshLines(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload,config?:Config){
 const shell=Boolean(mesh.shellMeta?.isShellMesh),tet10=!shell&&mesh.elementType==="tet10",
  stride=shell?3:tet10?10:4,conn=shell?mesh.boundaryTriIndices:mesh.elementConn;
 if(!mesh.nodeCoordsF64.length||mesh.nodeCoordsF64.length%3||!conn.length||conn.length%stride)throw Error("Invalid deck mesh buffers");
 const lines=[`** ${clean(doc.name)} / ${clean(study.name)}; SI m,N,Pa,kg`,"*NODE, NSET=NALL"];
 for(let i=0;i<mesh.nodeCoordsF64.length/3;i++)lines.push([i+1,...point(mesh.nodeCoordsF64,i).map(number)].join(", "));
 lines.push(`*ELEMENT, TYPE=${shell?"S3":tet10?"C3D10":"C3D4"}, ELSET=EALL`);
 for(let e=0;e<conn.length/stride;e++){
  const v=Array.from(conn.subarray(e*stride,(e+1)*stride));
  if(new Set(v).size!==stride)throw Error("Duplicate node within element");
  v.forEach(i=>point(mesh.nodeCoordsF64,i));
  if(tet10)[v[8],v[9]]=[v[9],v[8]];
  lines.push([e+1,...v.map(i=>i+1)].join(", "));
 }
 const names=new Set<string>();
 for(const g of mesh.physicalGroups){
  let nm=g.name.replace(/[^A-Za-z0-9_]/g,"_").toUpperCase();if(!nm||names.has(nm)||nm==="NALL")nm=`PG_${g.tag}_${names.size+1}`;
  names.add(nm);if(!g.nodeIndices.length)continue;
  lines.push(`*NSET,NSET=${nm}`);
  const ids=[...new Set(g.nodeIndices)];ids.forEach(i=>point(mesh.nodeCoordsF64,i));
  for(let i=0;i<ids.length;i+=12)lines.push(ids.slice(i,i+12).map(n=>n+1).join(", "));
 }
 if(!config)return lines;
 const m=config.material;
 if(!m||!(m.youngs_modulus_pa>0)||m.poissons_ratio<=-.99||m.poissons_ratio>=.495||m.density_kg_m3<0)throw Error("Invalid assigned engineering material");
 lines.push("*MATERIAL,NAME=MAT_PRIMARY","*ELASTIC",`${number(m.youngs_modulus_pa)}, ${number(m.poissons_ratio)}`,"*DENSITY",number(m.density_kg_m3));
 if(!shell)lines.push("*SOLID SECTION,ELSET=EALL,MATERIAL=MAT_PRIMARY");
 else{
  const thickness=config.element_thicknesses_m;
  if(thickness&&thickness.length!==conn.length/stride)throw Error("Shell thickness mapping length mismatch");
  const sets=new Map<number,number[]>();
  for(let i=0;i<conn.length/stride;i++){const t=thickness?.[i]??config.default_thickness_m;if(t===undefined||!Number.isFinite(t)||t<=0)throw Error("Unknown shell thickness");const list=sets.get(t)??[];list.push(i+1);sets.set(t,list);}
  let k=0;
  for(const [t,ids] of sets){const set=`SHELL_SEC_${++k}`;lines.push(`*ELSET,ELSET=${set}`);
   for(let i=0;i<ids.length;i+=12)lines.push(ids.slice(i,i+12).join(", "));
   lines.push(`*SHELL SECTION,ELSET=${set},MATERIAL=MAT_PRIMARY`,number(t));}
 }
 return lines;
}
export function createCalculixDeck(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload,resolved?:ResolvedDeckInput,reason?:string):CalculixDeckArtifact{
 const normalized=normalizeAnalysisStudy(doc,study),shell=Boolean(mesh.shellMeta?.isShellMesh);
 const audit:DeckLoadAudit={loads:[],supports:[],notes:[]},receipt=mesh.engineeringReceipt;
 const finish=(status:CalculixDeckArtifact["status"],lines:string[],reasons:string[])=>({
  text:[`** G3D ${status.toUpperCase()}; NOT INDEPENDENTLY QUALIFIED`,...reasons.map(s=>"** "+clean(s)),
   `** input SHA-256: ${receipt?.inputSha256??"NOT VERIFIED"}; mesh SHA-256: ${receipt?.meshSha256??"NOT VERIFIED"}`,
   ...lines].join("\n")+"\n",status,reasons,audit,receipt
 });
 try{
  if(reason)throw Error(reason);
  if(!receipt?.inputSha256||!receipt.meshSha256||!resolved||!["verified","input_mesh_match_wasm_unverified"].includes(resolved.freshness))throw Error("Missing or stale resolved study/mesh receipt");
  if(normalized.targetNodeIds.length!==1)throw Error("Only a single assigned analysis body is mapped");
  if(study.analysisType!=="linear_static"||study.bearingStudy||study.harmonicCylinder||study.bucklingCylinder||shell&&study.meshSettings.useWrcPolarBenchmark&&study.shellNozzleSettings)throw Error("Nonlinear, polar, harmonic, buckling, contact or thermal route not represented in a static deck");
  if(mesh.qualityStats.invertedElementCount>0||!shell&&mesh.elementType==="tet10"&&(!mesh.qualityStats.tet10JacobianAudit||mesh.qualityStats.tet10JacobianAudit.certified!==mesh.qualityStats.elementCount||mesh.qualityStats.tet10JacobianAudit.invalid!==0||mesh.qualityStats.tet10JacobianAudit.unresolved!==0))throw Error("Mesh geometry qualification missing or invalid");
  const config=resolved.config as Config;
  if(!config||!Array.isArray(config.constraints)||!Array.isArray(config.loads))throw Error("Unresolved solver inputs");
  const lines=meshLines(doc,study,mesh,config),supports=renderConstraints(mesh,config.constraints,shell);
  const actions:NodalActions=new Map(),gravity:Vec3=[0,0,0];
  const loadIds=new Set(resolved.loads.map(l=>l.id)),expectedIds=new Set(study.loads.map(l=>l.id));
  if(expectedIds.size!==study.loads.length||loadIds.size!==expectedIds.size||[...expectedIds].some(id=>!loadIds.has(id))||resolved.loads.length!==config.loads.length||canonicalEngineeringJson(resolved.loads.map(l=>l.value))!==canonicalEngineeringJson(config.loads)||resolved.supportIds.length!==config.constraints.length||resolved.supportIds.some(id=>!study.constraints.some(c=>c.id===id))||new Set(study.constraints.map(c=>c.id)).size!==study.constraints.length||study.constraints.some(c=>!resolved.supportIds.includes(c.id)))throw Error("Resolved load inventory differs from study");
  for(const row of resolved.loads){
   const l=row.value as LoadRecord;let local:NodalActions;
   if(l.kind==="gravity"){
    if(!l.acceleration_m_s2||!l.acceleration_m_s2.every(Number.isFinite))throw Error("Invalid gravity vector");
    for(let k=0;k<3;k++)gravity[k]+=l.acceleration_m_s2[k];
    audit.loads.push({id:row.id,kind:l.kind,originM:[0,0,0],attribution:"integrated",...gravityWrench(mesh,config.material.density_kg_m3,l.acceleration_m_s2,config.default_thickness_m,config.element_thicknesses_m),reason:"Integrates native mass quadrature; CCX deck uses GRAV."});continue;
   }
   if(l.kind==="pressure")local=integrateSurfacePressure(mesh.nodeCoordsF64,l.surface_tris??[],shell?3:l.nodes_per_tri??0,l.pressure_pa??NaN,Boolean(l.along_normal),l.reference_coords??undefined);
   else if(l.kind==="total_face_force"||l.kind==="force_and_moment"){
    if(!l.force_n||l.kind==="force_and_moment"&&!l.moment_nm)throw Error("Missing resolved wrench");
    const f=l.force_n,m=l.moment_nm??[0,0,0];
    local=l.surface_tris?.length?integrateSurfaceWrench(mesh.nodeCoordsF64,l.surface_tris,shell?3:l.nodes_per_tri??0,f,m,shell)
     :shell?integrateEdgeWrench(mesh.nodeCoordsF64,l.edge_segments??[],f,m):(()=>{throw Error("No mapped surface force");})();
   }else throw Error("Unsupported solved load kind: "+l.kind);
   if(!shell&&[...local.values()].some(v=>v.couple.some(x=>x!==0)))throw Error("Solid nodes cannot receive direct rotational loads");
   for(const [i,v] of local)addNodal(actions,i,v.force,v.couple);
   audit.loads.push({id:row.id,kind:l.kind,originM:[0,0,0],attribution:"integrated",...nodalWrench(mesh.nodeCoordsF64,local)});
  }
  audit.supports=config.constraints.map((c,i)=>({id:resolved.supportIds[i],kind:c.kind,nodeCount:c.node_indices?.length??0,reaction:"aggregate_only"}));
  audit.notes.push("Per-support reactions are not available from the current solver result; never apportion aggregate reactions by support count.");
  if(supports.overlappingNodes)audit.notes.push(`${supports.overlappingNodes} nodes shared by support records; do not double-count reactions.`);
  lines.push(...supports.beforeStep,"*STEP","*STATIC");
  if(supports.boundary.length)lines.push("*BOUNDARY",...supports.boundary);
  const cload:string[]=[];
  for(const [i,v] of [...actions].sort((a,b)=>a[0]-b[0])){
   const x=shell?[...v.force,...v.couple]:v.force;x.forEach((f,k)=>{if(f!==0)cload.push(`${i+1}, ${k+1}, ${number(f)}`);});
  }
  if(cload.length)lines.push("*CLOAD",...cload);
  const g=Math.hypot(...gravity);if(g>0)lines.push("*DLOAD",`EALL,GRAV,${number(g)},${gravity.map(x=>number(x/g)).join(",")}`);
  lines.push("*NODE FILE","U,RF","*EL FILE","S","*END STEP");
  return finish(shell?"mapped_shell_alternative":"mapped_static",lines,[shell?"S3 CalculiX alternative formulation; not identical to native DKT/Mindlin.":"Mapped linear static input; verify actual CCX result before claiming parity.",...audit.notes]);
 }catch(err){
  // No runnable STATIC step or incomplete mechanical semantics in a geometry-only export.
  audit.loads=[];audit.supports=[];audit.notes=[];
  return finish("geometry_only",meshLines(doc,study,mesh),[err instanceof Error?err.message:String(err),"No load/restraint/solution step is represented. Add and validate external analysis inputs."]);
 }
}
