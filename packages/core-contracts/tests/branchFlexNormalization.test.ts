import {assert} from "vitest";
import {branchBeamReference,branchRotationResidual,measureBranchFlex,type BranchFlexSettings,type BranchMode} from "../src/branchFlex";
import {crossVec3,type Vec3} from "../src/math3d";

// Public EPRI TR-110996 model 33 LC7–9 geometry from the pinned
// WRC_EMP 9969499 src/app/branch/branch-benchmarks.js row 33.
// The rotations below are analytical circular-tube/rotational-spring
// exercises, not generated FE benchmark results or fitted source targets.
const inch=.0254;
const model33:BranchFlexSettings={
 geometryKey:"EPRI TR-110996 model 33",connection:"branch",mode:"torsion",runEnds:"both",
 momentNm:1000,elasticModulusPa:200e9,poissonsRatio:.28,rotationAxis:[0,0,1],
 runLengthM:39*inch,projectionM:14.5*inch,runOdM:10*inch,runWallM:.218*inch,
 branchOdM:2.90*inch,branchWallM:.075*inch
};
const modes=["inPlane","outOfPlane","torsion"] as const;
const exactI=(D:number,t:number)=>Math.PI*(D**4-(D-2*t)**4)/64;
function analytic(s:BranchFlexSettings,mode:BranchMode){
 const I=exactI(s.runOdM,s.runWallM),i=exactI(s.branchOdM,s.branchWallM);
 const E=s.elasticModulusPa,G=E/(2*(1+s.poissonsRatio)),M=s.momentNm;
 const bendingBranch=M*s.projectionM/(E*i),torsionBranch=M*s.projectionM/(G*2*i);
 const bendingRun=M*s.runLengthM/(16*E*I),torsionRun=M*s.runLengthM/(4*G*2*I);
 const exactBeam=(mode==="torsion"?torsionBranch:bendingBranch)+(mode==="outOfPlane"?torsionRun:bendingRun);
 // A series rotational spring with chosen mechanical stiffness 2EI/d,
 // independent of any source k, contributes exactly half a normalization unit.
 const springStiffness=2*E*i/s.branchOdM;
 return {exactBeam,angle:exactBeam+M/springStiffness,sourceBeam:(mode==="torsion"?1.3*bendingBranch:bendingBranch)+(mode==="outOfPlane"?1.3*M*s.runLengthM/(4*E*I):bendingRun),scale:M*s.branchOdM/(E*i)};
}
function close(actual:number|undefined,expected:number,tol=1e-11){
 assert.ok(actual!==undefined && Math.abs(actual-expected)<=tol,`actual=${actual}; expected=${expected}; tolerance=${tol}`);
}
describe("Branch flex source/material normalization and applied-axis audit",()=>{
 it("preserves EPRI 1.3 subtraction for all directions of a physically defined cap rotation",()=>{
  for(const mode of modes){
   const a=analytic(model33,mode),r=branchRotationResidual({...model33,mode},a.angle);
   assert.strictEqual(r.selected.convention,"epri");close(r.selected.totalRotationRad,a.sourceBeam);
   close(r.epriK,(a.angle-a.sourceBeam)/a.scale);close(r.junctionRotationRad/r.normalizationRad,r.epriK!);
  }
 });
 it("retains source and material outputs for the same cap angle without changing the input/oracle",()=>{
  for(const mode of modes){
   const a=analytic(model33,mode),r=branchRotationResidual({...model33,mode,beamConvention:"material"},a.angle);
   assert.strictEqual(r.selected.convention,"material");close(r.material.totalRotationRad,a.exactBeam);
   close(r.epriK,(a.angle-a.sourceBeam)/a.scale);close(r.materialK,.5);
   close(r.junctionRotationRad/r.normalizationRad,.5);
  }
  const r=branchRotationResidual(model33,analytic(model33,"torsion").angle);
  close(r.materialK-r.epriK!,(.3-.28)*model33.projectionM/model33.branchOdM);
 });
 it("uses exact analytical one-/both-end carrier stiffness ratios without changing branch terms",()=>{
  for(const mode of ["inPlane","outOfPlane","torsion"] as const){
   const one=branchBeamReference({...model33,mode,runEnds:"one"}),both=branchBeamReference({...model33,mode,runEnds:"both"});
   close(one.selected.runRotationRad/both.selected.runRotationRad,mode==="outOfPlane"?2:8);
   close(one.selected.branchRotationRad,both.selected.branchRotationRad);
   assert.strictEqual(one.runEnds,"one");assert.strictEqual(both.runEnds,"both");
  }
  const missing={...model33};delete missing.runEnds;
  assert.strictEqual(branchBeamReference(missing).runEnds,"one");
 });
 it("makes both conventions exactly equal at ν=.30 and keeps bending independent of ν",()=>{
  for(const mode of ["inPlane","outOfPlane","torsion"] as const){
   const r=branchBeamReference({...model33,mode,poissonsRatio:.30});
   close(r.epri!.totalRotationRad,r.material.totalRotationRad);
  }
  const r=branchBeamReference({...model33,mode:"inPlane",poissonsRatio:.22});
  close(r.epri!.totalRotationRad,r.material.totalRotationRad);
 });
 it("preserves hollow dummy trunnion source thin-wall terms and both-clamp fixture",()=>{
  const s:BranchFlexSettings={...model33,connection:"trunnion",runEnds:"one",beamConvention:"epri",
   runWallM:.25*inch,branchOdM:4.5*inch,branchWallM:.237*inch,projectionM:14*inch,poissonsRatio:.3};
  const thinI=(D:number,t:number)=>Math.PI*((D-t)/2)**3*t;
  const I=thinI(s.runOdM,s.runWallM),i=thinI(s.branchOdM,s.branchWallM),G=s.elasticModulusPa/(2*(1+s.poissonsRatio)),E=s.elasticModulusPa,M=s.momentNm;
  for(const mode of ["inPlane","outOfPlane","torsion"] as const){
   const r=branchBeamReference({...s,mode});assert.strictEqual(r.runEnds,"both");
   assert.strictEqual(r.selected.convention,"trunnionThinWall");assert.strictEqual(r.epri,undefined);
   close(r.selected.branchRotationRad,mode==="torsion"?M*s.projectionM/(2*G*i):M*s.projectionM/(E*i));
   close(r.selected.runRotationRad,mode==="outOfPlane"?M*s.runLengthM/(8*G*I):M*s.runLengthM/(16*E*I));
  }
 });
 it("recovers analytic rigid cap kinematics on the model 33 annulus regardless of axis scaling",()=>{
  const s={...model33,rotationAxis:[0,0,3] as Vec3};
  // Rigid small-motion annular cap using the series-spring rotation above;
  // a prescribed transverse rotation exercises the independently fitted axis.
  const a=analytic(model33,"torsion"),theta:Vec3=[0,1e-4,a.angle],shift:Vec3=[.0002,-.0001,.0003];
  const cap=Array.from({length:24},(_,i)=>{
   const a=2*Math.PI*i/24,r=s.branchOdM/2-s.branchWallM/2;
   return [r*Math.cos(a),r*Math.sin(a),s.runOdM/2+s.projectionM] as Vec3;
  });
  const nodalDisplacementF32=new Float32Array(cap.flatMap(p=>{
   const q=crossVec3(theta,[p[0],p[1],0]);return q.map((x,k)=>x+shift[k]);
  }));
  const r=measureBranchFlex(s,{nodeCoordsF64:new Float64Array(cap.flat()),physicalGroups:[{name:"face_900003",nodeIndices:new Uint32Array(cap.map((_,i)=>i))}]},{nodalDisplacementF32});
  close(r.capNodeCentroidM?.[0],0);close(r.capNodeCentroidM?.[1],0);close(r.capNodeCentroidM?.[2],s.runOdM/2+s.projectionM); close(r.rotationRad,theta[2],2e-9);close(r.beamAudit?.orthogonalRotationRad,theta[1],2e-9);
  close(r.flexibilityK,(a.angle-a.sourceBeam)/a.scale,2e-6);assert.ok(r.rigidFitResidualM<1e-10);
  const reversed=measureBranchFlex(s,{nodeCoordsF64:new Float64Array(cap.flat()),physicalGroups:[{name:"face_900003",nodeIndices:new Uint32Array(cap.map((_,i)=>i))}]},{nodalDisplacementF32:nodalDisplacementF32.map(x=>-x)});
  close(reversed.rotationRad,-r.rotationRad,2e-9);close(reversed.flexibilityK,r.flexibilityK,2e-6);
 });
 it("keeps signed measurements and negative under-resolved junction residuals rather than fitting to the oracle",()=>{
  const beam=branchBeamReference(model33),negative=beam.selected.totalRotationRad-beam.normalizationRad/2;
  const r=branchRotationResidual(model33,-negative);
  close(r.epriK,-.5);close(r.junctionRotationRad/beam.normalizationRad,-.5);
  assert.strictEqual(r.orthogonalRotationRad,undefined);
 });
});
