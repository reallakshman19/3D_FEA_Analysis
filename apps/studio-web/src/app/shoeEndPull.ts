import {dotVec3,subVec3,type FeaResultPayload,type ShoeMeshProfile,type VolumeMeshPayload} from "@g3d/core-contracts";
/** Pull along the pipe wall, N, measured on the solved stresses at the two pipe ends (mean). */
export function shoeEndPull(p:ShoeMeshProfile,mesh:VolumeMeshPayload,r:FeaResultPayload):number|undefined{
 const xyz=mesh.nodeCoordsF64,at=(i:number)=>dotVec3(subVec3([xyz[3*i],xyz[3*i+1],xyz[3*i+2]],p.origin),p.axis),[a,b,c]=p.axis;
 const along=(t:ArrayLike<number>,i:number)=>t[6*i]*a*a+t[6*i+1]*b*b+t[6*i+2]*c*c+2*(t[6*i+3]*a*b+t[6*i+4]*b*c+t[6*i+5]*a*c);
 const area=(q:readonly number[])=>{const [u,v]=[1,2].map(k=>[0,1,2].map(j=>xyz[3*q[k]+j]-xyz[3*q[0]+j]));return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;};
 let pull=0;
 if(mesh.shellMeta?.isShellMesh){
  const s=r.shellElementSurfaceTensors,tri=mesh.boundaryTriIndices,t=p.hostThicknessM;if(!s)return;
  // The first row of pipe elements at each end: stress × wall × area ÷ row length.
  for(const end of [0,p.lengthM]){
   let row=Infinity;const hits:[number,number,number][]=[];
   for(let e=0;e<tri.length/3;e++){const q=[tri[3*e],tri[3*e+1],tri[3*e+2]],far=Math.max(...q.map(i=>Math.abs(at(i)-end)));if(far<p.lengthM/2){row=Math.min(row,far);hits.push([e,far,area(q)]);}}
   for(const [e,far,A] of hits)if(far<row*1.001)pull+=(along(s.top,e)+along(s.bottom,e))/2*t*A/row/2;
  }
  return pull;
 }
 const s=r.nodalStressTensorPaF32;if(!s)return;
 for(const name of ["face_950001","face_950002"]){
  const g=mesh.physicalGroups.find(g=>g.name===name),w=g?.nodesPerSurfaceTri;if(!g?.surfaceTris||!w)return;
  // A quadratic field on a six-node triangle integrates exactly from its three edge middles.
  for(let i=0;i<g.surfaceTris.length;i+=w){const q=Array.from(g.surfaceTris.subarray(i,i+w)),use=w===6?q.slice(3):q;pull+=area(q)*use.reduce((v,n)=>v+along(s,n),0)/6;}
 }
 return pull;
}
