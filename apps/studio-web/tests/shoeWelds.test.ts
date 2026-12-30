import {describe,it,expect,vi} from "vitest";
import {PAD_WELD,createDefaultDocument,defaultShoe,matchShoeBenchmark,parseShoe,shoeBeadError,shoeBenchmarkRows,shoeJoints,type FeaResultPayload,type FeaStudySpec,type Generic3dDocument,type ShoeCarrier,type ShoeDimensions,type ShoeStudySettings,type SolidKernelPort,type VolumeMeshPayload} from "@g3d/core-contracts";
import {SHOE_PARTS_REFERENCE} from "../../../packages/core-contracts/src/shoePartsReferenceData";
import {exportQuadraticShoe} from "../src/app/quadraticSpoolBridge";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {isPadStation,shoeStationFrame,shoeStations,stationPoint} from "../src/app/shoeStations";
import {createSimulationBridge} from "../src/app/simulationBridge";
import {sampleUnpaddedShoeStress} from "../src/app/unpaddedShoeStress";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {chooseShoeLayout,setShoeBeads,setShoeCounts,setShoePad,setShoeWeld} from "../src/ui/shoePartsEdit";
import {editedShoeParts} from "../src/ui/shoeGeometryMatch";
import {shoeSetup} from "../src/ui/shoeSetup";
import {shoeStressMesh} from "../src/ui/shoeStressMesh";
import {SHOE_STARTERS} from "../src/ui/shoeStarters";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";
import {shoeShellMesh} from "../../../packages/mesher-gmsh/src/shoeShellMesh";
import {configureShoeField,shoeEndBalls,shoeWeldBalls} from "../../../packages/mesher-gmsh/src/shoeMeshField";

const carrier:ShoeCarrier={outerRadiusM:.136525,wallM:.00927,lengthM:.95},steel={youngsModulusPa:200e9,poissonsRatio:.3};
const two=(pad:boolean)=>setShoePad(chooseShoeLayout(defaultShoe(),"two-webs"),pad);
function build(shoe:ShoeDimensions){const s={...makeDefaultPvSpec("pipe_shoe"),shoe},d=createDefaultDocument("w","w");for(const n of buildPvSolidNodes(s,"shoe").nodes)d.nodes[n.id]=n;d.rootNodeIds=["shoe"];return d;}
const profile=(shoe:ShoeDimensions)=>shoeMeshProfile(build(shoe).nodes.shoe)!;
const joint=(d:ShoeDimensions,id:string)=>shoeJoints(d,carrier).find(j=>j.id===id)!;
const coarse={preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.01} as const;

describe("Weld type and length",()=>{
 it("one side keeps the outward face only; full penetration follows the plate centreline without a leg",()=>{
  const all=joint(two(true),"web-2-base"),one=joint(setShoeWeld(two(true),"web-2-base",{type:"one-side"}),"web-2-base"),cjp=joint(setShoeWeld(two(true),"web-2-base",{type:"groove"}),"web-2-base");
  expect(all.runs).toHaveLength(5);expect(one.lengthM).toBeCloseTo(.3,9);expect(one.lines[0][0][2]).toBeCloseTo(.065,9);
  expect(joint(setShoeWeld(two(true),"web-1-base",{type:"one-side"}),"web-1-base").lines[0][0][2]).toBeCloseTo(-.065,9);
  expect(cjp.legM).toBe(0);expect(cjp.lengthM).toBeCloseTo(.29,9);expect(cjp.lines.every(l=>l.every(p=>Math.abs(p[2]-.06)<1e-9))).toBe(true);
  expect(joint(setShoeWeld(two(true),"web-2-gusset-3",{type:"one-side"}),"web-2-gusset-3").runs).toHaveLength(1);
 });
 it("shortens every run about its middle and never exceeds the joint",()=>{
  const j=joint(setShoeWeld(two(true),PAD_WELD,{lengthM:.7}),PAD_WELD);expect(j.fullLengthM).toBeCloseTo(1.4,9);expect(j.lengthM).toBeCloseTo(.7,9);
  const side=j.runs.find(r=>r.along==="x");expect(side).toMatchObject({x0:.375,x1:.575});
  expect(joint(setShoeWeld(two(true),PAD_WELD,{lengthM:9}),PAD_WELD).lengthM).toBeCloseTo(1.4,9);
 });
 it("stores only overrides, survives saving, and rejects damaged settings",()=>{
  const d=setShoeBeads(setShoeWeld(two(true),"web-1-base",{type:"one-side",legM:.008,lengthM:.1}),true);
  expect(parseShoe(JSON.stringify(d))).toEqual(d);
  expect(setShoeBeads(setShoeWeld(d,"web-1-base",{type:"fillet",legM:null,lengthM:null}),false).welds).toEqual({});
  const bad=(welds:unknown)=>()=>parseShoe(JSON.stringify({...two(true),welds}));
  expect(bad({type:{a:"spot"}})).toThrow(/weld/);expect(bad({lengthM:{a:0}})).toThrow(/weld/);expect(bad({beads:"yes"})).toThrow(/weld/);
 });
});

