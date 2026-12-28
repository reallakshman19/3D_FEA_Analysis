import {crossVec3,dotVec3,subVec3,type FeaStudySpec,type VolumeMeshPayload,type Vec3} from "@g3d/core-contracts";
function group(mesh:VolumeMeshPayload,n:number){const g=mesh.physicalGroups.find(g=>g.name==="face_"+n);if(!g?.nodeIndices.length)throw Error("Bearing required physical group "+n+" missing.");return g;}
export function buildBearingConfig(study:FeaStudySpec,mesh:VolumeMeshPayload){
 const p=study.bearingStudy;
 const [load]=study.loads;
 if(!p||load?.id!=="bearing_source_load"||load.kind!=="force")throw Error("Apply the bearing study again.");
 const expectedIds=p.mode==="paired"||p.mode==="pinch"?[960003,960004]:[p.mode==="compression"?960004:960003];
 if(study.loads.length!==1||load.targets.length!==expectedIds.length||load.targets.some((t,i)=>t.kind!=="face"||t.nodeId!==study.targetNodeIds[0]||t.entityId!==expectedIds[i]))throw Error("Bearing study requires its configured load targets. Reapply; additional loads are not mapped.");
 const a=group(mesh,960001),b=group(mesh,960002),rims=Array.from(new Set([...a.nodeIndices,...b.nodeIndices])),pos=(i:number)=>Array.from(mesh.nodeCoordsF64.slice(i*3,i*3+3)) as Vec3;
 const constraints:unknown[]=[{kind:"sliding_plane",node_indices:rims,normal:p.normal},{kind:"sliding_plane",node_indices:rims,normal:p.transverse},{kind:"sliding_plane",node_indices:[a.nodeIndices[0]],normal:p.axis}];
 if(p.mode==="pinch"){
   if(!mesh.shellMeta?.isShellMesh)throw Error("Ideal B2 point force is shell-only; choose paired finite patches for physical Tet10.");
   const n1=group(mesh,960003).nodeIndices,n2=group(mesh,960004).nodeIndices;
   if(n1.length!==1||n2.length!==1||n1[0]===n2[0])throw Error("Pinch requires two distinct exact shell nodes.");
   const target=(sign:number)=>p.origin.map((o,k)=>o+p.lengthM*.5*p.axis[k]+sign*(p.innerM+p.outerM)*.5*p.normal[k]) as Vec3;
   if(Math.hypot(...subVec3(pos(n1[0]),target(1)))>1e-7||Math.hypot(...subVec3(pos(n2[0]),target(-1)))>1e-7)throw Error("Pinch load nodes do not match exact physical stations.");
   return {constraints,loads:[{kind:"point_force" as const,node_index:n1[0],force_n:p.normal.map(v=>-v*p.forceN)},{kind:"point_force" as const,node_index:n2[0],force_n:p.normal.map(v=>v*p.forceN)}]};
 }
 const patch=(opposite:boolean)=>{
  const g=group(mesh,opposite?960004:960003),tri=Array.from(g.surfaceTris??[]),stride=g.nodesPerSurfaceTri??3,selected:number[]=[],weights=new Map<number,number>();let area=0;
  const sub=(ids:number[])=>{const ps=ids.map(pos),ar=Math.hypot(...crossVec3(subVec3(ps[1],ps[0]),subVec3(ps[2],ps[0])))/2;area+=ar;for(const i of ids)weights.set(i,(weights.get(i)??0)+ar/3);};
  for(let i=0;i<tri.length;i+=stride){
   const ids=tri.slice(i,i+stride);
   if(!mesh.shellMeta?.isShellMesh){
    const q=ids.slice(0,3).map(pos).reduce((sum,v)=>sum.map((a,k)=>a+v[k]/3) as Vec3,[0,0,0] as Vec3),v=subVec3(q,p.origin),x=dotVec3(v,p.axis),th=Math.atan2(dotVec3(v,p.transverse),dotVec3(v,p.normal));
    if(Math.abs(x-p.lengthM/2)>p.footprintLengthM/2|| (p.mode!=="band"&&(opposite?Math.PI-Math.abs(th):Math.abs(th))>p.footprintWidthM/(p.innerM+p.outerM)))continue;
   }
   selected.push(...ids);
   if(stride===6){for(const t of [[0,3,5],[3,1,4],[5,4,2],[3,4,5]])sub(t.map(j=>ids[j]));}else sub(ids);
  }
  const expected=p.footprintLengthM*p.footprintWidthM*(mesh.shellMeta?.isShellMesh?1:2*p.outerM/(p.innerM+p.outerM));
  if(!selected.length||Math.abs(area/expected-1)>.15)throw Error("Bearing patch is not resolved by the actual mesh; refine surface sizing (area mismatch exceeds 15%).");
  return {selected,stride,weights,area};
 };
 const bottom=patch(false),loaded=p.mode==="compression"?patch(true):bottom;
 if(p.mode==="compression")constraints.push({kind:"compression_foundation",node_indices:[...bottom.weights.keys()],stiffness_n_m:[...bottom.weights.values()].map(w=>w*p.stiffnessNm3),normal:p.normal,gap_m:p.gapM});
 const pressure=(region:ReturnType<typeof patch>)=>({kind:"pressure" as const,surface_tris:region.selected,nodes_per_tri:region.stride,pressure_pa:p.forceN/region.area,along_normal:false});
 const loads=[pressure(loaded),...(p.mode==="paired"?[pressure(patch(true))]:[])];
 return {constraints,loads};
}
