import {dotVec3,subVec3,type FeaResultPayload,type RunPipe,type VolumeMeshPayload} from "@g3d/core-contracts";
/** Points and weights that integrate a quartic over a triangle. */
const POINTS=[[.445948490915965,.223381589678011],[.091576213509771,.109951743655322]].flatMap(([a,w])=>[[a,a,w],[1-2*a,a,w],[a,1-2*a,w]]);
/** Integral of a nodal value over a six-node triangle with its curved edges. On a thin wall the straight-edged
 * triangle can miss a tenth of the area. */
function curvedIntegral(x:(k:number)=>readonly number[],value:(k:number)=>number):number{
 let sum=0;
 for(const [u,v,weight] of POINTS){
  const w=1-u-v,N=[w*(2*w-1),u*(2*u-1),v*(2*v-1),4*w*u,4*u*v,4*v*w],U=[1-4*w,4*u-1,0,4*(w-u),4*v,-4*v],V=[1-4*w,0,4*v-1,-4*u,4*u,4*(w-v)];
  const [p,q]=[U,V].map(D=>[0,1,2].map(j=>D.reduce((s,d,k)=>s+d*x(k)[j],0)));
  sum+=weight/2*Math.hypot(p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0])*N.reduce((s,n,k)=>s+n*value(k),0);
 }
 return sum;
}
/** Pull along the pipe wall, N, measured on the solved stresses at the two pipe ends (mean). */
export function pipeEndPull(p:RunPipe,mesh:VolumeMeshPayload,r:FeaResultPayload,ends:readonly [string,string]):number|undefined{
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
 for(const name of ends){
  const g=mesh.physicalGroups.find(g=>g.name===name),w=g?.nodesPerSurfaceTri;if(!g?.surfaceTris||!w)return;
  for(let i=0;i<g.surfaceTris.length;i+=w){const q=Array.from(g.surfaceTris.subarray(i,i+w));pull+=(w===6?curvedIntegral(k=>[0,1,2].map(j=>xyz[3*q[k]+j]),k=>along(s,q[k])):area(q)*q.reduce((v,n)=>v+along(s,n),0)/3)/2;}
 }
 return pull;
}
