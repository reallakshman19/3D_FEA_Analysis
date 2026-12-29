import type {QuadraticSpoolRequest,QuadraticSpoolMesh} from "@g3d/core-contracts";
import {loadGmshWasm} from "./gmshRuntime";
import {gmshQuadraticGather} from "./quadraticGmshOrder";
import {buildQuadraticSpool} from "./quadraticSpoolMesh";
/** Specific swept mesher, not an arbitrary CAD recombination claim. Verify actual
 * imported BRep as well as the explicit supported revolve profile upstream. */
export async function meshQuadraticSpoolCad(bytes:Uint8Array,r:QuadraticSpoolRequest):Promise<QuadraticSpoolMesh>{
 const gmsh=await loadGmshWasm(),path="/quadratic-spool.brep";
 const {innerM:a,outerM:b,lengthM:L,center:c}=r,area=Math.PI*(b*b-a*a);
 const expected={start:area,end:area,bore:2*Math.PI*a*L,outer:2*Math.PI*b*L};
 const close=(x:number,y:number,tol:number)=>Number.isFinite(x)&&Math.abs(x-y)<=tol;
 const tol=Math.max(1e-6,L*1e-5,b*1e-5),massTol=area*L*1e-5;
  const hash=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));const brepSha256=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 try{
  gmsh.clear();gmsh.model.add("verified_quadratic_spool");gmsh.FS.writeFile(path,bytes);gmsh.model.occ.importShapes(path);gmsh.model.occ.synchronize();
  const vs=gmsh.model.getEntities(3).dimTags;if(vs.length!==2||vs[0]!==3)throw Error("Quadratic route requires exactly one authored annular CAD volume.");
  const v=vs[1],mass=gmsh.model.occ.getMass(3,v).mass,co=gmsh.model.occ.getCenterOfMass(3,v),bbox=gmsh.model.getBoundingBox(3,v);
  if(!close(mass,area*L,massTol)||[co.x,co.y,co.z].some((x,i)=>!close(x,c[i],tol))||[bbox.xmin,bbox.ymin,bbox.zmin,bbox.xmax,bbox.ymax,bbox.zmax].some((x,i)=>!close(x,[c[0]-b,c[1]-L/2,c[2]-b,c[0]+b,c[1]+L/2,c[2]+b][i],tol)))throw Error("Annulus CAD volume/centroid/envelope does not match authored profile.");
  const fs=gmsh.model.getBoundary(vs,true,false).outDimTags,faceTags={} as QuadraticSpoolMesh["cad"]["faceTags"],faceAreasM2={} as QuadraticSpoolMesh["cad"]["faceAreasM2"];
  if(fs.length!==8)throw Error("Expected exactly four physical annular CAD faces.");
  for(let i=0;i<fs.length;i+=2){const tag=fs[i+1],ar=gmsh.model.occ.getMass(2,tag).mass,box=gmsh.model.getBoundingBox(2,tag);
   const match=(Object.keys(expected) as (keyof typeof expected)[]).filter(k=>close(ar,expected[k],expected[k]*1e-5)&&(k==="start"?close(box.ymin,c[1]-L/2,tol)&&close(box.ymax,c[1]-L/2,tol):k==="end"?close(box.ymin,c[1]+L/2,tol)&&close(box.ymax,c[1]+L/2,tol):close(box.xmin,c[0]-(k==="bore"?a:b),tol)&&close(box.xmax,c[0]+(k==="bore"?a:b),tol)&&close(box.ymin,c[1]-L/2,tol)&&close(box.ymax,c[1]+L/2,tol)));
   if(match.length!==1||faceTags[match[0]]!==undefined)throw Error("Unmatched or ambiguous physical annular CAD face.");faceTags[match[0]]=tag;faceAreasM2[match[0]]=ar;
  }
  return buildQuadraticSpool(r,{volumeM3:mass,faceTags,faceAreasM2,brepSha256,gmshGather:{hex20:gmshQuadraticGather("hex20",gmsh.model.mesh.getElementProperties(17)),wedge15:gmshQuadraticGather("wedge15",gmsh.model.mesh.getElementProperties(18))}});
 }finally{try{gmsh.FS.unlink(path);}catch{/* no file */}gmsh.clear();}
}
