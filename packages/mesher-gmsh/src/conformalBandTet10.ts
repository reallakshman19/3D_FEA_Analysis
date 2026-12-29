import {crossVec3,dotVec3,subVec3,type BearingStudy,type FeaMeshSettings,type VolumeMeshPayload,type Vec3,type PhysicalGroupSet} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
import {auditTetrahedralQuality,extractBoundarySkin} from "./meshQuality";
import {auditBoundaryMotion} from "./boundaryMotionAudit";
const EDGES=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]] as const;
const TETS=[[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]];
function key(a:number,b:number){return a<b?a+":"+b:b+":"+a;}
/** Opt-in curved Tet10 mesh for a verified authored annular CAD spool.
 * Full bands and finite pressure/foundation footprints are aligned to exact edges. */
export function conformalBandTet10(gmsh:GmshApi,volume:number,p:BearingStudy,s:FeaMeshSettings):VolumeMeshPayload{
 const {origin,axis,innerM:ri,outerM:ro,lengthM:L}=p,c=L/2;
 validateFootprint(p,s);
 const expected=Math.PI*(ro*ro-ri*ri)*L,vol=gmsh.model.occ.getMass(3,volume).mass,center=gmsh.model.occ.getCenterOfMass(3,volume),box=gmsh.model.getBoundingBox(3,volume);
 const mid=origin.map((o,k)=>o+c*axis[k]),extent=axis.map(a=>Math.abs(a)*c+ro*Math.sqrt(Math.max(0,1-a*a))),tol=Math.max(1e-6,1e-4*L);
 if(!Number.isFinite(vol)||Math.abs(vol/expected-1)>1e-5||[center.x,center.y,center.z].some((v,k)=>Math.abs(v-mid[k])>tol)||[box.xmin,box.ymin,box.zmin].some((v,k)=>Math.abs(v-mid[k]+extent[k])>tol)||[box.xmax,box.ymax,box.zmax].some((v,k)=>Math.abs(v-mid[k]-extent[k])>tol))throw Error("Conformal band CAD mass or envelope mismatch.");
 return buildConformalBearingTet10(p,s);
}

function validateFootprint(p:BearingStudy,s:FeaMeshSettings){
 const {innerM:ri,outerM:ro,lengthM:L,footprintLengthM,footprintWidthM}=p,R=(ri+ro)/2;
 if(p.mode==="pinch"||![ri,ro,L,footprintLengthM,footprintWidthM].every(Number.isFinite)||!(ri>0&&ro>ri&&footprintLengthM>0&&footprintLengthM<L)||p.mode!=="band"&&!(footprintWidthM>0&&footprintWidthM<Math.PI*R))throw Error("Conformal bearing requires a valid annular spool and finite footprint; ideal pinching remains shell-only.");
 if(s.refinementZones?.some(z=>z.enabled))throw Error("Conformal bearing uses explicit footprint sizing; deactivate independent mesh zones or choose unstructured Tet10.");
}

/** Geometry kernel for the exact annular definition; the application enters via
 * conformalBandTet10 above after checking the actual CAD mass and envelope. */
