import {meshZoneGeometryKey,attachmentGeometryKey,zoneDistance,type Generic3dDocument,type FeaStudySpec,type FeaResultPayload,type VolumeMeshPayload,type MeshRefinementZone,type Vec3} from "@g3d/core-contracts";
type BoundaryMotionAdvice={kind:"inspect"|"zone";title:string;reason:string;zone?:MeshRefinementZone};
/** This advisor consumes observed post-healing geometry drift. No fitted
 * stiffness factors and no automatic change of mesh defaults. */
export function adviseBoundaryMotion(doc:Generic3dDocument,study:FeaStudySpec,targetId:string,mesh:VolumeMeshPayload,result?:FeaResultPayload|null):BoundaryMotionAdvice|undefined{
 const n=doc.nodes[targetId],s=study.meshSettings,a=mesh.qualityStats.boundaryGeometryMotionAudit;
 if(!a||a.status!=="geometry_drift"||s.formulation!=="tet10"||study.branchFlex?.connection!=="branch")return;
 if(!n||study.branchFlex.geometryKey!==attachmentGeometryKey(n)||study.branchFlex.actionKey!==undefined&&study.branchFlex.actionKey!==JSON.stringify([study.constraints,study.loads])||result?.studyId!==study.id||result.branchFlexResult?.key!==JSON.stringify(study.branchFlex))return {kind:"inspect",title:"Boundary geometry witness is stale",reason:"Reapply the current source-bound load/geometry and solve before applying a local zone."};
 const f=a.faces[0],p=f?.worstPointBeforeM,w=a.referenceWallM,R=a.referenceMinRadiusM,h0=f?.incidentEdgeM;
 if(!p||!w||!h0||!R)return {kind:"inspect",title:"Boundary moved; local geometry not verified",reason:"A physical location, incident edge and reference wall are required."};
 const h=Math.min(.75*h0,Math.sqrt(8*R*.02*w)),key=meshZoneGeometryKey(doc,targetId),max=s.maxElementSizeM??Infinity;
 const affected=a.faces.filter(v=>v.maxMoveM>.05*w).length;
 const intro=`Whole external boundary moved ${(100*f.maxMoveM/w).toFixed(1)}% of minimum wall on mesh surface ${f.surfaceTag}; ${affected}/${a.faces.length} surfaces exceed 5%. `;
 if((s.refinementZones??[]).some(z=>z.enabled&&z.geometryKey===key&&z.targetNodeId===targetId&&zoneDistance(z,p)===0))return {kind:"inspect",title:"Existing boundary zone needs geometry review",reason:intro+"Do not stack repeated zones. Compare actual motion, shape and independent signed flexibility before proposing another region."};
 if(!Number.isFinite(h)||h<=0||h<(s.minElementSizeM??0)||h>=max||mesh.qualityStats.elementCount>40000||result.dofCount>180000||(s.refinementZones??[]).length>=32)return {kind:"inspect",title:"Boundary geometry drift - bounded refinement limit",reason:intro+"Review local sizing, far-field grading and browser memory; do not shrink the whole mesh or accept geometric drift."};
 const radius=3*h,transition=2*h,half=[radius,radius,radius] as Vec3; // One bounded micro-region, not every deformed surface.
 const zone:MeshRefinementZone={id:"boundary-motion-"+targetId+"-"+f.surfaceTag,name:"Exterior geometry drift investigation",enabled:true,shape:"sphere",centerM:p,radiusM:radius,halfSizeM:half,targetSizeM:h,transitionM:transition,targetNodeId:targetId,geometryKey:key};
 return {kind:"zone",title:"Refine the measured exterior geometry drift",reason:intro+"Bounded local chord size uses 2% wall sagitta and 75% of the actual incident edge; 3h radius and 2h transition bound local growth; unchanged far field. Re-run and compare signed results, Jacobian and all boundary faces. This is not a guaranteed fix.",zone};
}
