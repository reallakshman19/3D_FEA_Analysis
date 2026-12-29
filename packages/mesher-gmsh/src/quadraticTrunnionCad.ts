import type {QuadraticTrunnionRequest,Vec3} from "@g3d/core-contracts";
import {loadGmshWasm,type GmshApi} from "./gmshRuntime";
import {buildQuadraticTrunnion,trunnionPhysicalVolume} from "./quadraticTrunnionMesh";
function closest(g:GmshApi,dim:number,tag:number,p:Vec3){try{
 const q=g.model.getClosestPoint(dim,tag,p);
 if(g.model.isInside(dim,tag,q.parametricCoord,true)!==1)return Infinity;
 return Math.hypot(...q.closestCoord.map((x,i)=>x-p[i]));
 }catch{return Infinity;}}
export async function meshQuadraticTrunnionCad(bytes:Uint8Array,r:QuadraticTrunnionRequest){
 const g=await loadGmshWasm(),path="/physical-ex.brep",hash=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
 const brepSha256=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 const expected=trunnionPhysicalVolume(r),carrier=Math.PI*(r.outerM**2-r.innerM**2)*r.lengthM;
 try{
  g.clear();g.model.add("physical_ex");g.FS.writeFile(path,bytes);g.model.occ.importShapes(path);g.model.occ.synchronize();
  const vs=g.model.getEntities(3).dimTags;if(vs.length!==2||vs[0]!==3)throw Error("Wrapped EX requires one actual joined hollow-trunnion CAD solid.");
  const v=vs[1],fullVolumeM3=g.model.occ.getMass(3,v).mass,b=g.model.getBoundingBox(3,v),ro=r.outerM,L=r.lengthM,top=ro+r.projectionM,Rs=ro+r.padThicknessM;
  // Check attachment-added volume separately; a large carrier must not hide a pad mismatch.
  if(!Number.isFinite(fullVolumeM3)||Math.abs(fullVolumeM3-expected)>.01*(expected-carrier)||[b.xmin,b.xmax,b.ymin,b.ymax].some((x,i)=>Math.abs(x-[0,L,-ro,top][i])>2e-6)||!Number.isFinite(b.zmax)||b.zmax>Rs+2e-6||b.zmax<ro-2e-6||Math.abs(b.zmin+b.zmax)>2e-6)throw Error("Actual wrapped EX CAD volume/envelope fails mapped physical fixture tolerance.");
  const fs=g.model.getBoundary(vs,true,false).outDimTags.filter((_,i)=>i%2).map(Math.abs);
  const mesh=buildQuadraticTrunnion(r,{brepSha256,fullVolumeM3,analyticFullVolumeM3:expected,faceCount:fs.length,gaugeFaceTags:[],padEdgeMaxGapM:0});
  const hits=mesh.gauges.map(q=>{
   const candidates=fs.filter(t=>closest(g,2,t,q.pointM)<1e-6);if(candidates.length!==1)throw Error("Actual EX source gauge missing or ambiguous on trimmed CAD surface.");return candidates[0];
  });
  const outerTags=[...new Set(mesh.gauges.flatMap((q,i)=>q.surface==="outer"?[hits[i]]:[]))];
  const edges=[...new Set(outerTags.flatMap(t=>g.model.getBoundary([2,t],false,false).outDimTags.filter((_,i)=>i%2).map(Math.abs)))];
  const gap=Math.max(...mesh.padEdgeWitnessPoints.map(p=>Math.min(...edges.map(e=>closest(g,1,e,p)))));
  // Pad shape is a section-loft approximation. This explicit physical edge
  // tolerance is only a geometry screen, not a stress or code acceptance.
  if(!Number.isFinite(gap)||gap>.0005)throw Error("Actual wrapped pad edge differs from mapped developed outline by >0.5 mm; partition or correct CAD first.");
  mesh.cad.gaugeFaceTags=hits;mesh.cad.padEdgeMaxGapM=gap;return mesh;
 }finally{try{g.FS.unlink(path)}catch{/* no file */}g.clear();}
}
