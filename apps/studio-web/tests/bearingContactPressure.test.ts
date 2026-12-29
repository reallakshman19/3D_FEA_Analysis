import {describe,it} from "vitest";
import assert from "node:assert/strict";
import {type BearingStudy,type FeaMeshSettings,type FeaStudySpec,type VolumeMeshPayload,type Vec3,bearingExpectedPressureResultant,measureBearing,cylinderBucklingPressure,bucklingMethodLabel} from "@g3d/core-contracts";
import {buildConformalBearingTet10} from "../../../packages/mesher-gmsh/src/conformalBandTet10";
import {buildBearingConfig} from "../../../packages/solver-fea/src/bearingConfig";
import {bearingSurfaceMeasure} from "../../../packages/solver-fea/src/bearingSurfaceMeasure";
import {cylinderBucklingEndLoads} from "../../../packages/solver-fea/src/cylinderBucklingLoads";

const base:BearingStudy={mode:"compression",geometryKey:"analytic-annulus",origin:[.08,-.12,.22],axis:[0,1,0],normal:[0,0,1],transverse:[1,0,0],innerM:.019,outerM:.021,lengthM:.08,footprintLengthM:.006,footprintWidthM:.006,forceN:1000,stiffnessNm3:1e10,gapM:.0001};
const settings:FeaMeshSettings={preset:"custom",elementOrder:2,curvatureRefinement:true,maxElementSizeM:.012,localJunctionElementSizeM:.003,bearingSolidRadialLayers:1};
const config=(p:BearingStudy,m:VolumeMeshPayload)=>{
 const ids=p.mode==="paired"?[960003,960004]:[p.mode==="compression"?960004:960003];
 const study={bearingStudy:p,targetNodeIds:["p"],loads:[{id:"bearing_source_load",kind:"force",targets:ids.map(entityId=>({nodeId:"p",kind:"face",entityId}))}]} as FeaStudySpec;
 return buildBearingConfig(study,m);
};
const near=(actual:number,expected:number,tol:number)=>assert.ok(Math.abs(actual-expected)<=tol,`${actual} not within ${tol} of ${expected}`);
function area(m:VolumeMeshPayload,ids:number[],stride:number){
 let a=0;
 for(let i=0;i<ids.length;i+=stride)a+=bearingSurfaceMeasure(ids.slice(i,i+stride).map(n=>Array.from(m.nodeCoordsF64.subarray(3*n,3*n+3)))).area;
 return a;
}
/** Independent signed vector area via Green/Stokes edge circulation.
 * Integrate each quadratic edge polynomial exactly with three Gauss points,
 * rather than reusing solver pressure face quadrature. */
function tractionVector(m:VolumeMeshPayload,ids:number[],pressure:number):Vec3{
 const out:Vec3=[0,0,0];
 for(let j=0;j<ids.length;j+=6)for(let k=0;k<3;k++){
  const point=(n:number)=>Array.from(m.nodeCoordsF64.subarray(n*3,n*3+3));
  const a=point(ids[j+k]),b=point(ids[j+(k+1)%3]),mid=point(ids[j+3+k]);
  for(const [t,w] of [[(1-Math.sqrt(3/5))/2,5/18],[.5,4/9],[(1+Math.sqrt(3/5))/2,5/18]]){
   const x=a.map((v,i)=>v*(1-t)*(1-2*t)+4*t*(1-t)*mid[i]+t*(2*t-1)*b[i]);
   const dx=a.map((v,i)=>v*(4*t-3)+4*(1-2*t)*mid[i]+(4*t-1)*b[i]);
   for(let i=0;i<3;i++)out[i]-=pressure*w*(x[(i+1)%3]*dx[(i+2)%3]-x[(i+2)%3]*dx[(i+1)%3])/2;
  }
 }
 return out;
}
function values(m:VolumeMeshPayload,id:number){
 const g=m.physicalGroups.find(g=>g.name==="face_"+id);assert.ok(g);
 return g;
}

