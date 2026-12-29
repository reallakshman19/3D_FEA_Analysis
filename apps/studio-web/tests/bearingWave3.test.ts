import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {bearingSetup} from "../src/ui/BearingStudyPanel";
import {bearingShellMesh} from "../../../packages/mesher-gmsh/src/bearingShellMesh";
import {conformalBandTet10} from "../../../packages/mesher-gmsh/src/conformalBandTet10";
import {measureBearing} from "../../../packages/core-contracts/src/bearingStudy";
import {auditBoundaryMotion} from "../../../packages/mesher-gmsh/src/boundaryMotionAudit";
import {buildBearingConfig} from "../../../packages/solver-fea/src/bearingConfig";
describe("Bearing source and unilateral contact separation",()=>{
 it("keeps two distinct footprint groups and creates compression springs only in contact mode",()=>{
  const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.1082,wallThicknessM:.00305,lengthM:.7858},"p").nodes[0];
  const a=bearingSetup(node,"prescribed",.1,.001778,1000,1e10,0),b=bearingSetup(node,"compression",.1,.001778,1000,1e10,0);
  const mesh=bearingShellMesh(a.bearingStudy!,{preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.02,localJunctionElementSizeM:.002});
  expect(mesh.physicalGroups).toHaveLength(4);expect(mesh.qualityStats.invertedElementCount).toBe(0);
  const study={...a,analysisType:"linear_static",id:"a",name:"a",targetNodeIds:["p"],meshSettings:{preset:"standard",elementOrder:2,curvatureRefinement:true}} as const;
  const ca=buildBearingConfig(study as any,mesh),cb=buildBearingConfig({...study,...b} as any,mesh);
  expect(ca.constraints).toHaveLength(3);expect(cb.constraints).toHaveLength(4);if(ca.loads[0].kind!=="pressure")throw Error("expected pressure");expect(Math.abs((ca.loads[0].pressure_pa??NaN)/(1000/(.1*.001778))-1)).toBeLessThan(.001);
 });
});

describe("Wave 11 physical source boundary contracts",()=>{
 const settings={preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.018,localJunctionElementSizeM:.002} as const;
 const create=(mode:"band"|"pinch"|"paired",ri:number,t:number,l:number,force:number)=>{
  const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:2*ri,wallThicknessM:t,lengthM:l},"p").nodes[0];
  const setup=bearingSetup(node,mode,.007071067811865,.02,force,1e10,0);
  const mesh=bearingShellMesh(setup.bearingStudy!,settings);
  const study={...setup,analysisType:"linear_static",id:"s",name:"s",targetNodeIds:["p"],meshSettings:settings} as any;
  return {mesh,study,config:buildBearingConfig(study,mesh)};
 };
 it("B1 pressure covers the whole ring and independently balances net radial force",()=>{
  const {mesh,config}=create("band",.099,.002,.6,6283.185307179586);
  const load=config.loads[0];if(load.kind!=="pressure")throw Error("expected pressure");const ids=load.surface_tris,p=mesh.nodeCoordsF64,f=[0,0,0];let area=0;
  for(let j=0;j<ids.length;j+=3){const a=ids[j]*3,b=ids[j+1]*3,c=ids[j+2]*3,u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];area+=Math.hypot(...n)/2;for(let k=0;k<3;k++)f[k]-=n[k]*(load.pressure_pa??NaN)/2;}
  expect(area*(load.pressure_pa??NaN)).toBeCloseTo(6283.185307,4);expect(Math.hypot(...f)).toBeLessThan(1e-7);
 });
 it("B2 applies two exact opposing 1 N forces and refuses solid ideal point",()=>{
  const {mesh,study,config}=create("pinch",.2985,.003,.6,1);
  expect(config.loads).toHaveLength(2);
  const [a,b]=config.loads;expect(a.kind).toBe("point_force");expect(b.kind).toBe("point_force");if(a.kind!=="point_force"||b.kind!=="point_force")throw Error("expected point loads");
  expect(Math.hypot(...a.force_n!)).toBeCloseTo(1,12);expect(a.force_n!.map((v,i)=>v+b.force_n![i])).toEqual([0,0,0]);
  expect(()=>buildBearingConfig(study,{...mesh,shellMeta:undefined})).toThrow(/shell-only/);
 });
 it("paired physical patches preserve separate areas and each force",()=>{
  const {config,mesh}=create("paired",.099,.002,.6,1000);
  expect(config.loads).toHaveLength(2);if(config.loads[0].kind!=="pressure"||config.loads[1].kind!=="pressure")throw Error("expected pressure");expect(config.loads[0].surface_tris).not.toEqual(config.loads[1].surface_tris);
  for(const load of config.loads){
   if(load.kind!=="pressure")throw Error("expected pressure");
   let area=0;const p=mesh.nodeCoordsF64,ids=load.surface_tris;
   for(let j=0;j<ids.length;j+=3){const a=ids[j]*3,b=ids[j+1]*3,c=ids[j+2]*3,u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]);area+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;}
   expect(area*load.pressure_pa).toBeCloseTo(1000,8);
  }
 });
});

