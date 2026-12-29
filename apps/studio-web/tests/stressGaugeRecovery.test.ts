import {test} from "vitest";
import assert from "node:assert/strict";
import {IDENTITY_TRANSFORM,crossVec3,wrcPhysicalStation,hotspotStation,type Vec3,type FeaLoad,type ShellWrcLoadSet,type FeaResultPayload,type VolumeMeshPayload,type SolidNode,type FeaStudySpec,type BranchFlexSettings,type TrunnionHotspotSettings} from "@g3d/core-contracts";
import {stationTensorSampler,coherentStationPair} from "../src/app/physicalStationTensor";
import {tet10LinearElasticStress,stationTensorComponent,stationPlaneIntensity,structuralHotspot} from "../src/app/elementLocalStationStress";
import {projectSurfaceTriangle} from "../src/app/surfaceStationProjection";
import {auditWrcPhysicalActions} from "../src/app/auditWrcPhysicalActions";
import {sampleBranchStress} from "../src/app/branchStressSampling";
import {sampleTrunnionHotspots} from "../src/app/trunnionHotspotSampling";
import {recoverWrcPhysicalStations} from "../src/app/wrcPhysicalStationRecovery";

const close=(a:number,b:number,tol=1e-7)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b} at tolerance ${tol}`);
const R=.1,t=.02,gamma=R/t,X:Vec3=[1,0,0],origin:Vec3=[0,0,0];
const top=[20e6,-17e6,36e6,7e6,-4e6,-11e6],bottom=[-16e6,31e6,-27e6,-3e6,5e6,8e6];
/** Prescribed analytical tensor field on actual triangulated cylinder charts.
 * This is a recovery patch test, not a solved vessel FE benchmark. */
function cylinder(n:number,wrongThickness=false,raw=true){
 const xyz:number[]=[],tri:number[]=[],th:number[]=[],up:number[]=[],down:number[]=[],nodal:number[]=[];
 const M=4*n,N=8*n,h=.24/M;
 for(let i=0;i<=M;i++)for(let j=0;j<N;j++){
  const a=2*Math.PI*j/N;xyz.push(-.12+i*h,R*Math.cos(a),R*Math.sin(a));nodal.push(...top.map(x=>2*x));
 }
 const face=(ids:number[],wall:number)=>{tri.push(...ids);th.push(wall);up.push(...top.map(v=>wall===t?v:100*v));down.push(...bottom.map(v=>wall===t?v:100*v));};
 for(let i=0;i<M;i++)for(let j=0;j<N;j++){
  const a=i*N+j,b=(i+1)*N+j,c=i*N+(j+1)%N,d=(i+1)*N+(j+1)%N;
  face([a,c,b],t);face([c,d,b],t);
  if(wrongThickness){face([a,c,b],t*1.6);face([c,d,b],t*1.6);}
 }
 const mesh={nodeCoordsF64:new Float64Array(xyz),boundaryTriIndices:new Uint32Array(tri),shellMeta:{isShellMesh:true,defaultThicknessM:t,elementThicknessesM:new Float64Array(th)}} as unknown as VolumeMeshPayload;
 const result={shellElementSurfaceTensors:raw?{top:new Float32Array(up),bottom:new Float32Array(down)}:undefined,shellStressLayers:{top:{tensor:new Float32Array(nodal)},bottom:{tensor:new Float32Array(nodal.map((_,i)=>2*bottom[i%6]))}}} as unknown as FeaResultPayload;
 return {mesh,result};
}

test("C1: Gamma=5 same-carrier finite nozzle gauges recover signed top and bottom tensor on three meshes",()=>{
 close(gamma,5);
 for(const n of [8,12,16]){
  const {mesh,result}=cylinder(n),sample=stationTensorSampler(mesh,result);
  for(const where of ["Au","Bl","Cu","Dl"] as const)for(const f of [.4,1]){
   const g=wrcPhysicalStation(where,f,R,t,.025,.025,false);assert.ok(g);
   const skin=where[1]==="u"?"u":"l",hit=sample(g.local,skin,origin,X,R,t,t);assert.ok(hit);
   assert.equal(hit.method,"shell-element-centroid");
   (skin==="u"?top:bottom).forEach((v,i)=>close(hit.tensor[i],v,1e-5));
   assert.ok(hit.supportM!==undefined&&hit.supportM<=2*t&&hit.gapM<t/2);
  }
 }
});

test("C2: same-coordinate pad element cannot contaminate raw host tensor; nodal witness separate",()=>{
 const {mesh,result}=cylinder(8,true),q:Vec3=[.007,R,0];
 const a=stationTensorSampler(mesh,result)(q,"u",origin,X,R,t,t);assert.ok(a);
 assert.equal(a.method,"shell-element-centroid");
 top.forEach((v,i)=>close(a.tensor[i],v,1e-5));
 assert.ok(a.nodalFallback);top.forEach((v,i)=>close(a.nodalFallback!.tensor[i],2*v,1e-5));
 const b=stationTensorSampler(mesh,result)(q,"u",origin,X,R,t,t*1.6);assert.ok(b);
 top.forEach((v,i)=>close(b.tensor[i],100*v,1e-4));
});

const angle=.71,Y:Vec3=[0,Math.cos(angle),Math.sin(angle)],Z:Vec3=[0,-Math.sin(angle),Math.cos(angle)];
const requested:ShellWrcLoadSet={P:-321,Vc:654,Vl:-987,Mc:123,Ml:-456,Mt:789};
const ref:Vec3=[3,.2,-.4],tip=ref.map((x,i)=>x+.07*Y[i]) as Vec3;
const F=Y.map((y,i)=>-requested.P*y+requested.Vc*Z[i]-requested.Vl*X[i]) as Vec3;
const M=Y.map((y,i)=>-requested.Mt*y-requested.Ml*Z[i]-requested.Mc*X[i]) as Vec3;
const arm=tip.map((x,i)=>x-ref[i]) as Vec3,delta=crossVec3(arm,F);
const force:FeaLoad={id:"wrc_benchmark_nozzle_tip_wrench",kind:"wrench",targets:[{nodeId:"vessel",kind:"face",entityId:900003,signature:"pt:0,0,0|attachmentTip:"+tip.join(",")}],forceN:F,momentNm:M.map((x,i)=>x-delta[i]) as Vec3};
const audit=(loads:FeaLoad[])=>auditWrcPhysicalActions(loads,"vessel",ref,X,Y,Z,requested);
test("C3: rotated combined CAESAR/WRC signed tip wrench round-trips at shell midsurface",()=>{
 const a=audit([force]);assert.equal(a.wrenchStatus,"matched");assert.ok(a.signedAtReference);
 for(const k of Object.keys(requested) as (keyof ShellWrcLoadSet)[])close(a.signedAtReference[k],requested[k],1e-10);
 assert.equal(a.pressureMode,"external-only");
 const b=audit([{...force,momentNm:M}]);assert.equal(b.wrenchStatus,"mismatch");
});

test("C4: nominal ID or arbitrary pressure cannot mislabel the declared physical load",()=>{
 const wrong:FeaLoad={...force,targets:[{...force.targets[0],signature:"pt:0,0,0"}]};
 const pressure:FeaLoad={id:"additional",kind:"pressure",pressurePa:100e3,targets:[{nodeId:"vessel",kind:"face",entityId:25}]};
 assert.equal(audit([wrong]).wrenchStatus,"unverified");
 const a=audit([force,pressure]);assert.equal(a.pressureMode,"other or mixed pressure");assert.deepEqual(a.additionalLoadIds,["additional"]);
 const wetted:FeaLoad={...pressure,id:"wrc_benchmark_wetted_pressure",targets:[{nodeId:"vessel",kind:"face",entityId:900004,signature:"pt:0,0,0|cylinder:.09,.1"}]};
 assert.equal(audit([force,wetted]).pressureMode,"open-ended wetted pressure");
 assert.equal(audit([force,wetted,pressure]).pressureMode,"other or mixed pressure");
});

test("C5: scale-invariant curved projection plus signed Tet10 gradient on three element scales",()=>{
 const material={elasticModulusPa:195e9,poissonsRatio:.29},E=material.elasticModulusPa,nu=material.poissonsRatio,G=E/(2*(1+nu)),L=E*nu/((1+nu)*(1-2*nu));
 const corners:Vec3[]=[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
 for(const scale of [1e-2,1e-5,1e-8]){
  const local:Vec3[]=[...corners,...edges.map(([a,b],i)=>corners[a].map((x,k)=>(x+corners[b][k])/2+(i===1&&k===2?.08:0)) as Vec3)];
  const coords=local.map(p=>p.map(x=>x*scale+1) as Vec3),u=.21,v=.31,w=1-u-v,wt=[w*(2*w-1),u*(2*u-1),v*(2*v-1),4*w*u,4*u*v,4*v*w],face=[0,1,2,4,5,6].map(i=>coords[i]);
  const target=[0,1,2].map(k=>face.reduce((s,p,i)=>s+(p[k]-1)*wt[i],1)) as Vec3;
  const hit=projectSurfaceTriangle(face,target);assert.ok(hit);[w,u,v].forEach((z,i)=>close(hit.bary[i],z,1e-6));
  const disp=coords.map(([x,y,z])=>[.001*(x-1)-.0003*(y-1),-.0002*(y-1)+.0001*(z-1),.0004*(z-1)] as Vec3);
  const a=tet10LinearElasticStress(coords,disp,[w,u,v,0],material);assert.ok(a);
  const expected=[L*.0012+2*G*.001,L*.0012-2*G*.0002,L*.0012+2*G*.0004,-G*.0003,G*.0001,0];
  a.forEach((z,i)=>close(z,expected[i],1e-4));
  assert.equal(tet10LinearElasticStress(coords,disp,[w,u,v,.4],material),null);
 }
});

test("C6: full physical WRC receipt extrapolates signed components at all eight locations",()=>{
 const {mesh,result}=cylinder(8),node={id:"vessel",transform:IDENTITY_TRANSFORM,metadata:{pvWtM:t,pvIdM:2*R-t,pvStationM:0,pvAngleDeg:0,pvNozzleOdM:.05}} as unknown as SolidNode;
 const study={shellNozzleSettings:{wrcLoads:requested},analysisType:"shell_nozzle",loads:[force],constraints:[],meshSettings:{}} as unknown as FeaStudySpec;
 const a=recoverWrcPhysicalStations(node,study,mesh,result);assert.ok(a);
 for(const row of a.rows){
  const tensor=row.location[1]==="u"?top:bottom;
  assert.ok(row.point);assert.equal(row.samples[0]?.recoveryMethod,"shell-element-centroid");
  const at=(f:number)=>{const g=wrcPhysicalStation(row.location,f,R,t,.025,.025,false);assert.ok(g);return [
   stationTensorComponent(tensor,g.circ,g.circ)/1e6,stationTensorComponent(tensor,X,X)/1e6,g.shearSign*stationTensorComponent(tensor,g.circ,X)/1e6];};
  const near=at(.4),far=at(1),r=near.map((s,i)=>structuralHotspot(s,far[i]));
  close(row.point.circumferentialMpa,r[0]);close(row.point.longitudinalMpa,r[1]);close(row.point.shearMpa,r[2]);close(row.point.stressIntensityMpa,stationPlaneIntensity(r[0],r[1],r[2]));
 }
 assert.equal(a.loadReceipt?.wrenchStatus,"mismatch");
});

test("G1: mixed shell gauge methods fall back coherently, signed nodal recovery labeled",()=>{
 const full=cylinder(8),legacy=cylinder(8,false,false),q:Vec3=[.011,R,0];
 const a=stationTensorSampler(full.mesh,full.result)(q,"u",origin,X,R,t,t),b=stationTensorSampler(legacy.mesh,legacy.result)(q,"u",origin,X,R,t,t);
 assert.ok(a&&b);assert.equal(a.method,"shell-element-centroid");assert.equal(b.method,"shell-nodal-recovery");
 const [near,far]=coherentStationPair(a,b);assert.equal(near?.method,far?.method);assert.equal(near?.tensor[0],far?.tensor[0]);
});

test("G2: trunnion gauges use actual intended pad carrier and reject invalid cylinder axis",()=>{
 const {mesh,result}=cylinder(8,true),sample=stationTensorSampler(mesh,result),pad=.6*t;
 for(const f of [.4,1]){
  const q=hotspotStation("ML","u",f,R,t,.025,.023,pad,false),a=sample(q.local,"u",origin,X,R,t,t+pad);
  assert.ok(a);assert.equal(a.method,"shell-element-centroid");
  close(stationTensorComponent(a.tensor,q.direction,q.direction),100*top[0],1e-4);
 }
 assert.equal(sample([0,R,0],"u",origin,[0,0,0],R,t,t),null);
});

test("C7: 128 branch finite stations use consistent signed raw and legacy nodal coefficients",()=>{
 const {mesh,result}=cylinder(12),tw=.012,r=.025,xc=.12,N=144,M=20;
 const xyz=Array.from(mesh.nodeCoordsF64,(v,i)=>i%3===0?v+xc:v),tri:number[]=[],th:number[]=[];
 // Trim the host opening on the actual inner saddle; the finite stations
 // are deliberately beyond the opening. Add a curved branch carrier.
 for(let i=0;i<mesh.boundaryTriIndices.length;i+=3){
  const ids=Array.from(mesh.boundaryTriIndices.slice(i,i+3));
  const c=[0,1,2].map(j=>ids.reduce((a,id)=>a+xyz[3*id+j]/3,0));
  if(c[1]>0&&Math.hypot(c[0]-xc,c[2])<r)continue;
  tri.push(...ids);th.push(t);
 }
 const offset=xyz.length/3;
 for(let i=0;i<=M;i++)for(let j=0;j<N;j++){
  const a=2*Math.PI*j/N,z=r*Math.cos(a);
  const base=Math.sqrt(R*R-z*z);
  xyz.push(xc+r*Math.sin(a),base+i*.06/M,z);
 }
 for(let i=0;i<M;i++)for(let j=0;j<N;j++){
  const a=offset+i*N+j,b=offset+(i+1)*N+j,c=offset+i*N+(j+1)%N,d=offset+(i+1)*N+(j+1)%N;
  tri.push(a,c,b,c,d,b);th.push(tw,tw);
 }
 const block=(count:number,v:number)=>Float32Array.from({length:count*6},(_,i)=>i%6<3?v:0);
 const tee={...mesh,nodeCoordsF64:new Float64Array(xyz),boundaryTriIndices:new Uint32Array(tri),shellMeta:{isShellMesh:true,defaultThicknessM:t,elementThicknessesM:new Float64Array(th)}};
 const values={...result,shellElementSurfaceTensors:{top:block(th.length,13e6),bottom:block(th.length,-11e6)},shellStressLayers:{top:{tensor:block(xyz.length/3,26e6)},bottom:{tensor:block(xyz.length/3,-22e6)}}} as unknown as FeaResultPayload;
 const node={id:"tee",transform:IDENTITY_TRANSFORM,metadata:{pvAngleDeg:0}} as unknown as SolidNode;
 const spec={runOdM:2*R+t,runWallM:t,branchOdM:2*r+tw,branchWallM:tw,runLengthM:2*xc,connection:"branch",momentNm:500} as BranchFlexSettings;
 const a=sampleBranchStress(node,spec,tee,values);
 assert.deepEqual(a.stationCounts,{run:64,branch:64});assert.ok(a.elementRecovery);
 assert.deepEqual(a.elementRecovery.stationCounts,a.stationCounts);
 const expected=13e6/(spec.momentNm/(Math.PI*r*r*tw));
 close(a.elementRecovery.candidateC!,expected,1e-10);close(a.candidateC!,2*expected,1e-10);
});

test("G3: trunnion receipt uses both raw pad gauges, with signed extrapolation",()=>{
 const {mesh,result}=cylinder(8,true),pad=.6*t,node={id:"trunnion",transform:IDENTITY_TRANSFORM,metadata:{
  pvWtM:t,pvIdM:2*R-t,pvNozzleOdM:.05,pvNozzleWtM:.004,pvRepadThickM:pad,pvStationM:0,pvAngleDeg:0
 }} as unknown as SolidNode;
 const s={load:"ML",magnitude:100,geometryKey:"trunnion",actionKey:"ML"} as TrunnionHotspotSettings;
 const a=sampleTrunnionHotspots(node,s,mesh,result);
 assert.equal(a.rows.length,2);
 a.rows.forEach((row,i)=>{
  assert.ok(row.samples[0]&&row.samples[1]&&row.rawSamples?.[0]&&row.rawSamples?.[1]);
  assert.equal(row.samples[0].recoveryMethod,"shell-element-centroid");
  close(row.hotSpotMpa!,100*(i===0?top[0]:bottom[0])/1e6,1e-6);
  close(row.rawHotSpotMpa!,row.hotSpotMpa!,1e-8);
 });
});
