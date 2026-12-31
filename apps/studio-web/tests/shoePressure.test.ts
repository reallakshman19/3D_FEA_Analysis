import {describe,it,expect} from "vitest";
import {SHOE_BORE_FACE,attachmentGeometryKey,createDefaultDocument,defaultShoe,shoeDesign,shoeEndStretch,shoeSetupIntact,type FeaResultPayload,type FeaStudySpec,type ShoeDimensions,type SolidNode,type VolumeMeshPayload} from "@g3d/core-contracts";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";
import {withPipeBore} from "../../../packages/mesher-gmsh/src/pipeBore";
import {buildRustGeneralShellConfig} from "../../../packages/solver-fea/src/rustConfigAdapter";
import {assertShoePressure,withPipeWall} from "../src/app/shoeAnalysisModel";
import {pipeEndPull} from "../src/app/shoeEndPull";
import {assertShoeMatchesDimensions} from "../src/ui/shoeGeometryMatch";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {assertShoeLoadRoute} from "../src/app/shoeRoute";
import {shoeStudyResult} from "../src/app/shoeStudyResult";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {serviceOf,shoeService} from "../src/ui/ShoeServiceFields";
import {shoeLoadReport} from "../src/ui/shoeLoadReport";
import {shoeSetup} from "../src/ui/shoeSetup";
import {shoeStressMesh} from "../src/ui/shoeStressMesh";
import {chooseShoeLayout,setShoePad} from "../src/ui/shoePartsEdit";

const coarse={preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.012} as const,steel={youngsModulusPa:200e9,poissonsRatio:.3};
const two=setShoePad(chooseShoeLayout(defaultShoe(),"two-webs"),false),WALL=.00927*.875-.002;
function build(shoe:ShoeDimensions,design:{designPressurePa?:number;corrosionAllowanceM?:number;millTolerancePct?:number}={designPressurePa:5e6,corrosionAllowanceM:.002,millTolerancePct:12.5}){
 const s={...makeDefaultPvSpec("pipe_shoe"),shoe,...design},d=createDefaultDocument("w","w");for(const n of buildPvSolidNodes(s,"shoe").nodes)d.nodes[n.id]=n;d.rootNodeIds=["shoe"];return d;}
const node=(shoe=two)=>build(shoe).nodes.shoe,closed={reducedWall:true,pressure:{endThrust:true,material:steel}};
const study=(n:SolidNode,s:ReturnType<typeof shoeSetup>)=>({id:"s",name:"s",analysisType:"linear_static",targetNodeIds:[n.id],meshSettings:coarse,...s}) as unknown as FeaStudySpec;

