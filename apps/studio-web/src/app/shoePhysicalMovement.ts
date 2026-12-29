import type {FeaResultPayload,PhysicalGroupSet,ShoeMeshProfile,ShoeStudySettings,VolumeMeshPayload} from "@g3d/core-contracts";
/** Rigid top-cap motion is affine across its two-dimensional plane; recover the
 * source line-centroid motion rather than a mesh-density-biased nodal average. */
export function shoePhysicalMovement(p:ShoeMeshProfile,s:ShoeStudySettings,mesh:VolumeMeshPayload,r:FeaResultPayload,g:PhysicalGroupSet):number{
 const target=g.qualifiedShoeFootprint?.sourcePoint;if(!target||g.nodeIndices.length<3)throw Error("Missing exact shoe footprint witness.");
 const A=Array.from({length:3},()=>[0,0,0,0]),scale=Math.max(p.dimensions.webLengthM,p.dimensions.gussetSpanM);
 for(const i of g.nodeIndices){
  const d=Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)).map((v,k)=>v-target[k]);
  const row=[1,d.reduce((a,v,k)=>a+v*p.axis[k],0)/scale,d.reduce((a,v,k)=>a+v*p.transverse[k],0)/scale];
  const u=s.unitDirection.reduce((a,v,k)=>a+v*r.nodalDisplacementF32[3*i+k],0);
  for(let j=0;j<3;j++){for(let k=0;k<3;k++)A[j][k]+=row[j]*row[k];A[j][3]+=row[j]*u;}
 }
 for(let k=0;k<3;k++){
  let q=k;for(let j=k+1;j<3;j++)if(Math.abs(A[j][k])>Math.abs(A[q][k]))q=j;
  [A[q],A[k]]=[A[k],A[q]];const d=A[k][k];if(Math.abs(d)<1e-12)throw Error("Degenerate physical shoe cap.");
  for(let j=k;j<4;j++)A[k][j]/=d;
  for(let j=0;j<3;j++)if(j!==k){const f=A[j][k];for(let i=k;i<4;i++)A[j][i]-=f*A[k][i];}
 }
 return A[0][3];
}
