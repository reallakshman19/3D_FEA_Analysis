import {attachmentGeometryKey,meshZoneGeometryKey,zoneDistance,type Generic3dDocument,type FeaStudySpec,type FeaResultPayload,type VolumeMeshPayload,type Vec3,type MeshRefinementZone} from "@g3d/core-contracts";
type WrcStationAdvice={kind:"inspect"|"zone";title:string;reason:string;zone?:MeshRefinementZone};
/** Bounded local resolution of missing source-defined station geometry. Not a stress-error estimator. */
export function adviseMissingWrcStations(doc:Generic3dDocument,study:FeaStudySpec,id:string,mesh:VolumeMeshPayload|undefined|null,result:FeaResultPayload|undefined|null):WrcStationAdvice|null{
 const r=result?.wrcPhysicalStations,n=doc.nodes[id],s=study.meshSettings,q=mesh?.qualityStats;if(!r||!n||!q||r.key!==JSON.stringify([attachmentGeometryKey(n),study.constraints,study.loads,study.meshSettings]))return null;
 const missing=r.rows.flatMap(row=>(row.targetPointsM??[]).flatMap((p,j)=>p&&!row.samples[j]?[p]:[]));
 if(!missing.length)return null;const t=Number(n.metadata?.pvWtM),h=.4*t,key=meshZoneGeometryKey(doc,id),zones=s.refinementZones??[],zoneId="wrc-station-"+id;
 if(zones.some(z=>z.enabled&&z.geometryKey===key&&(z.id===zoneId||missing.some(p=>zoneDistance(z,p)===0))))return {kind:"inspect",title:"Existing WRC station zone needs review",reason:"Inspect actual mesh-zone P90 and station coverage before further refinement; do not stack zones."};
 if(!(h>0&&Number.isFinite(h))||h<(s.minElementSizeM??0)||h>=(s.maxElementSizeM??Infinity)||q.elementCount>40000||(result?.dofCount??Infinity)>180000||zones.length>=32)return {kind:"inspect",title:"Unrecovered WRC physical stations — bounded refinement limit",reason:"Review local wall resolution, mesh minimum and browser memory. Do not infer stress at missing stations."};
 const lo=[0,1,2].map(i=>Math.min(...missing.map(p=>p[i]))-1.5*t),hi=[0,1,2].map(i=>Math.max(...missing.map(p=>p[i]))+1.5*t);
 const center=lo.map((v,i)=>(v+hi[i])/2) as Vec3,half=lo.map((v,i)=>(hi[i]-v)/2) as Vec3;
 return {kind:"zone",title:"Refine the missing physical WRC read stations",reason:missing.length+" physical station samples were not recovered. Local 0.4t target resolves the nearest read distance; far field unchanged. Check quality, actual P90 and recovered coverage; not a guaranteed stress tolerance.",zone:{id:zoneId,name:"WRC physical station coverage",shape:"box",enabled:true,centerM:center,radiusM:Math.hypot(...half),halfSizeM:half,targetSizeM:h,transitionM:3*h,targetNodeId:id,geometryKey:key}};
}
