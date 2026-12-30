import {DEFAULT_WORKPLANE_XY_ID,engineeringSha,type Generic3dDocument,type SolidKernelPort,type SpoolMeshOptions,type QuadraticSpoolExport} from "@g3d/core-contracts";
import {loadMesherOnDemand} from "./lazyMesher";
export async function exportQuadraticSpool(kernel:SolidKernelPort,doc:Generic3dDocument,nodeId:string,options:SpoolMeshOptions):Promise<QuadraticSpoolExport>{
 const node=doc.nodes[nodeId];
 if(node?.type!=="primitive"||node.op.kind!=="revolve"||node.metadata?.pvKind!=="pipe_spool"||node.modifiers.length||node.op.physicalSectorDeg!==undefined||node.op.angleDeg!==360||node.op.workplaneId!==DEFAULT_WORKPLANE_XY_ID||node.transform.rotation.some((x,i)=>Math.abs(x-[0,0,0,1][i])>1e-10)||node.transform.scale.some(x=>Math.abs(x-1)>1e-10))throw Error("Select an unmodified, unrotated, full-circle pipe spool made in the default XY workplane.");
 const wp=doc.workplanes[node.op.workplaneId];if(!wp||JSON.stringify([wp.origin,wp.normal,wp.xAxis])!==JSON.stringify([[0,0,0],[0,0,1],[1,0,0]]))throw Error("Modified workplane is not supported by this swept route.");
 const a=Number(node.metadata.pvIdM)/2,b=a+Number(node.metadata.pvWtM),L=Number(node.metadata.pvLengthM),p=node.op.profile2d;
 const expected=[[a,-L/2],[b,-L/2],[b,L/2],[a,L/2]];
 if(p.length!==4||p.some((v,i)=>v.some((x,j)=>Math.abs(x-expected[i][j])>1e-10))||![a,b,L].every(Number.isFinite)||!(a>0&&b>a&&L>0))throw Error("The physical revolve profile does not match its spool dimensions.");
 const material=doc.materials[node.materialId]?.engineering;if(!material)throw Error("Assign engineering elastic material first.");
 if(!kernel.exportBRep)throw Error("Lossless CAD export unavailable.");
 const mesher=await loadMesherOnDemand();if(!mesher.meshQuadraticSpool)throw Error("Quadratic CAD mesher unavailable.");
 const {torqueNm,...divisions}=options;
 const mesh=await mesher.meshQuadraticSpool(await kernel.exportBRep(doc,nodeId,"brep"),{innerM:a,outerM:b,lengthM:L,center:node.transform.position,...divisions});
 const {quadraticSpoolDeck}=await import("@g3d/exporter-fea"),deck=quadraticSpoolDeck(mesh,material,torqueNm);
 const receipt={schema:"g3d-quadratic-torsion-export/1",status:"mesh_and_external_deck_only",nodeId,inputSha256:await engineeringSha({node,wp,material,options}),meshSha256:await engineeringSha(mesh),mesh,load:deck.receipt};
 return {receipt,deck:deck.text};
}

export async function inspectQuadraticCad(kernel:SolidKernelPort,doc:Generic3dDocument,nodeId:string,divisions:number){
 if(!doc.nodes[nodeId]||!kernel.exportBRep)throw Error("Select a physical CAD body and lossless CAD exporter.");
 const mesher=await loadMesherOnDemand();if(!mesher.meshQuadraticCad)throw Error("Quadratic CAD preflight unavailable.");
 return mesher.meshQuadraticCad(await kernel.exportBRep(doc,nodeId,"brep"),divisions);
}

