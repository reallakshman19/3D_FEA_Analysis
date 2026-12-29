import {dotVec3,subVec3,type Vec3,type VolumeMeshPayload,type FeaResultPayload,type BranchElementRecovery} from "@g3d/core-contracts";
type Side="run"|"branch";
type ChartPoint={id:number;x:number;angle:number};
export type InterpolationPoint={id:number;x:number;y:number};
/** Find a containing triangle of the nearby centroid samples, never
 * extrapolating. The smallest enclosing support is deterministic; no stress
 * magnitude is used to select interpolation weights. */
export function centroidBracket(points:readonly InterpolationPoint[]){
 const p=[...points].sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.id-b.id).slice(0,16);
 let best:{ids:number[];weights:number[];support:number}|null=null;
 for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++)for(let k=j+1;k<p.length;k++){
  const a=p[i],b=p[j],c=p[k],ux=b.x-a.x,uy=b.y-a.y,vx=c.x-a.x,vy=c.y-a.y,det=ux*vy-uy*vx;
  if(Math.abs(det)<=1e-12*Math.hypot(ux,uy)*Math.hypot(vx,vy))continue;
  const t=(-a.x*vy+a.y*vx)/det,s=(-ux*a.y+uy*a.x)/det,w=1-t-s;
  if(Math.min(w,t,s)<-1e-8)continue;
  const support=Math.max(Math.hypot(a.x,a.y),Math.hypot(b.x,b.y),Math.hypot(c.x,c.y));
  if(!best||support<best.support)best={ids:[a.id,b.id,c.id],weights:[w,t,s],support};
 }
 return best;
}
function wrap(a:number){return Math.atan2(Math.sin(a),Math.cos(a));}
function project(s:number[],a:Vec3,b:Vec3){return a[0]*(s[0]*b[0]+s[3]*b[1]+s[5]*b[2])+a[1]*(s[3]*b[0]+s[1]*b[1]+s[4]*b[2])+a[2]*(s[5]*b[0]+s[4]*b[1]+s[2]*b[2]);}
export function elementBranchRecovery(mesh:VolumeMeshPayload,result:FeaResultPayload,center:Vec3,X:Vec3,Y:Vec3,Z:Vec3,Rm:number,rt:number,t:number,tw:number,moment:number,
 station:(phi:number,side:Side)=>{theta:number;axial:number;angle:number;a:Vec3;b:Vec3}):BranchElementRecovery|undefined{
 const raw=result.shellElementSurfaceTensors,tri=mesh.boundaryTriIndices,xyz=mesh.nodeCoordsF64;
 if(!raw||!mesh.shellMeta?.isShellMesh||raw.top.length!==tri.length*2||raw.bottom.length!==raw.top.length)return undefined;
 const chart:Record<Side,ChartPoint[]>={run:[],branch:[]};
 const coords=(i:number)=>{const d=subVec3([xyz[3*i],xyz[3*i+1],xyz[3*i+2]],center);return [dotVec3(d,X),dotVec3(d,Y),dotVec3(d,Z)];};
 for(let i=0;i<tri.length;i+=3){const q=Array.from(tri.slice(i,i+3)).map(coords),c=[0,1,2].map(k=>q.reduce((s,p)=>s+p[k]/3,0));
  if(q.every(p=>Math.abs(Math.hypot(p[1],p[2])-Rm)<1e-6))chart.run.push({id:i/3,x:c[0],angle:Math.atan2(c[2],c[1])});
  if(q.every(p=>Math.abs(Math.hypot(p[0],p[2])-rt)<1e-6))chart.branch.push({id:i/3,x:c[1],angle:Math.atan2(c[0],c[2])});
 }
 const stationCounts={run:0,branch:0};let maxSupportDistanceM=0,peak=0;
 for(let j=0;j<32;j++){const phi=2*Math.PI*(j+.5)/32;
  for(const side of ["run","branch"] as const){const {axial,angle,a,b}=station(phi,side),R=side==="run"?Rm:rt;
   const near=chart[side].map(c=>({id:c.id,x:c.x-axial,y:R*wrap(c.angle-angle)})).filter(p=>Math.hypot(p.x,p.y)<=4*Math.max(t,tw));
   const match=centroidBracket(near);if(!match||match.support>4*Math.max(t,tw))continue;
   for(const sf of ["TOP","BOTTOM"] as const){const data=sf==="TOP"?raw.top:raw.bottom;
    const s=Array.from({length:6},(_,k)=>match.ids.reduce((sum,id,n)=>sum+data[id*6+k]*match.weights[n],0));
    const sx=project(s,a,a),sy=project(s,b,b),tau=project(s,a,b),m=(sx+sy)/2,r=Math.hypot((sx-sy)/2,tau);
    if(!Number.isFinite(m+r))continue;peak=Math.max(peak,Math.abs(m+r),Math.abs(m-r),2*r);stationCounts[side]++;maxSupportDistanceM=Math.max(maxSupportDistanceM,match.support);
   }
  }
 }
 const complete=stationCounts.run===64&&stationCounts.branch===64,nominal=Math.abs(moment)/(Math.PI*rt*rt*tw),C=complete&&nominal>0&&Number.isFinite(nominal)?peak/nominal:null;
 return {candidateC:C,candidateSif:C===null?null:Math.max(1,C/2),stationCounts,maxSupportDistanceM,qualified:false,reason:"Element centroid tensor interpolation within a local enclosing same-cylinder triangle; no extrapolation. Independent source and three-mesh convergence required; not code SIF."};
}
