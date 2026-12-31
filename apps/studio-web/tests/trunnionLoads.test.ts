import {describe,it,expect} from "vitest";
import {TRUNNION_BORE_FACE,attachmentGeometryKey,createDefaultDocument,shoeEndStretch,toeStation,trunnionPipe,type FeaResultPayload,type FeaStudySpec,type SolidNode,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
import {withPipeBore} from "../../../packages/mesher-gmsh/src/pipeBore";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
import {withPipeWall} from "../src/app/shoeAnalysisModel";
import {sampleTrunnionHotspots} from "../src/app/trunnionHotspotSampling";
import {closedTrunnionProjection} from "../src/app/trunnionShellRoute";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import type {PvComponentSpec} from "../src/ui/pvPipingTypes";
import {serviceOf,shoeService} from "../src/ui/ShoeServiceFields";
import {trunnionLoadReport} from "../src/ui/shoeLoadReport";
import {trunnionLoadSetup} from "../src/ui/trunnionSetup";
import {trunnionElements,trunnionMeshFor,trunnionStressMesh,withTrunnionMesh} from "../src/ui/trunnionStressMesh";
const E=200e9,NU=.3,OD=.27305,T=.00927,WALL=.00927*.875-.002,MATERIAL={youngsModulusPa:E,poissonsRatio:NU},NONE={W:0,WL:0,WC:0,ML:0,MC:0,MT:0};
const spec:PvComponentSpec={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion",trunnionConstruction:"HOLLOW",innerDiameterM:OD-2*T,wallThicknessM:T,lengthM:1.2,attachmentStationM:.6,nozzleOdM:.1683,nozzleWallM:.00711,nozzleHeightM:.2,padOdM:0,padUnrolledWidthM:0,repadThicknessM:0,designPressurePa:5e6,corrosionAllowanceM:.002,millTolerancePct:12.5};
const node=(more:Partial<PvComponentSpec>={}):SolidNode=>buildPvSolidNodes({...spec,...more},"T").nodes.find(n=>n.id==="T")!;
const setup=(n:SolidNode,loads:Parameters<typeof trunnionLoadSetup>[1],pressure=false,reducedWall=true,endThrust=true)=>trunnionLoadSetup(n,loads,{reducedWall,...(pressure?{pressure:{endThrust,material:MATERIAL}}:{})},E,NU);
const wrenchOf=(s:Pick<FeaStudySpec,"loads">)=>{const w=s.loads.find(l=>l.kind==="wrench");if(w?.kind!=="wrench")throw Error("no wrench");return {f:w.forceN.map(v=>v||0),m:w.momentNm.map(v=>v||0)};};
const study=(s:Pick<FeaStudySpec,"loads"|"constraints"|"trunnionHotspot">,formulation:"tet10"|"shell_5dof"="shell_5dof")=>({...s,analysisType:"linear_static",targetNodeIds:["T"],meshSettings:{preset:"standard",elementOrder:2,formulation}}) as unknown as FeaStudySpec;

describe("trunnion loads acting together",()=>{
 it("uses the shoe's signs, at the trunnion end",()=>{
  expect(wrenchOf(setup(node(),{W:1000}))).toEqual({f:[0,-1000,0],m:[0,0,0]});
  expect(wrenchOf(setup(node(),{WL:100,WC:20,ML:3,MC:4,MT:5}))).toEqual({f:[100,0,20],m:[4,5,-3]});
 });
 it("adds the moment of a force that acts away from the trunnion end",()=>{
  const {m}=wrenchOf(setup(node(),{WL:1000,heightM:.3}));expect(m[2]).toBeCloseTo(-100,9);
 });
 it("turns with the trunnion",()=>{
  const {f}=wrenchOf(setup(node({attachmentAngleDeg:90}),{W:1000,WC:10}));expect(f[2]).toBeCloseTo(-1000,9);expect(f[1]).toBeCloseTo(-10,9);
 });
 it("needs a load or pressure, a wall and an entered pressure",()=>{
  expect(()=>setup(node(),NONE)).toThrow(/at least one trunnion force/);
  expect(()=>setup(node(),{W:Number.NaN})).toThrow(/every trunnion load/);
  expect(()=>setup(node({corrosionAllowanceM:.01}),{W:1})).toThrow(/whole pipe wall/);
  expect(()=>setup(node({designPressurePa:0}),{W:1},true)).toThrow(/design pressure in Model/);
  expect(()=>setup(node({trunnionConstruction:"SOLID"}),{W:1})).toThrow(/hollow/);
 });
 it("reads at four places, always across the toe",()=>{
  const at=(p:"A"|"B"|"C"|"D")=>toeStation(p,"u",.4,.1,.01,.05,.045,0,true);
  expect(at("A").local[0]).toBeCloseTo(-at("B").local[0],12);expect(at("A").direction).toEqual([1,0,0]);expect(at("C").local[2]).toBeCloseTo(-at("D").local[2],12);
  expect(["A","B","C","D"].map(p=>at(p as "A").location)).toEqual(["Au","Bu","Cu","Du"]);
 });
});

describe("pressure and reduced wall of a trunnion",()=>{
 it("holds the wall and pressure in the study and lets the ends swell",()=>{
  const s=setup(node(),NONE,true),h=s.trunnionHotspot!;
  expect(h.load).toBe("COMBINED");expect(h.wallM).toBeCloseTo(WALL,12);expect(s.loads.map(l=>l.id)).toEqual(["trunnion_bore_pressure"]);
  expect(s.constraints.map(c=>c.kind)).toEqual(["cylindrical","prescribed","prescribed","rigid_ring"]);
  expect(h.pressure!.stretchM).toBeCloseTo(shoeEndStretch(OD/2-WALL,WALL,1.2,5e6,E,NU),15);expect(h.pressure!.stretchM*1e6).toBeCloseTo(125,0);
  expect(setup(node(),NONE,true,true,false).trunnionHotspot!.pressure!.stretchM).toBe(0);
  expect(setup(node(),{W:1},false,false).trunnionHotspot).not.toHaveProperty("wallM");expect(setup(node(),{W:1}).constraints.map(c=>c.kind)).toEqual(["fixed","rigid_ring"]);
 });
 it("takes the lost wall off the bore and leaves the drawing alone",()=>{
  const n=node(),doc={...createDefaultDocument(),nodes:{T:n}},before=JSON.stringify(doc),fe=withPipeWall(doc,n,WALL).nodes.T,p=nozzleMeshProfile(fe,false,true)!;
  expect(p.hostThicknessM).toBeCloseTo(WALL,12);expect(p.hostOuterRadiusM).toBeCloseTo(OD/2,12);expect(trunnionPipe(p).innerRadiusM).toBeCloseTo(OD/2-WALL,12);expect(trunnionPipe(p).lengthM).toBeCloseTo(1.2,12);expect(JSON.stringify(doc)).toBe(before);
 });
 it("sizes the stress mesh to the wall that is left",()=>{
  const n=node(),toe=(s:FeaStudySpec)=>trunnionMeshFor(n,s)!.localJunctionElementSizeM!;
  expect(toe(study(setup(n,{W:1})))).toBeLessThan(toe(study(setup(n,{W:1},false,false))));
  expect(withTrunnionMesh(n,study(setup(n,{W:1}),"tet10")).meshSettings.localJunctionElementSizeM).toBeCloseTo(1.6*WALL,3);
 });
 it("counts the elements that fill a pad on a thinned wall, so that the mesh still fits",()=>{
  // Tet10 counts of real meshes: wall, toe size, plain size, elements.
  const q={outerRadiusM:OD/2,wallM:.00611,lengthM:1.2,trunnionRadiusM:.08415,trunnionWallM:.00711,padM:.00927};
  for(const [toe,far,count] of [[.01,.0375,33167],[.0115,.0375,27054],[.011,.046,28776]])expect(trunnionElements(q,toe,far)/count).toBeGreaterThan(.9);
  const m=trunnionStressMesh(q,false);expect(trunnionElements(q,m.localJunctionElementSizeM!,m.maxElementSizeM!)).toBeLessThan(29_000);expect(m.localJunctionElementSizeM!).toBeGreaterThan(1.6*q.wallM);
  const full={...q,wallM:T},w=trunnionStressMesh(full,false);expect(w.localJunctionElementSizeM).toBeCloseTo(.015,6);
 });
 it("solves pressure in a shell without a pad only",()=>{
  expect(closedTrunnionProjection(node(),study(setup(node(),{W:1},true)))).toBeCloseTo(.2,12);
  const padded=node({padUnrolledWidthM:.06,repadThicknessM:.00927});
  expect(()=>closedTrunnionProjection(padded,study(setup(padded,{W:1},true)))).toThrow(/needs 3D Solid Tet10/);expect(closedTrunnionProjection(padded,study(setup(padded,{W:1})))).toBeCloseTo(.2,12);
  const s=study(setup(node(),{W:1},true));expect(closedTrunnionProjection(node(),{...s,loads:s.loads.map(l=>l.kind==="pressure"?{...l,id:"other"}:l)})).toBeUndefined();
 });
 const shell=()=>{
  const n=node(),doc={...createDefaultDocument(),nodes:{T:n}},fe=withPipeWall(doc,n,WALL).nodes.T,p={...nozzleMeshProfile(fe)!,trunnionProjectionM:.2};
  return {n,fe,p,mesh:withPipeBore(trunnionShellMesh(p,{preset:"custom",elementOrder:1,formulation:"shell_5dof",localJunctionElementSizeM:.006,maxElementSizeM:.03,curvatureRefinement:true}),trunnionPipe(p),TRUNNION_BORE_FACE)};
 };
 it("presses on the whole shell bore, under the trunnion too, and not on the trunnion",()=>{
  const {p,mesh}=shell(),g=mesh.physicalGroups.find(g=>g.name===`face_${TRUNNION_BORE_FACE}`)!,xyz=mesh.nodeCoordsF64,R=OD/2-WALL/2;let area=0,below=0;
  for(let i=0;i<g.surfaceTris!.length;i+=3){const q=[0,1,2].map(k=>{const n=g.surfaceTris![i+k];return [xyz[3*n],xyz[3*n+1],xyz[3*n+2]] as Vec3;}),u=q[1].map((v,k)=>v-q[0][k]),v=q[2].map((x,k)=>x-q[0][k]);area+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;const c=[0,1,2].map(k=>(q[0][k]+q[1][k]+q[2][k])/3);if(c[1]>0&&Math.hypot(c[0]-.6,c[2])<.05)below++;}
  expect(area/(2*Math.PI*R*1.2)).toBeCloseTo(1,2);expect(below).toBeGreaterThan(20);expect(g.qualifiedCylinder!.innerRadiusM).toBeCloseTo(trunnionPipe(p).innerRadiusM,12);
 });
 it("reports eight readings, the movement of the trunnion end and the pull at the pipe ends",()=>{
  const {n,fe,mesh}=shell(),count=mesh.nodeCoordsF64.length/3,u=new Float32Array(3*count),s=setup(n,{W:1000},true).trunnionHotspot!;for(let i=0;i<count;i++)u[3*i+1]=-2e-6;
  const elements=mesh.boundaryTriIndices.length/3,t=new Float32Array(6*elements);for(let e=0;e<elements;e++)t[6*e]=40e6;
  const r=sampleTrunnionHotspots(fe,s,mesh as VolumeMeshPayload,{nodalDisplacementF32:u,nodalStressTensorPaF32:new Float32Array(6*count),shellElementSurfaceTensors:{top:t,bottom:t}} as unknown as FeaResultPayload,"linear_static");
  expect(r.rows.map(q=>q.location)).toEqual(["Au","Al","Bu","Bl","Cu","Cl","Du","Dl"]);expect(r.tip!.towardUm).toBeCloseTo(2,4);expect(r.tip!.tiltAlongUrad!).toBeCloseTo(0,3);
  expect(r.endPullN!/(40e6*2*Math.PI*(OD/2-WALL/2)*WALL)).toBeCloseTo(1,2);
  const text=trunnionLoadReport(s,r);expect(text).toContain("Trunnion loads: W 1000 N");expect(text).toContain("6.111 mm");expect(text).toContain("5.000 MPa");
 });
 it("keeps the choices of an applied study and drops what the drawing no longer has",()=>{
  const s=setup(node(),{W:1},true,true,false).trunnionHotspot;expect(serviceOf(s)).toEqual({wall:true,pressure:true,endThrust:false});
  expect(shoeService(serviceOf(s),node({designPressurePa:0,corrosionAllowanceM:0,millTolerancePct:undefined}),MATERIAL)).toEqual({reducedWall:false});expect(s!.geometryKey).toBe(attachmentGeometryKey(node()));
 });
});
