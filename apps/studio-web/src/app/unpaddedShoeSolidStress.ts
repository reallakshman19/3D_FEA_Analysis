import {dotVec3,subVec3,type FeaResultPayload,type ShoeMeshProfile,type ShoeStudyResult,type ShoeStudySettings,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {isPadStation,shoeStationFrame,shoeStations,stationPoint,stationWall} from "./shoeStations";
import {shoeStressFit} from "./shoeStressFit";
import type {StationMaterial} from "./elementLocalStationStress";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
type Row=NonNullable<ShoeStudyResult["hotSpots"]>[number];
type Facet={ids:number[];xyz:Vec3[];x0:number;x1:number;s0:number;s1:number};
const project=(a:number[],v:Vec3)=>(a[0]*v[0]**2+a[1]*v[1]**2+a[2]*v[2]**2+2*(a[3]*v[0]*v[1]+a[4]*v[1]*v[2]+a[5]*v[0]*v[2]))/1e6;
/** Signed recovered solid tensor on an actual physical inner/outer carrier skin.
 * Source stations are projected at equal x/mid-surface angle; with a pad, plate toes
 * are read on the pad's outer skin and pad-edge toes on the pipe's. Not a welded
 * physical hot-spot certification. With a material the stress is a smooth fit through the
 * elements around the point, otherwise the averaged corner values. No beam subtraction or local section claim. */
export function sampleUnpaddedShoeSolidStress(p:ShoeMeshProfile,s:ShoeStudySettings,mesh:VolumeMeshPayload,result:FeaResultPayload,material?:StationMaterial):Row[]{
 if(!p.dimensions.arrangement||mesh.elementType!=="tet10"||mesh.shellMeta?.isShellMesh)return [];
 const t=p.hostThicknessM,R=p.innerRadiusM+t/2,tensor=result.nodalStressTensorPaF32;
 const pos=(i:number)=>Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3;
 const local=(q:Vec3)=>{const d=subVec3(q,p.origin),y=dotVec3(d,p.up),z=dotVec3(d,p.transverse);return {x:dotVec3(d,p.axis),s:R*Math.atan2(z,y),r:Math.hypot(y,z)};};
 const frame=shoeStationFrame(p,true),tol=Math.max(2e-6,t*.025),outer=p.innerRadiusM+t,padSkin=frame.pad?frame.plateR:null;
 const facets:Record<"pipe"|"pad"|"bore",Facet[]>={pipe:[],pad:[],bore:[]},xs=new Set<number>(),ss=new Set<number>();
 for(let j=0;j<mesh.boundaryTriIndices.length;j+=3){
  const corners=Array.from(mesh.boundaryTriIndices.slice(j,j+3)),c=corners.map(i=>local(pos(i)));
  const at=(r:number)=>c.every(q=>Math.abs(q.r-r)<=tol),skin=at(outer)?"pipe":at(p.innerRadiusM)?"bore":padSkin!==null&&at(padSkin)?"pad":null;
  if(!skin)continue;
  const arc=c.map(q=>q.s);if(Math.max(...arc)-Math.min(...arc)>Math.PI*R)continue; // shoe is on positive up; seam is not sampled.
  const ids=tet10BoundaryFaceIds(mesh,j/3,corners);if(!ids)continue;
  const xyz=ids.map(pos),all=xyz.map(local),x=all.map(q=>q.x),a=all.map(q=>q.s);
  facets[skin].push({ids,xyz,x0:Math.min(...x),x1:Math.max(...x),s0:Math.min(...a),s1:Math.max(...a)});
  if(skin!=="bore")for(const q of c){xs.add(q.x);ss.add(q.s);}
 }
 const fit=material?shoeStressFit(p,mesh,result,material):null;
 const stations=shoeStations(p,[...xs].sort((a,b)=>a-b),[...ss].sort((a,b)=>a-b),s.stationPlan,true);
 return stations.flatMap(st=>(["top","bottom"] as const).map(face=>{
  const {wall}=stationWall(p,frame,st),onPad=padSkin!==null&&!isPadStation(p,st),skin=face==="bottom"?"bore":onPad?"pad":"pipe",rad=face==="bottom"?p.innerRadiusM:onPad?padSkin:outer;
  const samples=[.4,1].map(f=>{
   if(!tensor)return null;
   const [x,th]=stationPoint(p,frame,st,f),arc=th*R;
   const target=p.origin.map((o,k)=>o+x*p.axis[k]+rad*(Math.cos(th)*p.up[k]+Math.sin(th)*p.transverse[k])) as Vec3;
   const dir=st.component==="axial"?p.axis:p.up.map((v,k)=>-Math.sin(th)*v+Math.cos(th)*p.transverse[k]) as Vec3;
   let best:NonNullable<Row["samples"][number]>|null=null;
   for(const q of facets[skin]){
    const e=t*.2;if(x<q.x0-e||x>q.x1+e||arc<q.s0-e||arc>q.s1+e)continue;
    const match=projectSurfaceTriangle(q.xyz,target);if(!match||match.gap>e||best&&match.gap>=best.surfaceGapM!)continue;
    const a=Array.from({length:6},(_,k)=>q.ids.reduce((v,i,n)=>v+match.wt[n]*tensor[6*i+k],0)),stressMpa=project(a,dir);
    if(Number.isFinite(stressMpa))best={distanceM:f*wall,pointM:target,surfaceGapM:match.gap,stressMpa};
   }
   if(best&&fit){const v=fit({x,angle:th,radius:rad,component:st.component,wall,skin:onPad?padSkin:outer});if(v!==null)best={...best,stressMpa:v};}
   return best;
  });
  return {id:st.id,station:st,face,samples,hotSpotMpa:samples[0]&&samples[1]?1.67*samples[0].stressMpa-.67*samples[1].stressMpa:null,localHotSpotMpa:null,sectionLocalMpa:null};
 }));
}