describe("Solid weld beads",()=>{
 it("adds one solid per run to the shoe and still passes the hand-edit check",()=>{
  const doc=build(setShoeBeads(two(true),true)),union=doc.nodes.shoe_union,runs=shoeJoints(two(true),carrier).reduce((s,j)=>s+j.runs.length,0);
  expect(union.type==="boolean"&&union.operandIds.filter(i=>i.includes("_bead_")).length).toBe(runs);expect(editedShoeParts(doc,doc.nodes.shoe)).toEqual([]);
  const off=build(setShoeWeld(setShoeBeads(two(true),true),PAD_WELD,{on:false}));expect(Object.keys(off.nodes).some(k=>k.includes("bead_pad-pipe"))).toBe(false);
  const cjp=build(setShoeWeld(setShoeBeads(two(true),true),"web-1-base",{type:"groove"}));expect(Object.keys(cjp.nodes).some(k=>k.includes("bead_web-1-base"))).toBe(false);
 });
 it("explains beads that cannot fit",()=>{
  const err=(d:ShoeDimensions)=>shoeBeadError(setShoeBeads(d,true),carrier);expect(err(two(true))).toBeNull();expect(shoeBeadError({...two(true),weldLegM:0},carrier)).toBeNull();
  expect(err({...two(true),weldLegM:0})).toMatch(/at least 1 mm/);expect(err(setShoeWeld(two(true),PAD_WELD,{legM:.01}))).toMatch(/smaller than the pad thickness/);
  expect(err({...two(true),padArcWidthM:.13})).toMatch(/runs off the pad/);
 });
 it("is refused by the shell, Tet4 and the quarter-model export, and accepted by Tet10",async()=>{
  const run=(shoe:ShoeDimensions,formulation:string,elementOrder=2)=>{const d=build(shoe),study={id:"s",name:"s",analysisType:"linear_static",targetNodeIds:["shoe"],...shoeSetup(d.nodes.shoe,{W:1000}),meshSettings:{preset:"draft",elementOrder,curvatureRefinement:true,formulation}} as unknown as FeaStudySpec;
   return createSimulationBridge({exportBRep:vi.fn(async()=>{throw Error("REACHED CAD EXPORT");})} as unknown as SolidKernelPort).runStudy(d,study,()=>{});};
  const beads=setShoeBeads(two(true),true);
  await expect(run(beads,"shell_5dof")).rejects.toThrow(/solid weld beads/);await expect(run(beads,"tet10",1)).rejects.toThrow(/requires Tet10/);await expect(run(beads,"tet10")).rejects.toThrow("REACHED");
  const d=build(setShoeBeads(defaultShoe(),true)),n=d.nodes.shoe;if(n.type==="boolean")(d.materials as Record<string,unknown>)[n.materialId]={engineering:steel};
  await expect(exportQuadraticShoe({} as SolidKernelPort,d as Generic3dDocument,"shoe",{} as never)).rejects.toThrow(/no weld beads/);
 });
});