export async function exportQuadraticShoe(kernel:SolidKernelPort,doc:Generic3dDocument,nodeId:string,options:import("@g3d/core-contracts").ShoeMeshOptions):Promise<import("@g3d/core-contracts").QuadraticShoeExport>{
 const node=doc.nodes[nodeId];
 if(node?.type!=="boolean"||node.metadata?.pvKind!=="pipe_shoe"||node.modifiers.length||node.transform.position.some(x=>Math.abs(x)>1e-10)||node.transform.rotation.some((x,i)=>Math.abs(x-[0,0,0,1][i])>1e-10)||node.transform.scale.some(x=>Math.abs(x-1)>1e-10))throw Error("Select an unmodified, unrotated, origin-aligned padded Type E physical CAD shoe.");
 (await import("../ui/shoeGeometryMatch")).assertShoeMatchesDimensions(doc,node);
 const material=doc.materials[node.materialId]?.engineering;if(!material)throw Error("Assign engineering elastic material.");
 const profile=(await import("./shoeMeshProfile")).shoeMeshProfile(node)!,{welds,...dimensions}=profile.dimensions;
 if(welds?.beads)throw Error("The quarter-model export has no weld beads. Turn solid beads off first.");
 if(!kernel.exportBRep)throw Error("Lossless CAD export unavailable.");
 const mesher=await loadMesherOnDemand();if(!mesher.meshQuadraticShoe)throw Error("Quadratic shoe mesher unavailable.");
 const mesh=await mesher.meshQuadraticShoe(await kernel.exportBRep(doc,nodeId,"brep"),{innerM:profile.innerRadiusM,outerM:profile.innerRadiusM+profile.hostThicknessM,lengthM:profile.lengthM,dimensions,...options});
 const {quadraticShoeDeck}=await import("@g3d/exporter-fea"),d=quadraticShoeDeck(mesh,material);
 return {deck:d.text,receipt:{schema:"g3d-quadratic-shoe-W-export/1",status:"mesh_and_external_deck_only",nodeId,meshSha256:await engineeringSha(mesh),mesh,load:d.load}};
}

export async function exportQuadraticTrunnion(kernel:SolidKernelPort,doc:Generic3dDocument,nodeId:string,options:import("@g3d/core-contracts").TrunnionMeshOptions,action:"FA"|"ML"|"MC"|"MT"="FA"):Promise<import("@g3d/core-contracts").QuadraticTrunnionExport|import("@g3d/core-contracts").QuadraticTrunnionMomentExport>{
 const node=doc.nodes[nodeId],m=node?.metadata;
 if(node?.type!=="boolean"||m?.pvKind!=="nozzle_on_shell"||m.pvAttachmentKind!=="trunnion"||m.pvTrunnionConstruction!=="HOLLOW"||m.pvHostShape!=="CYLINDER"||m.pvAttachments||Number(m.pvAngleDeg)!==0||Math.abs(Number(m.pvStationM)-Number(m.pvLengthM)/2)>1e-10||Number(m.pvPadOdM)!==0||!(Number(m.pvPadUnrolledWidthM)>0)||node.modifiers.length||node.transform.position.some(x=>Math.abs(x)>1e-10)||node.transform.rotation.some((x,i)=>Math.abs(x-[0,0,0,1][i])>1e-10)||node.transform.scale.some(x=>Math.abs(x-1)>1e-10))throw Error("Select centred, unmodified, origin-aligned hollow wrapped-pad trunnion on cylindrical carrier, zero projected pad OD.");
 const material=doc.materials[node.materialId]?.engineering;if(!material)throw Error("Assign engineering elastic material.");
 const p=(await import("./nozzleMeshProfile")).nozzleMeshProfile(node,false,true);if(!p||!p.padUnrolledWidthM||!p.padThicknessM)throw Error("Invalid physical wrapped-pad profile.");
 if(!kernel.exportBRep)throw Error("Lossless CAD export unavailable.");
 const mesher=await loadMesherOnDemand();if(!mesher.meshQuadraticTrunnion)throw Error("Quadratic trunnion mesher unavailable.");
 const request={innerM:p.hostOuterRadiusM-p.hostThicknessM,outerM:p.hostOuterRadiusM,lengthM:Number(m.pvLengthM),attachmentOuterM:p.attachmentOuterRadiusM,attachmentWallM:p.attachmentThicknessM,projectionM:Number(m.pvNozzleHeightM),padWidthM:p.padUnrolledWidthM,padThicknessM:p.padThicknessM,...options},bytes=await kernel.exportBRep(doc,nodeId,"brep");
 if(action!=="FA"){
  if(!mesher.meshQuadraticTrunnionHalf)throw Error("Physical half-moment route unavailable.");
  const mesh=await mesher.meshQuadraticTrunnionHalf(bytes,request);
  const {quadraticTrunnionMomentDeck}=await import("@g3d/exporter-fea"),d=quadraticTrunnionMomentDeck(mesh,material,action);
  return {deck:d.text,receipt:{schema:"g3d-quadratic-trunnion-moment-export/1",status:"mesh_and_external_deck_only",nodeId,meshSha256:await engineeringSha(mesh),mesh,load:d.load}};
 }
 const mesh=await mesher.meshQuadraticTrunnion(bytes,request);
 const {quadraticTrunnionDeck}=await import("@g3d/exporter-fea"),d=quadraticTrunnionDeck(mesh,material);
 return {deck:d.text,receipt:{schema:"g3d-quadratic-trunnion-FA-export/1",status:"mesh_and_external_deck_only",nodeId,meshSha256:await engineeringSha(mesh),mesh,load:d.load}};
}
