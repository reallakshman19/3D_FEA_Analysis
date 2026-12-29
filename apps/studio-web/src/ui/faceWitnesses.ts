import type {EvaluateNodeResult,Vec3} from "@g3d/core-contracts";
import type {ViewportPickHit} from "@g3d/viewport-gpu";
export interface FaceWitness {hit:ViewportPickHit;surface:string;areaM2:number;centroid:Vec3}
/** Use a real tessellated face triangle, not a centroid outside an annular or curved face. */
export function faceWitnesses(nodeId:string,x:EvaluateNodeResult):FaceWitness[]{
 const {mesh:m,topology}=x;if(!topology||m.faceGroupIds?.length!==m.indices.length/3)return [];
 const best=new Map<number,{point:Vec3;normal:Vec3;area:number}>();
 for(let t=0;t<m.indices.length/3;t++){
  const id=m.faceGroupIds[t],i=m.indices[t*3]*3,j=m.indices[t*3+1]*3,k=m.indices[t*3+2]*3;if(!id)continue;
  const p=m.positions,u=[p[j]-p[i],p[j+1]-p[i+1],p[j+2]-p[i+2]],v=[p[k]-p[i],p[k+1]-p[i+1],p[k+2]-p[i+2]],n:Vec3=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],area=Math.hypot(...n);
  if(!Number.isFinite(area)||area<1e-18||area<=(best.get(id)?.area??0))continue;
  const point:Vec3=[(p[i]+p[j]+p[k])/3,(p[i+1]+p[j+1]+p[k+1])/3,(p[i+2]+p[j+2]+p[k+2])/3];
  const normal=n.map(a=>a/area) as Vec3;const a=m.normals;const dot=normal[0]*(a[i]+a[j]+a[k])+normal[1]*(a[i+1]+a[j+1]+a[k+1])+normal[2]*(a[i+2]+a[j+2]+a[k+2]);if(dot<0)for(let z=0;z<3;z++)normal[z]*=-1;
  if(point.every(Number.isFinite))best.set(id,{point,normal,area});
 }
 return topology.faces.flatMap(f=>{const v=best.get(f.faceId);return v?[{hit:{nodeId,faceId:f.faceId,worldPoint:v.point,worldNormal:v.normal},surface:f.surfaceKind,areaM2:f.areaM2,centroid:f.centroid}]:[]});
}
