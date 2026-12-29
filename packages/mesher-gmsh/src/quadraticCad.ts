import type {QuadraticCadReport,QuadraticCadBlock,QuadraticFace} from "@g3d/core-contracts";
import {loadGmshWasm,type GmshApi} from "./gmshRuntime";
import {extractGmshQuadraticCells} from "./quadraticGmshOrder";
import {quadraticBoundary} from "./quadraticSpoolTopology";
const tags=(pairs:ReadonlyArray<number>,dim:number)=>pairs.filter((_v,i)=>i%2&&pairs[i-1]===dim).map(Math.abs);
const unique=(xs:number[])=>[...new Set(xs)];
const key=(nodes:number[])=>[...nodes].sort((a,b)=>a-b).join(":");
/** Real BRep topology; only conforming pre-partitioned 5/6-face blocks may be attempted. */
export function classifyQuadraticCad(g:GmshApi){
 const edgeEnds=new Map<number,number[]>(),faceEdges=new Map<number,number[]>();
 const cadFaces=tags(g.model.getEntities(2).dimTags,2).map(tag=>{
  const edgeTags=tags(g.model.getBoundary([2,tag],false,false).outDimTags,1);faceEdges.set(tag,edgeTags);
  for(const e of edgeTags)if(!edgeEnds.has(e))edgeEnds.set(e,tags(g.model.getBoundary([1,e],false,false).outDimTags,0));
  return {tag,edgeTags,areaM2:g.model.occ.getMass(2,tag).mass};
 });
 const blocks:QuadraticCadBlock[]=tags(g.model.getEntities(3).dimTags,3).map(tag=>{
  const faceTags=tags(g.model.getBoundary([3,tag],false,false).outDimTags,2),fe=faceTags.map(f=>faceEdges.get(f)??[]),edges=unique(fe.flat());
  const vertices=unique(edges.flatMap(e=>edgeEnds.get(e)??[])),counts=fe.map(f=>f.length);
  const manifold=unique(faceTags).length===faceTags.length&&fe.every(f=>unique(f).length===f.length)&&edges.every(e=>fe.filter(f=>f.includes(e)).length===2&&edgeEnds.get(e)?.length===2&&unique(edgeEnds.get(e)!).length===2);
  const hex=manifold&&faceTags.length===6&&counts.every(n=>n===4)&&vertices.length===8&&edges.length===12;
  const wedge=manifold&&faceTags.length===5&&counts.filter(n=>n===4).length===3&&counts.filter(n=>n===3).length===2&&vertices.length===6&&edges.length===9;
  const volumeM3=g.model.occ.getMass(3,tag).mass,kind=volumeM3>0?(hex?"hex20":wedge?"wedge15":null):null;
  const bounds=g.model.getBoundingBox(3,tag),co=g.model.occ.getCenterOfMass(3,tag);
  return {tag,volumeM3,boundsM:[bounds.xmin,bounds.ymin,bounds.zmin,bounds.xmax,bounds.ymax,bounds.zmax],centerOfMassM:[co.x,co.y,co.z] as [number,number,number],faceTags,vertices:vertices.length,edges:edges.length,kind,reason:kind?"Eligible topological block; mesh and physical checks still required.":"Not a conforming 5-face prism or 6-face hexahedral block; partition the CAD at physical junctions/seams."};
 });
 return {blocks,cadFaces};
}
function bindFaces(g:GmshApi,volumeTags:number[],nodes:number[],boundary:QuadraticFace[]){
 const map=new Map(nodes.map((t,i)=>[t,i])),faces=new Map(boundary.map(f=>[key(f.nodes),f])),bound:Record<number,QuadraticFace[]>={};
 for(const tag of tags(g.model.getBoundary(volumeTags.flatMap(t=>[3,t]),true,false).outDimTags,2)){
  const result=g.model.mesh.getElements(2,tag),matched:QuadraticFace[]=[];
  for(const [b,t] of result.elementTypes.entries()){
   const width=t===16?8:t===9?6:0;
   if(!width||result.nodeTags[b].length!==width*result.elementTags[b].length)throw Error("Unsupported boundary element type "+t);
   for(let j=0;j<result.nodeTags[b].length;j+=width){
    const ids=result.nodeTags[b].slice(j,j+width).map(n=>map.get(n));if(ids.some(n=>n===undefined))throw Error("Missing boundary node");
    const k=key(ids as number[]),f=faces.get(k);if(!f)throw Error("CAD/volume boundary face mismatch or duplicate");
    matched.push(f);faces.delete(k);
   }
  }
  if(!matched.length||bound[tag])throw Error("Empty or ambiguous CAD boundary group");bound[tag]=matched;
 }
 if(faces.size)throw Error("Unbound exterior volume faces");return bound;
}
export async function meshQuadraticCad(bytes:Uint8Array,divisions:number):Promise<QuadraticCadReport>{
 if(!Number.isInteger(divisions)||divisions<1||divisions>8)throw Error("Choose 1–8 divisions per block edge.");
 const g=await loadGmshWasm(),path="/quadratic-cad.brep",hash=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
 const brepSha256=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 const names=["Mesh.ElementOrder","Mesh.SecondOrderIncomplete","Mesh.RecombineAll"],prior=names.map(n=>g.option.getNumber(n).value);
 try{
  g.clear();g.model.add("quadratic_cad");g.FS.writeFile(path,bytes);g.model.occ.importShapes(path);g.model.occ.synchronize();
  const {blocks,cadFaces}=classifyQuadraticCad(g),base={schema:"g3d-quadratic-cad/1" as const,brepSha256,divisions,blocks,cadFaces};
  if(!blocks.length||blocks.some(b=>!b.kind))return {...base,status:"partition_required",reason:"At least one volume is not sweepable by the bounded direct-block route. No fallback mesh or solve was created."};
  if(blocks.length*divisions**3>5000)return {...base,status:"meshing_refused",reason:"Block subdivision exceeds 5,000-cell preflight budget."};
  try{
   for(const t of unique(cadFaces.flatMap(f=>f.edgeTags)))g.model.mesh.setTransfiniteCurve(t,divisions+1);
   for(const f of cadFaces){g.model.mesh.setTransfiniteSurface(f.tag);if(f.edgeTags.length===4)g.model.mesh.setRecombine(2,f.tag);}
   for(const v of blocks)g.model.mesh.setTransfiniteVolume(v.tag);
   g.option.setNumber(names[0],2);g.option.setNumber(names[1],1);g.option.setNumber(names[2],0);g.model.mesh.generate(3);
   const nodes=g.model.mesh.getNodes(),{coordinates,cells,sourceElementTags}=extractGmshQuadraticCells(nodes,g.model.mesh.getElements(3),t=>g.model.mesh.getElementProperties(t));
   const {boundary,topology}=quadraticBoundary(cells,coordinates.length);
   const boundaryByCadFace=bindFaces(g,blocks.map(v=>v.tag),nodes.nodeTags,boundary);
   return {...base,status:"mesh_only",reason:"Conforming direct Gmsh quadratic mesh, exterior CAD tags bound. No Jacobian or solver qualification claimed.",mesh:{coordinates,cells,sourceElementTags,boundaryByCadFace,topology}};
  }catch(e){return {...base,status:"meshing_refused",reason:String(e)};}
 }finally{try{g.FS.unlink(path)}catch{/* no file */}g.clear();names.forEach((n,i)=>g.option.setNumber(n,prior[i]));}
}