describe("Conformal finite bearing and external pressure conventions",()=>{
 it("resolves prescribed traction on exact curved geometry, no foundation",()=>{
  const p={...base,mode:"prescribed" as const},m=buildConformalBearingTet10(p,settings),c=config(p,m),g=values(m,960003);
  assert.equal(c.constraints.length,3);
  assert.equal(c.loads.length,1);const l=c.loads[0];assert.equal(l.kind,"pressure");if(l.kind!=="pressure")throw Error("pressure expected");
  assert.equal(l.nodes_per_tri,6);
  assert.deepEqual(new Set(l.surface_tris),new Set(g.surfaceTris));
  assert.ok(!m.physicalGroups.some(x=>x.name==="face_960004"));
  const a=area(m,l.surface_tris,6);
  near(a,p.footprintLengthM*p.footprintWidthM*2*p.outerM/(p.innerM+p.outerM),1e-8);
  near(a*l.pressure_pa,p.forceN,1e-8);
  assert.ok(Math.hypot(...tractionVector(m,l.surface_tris,l.pressure_pa).map((v,i)=>v-bearingExpectedPressureResultant(p)[i]))<.005*p.forceN);
 });
 it("uses distinct opposing finite patches and positive compression tributaries on three meshes",()=>{
  let previous=0;
  for(const n of [1,2,3]){
   const m=buildConformalBearingTet10(base,{...settings,localJunctionElementSizeM:.003/n,bearingSolidRadialLayers:n}),c=config(base,m),g=values(m,960003),o=values(m,960004);
   assert.ok(m.qualityStats.elementCount>previous);previous=m.qualityStats.elementCount;
   assert.equal(m.qualityStats.tet10JacobianAudit?.certified,m.qualityStats.elementCount);
   assert.equal(m.qualityStats.invertedElementCount,0);
   assert.equal(m.qualityStats.boundaryGeometryMotionAudit?.status,"within_motion_screen");
   const contact=c.constraints[3] as {node_indices:number[];stiffness_n_m:number[];normal:Vec3;gap_m:number};
   assert.deepEqual(new Set(contact.node_indices),new Set(g.nodeIndices));assert.ok(contact.stiffness_n_m.every(k=>k>0));
   assert.deepEqual(contact.normal,base.normal);assert.equal(contact.gap_m,base.gapM);
   const target=new Set(o.nodeIndices);assert.ok(g.nodeIndices.every(k=>!target.has(k)));
   const load=c.loads[0];if(load.kind!=="pressure")throw Error("pressure expected");
   assert.deepEqual(new Set(load.surface_tris),new Set(o.surfaceTris));
   const a=area(m,load.surface_tris,6),bottom=area(m,Array.from(g.surfaceTris!),6),expected=base.footprintLengthM*base.footprintWidthM*2*base.outerM/(base.innerM+base.outerM);
   near(a,expected,1e-8);near(bottom,expected,1e-8);
   near(a*load.pressure_pa,base.forceN,1e-8);
   assert.ok(Math.hypot(...tractionVector(m,load.surface_tris,load.pressure_pa).map((v,i)=>v-bearingExpectedPressureResultant(base)[i]))<.005*base.forceN);
   near(contact.stiffness_n_m.reduce((sum,k)=>sum+k,0),bottom*base.stiffnessNm3,1e-5);
  }
 });
 it("paired and full band remain opposite resultant cases; ideal point remains shell-only",()=>{
  const pair={...base,mode:"paired" as const},m=buildConformalBearingTet10(pair,settings),c=config(pair,m);
  assert.equal(c.loads.length,2);assert.equal(c.constraints.length,3);
  for(const l of c.loads){if(l.kind!=="pressure")throw Error("pressure expected");near(area(m,l.surface_tris,6)*l.pressure_pa,pair.forceN,1e-8);}
  assert.deepEqual(bearingExpectedPressureResultant(pair),[0,0,0]);
  const band={...base,mode:"band" as const,footprintWidthM:2*Math.PI*(base.innerM+base.outerM)/2};
  const bm=buildConformalBearingTet10(band,settings),bl=config(band,bm).loads[0];
  if(bl.kind!=="pressure")throw Error("pressure expected");
  near(area(bm,bl.surface_tris,6)*bl.pressure_pa,band.forceN,1e-8);
  assert.ok(Math.hypot(...tractionVector(bm,bl.surface_tris,bl.pressure_pa))<1e-6);
  assert.deepEqual(bearingExpectedPressureResultant(band),[0,0,0]);
  assert.throws(()=>buildConformalBearingTet10({...base,mode:"pinch"},settings),/shell-only/);
 });
 it("signed applied load audit distinguishes scalar pressure from vector and detects reversal",()=>{
  const m=buildConformalBearingTet10(base,settings),d=new Float32Array(m.nodeCoordsF64.length);
  const expected=base.forceN*Math.sin(.15)/.15;
  near(bearingExpectedPressureResultant(base)[2],expected,1e-9);
  near(bearingExpectedPressureResultant({...base,mode:"prescribed"})[2],-expected,1e-9);
  const good=measureBearing(base,m,{nodalDisplacementF32:d,equilibriumAudit:{totalAppliedForceN:[0,0,expected]}});
  const bad=measureBearing(base,m,{nodalDisplacementF32:d,equilibriumAudit:{totalAppliedForceN:[0,0,-expected]}});
  near(good.pressureResultantAudit!.errorRelativeToScalarForce,0,1e-10);
  assert.match(bad.loadDirectionAudit!,/HELD/);
 });
 const b={meanRadiusM:.02,surfaceRadiusM:.019,amplitudePa:2e6,closedEndThrust:true,axis:[0,1,0] as Vec3,origin:[.1,-.2,.3] as Vec3,lengthM:.08};
 it("legacy and explicit physical outside pressure preserve hoop resultant and distinct cap thrust",()=>{
  const legacy=cylinderBucklingPressure(b),outer=cylinderBucklingPressure({...b,pressureBasis:"outer_surface"});
  near(legacy.shellPressurePa,b.amplitudePa,1e-8);
  near(legacy.solidPressurePa*.021,b.amplitudePa*.02,1e-8);
  near(legacy.endThrustN,b.amplitudePa*Math.PI*.02**2,1e-8);
  near(outer.solidPressurePa,b.amplitudePa,1e-8);
  near(outer.shellPressurePa*.02,b.amplitudePa*.021,1e-8);
  near(outer.endThrustN,b.amplitudePa*Math.PI*.021**2,1e-8);
  assert.equal(cylinderBucklingPressure({...b,closedEndThrust:false}).endThrustN,0);
 });
 function rim(shell:boolean){
  const coords:number[]=[],groups=[];
  for(let j=0;j<2;j++){
   const start=coords.length/3,edgeSegments:number[]=[],surfaceTris:number[]=[];
   for(let i=0;i<4;i++)for(const r of shell?[.02]:[.019,.021])coords.push(b.origin[0]+r*Math.cos(i*Math.PI/2),b.origin[1]+j*b.lengthM,b.origin[2]+r*Math.sin(i*Math.PI/2));
   for(let i=0;i<4;i++)if(shell)edgeSegments.push(start+i,start+(i+1)%4);
   else{const k=start+2*i,next=start+2*((i+1)%4);surfaceTris.push(k,k+1,next+1,k,next+1,next);}
   groups.push({name:"face_"+(930001+j),nodeIndices:Uint32Array.from({length:shell?4:8},(_,i)=>start+i),edgeSegments:Uint32Array.from(edgeSegments),surfaceTris:Uint32Array.from(surfaceTris)});
  }
  return {nodeCoordsF64:Float64Array.from(coords),physicalGroups:groups,shellMeta:shell?{isShellMesh:true}:undefined} as unknown as VolumeMeshPayload;
 }
 it("applies inward compressive thrust to correctly located shell rims and solid annular faces",()=>{
  const basis={...b,pressureBasis:"outer_surface" as const},s={bucklingCylinder:basis} as FeaStudySpec;
  for(const m of [rim(true),rim(false)]){
   const [a,c]=cylinderBucklingEndLoads(s,m),f=cylinderBucklingPressure(basis).endThrustN;
   near(a.force_n[1],f,1e-8);near(c.force_n[1],-f,1e-8);
   assert.equal(a.surface_tris.length,m.shellMeta?0:24);
   assert.deepEqual(a.force_n.map((v,i)=>v+c.force_n[i]),[0,0,0]);
  }
 });
 it("rejects swapped planes and corrupt cap connectivity, not a substitute solve",()=>{
  const s={bucklingCylinder:b} as FeaStudySpec;
  for(const m of [rim(true),rim(false)]){
   const [left,right]=m.physicalGroups;
   assert.throws(()=>cylinderBucklingEndLoads(s,{...m,physicalGroups:[{...right,name:left.name},{...left,name:right.name}]}),/expected axial plane/);
   const malformed=m.shellMeta?{...left,edgeSegments:Uint32Array.of(left.nodeIndices[0],right.nodeIndices[0])}:{...left,surfaceTris:Uint32Array.of(left.nodeIndices[0],right.nodeIndices[0],left.nodeIndices[1])};
   assert.throws(()=>cylinderBucklingEndLoads(s,{...m,physicalGroups:[malformed,right]}),/connectivity/);
  }
 });
 it("legacy result provenance stays explicit and new physical pressure is labeled from receipt",()=>{
  assert.match(bucklingMethodLabel({}),/legacy pressure basis not recorded/);
  assert.match(bucklingMethodLabel({pressureBasis:"outer_surface",barrelPressureMpa:2,closedEndThrustN:0}),/outer-surface reference pressure · barrel traction 2.0000 MPa/);
 });
});