describe("Pad in the shell model",()=>{
 const thick=(m:VolumeMeshPayload,t:number)=>{let a=0;const x=m.nodeCoordsF64,tri=m.boundaryTriIndices;m.shellMeta!.elementThicknessesM!.forEach((h,i)=>{if(Math.abs(h-t)>1e-9)return;const p=[0,1,2].map(k=>[0,1,2].map(c=>x[3*tri[3*i+k]+c])),u=p[1].map((v,k)=>v-p[0][k]),v=p[2].map((w,k)=>w-p[0][k]);a+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;});return a;};
 it("thickens exactly the pad area, like the qualified type E pad shell",()=>{
  const parts=unpaddedShoeShellMesh(profile({...setShoeCounts(setShoePad(defaultShoe(),true),1,2)}),coarse),own=shoeShellMesh(profile(defaultShoe()),coarse);
  expect(parts.qualityStats.invertedElementCount).toBe(0);
  expect(thick(parts,.01854)/thick(own,.01854)).toBeCloseTo(1,3);expect(thick(parts,.01)/thick(own,.01)).toBeCloseTo(1,3);
  expect(thick(parts,.01854)).toBeCloseTo(.4*.3*(.13189/.136525),4);
 });
 it("refuses a pad that leaves no pipe around it",()=>{expect(()=>unpaddedShoeShellMesh(profile({...two(true),padLengthM:.94}),coarse)).toThrow(/no pipe wall/);});
});

describe("Weld stress stations on a pad",()=>{
 const p=profile(two(true)),study={geometryKey:"t",direction:"across",forceN:1000,unitDirection:[0,0,1]} as ShoeStudySettings;
 it("reads plate toes with pipe plus pad, and the pad edge with the pipe wall",()=>{
  for(const solid of [false,true]){
   const frame=shoeStationFrame(p,solid),rows=shoeStations(p,[.475,.55],[0,.05],undefined,solid),web=rows.find(r=>r.id.startsWith("P2-end-axial-1"))!,end=rows.find(r=>r.id.startsWith("PAD-end-axial-1-"))!,side=rows.find(r=>r.id.startsWith("PAD-side-hoop-1-"))!;
   expect(web.toeXM).toBeCloseTo(.475+.15+.006,9);expect(stationPoint(p,frame,web,1)[0]-web.toeXM).toBeCloseTo(.01854,9);
   expect(stationPoint(p,frame,web,1)[1]).toBeCloseTo(Math.asin(.06/(solid?.145795:.13189)),9);
   expect(end.toeXM).toBeCloseTo(.681,9);expect(stationPoint(p,frame,end,1)[0]-end.toeXM).toBeCloseTo(.00927,9);expect(isPadStation(p,end)).toBe(true);
   expect(side.toeXM).toBeCloseTo(.475,9);expect(side.toeArcM/frame.padR).toBeCloseTo(.3/(2*.136525)+.006/frame.padR,9);
  }
 });
 it("follows a joint's own leg",()=>{const q=profile(setShoeWeld(two(true),"web-2-base",{legM:.01}));expect(shoeStations(q,[],[]).find(r=>r.id.startsWith("P2-end-axial-1"))!.toeXM).toBeCloseTo(.635,9);});
 it("recovers a linear stress field exactly, also on the centre lines where the mesh mirrors",()=>{
  const m=unpaddedShoeShellMesh(p,coarse),R=.13189,n=m.boundaryTriIndices.length,a=new Float32Array(2*n),b=new Float32Array(2*n),x=m.nodeCoordsF64;
  const at=(px:number,arc:number)=>1e6*(3+40*(px-.475)+25*arc);
  for(let i=0;i<n;i+=3){const ids=Array.from(m.boundaryTriIndices.slice(i,i+3)),px=ids.reduce((s,k)=>s+x[3*k],0)/3,arcs=ids.map(k=>R*Math.atan2(x[3*k+2],x[3*k+1])),s=at(px,arcs.reduce((q,v)=>q+v,0)/3);a.set([s,s,s,0,0,0],2*i);b.set([-s,-s,-s,0,0,0],2*i);}
  const rows=sampleUnpaddedShoeStress(p,study,m,{shellElementSurfaceTensors:{top:a,bottom:b}} as FeaResultPayload),side=rows.filter(r=>r.face==="top"&&/^PAD-side-hoop-1-475|^PAD-end-axial-1-681.000-0.000|^P2-side/.test(r.id));
  expect(side.length).toBeGreaterThan(3);
  for(const r of side)expect(r.hotSpotMpa!).toBeCloseTo(at(r.station!.toeXM,r.station!.toeArcM)/1e6,2);
 });
 it("never blends the pad wall with the bare pipe wall",()=>{
  const m=unpaddedShoeShellMesh(p,coarse),n=m.boundaryTriIndices.length,a=new Float32Array(2*n),b=new Float32Array(2*n);
  m.shellMeta!.elementThicknessesM!.forEach((h,i)=>{const s=Math.abs(h-.01854)<1e-9?20e6:Math.abs(h-.00927)<1e-9?5e6:900e6;a.set([s,s,s,0,0,0],6*i);b.set([-s,-s,-s,0,0,0],6*i);});
  const rows=sampleUnpaddedShoeStress(p,study,m,{shellElementSurfaceTensors:{top:a,bottom:b}} as FeaResultPayload);
  expect(rows.some(r=>r.id.startsWith("PAD"))).toBe(true);expect(rows.some(r=>r.id.startsWith("P1-side"))).toBe(true);
  for(const r of rows){expect(r.hotSpotMpa).not.toBeNull();expect(r.hotSpotMpa!).toBeCloseTo((isPadStation(p,r.station!)?5:20)*(r.face==="top"?1:-1),4);if(!isPadStation(p,r.station!))expect(r.localHotSpotMpa).toBeNull();}
 });
});

