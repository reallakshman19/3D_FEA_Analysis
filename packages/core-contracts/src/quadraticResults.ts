import type {BondedExport} from "./bondedQuadratic";
import type {QuadraticSpoolExport,QuadraticShoeExport,QuadraticTrunnionExport,QuadraticTrunnionMomentExport} from "./quadraticMesh";
export type QuadraticExport=QuadraticSpoolExport|QuadraticShoeExport|QuadraticTrunnionExport|QuadraticTrunnionMomentExport|BondedExport;
export type QuadraticRuntimeMode="auto"|"st"|"mt";
export interface QuadraticRuntimeSummary {nodes:number;elements:number;equations:number;nnz:number;threads:number;volume_m3:number;min_sampled_jacobian:number;max_sampled_jacobian:number;residual:number;energy_j:number}
export interface QuadraticRuntimeResult {
 summary:QuadraticRuntimeSummary;runtime:"st"|"mt";wasmSha256:string;deckSha256:string;solveTimeMs:number;linearMemoryBytes?:number;memoryLimitBytes?:number|null;
 displacements:Float64Array;internalForces:Float64Array;appliedForces:Float64Array;fixedDofs:Uint32Array;
 /** Per record: natural r,s,t; position x,y,z; tensor xx,yy,zz,xy,yz,zx Pa. */
 gauss:Float64Array;gaussOffsets:Uint32Array; /** one-based original deck cell identifiers */ elementIds:Uint32Array;
}
export type QuadraticSolvePort=(deck:string,mode:QuadraticRuntimeMode,signal:AbortSignal,onStage:(stage:string)=>void)=>Promise<QuadraticRuntimeResult>;
export const quadraticArrayKeys=["displacements","internalForces","appliedForces","fixedDofs","gauss","gaussOffsets","elementIds"] as const;
export function validateQuadraticResult(r:QuadraticRuntimeResult,mesh:QuadraticExport["receipt"]["mesh"]){
 if(!Array.isArray(mesh.coordinates)||!Array.isArray(mesh.cells)||!mesh.coordinates.length||!mesh.cells.length||mesh.coordinates.some(p=>!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)))throw Error("Invalid physical quadratic mesh coordinates.");
 const N=mesh.coordinates.length;
 for(const c of mesh.cells)if(!["hex20","wedge15"].includes(c.kind)||c.nodes.length!==(c.kind==="hex20"?20:15)||new Set(c.nodes).size!==c.nodes.length||c.nodes.some(i=>!Number.isInteger(i)||i<0||i>=N))throw Error("Invalid physical quadratic mesh connectivity.");
 for(const faces of Object.values(mesh.faces))for(const f of faces)if(!Number.isInteger(f.owner)||f.owner<0||f.owner>=mesh.cells.length||![6,8].includes(f.nodes.length)||new Set(f.nodes).size!==f.nodes.length||f.nodes.some(i=>!mesh.cells[f.owner].nodes.includes(i)))throw Error("Invalid physical quadratic boundary face.");
 if(mesh.schema==="g3d-quadratic-bonded/1"){
  if(!Number.isInteger(mesh.bodySplit)||mesh.bodySplit<=0||mesh.bodySplit>=mesh.cells.length||!mesh.ties.length)throw Error("Invalid bonded body partition.");
  const slaves=new Set(mesh.ties.map(t=>t.slave)),left=new Set(mesh.cells.slice(0,mesh.bodySplit).flatMap(c=>c.nodes)),right=new Set(mesh.cells.slice(mesh.bodySplit).flatMap(c=>c.nodes));
  if(slaves.size!==mesh.ties.length||[...left].some(i=>right.has(i)))throw Error("Invalid bonded node ownership.");
  const [master,slave]=mesh.request.master==="left"?[left,right]:[right,left];
  for(const t of mesh.ties){
   if(!slave.has(t.slave)||!t.masters.length||new Set(t.masters.map(m=>m.node)).size!==t.masters.length||t.masters.some(m=>!master.has(m.node)||slaves.has(m.node)||!Number.isFinite(m.weight)))throw Error("Invalid bonded constraint ownership.");
   if(Math.abs(t.masters.reduce((v,m)=>v+m.weight,0)-1)>1e-10||[0,1,2].some(k=>Math.abs(mesh.coordinates[t.slave][k]-t.masters.reduce((v,m)=>v+m.weight*mesh.coordinates[m.node][k],0))>1e-9))throw Error("Invalid bonded constraint affine reproduction.");
  }
 }
 const s=r.summary,virtual=mesh.schema==="g3d-quadratic-trunnion-half/1"?2:0;
 if(s.nodes!==mesh.coordinates.length+virtual||s.elements!==mesh.cells.length||s.nodes>30002||s.elements>8000||s.residual>1e-7||s.min_sampled_jacobian<=0||s.volume_m3<=0||
    !Object.values(s).every(Number.isFinite)||!["st","mt"].includes(r.runtime)||!(r.runtime==="st"?s.threads===1:s.threads>=2&&s.threads<=8)||! /^[a-f0-9]{64}$/.test(r.wasmSha256)||! /^[a-f0-9]{64}$/.test(r.deckSha256))throw Error("Invalid quadratic solution provenance, dimensions or equilibrium.");
 if(r.linearMemoryBytes!==undefined&&(!Number.isInteger(r.linearMemoryBytes)||r.linearMemoryBytes<=0||r.memoryLimitBytes!=null&&r.linearMemoryBytes>r.memoryLimitBytes))throw Error("Invalid quadratic linear memory receipt.");
 for(const k of quadraticArrayKeys)if(!r[k].every(Number.isFinite))throw Error("Nonfinite "+k);
 if(r.displacements.length!==3*s.nodes||r.internalForces.length!==3*s.nodes||r.appliedForces.length!==3*s.nodes||r.gaussOffsets.length!==s.elements+1||r.elementIds.length!==s.elements||r.gaussOffsets[0]!==0||r.gaussOffsets[s.elements]*12!==r.gauss.length||new Set(r.elementIds).size!==s.elements||r.fixedDofs.some(i=>i>=3*s.nodes))throw Error("Invalid quadratic result buffer dimensions.");
 for(let i=0;i<s.elements;i++){const id=r.elementIds[i];if(id<1||id>s.elements||r.gaussOffsets[i+1]-r.gaussOffsets[i]!== (mesh.cells[id-1].kind==="hex20"?8:9))throw Error("Invalid quadratic cell/Gauss identity.");}
}
