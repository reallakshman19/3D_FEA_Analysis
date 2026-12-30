import {sampleUnpaddedShoeSolidStress} from "./unpaddedShoeSolidStress";
import {sampleUnpaddedShoeStress} from "./unpaddedShoeStress";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
import {dotVec3,subVec3,shoePhysicalGussetStation,type ShoeStudyResult,type Vec3,type ShoeMeshProfile,type FeaResultPayload,type VolumeMeshPayload,type ShoeStudySettings} from "@g3d/core-contracts";
function normalStress(s:number[],a:Vec3){return a[0]*(s[0]*a[0]+s[3]*a[1]+s[5]*a[2])+a[1]*(s[3]*a[0]+s[1]*a[1]+s[4]*a[2])+a[2]*(s[5]*a[0]+s[4]*a[1]+s[2]*a[2]);}
/** Source IIW 0.4t/1.0t stations, signed directional stress. Candidate only:
 * the shell's recovered nodal layer interpolation is not a weld-resolved solid hot spot. */
export function sampleShoeStress(p:ShoeMeshProfile,s:ShoeStudySettings,mesh:VolumeMeshPayload,result:FeaResultPayload,material?:{youngsModulusPa:number;poissonsRatio:number}):NonNullable<ShoeStudyResult["hotSpots"]>{
 if(p.dimensions.arrangement){
  if(!mesh.shellMeta?.isShellMesh)return sampleUnpaddedShoeSolidStress(p,s,mesh,result,material&&{elasticModulusPa:material.youngsModulusPa,poissonsRatio:material.poissonsRatio});
  return sampleUnpaddedShoeStress(p,s,mesh,result);
 }
 const d=p.dimensions,t=p.hostThicknessM,R=p.innerRadiusM+t/2,Ro=R+t/2,xc=p.lengthM/2,T=t+d.padThicknessM;
 const mixed=!["toward","along","across"].includes(s.direction);
 let specs:Array<{id:string;x:number;arc:number;dx:number;ds:number;wall:number}>=[{id:"gussetEnd",x:d.gussetSpacingM/2,arc:-(R*Math.asin(d.gussetSpanM/(2*R))+d.weldLegM),dx:0,ds:-1,wall:T},{id:"webSide",x:0,arc:-(d.webThicknessM/2+d.weldLegM),dx:0,ds:-1,wall:T},{id:"padEnd",x:d.padLengthM/2+d.weldLegM,arc:0,dx:1,ds:0,wall:t},{id:"padSide",x:0,arc:-(d.padArcWidthM*R/(2*Ro)+d.weldLegM),dx:0,ds:-1,wall:t}];
 // One force stresses both sides alike apart from the sign. Combined loads and moments do not, so every side is read.
 if(mixed)specs=specs.flatMap(a=>[[1,1],[-1,1],[1,-1],[-1,-1]].filter(([q,r])=>(q===1||a.x!==0)&&(r===1||a.arc!==0)).map(([q,r])=>({id:a.id+(a.x?q<0?" start end":" far end":"")+(a.arc?r<0?" +z":" -z":""),x:q*a.x,arc:r*a.arc,dx:q*a.dx,ds:r*a.ds,wall:a.wall})));
 const requested=mixed?specs.flatMap(a=>[[a.id,"top"],[a.id,"bottom"]]):s.direction==="toward"?[["gussetEnd","top"],["webSide","bottom"],["padEnd","top"]]:s.direction==="along"?[["padEnd","top"]]:[["gussetEnd","top"],["gussetEnd","bottom"],["webSide","top"],["padSide","top"]];
 const out:NonNullable<ShoeStudyResult["hotSpots"]>=[];const xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices,point=(i:number)=>Array.from(xyz.slice(i*3,i*3+3)) as Vec3;
 for(const [id,face] of requested){
  const a=specs.find(v=>v.id===id)!;const layer=result.shellStressLayers?.[face as "top"|"bottom"].tensor;
  const samples:NonNullable<ShoeStudyResult["hotSpots"]>[number]["samples"]=[];
  for(const f of [.4,1]){
   if(!mesh.shellMeta?.isShellMesh){
    // Only W:gussetEnd:out has a matching independent physical-solid source.
    // Other solid station definitions remain held pending source qualification.
    const q=s.direction==="toward"&&id==="gussetEnd"&&face==="top"?shoePhysicalGussetStation(p,f):null,tensor=result.nodalStressTensorPaF32;
    if(!q||!tensor||mesh.elementType!=="tet10"){samples.push(null);continue;}
    let best:NonNullable<typeof samples[number]>|null=null;
    for(let j=0;j<tri.length;j+=3){
     const cornerIds=Array.from(tri.slice(j,j+3)),corners=cornerIds.map(point);
     if(corners.some(v=>{const z=subVec3(v,p.origin),xx=dotVec3(z,p.axis);return Math.abs(Math.hypot(...z.map((u,k)=>u-xx*p.axis[k]))-q.radius)>Math.max(2e-6,t*.025)}))continue;
     const ids=tet10BoundaryFaceIds(mesh,j/3,cornerIds);if(!ids)continue;
     const match=projectSurfaceTriangle(ids.map(point),q.point);if(!match||match.gap>t*.5||best&&match.gap>=best.surfaceGapM!)continue;
     const stress=Array.from({length:6},(_,k)=>ids.reduce((sum,i,n)=>sum+match.wt[n]*tensor[6*i+k],0));
     const stressMpa=normalStress(stress,q.direction)/1e6;
     if(Number.isFinite(stressMpa))best={distanceM:q.distanceM,pointM:q.point,surfaceGapM:match.gap,stressMpa};
    }
    samples.push(best);continue;
   }
   if(!layer){samples.push(null);continue}
   const x=xc+a.x+a.dx*f*a.wall,th=(a.arc+a.ds*f*a.wall)/R,pos=p.origin.map((o,k)=>o+x*p.axis[k]+R*(Math.cos(th)*p.up[k]+Math.sin(th)*p.transverse[k])) as Vec3;
   const dir=a.dx?p.axis:p.up.map((v,k)=>-Math.sin(th)*v+Math.cos(th)*p.transverse[k]) as Vec3;
   let best:NonNullable<typeof samples[number]>|null=null;
   for(let j=0;j<tri.length;j+=3){
    if(Math.abs((mesh.shellMeta.elementThicknessesM?.[j/3]??t)-a.wall)>1e-7)continue;
    const ids=Array.from(tri.slice(j,j+3)),q=ids.map(point);
    if(q.some(v=>{const z=subVec3(v,p.origin),xx=dotVec3(z,p.axis);return Math.abs(Math.hypot(...z.map((u,k)=>u-xx*p.axis[k]))-R)>1e-6;}))continue;
    const u=subVec3(q[1],q[0]),v=subVec3(q[2],q[0]),w=subVec3(pos,q[0]),uu=dotVec3(u,u),uv=dotVec3(u,v),vv=dotVec3(v,v),det=uu*vv-uv*uv;if(det<1e-24)continue;
    const w1=(dotVec3(w,u)*vv-dotVec3(w,v)*uv)/det,w2=(dotVec3(w,v)*uu-dotVec3(w,u)*uv)/det,w0=1-w1-w2;
    if(Math.min(w0,w1,w2)<-.02)continue;
    const est=q[0].map((z,k)=>z+w1*u[k]+w2*v[k]) as Vec3,dist=Math.hypot(...subVec3(est,pos));
    if(dist>a.wall/2||best&&dist>=best.surfaceGapM!)continue;
    const stress=Array.from({length:6},(_,k)=>w0*layer[6*ids[0]+k]+w1*layer[6*ids[1]+k]+w2*layer[6*ids[2]+k]);best={distanceM:f*a.wall,surfaceGapM:dist,pointM:pos,stressMpa:normalStress(stress,dir)/1e6};
   }
   samples.push(best);
  }
  out.push({id,face,samples,hotSpotMpa:samples[0]&&samples[1]?1.67*samples[0].stressMpa-.67*samples[1].stressMpa:null});
 }
 return out;
}
