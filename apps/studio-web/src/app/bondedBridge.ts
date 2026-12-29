import {engineeringSha,type BondedExport,type BondedBody,type BondedRequest,type BondedOptions,type Generic3dDocument} from "@g3d/core-contracts";
export async function exportBonded(doc:Generic3dDocument,o:BondedOptions):Promise<BondedExport>{
 function body(id:string,axial:number,transverse:number):BondedBody{
  const n=doc.nodes[id];
  if(!doc.rootNodeIds.includes(id)||n?.type!=="primitive"||n.op.kind!=="box"||!n.op.centered||n.modifiers.length||n.transform.rotation.some((a,i)=>Math.abs(a-[0,0,0,1][i])>1e-10)||n.transform.scale.some(x=>Math.abs(x-1)>1e-10))
   throw Error("Select two distinct centred, unmodified, unrotated root CAD boxes.");
  const mat=doc.materials[n.materialId]?.engineering;
  if(!mat||mat.isAnisotropicFdm)throw Error("Assign an isotropic engineering material to each body in the model inspector.");
  return {id,center:n.transform.position,size:n.op.size,axial,transverse,material:{youngsModulusPa:mat.youngsModulusPa,poissonsRatio:o.patch?0:mat.poissonsRatio}};
 }
 const req:BondedRequest={left:body(o.leftId,o.leftAxial,o.leftTransverse),right:body(o.rightId,o.rightAxial,o.rightTransverse),master:o.master,patch:o.patch,forceN:o.forceN,momentNm:o.momentNm};
 const {meshBondedBlocks}=await import("@g3d/mesher-gmsh"),mesh=meshBondedBlocks(req);
 const {bondedDeck}=await import("@g3d/exporter-fea"),d=bondedDeck(mesh);
 return {deck:d.text,receipt:{schema:"g3d-bonded-cut-export/1",status:"mesh_and_external_deck_only",nodeId:o.leftId+"+"+o.rightId,meshSha256:await engineeringSha(mesh),mesh,load:d.load}};
}
