import {describe,it,expect} from "vitest";
import {calculateShoeHand,createDefaultDocument,defaultShoe,parseShoeLoads,shoeBenchmarkRows,shoePipeMoments,type FeaResultPayload,type FeaStudySpec,type ShoeDimensions,type ShoeHandInput,type ShoeLoads,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {SHOE_PARTS_REFERENCE} from "../../../packages/core-contracts/src/shoePartsReferenceData";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";
import {shoeShellMesh} from "../../../packages/mesher-gmsh/src/shoeShellMesh";
import {buildRustGeneralShellConfig} from "../../../packages/solver-fea/src/rustConfigAdapter";
import {shoeBaseMotion} from "../src/app/shoeBaseMotion";
import {assertShoeLoadRoute} from "../src/app/shoeRoute";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {shoeStudyResult} from "../src/app/shoeStudyResult";
import {sampleShoeStress} from "../src/app/shoeStressSampling";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {completeShoeLoads,shoeLoadForm} from "../src/ui/ShoeLoadFields";
import {shoeLoadReport} from "../src/ui/shoeLoadReport";
import {shoeSetup} from "../src/ui/ShoeStudyPanel";
import {chooseShoeLayout,setShoeCounts,setShoePad} from "../src/ui/shoePartsEdit";

const coarse={preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.012} as const,steel={youngsModulusPa:200e9,poissonsRatio:.3};
function build(shoe:ShoeDimensions){const s={...makeDefaultPvSpec("pipe_shoe"),shoe},d=createDefaultDocument("w","w");for(const n of buildPvSolidNodes(s,"shoe").nodes)d.nodes[n.id]=n;d.rootNodeIds=["shoe"];return d;}
const node=(shoe:ShoeDimensions)=>build(shoe).nodes.shoe,profile=(shoe:ShoeDimensions)=>shoeMeshProfile(node(shoe))!;
const two=setShoePad(chooseShoeLayout(defaultShoe(),"two-webs"),false),oneWeb=setShoePad(setShoeCounts(defaultShoe(),1,0),false);
const parts=(shoe:ShoeDimensions,l:Partial<ShoeLoads>)=>{const s=shoeSetup(node(shoe),l),f=s.loads.find(x=>x.kind==="force"),m=s.loads.find(x=>x.kind==="wrench");return {s,force:f?.kind==="force"?f.vectorN:null,moment:m?.kind==="wrench"?m.momentNm:null};};
const close=(a:readonly number[]|null,b:readonly number[])=>{expect(a).not.toBeNull();b.forEach((v,k)=>expect(a![k]).toBeCloseTo(v,7));};
/** Gives every node one rigid motion about the load point. */
function rigid(shoe:ShoeDimensions,mesh:VolumeMeshPayload,a:Vec3,w:Vec3){
 const p=profile(shoe),c=[p.origin[0]+p.lengthM/2,p.origin[1]+p.innerRadiusM+p.hostThicknessM+shoe.heightM,p.origin[2]],u=new Float32Array(mesh.nodeCoordsF64.length);
 for(let i=0;i<u.length;i+=3){const [x,y,z]=[0,1,2].map(k=>mesh.nodeCoordsF64[i+k]-c[k]);u[i]=a[0]+w[1]*z-w[2]*y;u[i+1]=a[1]+w[2]*x-w[0]*z;u[i+2]=a[2]+w[0]*y-w[1]*x;}
 return u;
}
const cap=(m:VolumeMeshPayload)=>m.physicalGroups.find(g=>g.name==="face_950003")!.nodeIndices;

describe("Shoe forces and moments",()=>{
 it("puts all six loads on the base with their signs",()=>{
  const {s,force,moment}=parts(two,{W:1000,WL:200,WC:-300,ML:40,MC:50,MT:60});
  close(force,[200,-1000,-300]);close(moment,[50,60,-40]);expect(s.shoeStudy).toMatchObject({direction:"combined"});expect(s.shoeStudy!.forceN).toBeCloseTo(Math.hypot(1000,200,300),9);
 });
 it("tilts the shoe the same way as the matching force does",()=>{
  // r × F for a force at the shoe base, taken about the pipe surface.
  const h=two.heightM,cross=(f:number[])=>[h*f[2],0,-h*f[0]];
  close(parts(two,{ML:1000*h}).moment,cross([1000,0,0]));close(parts(two,{MC:1000*h}).moment,cross([0,0,1000]));
 });
 it("turns a force above or below the base into the right extra moment",()=>{
  const l={WL:100,WC:50,heightM:.35};close(parts(two,l).moment,[50*.15,0,-100*.15]);
  const full=parseShoeLoads(l,two.heightM);expect(shoePipeMoments(full).ML).toBeCloseTo(35,9);expect(shoePipeMoments(full).MC).toBeCloseTo(17.5,9);
  expect(parts(two,{WL:100}).moment).toBeNull();expect(parts(two,{W:100,heightM:.35}).moment).toBeNull();
 });
 it("keeps a single force as it was, and names a single moment",()=>{
  const one=parts(two,{WC:1000}).s;expect(one.shoeStudy).toMatchObject({direction:"across",forceN:1000,unitDirection:[0,0,1]});expect(one.loads.map(l=>l.id)).toEqual(["shoe_source_force"]);
  expect(parts(two,{W:-500}).s.shoeStudy).toMatchObject({direction:"toward",forceN:-500,unitDirection:[0,-1,0]});
  const m=parts(two,{MT:80}).s;expect(m.shoeStudy).toMatchObject({direction:"MT",forceN:0});expect(m.loads.map(l=>l.id)).toEqual(["shoe_source_moment"]);
 });
 it("refuses blank, empty and buried loads",()=>{
  expect(()=>shoeSetup(node(two),{})).toThrow(/at least one/);expect(()=>shoeSetup(node(two),{W:NaN})).toThrow(/every shoe load/);expect(()=>shoeSetup(node(two),{W:1,heightM:0})).toThrow(/above the pipe/);
  expect(completeShoeLoads({W:1,WL:0,WC:0,ML:0,MC:undefined,MT:0},.2)).toBeNull();
 });
 it("reopens applied loads, older one-force studies and a changed shoe height",()=>{
  const a=parts(two,{W:5,MT:7,heightM:.3}).s.shoeStudy!;expect(shoeLoadForm(a,a.geometryKey,.2)).toMatchObject({W:5,MT:7,heightM:.3});expect(shoeLoadForm(a,"other",.2).heightM).toBeUndefined();
  expect(shoeLoadForm({geometryKey:"k",direction:"along",forceN:250,unitDirection:[1,0,0]},"k",.2)).toMatchObject({W:0,WL:250,MT:0});
 });
});

describe("Moments in the shell solver",()=>{
 const config=(shoe:ShoeDimensions,l:Partial<ShoeLoads>)=>{const d=build(shoe),n=d.nodes.shoe;if(n.type==="boolean"||"materialId" in n)(d.materials as Record<string,unknown>)[(n as {materialId:string}).materialId]={engineering:{...steel,densityKgM3:7850,yieldStrengthPa:250e6}};
  const mesh=unpaddedShoeShellMesh(profile(shoe),coarse),study={id:"s",name:"s",analysisType:"linear_static",targetNodeIds:["shoe"],...shoeSetup(n,l),meshSettings:coarse} as unknown as FeaStudySpec;
  return {mesh,loads:buildRustGeneralShellConfig(d,study,mesh).loads as Array<{kind:string;node_index?:number;moment_nm?:number[];force_n?:number[]}>};};
 it("adds the moment as a load of its own and leaves the force as it was",()=>{
  const {loads}=config(two,{W:1000,MC:75,MT:20});expect(loads.map(l=>l.kind)).toEqual(["total_face_force","force_and_moment"]);close(loads[0].force_n!,[0,-1000,0]);close(loads[1].force_n!,[0,0,0]);close(loads[1].moment_nm!,[75,20,0]);
 });
 it("never drops a moment about a one-web shoe's own line",()=>{
  expect(()=>config(oneWeb,{MC:75})).toThrow(/single straight shell edge/);expect(config(oneWeb,{ML:75,MT:20}).loads).toHaveLength(1);
  const route=(l:Partial<ShoeLoads>,shell=true)=>()=>assertShoeLoadRoute(oneWeb,shell,parseShoeLoads(l,oneWeb.heightM));
  expect(route({MC:75})).toThrow(/MC, or with WC away/);expect(route({WC:1000,heightM:.3})).toThrow(/Tet10/);expect(route({WC:1000,ML:5,MT:5})).not.toThrow();expect(route({MC:75},false)).not.toThrow();
  expect(()=>assertShoeLoadRoute(two,true,parseShoeLoads({MC:75},two.heightM))).not.toThrow();
 });
});

describe("Movement and turn of the shoe base",()=>{
 it("recovers a known rigid motion at the load point",()=>{
  const mesh=unpaddedShoeShellMesh(profile(two),coarse),b=shoeBaseMotion(profile(two),mesh,rigid(two,mesh,[2e-6,-3e-6,4e-6],[5e-6,6e-6,-7e-6]),cap(mesh));
  close([b.towardUm,b.alongUm,b.acrossUm,b.tiltAlongUrad!,b.tiltAcrossUrad!,b.twistUrad!].map(v=>v/1e3),[3,2,4,7,5,6].map(v=>v/1e3));
 });
 it("does not invent the tilt that a single line cannot show",()=>{
  const mesh=unpaddedShoeShellMesh(profile(oneWeb),coarse),b=shoeBaseMotion(profile(oneWeb),mesh,rigid(oneWeb,mesh,[0,0,1e-6],[9e-6,2e-6,-3e-6]),cap(mesh));
  expect(b.tiltAcrossUrad).toBeNull();expect(b.tiltAlongUrad).toBeCloseTo(3,4);expect(b.twistUrad).toBeCloseTo(2,4);expect(b.acrossUm).toBeCloseTo(1,4);
 });
});

describe("CalculiX comparison",()=>{
 const solved=async(l:Partial<ShoeLoads>,extra:Partial<Pick<FeaStudySpec,"loads"|"constraints">>={})=>{
  const mesh=unpaddedShoeShellMesh(profile(two),coarse),s=shoeSetup(node(two),l),u=rigid(two,mesh,[1e-6,-3e-6,0],[0,0,-1e-5]);
  return shoeStudyResult(profile(two),{...s,loads:[...s.loads,...(extra.loads??[])],constraints:extra.constraints??s.constraints},mesh,{nodalDisplacementF32:u} as FeaResultPayload,true,steel);
 };
 const other={id:"ld_1",kind:"pressure",targets:[],pressurePa:1e6} as unknown as FeaStudySpec["loads"][number];
 it("is shown for one force or one moment, scaled to the load",async()=>{
  const w=await solved({W:2000});expect(w.benchmark?.rows[0]).toMatchObject({label:"Movement",value:expect.closeTo(3,4),reference:expect.closeTo(2*3.11466,6)});
  const m=await solved({ML:50});expect(m.benchmark?.rows[0]).toMatchObject({label:"Rotation",unit:"µrad",value:expect.closeTo(10,3),reference:expect.closeTo(9.96992/2,6)});expect(m.rotationUrad).toBeCloseTo(10,3);
 });
 it("is withheld for combined loads, an added load, a removed support or a raised force",async()=>{
  for(const r of [await solved({W:1000,ML:50}),await solved({WL:1000,heightM:.3})]){expect(r.benchmark).toBeUndefined();expect(r.setupChanged).toBeUndefined();expect(r.method).toMatch(/not benchmarked/);}
  for(const r of [await solved({W:1000},{loads:[other]}),await solved({W:1000},{constraints:[]})]){expect(r.benchmark).toBeUndefined();expect(r.setupChanged).toBe(true);expect(r.method).toMatch(/not benchmarked/);}
 });
 it("has all six loads for every layout and model, and none in the wrong units",()=>{
  const keys=Object.keys(SHOE_PARTS_REFERENCE.results);expect(keys).toHaveLength(36);
  for(const [k,v] of Object.entries(SHOE_PARTS_REFERENCE.results))expect(Object.keys(v)[0]).toBe(/\/M[LCT]$/.test(k)?"rotationUrad":"movementUm");
  expect(shoeBenchmarkRows(profile(two),{direction:"combined",forceN:1000},"shell",{movementUm:1},steel)).toBeNull();
 });
});

describe("Stress stations and report",()=>{
 it("reads both sides and both ends of the built-in shoe when loads are combined",()=>{
  const p=profile(defaultShoe()),mesh=shoeShellMesh(p,coarse),n=mesh.nodeCoordsF64.length/3*6,result={shellStressLayers:{top:{tensor:new Float32Array(n)},bottom:{tensor:new Float32Array(n)}}} as unknown as FeaResultPayload;
  const rows=sampleShoeStress(p,shoeSetup(node(defaultShoe()),{W:1000,MC:50}).shoeStudy!,mesh,result),ids=new Set(rows.map(r=>r.id));
  expect(ids.size).toBe(4+2+2+2);expect(rows).toHaveLength(20);expect(rows.every(r=>r.hotSpotMpa===0)).toBe(true);
 });
 it("writes the loads and the base motion",()=>{
  const s=shoeSetup(node(two),{W:1000,MT:20}).shoeStudy,text=shoeLoadReport(s,{movementUm:3,key:"",method:"",base:{towardUm:3,alongUm:0,acrossUm:0,tiltAlongUrad:1,tiltAcrossUrad:null,twistUrad:2}});
  expect(text).toMatch(/W 1000 N/);expect(text).toMatch(/MT 20 N·m/);expect(text).toMatch(/200\.0 mm above/);expect(text).toMatch(/not shown by a single-line base/);
 });
});

describe("Hand check with moments",()=>{
 const input:ShoeHandInput={plates:[{kind:"web",x:0,z:0,length:200,thickness:8,bothFaces:true}],outerDiameter:220,wall:12,corrosion:1,millTolerancePct:10,height:80,leg:5,W:1000,WL:2000,WC:3000,pressure:.4,Sc:120,Sh:100,factorCold:0,factorHot:1.5,totalLimit:true,thermal:false,shoeAllowable:120};
 it("adds a moment to force × height with its sign",()=>{
  const more=calculateShoeHand({...input,ML:2000*80,MC:-3000*80}),same=calculateShoeHand({...input,WL:4000,WC:0});expect(more.shoe).toEqual(same.shoe);expect(more.weld).toEqual(same.weld);expect(calculateShoeHand({...input,ML:0,MC:0,MT:0})).toEqual(calculateShoeHand(input));
 });
 it("adds weld shear from twist on the closed weld outline",()=>{
  const L=200,t=8,I=2*(L**3/12+t*(L/2)**2+t**3/12+L*(t/2)**2),shear=1e5*Math.hypot(L/2,t/2)/(I*5/Math.SQRT2),plain=calculateShoeHand(input),r=calculateShoeHand({...input,MT:-1e5});
  expect(r.weld.twist).toBeCloseTo(shear,9);expect(r.weld.ratio).toBeCloseTo(Math.hypot(plain.weld.ratio,shear/120),9);expect(r.shoe).toEqual(plain.shoe);expect(()=>calculateShoeHand({...input,MT:NaN})).toThrow();
 });
});