export function buildConformalBearingTet10(p:BearingStudy,s:FeaMeshSettings):VolumeMeshPayload{
 validateFootprint(p,s);
 const {origin,axis,normal,transverse,innerM:ri,outerM:ro,lengthM:L}=p,R=(ri+ro)/2,t=ro-ri,c=L/2,h=p.footprintLengthM/2;
 const needsOpposite=p.mode==="paired"||p.mode==="compression";
 const coarse=s.maxElementSizeM??Math.min(L/20,R*.12),fine=Math.min(coarse,s.localJunctionElementSizeM??t*.7),nr=s.bearingSolidRadialLayers??1;
 if(!(coarse>0&&fine>0&&[coarse,fine].every(Number.isFinite)&&Number.isInteger(nr)&&nr>=1&&nr<=3))throw Error("Band requires positive mesh sizes and 1–3 radial layers.");
 const xs:number[]=[],keys=[0,c-h,c,c+h,L];for(let j=0;j<keys.length-1;j++){const a=keys[j],b=keys[j+1],n=Math.ceil((b-a)/(j===1||j===2?fine:coarse));for(let i=0;i<n;i++)xs.push(a+(b-a)*i/n);}xs.push(L);
 const halfAngle=p.footprintWidthM/(2*R),angles:number[]=[];
 if(p.mode==="band"){const nt=4*Math.max(8,Math.ceil(2*Math.PI*R/coarse/4));for(let j=0;j<nt;j++)angles.push(2*Math.PI*j/nt);}
 else{
  const keys=[-Math.PI,-Math.PI+halfAngle,-halfAngle,0,halfAngle,Math.PI-halfAngle,Math.PI];
  for(let j=0;j<keys.length-1;j++){const a=keys[j],b=keys[j+1],mid=(a+b)/2,local=Math.abs(mid)<halfAngle||Math.abs(mid)>Math.PI-halfAngle,n=Math.max(1,Math.ceil((b-a)*R/(local?fine:coarse)));for(let k=0;k<n;k++)angles.push(a+(b-a)*k/n);}
 }
 const nt=angles.length,nTet=(xs.length-1)*nt*nr*6;
 if(nTet>40000)throw Error("Conformal band exceeds 40,000 Tet10 element preflight budget; choose coarser explicit global size or fewer radial layers.");
 const coords:number[]=[],param:Vec3[]=[],conn:number[]=[],mids=new Map<string,number>();
 const add=(q:Vec3)=>{const [x,a,r]=q;param.push(q);coords.push(...origin.map((o,k)=>o+x*axis[k]+r*(Math.cos(a)*normal[k]+Math.sin(a)*transverse[k])));return param.length-1;};
 const idx=(i:number,j:number,k:number)=>(i*nt+(j%nt))* (nr+1)+k;
 for(const x of xs)for(let j=0;j<nt;j++)for(let k=0;k<=nr;k++)add([x,angles[j],ri+t*k/nr]);
 const pos=(n:number)=>coords.slice(3*n,3*n+3) as Vec3;
 const midNode=(a:number,b:number)=>{const id=key(a,b),old=mids.get(id);if(old!==undefined)return old;const A=param[a],B=param[b],da=Math.atan2(Math.sin(B[1]-A[1]),Math.cos(B[1]-A[1]));const n=add([(A[0]+B[0])/2,A[1]+da/2,(A[2]+B[2])/2]);mids.set(id,n);return n;};
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<nt;j++)for(let k=0;k<nr;k++){
  const q=[idx(i,j,k),idx(i+1,j,k),idx(i+1,j+1,k),idx(i,j+1,k),idx(i,j,k+1),idx(i+1,j,k+1),idx(i+1,j+1,k+1),idx(i,j+1,k+1)];
  for(const local of TETS){const a=local.map(v=>q[v]);const u=subVec3(pos(a[1]),pos(a[0])),v=subVec3(pos(a[2]),pos(a[0])),w=subVec3(pos(a[3]),pos(a[0]));if(dotVec3(crossVec3(u,v),w)<0)[a[1],a[2]]=[a[2],a[1]];conn.push(...a,...EDGES.map(([i,j])=>midNode(a[i],a[j])));}
 }
 const xyz=Float64Array.from(coords),elementConn=Int32Array.from(conn);
 const {boundaryTriIndices,boundaryTriToElement}=extractBoundarySkin(elementConn,"tet10"),{elementQuality,qualityStats}=auditTetrahedralQuality(xyz,elementConn,"tet10");
 if(qualityStats.tet10JacobianAudit?.certified!==nTet)throw Error("Conformal band curved Tet10 Jacobians not all certified; no healing silently applied.");
 const all=new Map<number,number[]>([[1,[]],[2,[]],[3,[]],[4,[]]]),loaded:number[]=[],opposite:number[]=[],tolGeom=1e-9;
 for(let j=0;j<boundaryTriIndices.length;j+=3){const a=Array.from(boundaryTriIndices.slice(j,j+3)),q=a.map(n=>param[n]);let face=0;if(q.every(v=>Math.abs(v[0])<tolGeom))face=1;else if(q.every(v=>Math.abs(v[0]-L)<tolGeom))face=2;else if(q.every(v=>Math.abs(v[2]-ri)<tolGeom))face=3;else if(q.every(v=>Math.abs(v[2]-ro)<tolGeom))face=4;else throw Error("Unexpected band boundary face.");
  const tri=[...a,midNode(a[0],a[1]),midNode(a[1],a[2]),midNode(a[2],a[0])];all.get(face)!.push(...tri);if(face===4&&q.every(v=>v[0]>=c-h-tolGeom&&v[0]<=c+h+tolGeom)){
   if(p.mode==="band"||q.every(v=>Math.abs(Math.atan2(Math.sin(v[1]),Math.cos(v[1])))<=halfAngle+tolGeom))loaded.push(...tri);
   if(needsOpposite&&q.every(v=>Math.PI-Math.abs(Math.atan2(Math.sin(v[1]),Math.cos(v[1])))<=halfAngle+tolGeom))opposite.push(...tri);
  }
 }
 if(!loaded.length||needsOpposite&&!opposite.length)throw Error("No conformal pressure footprint.");
 const group=(name:string,ls:number[],tag:number):PhysicalGroupSet=>({name,tag,dim:2,nodeIndices:Uint32Array.from(new Set(ls)),surfaceTris:Uint32Array.from(ls),nodesPerSurfaceTri:6});
 const physicalGroups=[group("face_960001",all.get(1)!,100),group("face_960002",all.get(2)!,101),group("face_960003",loaded,102),...(needsOpposite?[group("face_960004",opposite,103)]:[])];
 const before=new Map<number,Float64Array>();for(const face of all.values())for(let j=0;j<face.length;j+=6)for(let k=3;k<6;k++){const n=face[j+k];before.set(n,xyz.slice(3*n,3*n+3));}
 qualityStats.boundaryGeometryMotionAudit=auditBoundaryMotion(xyz,before,all,undefined,p);
 return {nodeCoordsF64:xyz,elementConn,elementType:"tet10",boundaryTriIndices,boundaryTriToElement,elementQuality,qualityStats,physicalGroups};
}
