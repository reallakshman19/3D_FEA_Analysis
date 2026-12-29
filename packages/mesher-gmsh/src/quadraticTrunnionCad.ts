import type {QuadraticTrunnionRequest,QuadraticTrunnionMesh,QuadraticTrunnionHalfMesh,Vec3} from "@g3d/core-contracts";
import {loadGmshWasm,type GmshApi} from "./gmshRuntime";
import {buildQuadraticTrunnion,trunnionPhysicalVolume} from "./quadraticTrunnionMesh";
import {buildTrunnionHalf} from "./quadraticTrunnionHalf";
function closest(g:GmshApi,dim:number,tag:number,p:Vec3){try{
 const q=g.model.getClosestPoint(dim,tag,p);
 if(q.closestCoord.length!==3||!q.closestCoord.every(Number.isFinite)||q.parametricCoord.length!==dim||!q.parametricCoord.every(Number.isFinite)||g.model.isInside(dim,tag,q.parametricCoord,true)!==1)return Infinity;
 return Math.hypot(...q.closestCoord.map((x,i)=>x-p[i]));
 }catch{return Infinity;}}
export function meshQuadraticTrunnionCad(bytes:Uint8Array,r:QuadraticTrunnionRequest,half:true):Promise<QuadraticTrunnionHalfMesh>;
export function meshQuadraticTrunnionCad(bytes:Uint8Array,r:QuadraticTrunnionRequest,half?:false):Promise<QuadraticTrunnionMesh>;
export async function meshQuadraticTrunnionCad(bytes:Uint8Array,r:QuadraticTrunnionRequest,half=false):Promise<QuadraticTrunnionMesh|QuadraticTrunnionHalfMesh>{
 const g=await loadGmshWasm(),path="/physical-ex.brep",hash=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
 const brepSha256=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 const expected=trunnionPhysicalVolume(r),carrier=Math.PI*(r.outerM**2-r.innerM**2)*r.lengthM;
 try{
  g.clear();g.model.add("physical_ex");g.FS.writeFile(path,bytes);g.model.occ.importShapes(path);g.model.occ.synchronize();
  const vs=g.model.getEntities(3).dimTags;if(vs.length!==2||vs[0]!==3)throw Error("Wrapped EX requires one actual joined hollow-trunnion CAD solid.");
  const v=vs[1],fullVolumeM3=g.model.occ.getMass(3,v).mass,b=g.model.getBoundingBox(3,v),ro=r.outerM,L=r.lengthM,top=ro+r.projectionM;
  // OCC boxes of trimmed B-spline loft faces may bound the underlying
  // control net, so do not mistake a loose box for solid material. Bind the
  // exact physical end annuli and cap planes, check the solid centroid and
  // additional volume, and then sample the actual trimmed wrapped edge.
  const fs=g.model.getBoundary(vs,true,false).outDimTags.filter((_,i)=>i%2).map(Math.abs);
  const co=g.model.occ.getCenterOfMass(3,v),centerOfMassM:Vec3=[co.x,co.y,co.z],boundsM=[b.xmin,b.ymin,b.zmin,b.xmax,b.ymax,b.zmax],addedVolumeErrorPct=Math.abs(fullVolumeM3-expected)/(expected-carrier)*100;
  const fail=(reason:string)=>Error(reason+" "+JSON.stringify({fullVolumeM3,expected,addedVolumeErrorPct,boundsM,centerOfMassM}));
  if(!Number.isFinite(fullVolumeM3)||addedVolumeErrorPct>1||!boundsM.every(Number.isFinite)||Math.abs(co.x-L/2)>2e-6||Math.abs(co.z)>2e-6)throw fail("Actual wrapped EX CAD volume or centroid fails physical fixture tolerance.");
  const annulus=Math.PI*(ro*ro-r.innerM*r.innerM),capArea=Math.PI*(r.attachmentOuterM**2-(r.attachmentOuterM-r.attachmentWallM)**2);
  const bindPlane=(axis:0|1,value:number,area:number)=>{
   const tags=fs.filter(tag=>{const b=g.model.getBoundingBox(2,tag),A=g.model.occ.getMass(2,tag).mass;
    return Math.abs([b.xmin,b.ymin][axis]-value)<=2e-6&&Math.abs([b.xmax,b.ymax][axis]-value)<=2e-6&&Math.abs(A/area-1)<1e-5;
   });
   if(tags.length!==1)throw fail("Cannot uniquely bind exact annular end/cap plane "+axis+" at "+value);
   return tags[0];
  };
  const planeTags={start:bindPlane(0,0,annulus),end:bindPlane(0,L,annulus),cap:bindPlane(1,top,capArea)};
  // Physical carrier outer-bottom and bore points, independent of loose
  // loft bounding boxes. They must be on the actual trimmed surfaces.
  const physical=[ro,r.innerM].map(R=>[L*.1,-R*Math.cos(.2),R*Math.sin(.2)] as Vec3);
  if(physical.some(q=>!fs.some(t=>closest(g,2,t,q)<1e-6)))throw fail("Carrier radius witness missing.");
  const mesh=buildQuadraticTrunnion(r,{brepSha256,fullVolumeM3,analyticFullVolumeM3:expected,faceCount:fs.length,gaugeFaceTags:[],padEdgeMaxGapM:0,planeTags,boundsM,centerOfMassM,addedVolumeErrorPct});
  const hits=mesh.gauges.map(q=>{
   const candidates=fs.filter(t=>closest(g,2,t,q.pointM)<1e-6);if(candidates.length!==1)throw fail("Actual EX source gauge missing or ambiguous: "+JSON.stringify({point:q.pointM,surface:q.surface,candidates}));return candidates[0];
  });
  const reflect=(p:Vec3)=>[p,[L-p[0],p[1],p[2]],[p[0],p[1],-p[2]],[L-p[0],p[1],-p[2]]] as Vec3[];
  // The fused pad's cylindrical skin may be split into multiple trimmed
  // faces across the carrier seam. Discover all actual pad-skin faces from
  // mirrored exact outer radial gauges, not just the positive-quarter tags.
  const outerPoints=mesh.gauges.filter(q=>q.surface==="outer").flatMap(q=>reflect(q.pointM));
  const groups=outerPoints.map(p=>fs.filter(t=>closest(g,2,t,p)<1e-6));
  if(groups.some(x=>!x.length))throw fail("Missing mirrored physical pad gauge.");
  const outerTags=[...new Set(groups.flat())],edges=[...new Set(outerTags.flatMap(t=>g.model.getBoundary([2,t],false,false).outDimTags.filter((_,i)=>i%2).map(Math.abs)))];
  // A projection may fall beyond the trimmed curve. Endpoints are legitimate
  // nearest points as well: evaluate the actual vertex, not its control box.
  const edgeDistance=(e:number,p:Vec3)=>{
   const d=closest(g,1,e,p),vertices=g.model.getBoundary([1,e],false,false).outDimTags.filter((_,i)=>i%2).map(Math.abs);
   return Math.min(d,...vertices.map(v=>{try{const q=g.model.getValue(0,v,[]).coord;return q.length===3&&q.every(Number.isFinite)?Math.hypot(...q.map((x,i)=>x-p[i])):Infinity;}catch{return Infinity;}}));
  };
  const physicalEdge=mesh.padEdgeWitnessPoints.flatMap(reflect);
  const gaps=physicalEdge.map(p=>({p,d:Math.min(...edges.map(e=>edgeDistance(e,p)))})),worst=gaps.reduce((a,b)=>a.d>=b.d?a:b),gap=worst.d;
  // Pad shape is a section-loft approximation. This explicit physical edge
  // tolerance is only a geometry screen, not a stress or code acceptance.
  if(!Number.isFinite(gap)||gap>.0005)throw fail("Actual wrapped pad edge differs from mapped developed outline: "+(gap*1000)+" mm; partition or correct CAD first. "+JSON.stringify({worst,outerTags,edges}));
  mesh.cad.gaugeFaceTags=hits;mesh.cad.padEdgeMaxGapM=gap;
  if(!half)return mesh;
  const result=buildTrunnionHalf(mesh);
  result.cad.halfGaugeFaceTags=result.gauges.map(q=>{const candidates=fs.filter(t=>closest(g,2,t,q.pointM)<1e-6);if(candidates.length!==1)throw fail("Half EX gauge missing or ambiguous: "+JSON.stringify({point:q.pointM,surface:q.surface,candidates}));return candidates[0];});
  return result;
 }finally{try{g.FS.unlink(path)}catch{/* no file */}g.clear();}
}
