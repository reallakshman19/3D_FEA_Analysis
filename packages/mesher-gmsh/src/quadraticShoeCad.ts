import type {QuadraticShoeRequest} from "@g3d/core-contracts";
import {loadGmshWasm} from "./gmshRuntime";
import {buildQuadraticShoe,shoePhysicalVolume} from "./quadraticShoeMesh";
/** Validate full actual authored CAD first; mesh the explicit positive-X/Z
 * quarter only for the W fixture. Gauge bindings use trimmed CAD faces. */
export async function meshQuadraticShoeCad(bytes:Uint8Array,r:QuadraticShoeRequest){
 const g=await loadGmshWasm(),file="/shoe-physical.brep",hash=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
 const brepSha256=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 const expected=shoePhysicalVolume(r);
 try{
  g.clear();g.model.add("physical_shoe");g.FS.writeFile(file,bytes);g.model.occ.importShapes(file);g.model.occ.synchronize();
  const vs=g.model.getEntities(3).dimTags;if(vs.length!==2||vs[0]!==3)throw Error("Expected one fused physical Type E solid; no contact model substituted.");
  const v=vs[1],fullVolumeM3=g.model.occ.getMass(3,v).mass,b=g.model.getBoundingBox(3,v),ro=r.outerM,L=r.lengthM,top=ro+r.dimensions.heightM;
  if(!Number.isFinite(fullVolumeM3)||Math.abs(fullVolumeM3/expected-1)>1e-5||[b.xmin,b.xmax,b.ymin,b.ymax,b.zmin,b.zmax].some((x,i)=>Math.abs(x-[0,L,-ro,top,-ro,ro][i])>2e-6))throw Error("Physical CAD volume or envelope differs from outside-pad Type E profile; inspect actual joined geometry.");
  const fs=g.model.getBoundary(vs,true,false).outDimTags.filter((_,i)=>i%2).map(Math.abs);
  const mesh=buildQuadraticShoe(r,{brepSha256,fullVolumeM3,analyticFullVolumeM3:expected,faceCount:fs.length,gaugeFaceTags:[]});
  const bound=mesh.gauges.map(q=>{
   const hits=fs.filter(tag=>{try{
    const b=g.model.getBoundingBox(2,tag),p=q.pointM;if(p.some((x,i)=>x<[b.xmin,b.ymin,b.zmin][i]-1e-6||x>[b.xmax,b.ymax,b.zmax][i]+1e-6))return false;
    const p2=g.model.getClosestPoint(2,tag,p);
    return Math.hypot(...p2.closestCoord.map((x,k)=>x-p[k]))<1e-6&&g.model.isInside(2,tag,p2.parametricCoord,true)===1;
   }catch{return false;}});
   if(hits.length!==1)throw Error("Physical source gauge missing or ambiguous on trimmed CAD face.");return hits[0];
  });
  mesh.cad.gaugeFaceTags=bound;return mesh;
 }finally{try{g.FS.unlink(file)}catch{/* no file */}g.clear();}
}
