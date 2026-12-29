import {test} from "vitest";
import assert from "node:assert/strict";
import type {Vec3} from "@g3d/core-contracts";
import {tet10LinearElasticStress,tet10ShapeDerivatives,stationTensorComponent,stationPlaneIntensity,structuralHotspot} from "../src/app/elementLocalStationStress";
import {projectSurfaceTriangle} from "../src/app/surfaceStationProjection";
import {branchStationGeometry,branchStressCoefficient} from "../src/app/branchStressSampling";

const material={elasticModulusPa:200e9,poissonsRatio:.3};
const G=material.elasticModulusPa/(2*(1+material.poissonsRatio));
const L=material.elasticModulusPa*material.poissonsRatio/((1+material.poissonsRatio)*(1-2*material.poissonsRatio));
const corners:Vec3[]=[[0,0,0],[.1,0,0],[0,.12,0],[0,0,.08]];
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
const curved:Vec3[]=[...corners,...edges.map(([a,b],i)=>corners[a].map((x,k)=>(x+corners[b][k])/2+(i===1&&k===2?.001:0)) as Vec3)];
const at=[.12,.28,.3,.3];
const close=(a:number,b:number,tol=1e-5)=>assert.ok(Math.abs(a-b)<tol,`${a} vs ${b}`);
const get=(u:Vec3[])=>{const t=tet10LinearElasticStress(curved,u,at,material);assert.ok(t);return t;};
test("C1: curved Tet10 affine six signed stress components match analytical elasticity",()=>{
 const a=.00012,b=-.00017,c=.00031,d=-.00013,e=.00023,f=-.00037;
 const sigma=get(curved.map(([x,y,z])=>[a*x+d*y,b*y+e*z,c*z+f*x]));
 [L*(a+b+c)+2*G*a,L*(a+b+c)+2*G*b,L*(a+b+c)+2*G*c,G*d,G*e,G*f].forEach((v,i)=>close(sigma[i],v,1e-4));
});
test("C2: arbitrary signed combined displacement recovers linear tensor, not summed intensity",()=>{
 const u=curved.map(([x,y])=>[.0002*x,.0003*y,0] as Vec3),v=curved.map(([x,y,z])=>[-.0004*x,.0001*z,.0002*y] as Vec3);
 const a=get(u),b=get(v),c=get(u.map((p,i)=>p.map((x,k)=>2*x-3*v[i][k]) as Vec3));
 c.forEach((x,i)=>close(x,2*a[i]-3*b[i],1e-4));
 assert.equal(stationPlaneIntensity(0,0,0),0);
 assert.equal(stationPlaneIntensity(100,-100,0),200);
 assert.equal(stationPlaneIntensity(-100,100,0),200);
});
test("C3: rigid translation and rotation produce zero stress",()=>{
 const t=get(curved.map(([x,y])=>[.0003-.002*y,.0002+.002*x,-.0004]));
 t.forEach(x=>close(x,0,1e-4));
});
test("C4: reversed moment uses positive reference nominal and zero load is not a coefficient",()=>{
 assert.equal(branchStressCoefficient(250e6,1000,.04,.006),branchStressCoefficient(250e6,-1000,.04,.006));
 assert.equal(branchStressCoefficient(250e6,0,.04,.006),null);
});
test("C5: actual curved quadratic face projection reproduces a physical target and weights",()=>{
 const face:Vec3[]=[curved[0],curved[1],curved[2],curved[4],curved[5],curved[6]],u=.3,v=.25,w=1-u-v;
 const wt=[w*(2*w-1),u*(2*u-1),v*(2*v-1),4*w*u,4*u*v,4*v*w];
 const target=[0,1,2].map(k=>face.reduce((s,p,i)=>s+p[k]*wt[i],0)) as Vec3;
 const p=projectSurfaceTriangle(face,target);assert.ok(p);
 close(p.gap,0,1e-10);[w,u,v].forEach((x,i)=>close(p.bary[i],x,1e-8));
 assert.equal(projectSurfaceTriangle(face,[.14,.16,0]),null);
});
test("C6: physical solid gauges lie beyond true outer toe, unlike shell midsurface gauges",()=>{
 const R=.1,r=.04,t=.012,tw=.006;
 const s=branchStationGeometry(Math.PI/2,R,r,t,tw,true),m=branchStationGeometry(Math.PI/2,R,r,t,tw,false);
 close(s.x,r+tw,1e-10);close(m.x,r+tw*.5,1e-10);
 close(s.dy,R+t,1e-10);close(m.dy,R+t*.5,1e-10);
});
test("G1: partition of unity gradients and singular/non-physical elasticity are rejected",()=>{
 const d=tet10ShapeDerivatives(at);
 [0,1,2].forEach(j=>close(d.reduce((s,x)=>s+x[j],0),0,1e-10));
 const pp=curved.map(([x,y])=>[x,y,0] as Vec3);
 assert.equal(tet10LinearElasticStress(pp,pp,at,material),null);
 assert.equal(tet10LinearElasticStress(curved,curved,at,{elasticModulusPa:0,poissonsRatio:.3}),null);
});
test("G2: physical gauge extrapolates signed stress and tensor rotation preserves shear",()=>{
 close(structuralHotspot(-10,-4),-14.02);
 const a=[Math.SQRT1_2,Math.SQRT1_2,0] as Vec3,b=[-Math.SQRT1_2,Math.SQRT1_2,0] as Vec3;
 close(stationTensorComponent([10,-10,0,0,0,0],a,b),-10);
});