describe("Tet10 refinement at the welds",()=>{
 it("covers every weld toe and its stress reading points, wherever the shoe is placed",()=>{
  const p=profile(two(true)),balls=shoeWeldBalls(p,.012),near=(q:number[],room:number)=>Math.min(...balls.map(b=>Math.hypot(...b.centre.map((v,k)=>v-q[k]))/b.radiusM))/room;
  for(const j of shoeJoints(two(true),carrier).filter(j=>j.id===PAD_WELD||j.id.endsWith("-base")))for(const l of j.lines)for(const q of l)expect(near(q,.4)).toBeLessThan(1);
  const frame=shoeStationFrame(p,true);
  for(const s of shoeStations(p,[.475,.55],[0,.05],undefined,true)){const [x,a]=stationPoint(p,frame,s,1);expect(near([x,.127255*Math.cos(a),.127255*Math.sin(a)],1.35)).toBeLessThan(1);expect(near([x,.136525*Math.cos(a),.136525*Math.sin(a)],1)).toBeLessThan(1);}
  expect(shoeWeldBalls({...p,origin:[1,2,3]},.012)[0].centre).toEqual(balls[0].centre.map((v,k)=>v+[1,2,3][k]));
 });
 it("adds one graded ball per centre at the requested size",()=>{
  const sizes:number[]=[],gmsh={model:{mesh:{field:{add:()=>1,setNumber:(_:number,k:string,v:number)=>{if(k==="VIn")sizes.push(v);}}}}} as never,tags:number[]=[];
  // 12 mm at the pad edge, 13.2 mm at plates on the thicker wall, and small elements only at free ends.
  expect(configureShoeField(gmsh,profile(two(true)),.04,.012,tags)).toBeCloseTo(.00276,9);expect(tags.length).toBe(shoeWeldBalls(profile(two(true)),.012).length+8);expect([...new Set(sizes.map(v=>Number(v.toFixed(5))))].sort()).toEqual([.00276,.00552,.012,.0132]);
  expect(shoeEndBalls(profile(two(false)),.012).map(b=>Number(b.sizeM.toFixed(5)))).toEqual(Array(4).fill(.00276));
  expect(shoeStressMesh(two(true),carrier,.00927,false)).toEqual({preset:"custom",minElementSizeM:.006,maxElementSizeM:.04,localJunctionElementSizeM:.012});
  // A long shoe gets larger elements so that it still fits in the browser.
  const long=SHOE_STARTERS[1],c={outerRadiusM:long.outerDiameterM/2,wallM:long.wallThicknessM,lengthM:long.lengthM};
  expect(shoeStressMesh(long.shoe,c,c.wallM,false).localJunctionElementSizeM).toBe(.0105);expect(shoeStressMesh(long.shoe,c,c.wallM,true).localJunctionElementSizeM!/c.wallM).toBeGreaterThan(.3);
  expect(shoeStressMesh(two(false),carrier,.00927,false).localJunctionElementSizeM).toBe(.0105);expect(shoeStressMesh(two(false),carrier,.00927,true).localJunctionElementSizeM).toBe(.0028);
 });
 it("makes the shell finer at free plate ends only when a junction size is asked for",()=>{
  const p=profile(two(false)),count=(s:object)=>unpaddedShoeShellMesh(p,{elementOrder:2,curvatureRefinement:true,formulation:"shell_5dof",...s} as never),steps=(m:ReturnType<typeof count>)=>{const x=[...new Set(Array.from(m.nodeCoordsF64).filter((_,i)=>i%3===0).map(v=>Math.round(v*1e7)/1e7))].sort((a,b)=>a-b).filter(v=>v>.31&&v<.34);return Math.max(...x.slice(1).map((v,i)=>v-x[i]));};
  const plain=steps(count({preset:"standard"})),fine=steps(count({preset:"custom",maxElementSizeM:.04,localJunctionElementSizeM:.004635}));
  expect(plain).toBeGreaterThan(.0025);expect(fine).toBeLessThan(.0019);
 });
});

