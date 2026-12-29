import {adviseMissingWrcStations} from "./wrcPhysicalStationAdvice";
import {attachmentGeometryKey,meshZoneGeometryKey,zoneDistance,type FeaStudySpec,type FeaResultPayload,type Generic3dDocument,type MeshRefinementZone,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {adviseBoundaryMotion} from "./boundaryMotionAdvice";
export type MeshAdvice={kind:"ring"|"ring-size"|"saddle"|"zone"|"inspect";title:string;reason:string;zone?:MeshRefinementZone;localSizeM?:number};
export type MatchedHotspotReference={location:string;mpa:number};
export function signedSourceError(value:number,reference:number):number|null{return Number.isFinite(value)&&Number.isFinite(reference)&&Math.abs(reference)>1e-12?100*(value/reference-1):null;}
export function proposeMeshRefinement(doc:Generic3dDocument,study:FeaStudySpec,targetId:string|undefined,mesh?:VolumeMeshPayload|null,result?:FeaResultPayload|null,errorText?:string|null,reference?:MatchedHotspotReference):MeshAdvice[]{
 if(!targetId||!doc.nodes[targetId])return [];
 if(study.targetNodeIds.length>1)return [{kind:"inspect",title:"Select a single analysis target",reason:"A proposed local zone must be bound to one CAD target."}];
 if(errorText&&/MEMORY_LIMIT|MEMORY_BUDGET|OutOfMemory/i.test(errorText))return [{kind:"inspect",title:"Memory refusal — do not refine globally",reason:"Coarsen far field or use a bounded local study; no stress result is available from this refusal."}];
 if(study.meshSettings.useWrcPolarBenchmark||result?.solverUsed==="rust_shell_cst_dkt")return [{kind:"inspect",title:"Polar mesh uses its own convergence study",reason:"Local 3D zones are not a valid control for the polar patch."}];
 const n=doc.nodes[targetId],s=study.meshSettings,m=n.metadata??{},shell=s.formulation==="shell_5dof",q=mesh?.qualityStats;
 const bad=!!q&&(q.invertedElementCount>0||q.minScaledJacobian<.1||q.maxAspectRatio>25||!!q.tet10JacobianAudit&&(q.tet10JacobianAudit.invalid>0||q.tet10JacobianAudit.unresolved>0));
 const quality=q?("Measured minimum shape "+q.minScaledJacobian.toFixed(3)+", max aspect "+q.maxAspectRatio.toFixed(1)+". "):"No current mesh yet. ";
 const out:MeshAdvice[]=[];
 if(q&&(q.invertedElementCount>0||q.tet10JacobianAudit&&(q.tet10JacobianAudit.invalid>0||q.tet10JacobianAudit.unresolved>0)))return [{kind:"inspect",title:"Invalid elements — repair before refinement",reason:quality+"Refining an invalid mesh is not an accuracy remedy."}];
 const wholeBoundary=mesh&&adviseBoundaryMotion(doc,study,targetId,mesh,result);
 if(wholeBoundary)return [wholeBoundary];
 const cap=q?.branchCapGeometryAudit;
 if(cap?.status==="geometry_drift"&&s.formulation==="tet10"&&study.branchFlex?.connection==="branch"){
  if(study.branchFlex.geometryKey!==attachmentGeometryKey(n)||study.branchFlex.actionKey!==undefined&&study.branchFlex.actionKey!==JSON.stringify([study.constraints,study.loads])||result?.studyId!==study.id||result.branchFlexResult?.key!==JSON.stringify(study.branchFlex))return [{kind:"inspect",title:"Source cap geometry changed",reason:"Reapply the signed branch fixture and solve current geometry before proposing a cap zone."}];
  const h=Math.sqrt(8*cap.outerRadiusM*.02*cap.wallM),max=s.maxElementSizeM??Infinity,id="branch-cap-"+targetId,key=meshZoneGeometryKey(doc,targetId);
  if(s.refinementZones?.some(z=>z.id===id&&z.enabled&&z.geometryKey===key))return [{kind:"inspect",title:"Existing cap zone needs review",reason:"Check new actual annular area, boundary drift and p90 edge before any further local refinement. Do not stack smaller zones automatically."}];
  if(!Number.isFinite(h)||h<=0||h<(s.minElementSizeM??0)||h>=max||(q?.elementCount??Infinity)>40000||result.dofCount>180000||(s.refinementZones??[]).length>=32)return [{kind:"inspect",title:"Cap geometry drift - bounded refinement limit",reason:"Review local cap geometry, current minimum size and solver memory before applying another zone."}];
  const half=cap.axis.map(v=>cap.outerRadiusM*Math.sqrt(Math.max(0,1-v*v))+2*h*Math.abs(v)+h) as Vec3;
  const zone:MeshRefinementZone={id,name:"Source end annulus fidelity",enabled:true,shape:"box",centerM:cap.centerM,radiusM:cap.outerRadiusM+h,halfSizeM:half,targetSizeM:h,transitionM:Math.max(3*h,Math.min(max/4,cap.outerRadiusM)),targetNodeId:targetId,geometryKey:key};
  return [{kind:"zone",title:"Refine the physical cap annulus",reason:`Measured cap area error ${cap.areaErrorPct?.toFixed(2)}%. Local circumferential chord estimate uses 2% wall sagitta; far field unchanged. Review shape, cap fidelity and memory after one trial, not a guaranteed tolerance.`,zone}];
 }
 const wrap=shell&&study.analysisType==="linear_static"&&m.pvAttachmentKind==="trunnion"&&m.pvTrunnionConstruction==="HOLLOW"&&Number(m.pvPadUnrolledWidthM)>0&&!!study.trunnionHotspot;
 if(wrap&&(study.trunnionHotspot?.geometryKey!==attachmentGeometryKey(n)||study.trunnionHotspot?.actionKey!==JSON.stringify([study.constraints,study.loads])))return [{kind:"inspect",title:"Source geometry or load changed",reason:"Reapply the signed hotspot source load before proposing source-aligned rings."}];
 const r=result?.trunnionHotspotResult;
 const row=r&&r.key===JSON.stringify(study.trunnionHotspot)?r.rows.find(a=>a.location===reference?.location):undefined;
 const err=row?.hotSpotMpa!=null&&reference?signedSourceError(row.hotSpotMpa,reference.mpa):null;
 const mismatch=err!==null?"Matched user reference error "+err.toFixed(2)+"%. ":"";
 const recovery=row?.rawHotSpotMpa!=null?"Unsmoothed station estimate "+row.rawHotSpotMpa.toFixed(5)+" MPa. ":"";
 if(wrap){
  out.push({kind:s.alignTrunnionStressRings?"inspect":"ring",title:s.alignTrunnionStressRings?"Aligned station rings already enabled":"Align weld-toe and sampling rings",reason:mismatch+recovery+quality+"Use exact toe, 0.4t, 1.0t and pad-edge rings with balanced intervals; keep the current radial size and bound angular density. Compare signed stresses at matched stations; no automatic accuracy claim."});
  if(bad)out.push({kind:"inspect",title:"Poor shape — regrade rather than shrink",reason:"Raising mesh density can worsen aspect ratio. Inspect actual shape after the aligned-ring trial before reducing size."});
  if(s.alignTrunnionStressRings&&q&&!bad&&err!==null&&Math.abs(err)>5){
   const rawError=row?.rawHotSpotMpa!=null&&reference?signedSourceError(row.rawHotSpotMpa,reference.mpa):null,h=s.localJunctionElementSizeM;
   if(rawError!==null&&Math.abs(rawError)<=5)out.push({kind:"inspect",title:"Recovery discrepancy — inspect raw station first",reason:"Unsmoothed centroid estimate agrees within 5% but the nodal read does not. Do not tune mesh solely to a smoothed value."});
   else if(h&&h>0&&q.elementCount<50000&&(result?.dofCount??Infinity)<120000&&h*5/6>=(s.minElementSizeM??0))out.push({kind:"ring-size",title:"Propose one smaller local ring interval",localSizeM:h*5/6,reason:"Current shape passes the screening floor and the matched source discrepancy exceeds 5%. Keep far-field size unchanged; verify actual DOF, quality and three-level convergence before further refinement."});
   else out.push({kind:"inspect",title:"Bounded refinement limit reached",reason:"Do not automatically shrink the mesh below the configured minimum or conservative browser-size screening cap."});
  }
  return out;
 }
 if(bad)return [{kind:"inspect",title:"Poor element shape — repair or regrade first",reason:quality+"A smaller global mesh may create more slivers. Inspect poor regions and correct geometry/transition before shrinking."}];
 const stationAdvice=adviseMissingWrcStations(doc,study,targetId,mesh,result);if(stationAdvice)return [stationAdvice];
 if(study.branchFlex?.connection==="branch"&&(shell||s.formulation==="tet10")&&!s.useSaddleRingRefinement)return [{kind:"saddle",title:"Refine the exact branch saddle ring",reason:"Resolve t/2 and T/2 stress stations without broadly shrinking the far-field mesh. Confirm station coverage and three-level convergence."}];
 if(!mesh||!result||result.studyId!==study.id||!result.nodalStressErrorPaF32)return [{kind:"inspect",title:"Solve to locate stress discontinuities",reason:"After a current solve, the advisor can locate a local stress-recovery zone; no inferred reference error before solving."}];
 const values=result.nodalStressErrorPaF32,xyz=mesh.nodeCoordsF64,scale=Math.max(result.maxVonMisesPa,result.equilibriumAudit?.maxStressDiscontinuityPa??0);
 if(!Number.isFinite(scale)||scale<=0||values.length*3!==xyz.length)return [];
 let id=-1,max=0;for(let i=0;i<values.length;i++)if(Number.isFinite(values[i])&&values[i]>max){max=values[i];id=i;}
 if(id<0||max<.1*scale)return [{kind:"inspect",title:"No dominant recovery discontinuity detected",reason:"This is a screening indicator, not mesh convergence or a code pass."}];
 const center=Array.from(xyz.slice(3*id,3*id+3)) as Vec3;
 if(!center.every(Number.isFinite))return [];
 const conn=mesh.shellMeta?.isShellMesh?mesh.boundaryTriIndices:mesh.elementConn,stride=mesh.shellMeta?.isShellMesh?3:mesh.elementType==="tet10"?10:4,corners=mesh.shellMeta?.isShellMesh?3:4;
 let h=Infinity;for(let i=0;i<conn.length;i+=stride){const ids=Array.from(conn.slice(i,i+stride));if(!ids.includes(id))continue;let edge=0;for(let j=0;j<corners;j++)for(let k=j+1;k<corners;k++){const a=ids[j]*3,b=ids[k]*3;edge=Math.max(edge,Math.hypot(xyz[a]-xyz[b],xyz[a+1]-xyz[b+1],xyz[a+2]-xyz[b+2]));}if(edge>0)h=Math.min(h,edge);}
 if(!Number.isFinite(h)||h<=0)return [];
 const geometryKey=meshZoneGeometryKey(doc,targetId),targetSizeM=.75*h;
 const overlap=(s.refinementZones??[]).find(z=>z.enabled&&z.geometryKey===geometryKey&&z.targetNodeId===targetId&&zoneDistance(z,center)===0);
 if(overlap){const audit=mesh.meshZoneAudit?.find(z=>z.zoneId===overlap.id);return [{kind:"inspect",title:audit&&audit.status!=="resolved"?"Existing local zone is not resolved":"Existing local zone covers the indicator",reason:"Edit the existing zone or investigate its actual P90 and geometry before adding another overlapping refinement. Do not stack smaller zones automatically."}];}
 const zone:MeshRefinementZone={id:"advisor-"+targetId+"-"+id,name:"Stress recovery investigation",enabled:true,shape:"sphere",centerM:center,radiusM:2*h,halfSizeM:[2*h,2*h,2*h],targetSizeM,transitionM:2*h,targetNodeId:targetId,geometryKey};
 return [{kind:"zone",title:"Investigate local stress discontinuity",reason:"Actual nodal recovery discrepancy "+(max/1e6).toFixed(3)+" MPa. Proposed size 75% of the smallest incident characteristic edge; check restraints, singularities and material interfaces before applying. Not a guaranteed error estimate.",zone}];
}
