import {dotVec3,subVec3,type Vec3,type VolumeMeshPayload,type FeaResultPayload} from "@g3d/core-contracts";
import {centroidBracket} from "./branchCentroidRecovery";
/** Read only unsmoothed same-carrier, same-thickness element surface tensors,
 * in a local cylindrical chart. Never extrapolate or mix tube/pad regions. */
export function trunnionCentroidSample(mesh:VolumeMeshPayload,result:FeaResultPayload,center:Vec3,X:Vec3,Y:Vec3,Z:Vec3,radius:number,hostWall:number,padWall:number,target:Vec3,direction:Vec3,skin:"u"|"l"){
 const raw=skin==="u"?result.shellElementSurfaceTensors?.top:result.shellElementSurfaceTensors?.bottom;
 const tris=mesh.boundaryTriIndices,xyz=mesh.nodeCoordsF64,th=mesh.shellMeta?.elementThicknessesM;
 if(!raw||!th||raw.length!==tris.length*2||th.length!==tris.length/3)return null;
 const coords=(p:Vec3)=>{const d=subVec3(p,center);return [dotVec3(d,X),dotVec3(d,Y),dotVec3(d,Z)] as Vec3;};
 const p0=coords(target),a0=Math.atan2(p0[2],p0[1]),tp=hostWall+padWall,near:{id:number;x:number;y:number}[]=[];
 for(let k=0;k<tris.length;k+=3){
  const id=k/3;if(Math.abs(th[id]-tp)>1e-7)continue;
  const pts=Array.from(tris.slice(k,k+3),i=>coords([xyz[i*3],xyz[i*3+1],xyz[i*3+2]]));
  if(pts.some(p=>Math.abs(Math.hypot(p[1],p[2])-radius)>Math.max(2e-6,hostWall*.025)))continue;
  const c=[0,1,2].map(j=>pts.reduce((s,p)=>s+p[j]/3,0)),angle=Math.atan2(c[2],c[1])-a0,x=c[0]-p0[0],y=radius*Math.atan2(Math.sin(angle),Math.cos(angle));
  if(Math.hypot(x,y)<=2*tp)near.push({id,x,y});
 }
 const match=centroidBracket(near);if(!match)return null;
 const t=Array.from({length:6},(_,k)=>match.ids.reduce((s,i,j)=>s+match.weights[j]*raw[6*i+k],0));
 const [x,y,z]=direction,value=(t[0]*x*x+t[1]*y*y+t[2]*z*z+2*(t[3]*x*y+t[4]*y*z+t[5]*x*z))/1e6;
 return Number.isFinite(value)?{stressMpa:value,supportM:match.support}:null;
}