it("flags band net load imbalance and actual source cylinder boundary drift",()=>{
 const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.198,wallThicknessM:.002,lengthM:.6},"p").nodes[0],b=bearingSetup(node,"band",.007071,0,6283,1e10,0).bearingStudy!;
 const pt=(r:number)=>b.origin.map((o,k)=>o+b.axis[k]*.3+b.normal[k]*r);
 const coords=Float64Array.from([...pt(.101),...pt(.099),...pt(.1006)]),mesh={nodeCoordsF64:coords,boundaryTriIndices:Uint32Array.of(0,1,2)};
 const r=measureBearing(b,mesh,{nodalDisplacementF32:new Float32Array(9),equilibriumAudit:{totalAppliedForceN:[64,0,0]},nodalStressTensorPaF32:new Float32Array(18)});
 expect(r.loadDirectionAudit).toMatch(/HELD/);expect(r.geometryAudit).toMatch(/HELD/);expect(r.surfaceRadiusErrorMm).toBeCloseTo(.4,8);expect(r.refinementAdvice).toMatch(/Refine the physical loaded band/);
 const c=Float64Array.from([0,0,0,1,0,0,0,1,0,.5,0,.002,.5,.5,0,0,.5,0]),before=new Map([3,4,5].map(i=>[i,c.slice(3*i,3*i+3)]));
 c[11]=.001;
 const a=auditBoundaryMotion(c,before,new Map([[4,[0,1,2,3,4,5]]]),undefined,b);
 expect(a.referenceWallM).toBeCloseTo(.002,10);expect(a.status).toBe("geometry_drift");
});

it("conformal full band uses distinct exact CAD layers/pressure boundaries and rejects CAD mismatch",()=>{
 const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.038,wallThicknessM:.002,lengthM:.08},"p").nodes[0],setup=bearingSetup(node,"band",.006,0,100,1e10,0),b=setup.bearingStudy!,mid=b.origin.map((o,k)=>o+b.axis[k]*b.lengthM/2),e=b.axis.map(a=>Math.abs(a)*b.lengthM/2+b.outerM*Math.sqrt(1-a*a)),mass=Math.PI*(b.outerM**2-b.innerM**2)*b.lengthM;
 const gmsh={model:{occ:{getMass:()=>({mass}),getCenterOfMass:()=>({x:mid[0],y:mid[1],z:mid[2]})},getBoundingBox:()=>({xmin:mid[0]-e[0],xmax:mid[0]+e[0],ymin:mid[1]-e[1],ymax:mid[1]+e[1],zmin:mid[2]-e[2],zmax:mid[2]+e[2]})}} as any;
 const settings={preset:"custom",elementOrder:2,curvatureRefinement:true,maxElementSizeM:.012,localJunctionElementSizeM:.002,bearingSolidRadialLayers:1} as const;
 const m=conformalBandTet10(gmsh,1,b,settings);
 expect(m.qualityStats.tet10JacobianAudit?.certified).toBe(m.qualityStats.elementCount);expect(m.qualityStats.invertedElementCount).toBe(0);
 expect(m.qualityStats.boundaryGeometryMotionAudit?.status).toBe("within_motion_screen");
 const load=buildBearingConfig({...setup,id:"s",name:"s",analysisType:"linear_static",targetNodeIds:["p"],meshSettings:settings} as any,m).loads[0];expect(load.kind).toBe("pressure");
 if(load.kind!=="pressure")throw Error("expected pressure");expect(load.nodes_per_tri).toBe(6);
 for(const n of load.surface_tris){const d=[0,1,2].map(k=>m.nodeCoordsF64[3*n+k]-b.origin[k]);const x=d.reduce((sum,v,k)=>sum+v*b.axis[k],0);expect(Math.abs(x-b.lengthM/2)).toBeLessThan(.003000001);}
 const paired=bearingSetup(node,"paired",.006,.006,1,1e10,0),pb=paired.bearingStudy!,pm=conformalBandTet10(gmsh,1,pb,settings);
 const pairLoads=buildBearingConfig({...paired,id:"p2",name:"p2",analysisType:"linear_static",targetNodeIds:["p"],meshSettings:settings} as any,pm).loads;
 expect(pairLoads).toHaveLength(2);const a=pairLoads[0],o=pairLoads[1];if(a.kind!=="pressure"||o.kind!=="pressure")throw Error("expected two pressures");
 expect(a.pressure_pa/o.pressure_pa).toBeCloseTo(1,8);
 gmsh.model.occ.getMass=()=>({mass:mass*1.2});expect(()=>conformalBandTet10(gmsh,1,b,settings)).toThrow(/CAD mass/);
});