describe("Shoe pressure and reduced wall",()=>{
 it("works out the wall left, and keeps the old setup when neither is asked for",()=>{
  expect(shoeDesign(node().metadata)).toMatchObject({pressurePa:5e6,corrosionM:.002,millTolerancePct:12.5,nominalM:.00927});expect(shoeDesign(node().metadata).wallM).toBeCloseTo(WALL,12);
  const s=shoeSetup(node(),{W:1000});expect(s.constraints.map(c=>[c.id,c.kind])).toEqual([["shoe_end_clamps","fixed"],["shoe_base_rigid","rigid_ring"]]);
  expect(s.loads.map(l=>l.id)).toEqual(["shoe_source_force"]);expect(s.shoeStudy).not.toHaveProperty("wallM");expect(s.shoeStudy).not.toHaveProperty("pressure");
 });
 it("thins the pipe from the bore only and leaves the user's model alone",()=>{
  const doc=build(two),before=JSON.stringify(doc),fe=withPipeWall(doc,doc.nodes.shoe,WALL),a=shoeMeshProfile(doc.nodes.shoe)!,b=shoeMeshProfile(fe.nodes.shoe)!;
  expect(JSON.stringify(doc)).toBe(before);expect(b.hostThicknessM).toBeCloseTo(WALL,12);expect(b.innerRadiusM+b.hostThicknessM).toBeCloseTo(a.innerRadiusM+a.hostThicknessM,12);expect(b.dimensions).toEqual(a.dimensions);
  expect(()=>assertShoeMatchesDimensions(fe,fe.nodes.shoe)).not.toThrow();expect(()=>withPipeWall(doc,doc.nodes.shoe,.02)).toThrow(/not above the drawn wall/);expect(()=>withPipeWall(doc,doc.nodes.shoe,0)).toThrow(/above zero/);
  const bore=(d:typeof doc)=>{const n=d.nodes.shoe_bore;return n.type==="primitive"&&n.op.kind==="cylinder"?n.op.radiusTop:NaN;};expect(bore(fe)-bore(doc)).toBeCloseTo(.00927-WALL,12);
 });
 it("refuses a wall that is used up, a missing pressure and a changed material",()=>{
  expect(()=>shoeSetup(build(two,{corrosionAllowanceM:.01}).nodes.shoe,{W:1},undefined,{reducedWall:true})).toThrow(/whole pipe wall/);
  expect(()=>shoeSetup(build(two,{designPressurePa:0}).nodes.shoe,{W:1},undefined,closed)).toThrow(/design pressure/);
  const s=shoeSetup(node(),{W:1},undefined,closed).shoeStudy!;expect(()=>assertShoePressure(s,steel)).not.toThrow();expect(()=>assertShoePressure(s,{...steel,poissonsRatio:.29})).toThrow(/material changed/);
 });
 it("holds the ends so the wall carries the closed-end thrust, or leaves it to the anchors",()=>{
  const s=shoeSetup(node(),{},undefined,closed),ro=.136525,ri=ro-WALL,far=s.constraints.find(c=>c.id==="shoe_end_far");
  expect(s.shoeStudy).toMatchObject({direction:"combined",forceN:0,wallM:expect.closeTo(WALL,12)});expect(s.loads.map(l=>l.id)).toEqual(["shoe_bore_pressure"]);
  const stress=5e6*ri**2/(ro**2-ri**2),stretch=stress*(1-.6)/200e9*.95;expect(shoeEndStretch(ri,WALL,.95,5e6,200e9,.3)).toBeCloseTo(stretch,12);expect(far).toMatchObject({kind:"prescribed",valueM:expect.closeTo(stretch/2,10)});
  const anchored=shoeSetup(node(),{W:1},undefined,{pressure:{endThrust:false,material:steel}});expect(anchored.shoeStudy!.pressure!.stretchM).toBe(0);expect(anchored.shoeStudy).not.toHaveProperty("wallM");
  expect(()=>shoeSetup(node(),{})).toThrow(/at least one/);
  for(const x of [s,anchored])expect(shoeSetupIntact(study(node(),x),two.heightM)).toBe(true);expect(shoeSetupIntact({...study(node(),s),loads:[]},two.heightM)).toBe(false);
 });
 it("pushes on the real inside radius, evenly, and lets the shell ends swell",()=>{
  const doc=build(two);(doc.materials as Record<string,unknown>)[(doc.nodes.shoe as {materialId:string}).materialId]={engineering:{...steel,densityKgM3:7850,yieldStrengthPa:250e6}};
  const s=study(doc.nodes.shoe,shoeSetup(doc.nodes.shoe,{},undefined,closed)),fe=withPipeWall(doc,doc.nodes.shoe,WALL),p=shoeMeshProfile(fe.nodes.shoe)!;
  const plain=unpaddedShoeShellMesh(p,coarse),mesh=withPipeBore(plain,p,SHOE_BORE_FACE),config=buildRustGeneralShellConfig(fe,s,mesh);
  const load=config.loads[0] as {kind:string;surface_tris:number[];pressure_pa:number;along_normal:boolean;reference_coords:number[]},c=load.reference_coords,net=[0,0,0];let push=0;
  expect(load).toMatchObject({kind:"pressure",pressure_pa:5e6,along_normal:true});
  for(let i=0;i<load.surface_tris.length;i+=3){
   const [q,u,v]=load.surface_tris.slice(i,i+3).map(n=>c.slice(3*n,3*n+3)),d=u.map((x,k)=>x-q[k]),e=v.map((x,k)=>x-q[k]),a=[d[1]*e[2]-d[2]*e[1],d[2]*e[0]-d[0]*e[2],d[0]*e[1]-d[1]*e[0]].map(x=>x/2);
   a.forEach((x,k)=>{net[k]+=x;});push+=a[1]*(q[1]+u[1]+v[1])+a[2]*(q[2]+u[2]+v[2]);
  }
  // Outward everywhere: the sum of area·position is 3·r·(2πrL), a little less for flat facets.
  net.forEach(x=>expect(Math.abs(x)).toBeLessThan(1e-9));expect(push/(3*p.innerRadiusM*2*Math.PI*p.innerRadiusM*p.lengthM)).toBeCloseTo(1,1);expect(push).toBeGreaterThan(0);
  const kinds=(config.constraints as {kind:string;direction?:number[];value_m?:number}[]);expect(kinds.filter(k=>k.kind==="prescribed_displacement"&&k.value_m!==0)).toHaveLength(2);expect(kinds.some(k=>k.kind==="fixed")).toBe(false);
 });
 it("measures the pull at the pipe ends from the solved stress",()=>{
  const p=shoeMeshProfile(node())!,mesh:VolumeMeshPayload=unpaddedShoeShellMesh(p,coarse),n=mesh.boundaryTriIndices.length/3,t=new Float32Array(6*n);for(let e=0;e<n;e++)t[6*e]=40e6;
  const pull=pipeEndPull(p,mesh,{shellElementSurfaceTensors:{top:t,bottom:t}} as unknown as FeaResultPayload,["face_950001","face_950002"])!;expect(pull/(40e6*2*Math.PI*(p.innerRadiusM+p.hostThicknessM/2)*p.hostThicknessM)).toBeCloseTo(1,2);
 });
 it("claims no CalculiX comparison with pressure, and says what was in the model",async()=>{
  const n=node(),s=study(n,shoeSetup(n,{W:1000},undefined,closed)),p=shoeMeshProfile(n)!,mesh=unpaddedShoeShellMesh(p,coarse),zero=new Float32Array(mesh.nodeCoordsF64.length),t=new Float32Array(2*mesh.boundaryTriIndices.length);
  const r=await shoeStudyResult(p,s,mesh,{nodalDisplacementF32:zero,shellElementSurfaceTensors:{top:t,bottom:t}} as unknown as FeaResultPayload,true,steel);
  expect(r).not.toHaveProperty("benchmark");expect(r).not.toHaveProperty("setupChanged");expect(r.endPullN).toBe(0);
  expect(shoeLoadReport(s.shoeStudy,r)).toMatch(/6\.111 mm, after corrosion.*5\.000 MPa, with closed-end thrust/);expect(shoeLoadReport(shoeSetup(n,{W:1}).shoeStudy,r)).toMatch(/as drawn\. No pressure/);
 });
 it("refuses a padded shell with pressure, where the shell misses the pad-edge stress",()=>{
  const padded=setShoePad(two,true);expect(()=>assertShoeLoadRoute(padded,true,undefined,true)).toThrow(/Tet10/);for(const [d,shell,on] of [[padded,true,false],[padded,false,true],[two,true,true]] as const)expect(()=>assertShoeLoadRoute(d,shell,undefined,on)).not.toThrow();
 });
 it("reopens the applied choice and uses only data that is entered",()=>{
  expect(serviceOf(undefined)).toEqual({wall:false,pressure:false,endThrust:true});const s=shoeSetup(node(),{W:1},undefined,closed);expect(serviceOf(s.shoeStudy)).toEqual({wall:true,pressure:true,endThrust:true});expect(s.shoeStudy!.geometryKey).toBe(attachmentGeometryKey(node()));
  const on={wall:true,pressure:true,endThrust:true},empty=build(two,{designPressurePa:0,corrosionAllowanceM:0}).nodes.shoe;expect(shoeService(on,empty,steel)).toEqual({reducedWall:false});expect(()=>shoeService(on,node(),undefined)).toThrow(/material/);
  expect(shoeStressMesh(two,{outerRadiusM:.136525,wallM:.00927,lengthM:.95},WALL,false).localJunctionElementSizeM).toBe(.0085);
 });
});