describe("CalculiX reference for new layouts",()=>{
 it("matches only the exact shoe, whatever the plate order",()=>{
  const m=(d:ShoeDimensions,c=carrier,s=steel)=>matchShoeBenchmark(d,c,s)?.id??null,d=two(true);
  expect(m(d)).toBe("2W1G-pad");expect(m(two(false))).toBe("2W1G");expect(m(setShoePad({...defaultShoe(),arrangement:"J"},true))).toBe("4W1G-pad");expect(m({...d,plates:[...d.plates!].reverse()})).toBe("2W1G-pad");
  expect(m({...d,welds:{off:["web-1-base"]}})).toBe("2W1G-pad");
  expect(m(setShoeBeads(d,true))).toBeNull();expect(m({...d,padLengthM:.41})).toBeNull();expect(m({...d,heightM:.21})).toBeNull();expect(m(d,{...carrier,lengthM:1})).toBeNull();expect(m(d,carrier,{...steel,poissonsRatio:.26})).toBeNull();expect(m(setShoeWeld(d,"web-1-base",{legM:.008}))).toBeNull();expect(m({...defaultShoe(),arrangement:"J"})).toBeNull();
 });
 it("scales the reference with the force and compares signed values",()=>{
  const ref=(SHOE_PARTS_REFERENCE.results as unknown as Record<string,{movementUm:number[]}>)["2W1G-pad/shell/across"].movementUm[0];
  const out=shoeBenchmarkRows(profile(two(true)),{direction:"across",forceN:2500},"shell",{movementUm:2.5*ref*1.1,hotSpots:[]},steel)!;
  expect(out.rows).toHaveLength(1);expect(out.rows[0].reference).toBeCloseTo(2.5*ref,9);expect(out.rows[0].differencePct).toBeCloseTo(10,6);
 });
 it("holds a converged reference for every new layout, model, force and moment",()=>{
  const all=Object.entries(SHOE_PARTS_REFERENCE.results as unknown as Record<string,{movementUm?:number[];rotationUrad?:number[]}>);expect(all).toHaveLength(3*2*6);
  for(const [,r] of all){const v=(r.movementUm??r.rotationUrad)!;expect(v[0]).toBeGreaterThan(0);expect(v[1]).toBeLessThan(2);}
 });
});
