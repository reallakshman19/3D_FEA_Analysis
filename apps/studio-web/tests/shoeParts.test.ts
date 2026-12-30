import {describe,it,expect,vi} from "vitest";
import {createDefaultDocument,defaultShoe,isEvenShoe,parseShoe,shoeArrangementPlates,shoeJoints,shoePad,shoePartsError,shoePlates,shoeShellGaps,toShoeParts,type FeaStudySpec,type Generic3dDocument,type ShoeArrangement,type ShoeCarrier,type ShoeDimensions,type SolidKernelPort} from "@g3d/core-contracts";
import {createSimulationBridge} from "../src/app/simulationBridge";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {shoeMethodLabel,shoeStressSupported} from "../src/app/shoeRoute";
import {unpaddedShoeStations} from "../src/app/unpaddedShoeStress";
import {buildPvSolidNodes,makeDefaultPvSpec,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {addShoePlate,chooseShoeLayout,editShoePlate,removeShoePlate,setShoeCounts,setShoePad,setShoeSize,setShoeWeld} from "../src/ui/shoePartsEdit";
import {shoeSetup} from "../src/ui/ShoeStudyPanel";
import {shoeWeldLines} from "../src/ui/shoeWeldLines";
import {editedShoeParts} from "../src/ui/shoeGeometryMatch";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";

const LETTERS:ShoeArrangement[]=["A","B","E","I","J"],carrier:ShoeCarrier={outerRadiusM:.136525,wallM:.00927,lengthM:.95};
const layouts:Array<[string,ShoeDimensions]>=[["padded",defaultShoe()],...LETTERS.map((a):[string,ShoeDimensions]=>[a,{...defaultShoe(),arrangement:a}])];
const twoWebs=(pad:boolean)=>setShoePad(chooseShoeLayout(defaultShoe(),"two-webs"),pad);
function build(shoe:ShoeDimensions){const s={...makeDefaultPvSpec("pipe_shoe"),shoe},d=createDefaultDocument("p","p");for(const n of buildPvSolidNodes(s,"shoe").nodes)d.nodes[n.id]=n;d.rootNodeIds=["shoe"];return d;}
/** What the kernel would build, without node names or ids. */
function solid(d:Generic3dDocument,id="shoe"):unknown{const n=d.nodes[id];return n.type==="primitive"?[n.transform,n.op]:n.type==="boolean"?[n.transform,n.booleanOp,n.operandIds.map(i=>solid(d,i))]:null;}

describe("Shoe parts list",()=>{
 it("stores the six benchmark options exactly as before",()=>{
  for(const [,d] of layouts){expect(Object.keys(d).filter(k=>["plates","pad","welds"].includes(k))).toEqual([]);expect(parseShoe(JSON.stringify(d))).toEqual(d);}
  for(const a of LETTERS)expect(shoePlates({...defaultShoe(),arrangement:a})).toEqual(shoeArrangementPlates(defaultShoe(),a));
 });
 it.each(layouts)("turns %s into parts without changing the solid",(_n,d)=>{
  const parts=toShoeParts(d);expect(parts.arrangement).toBe("PARTS");expect(shoePartsError(parts,carrier)).toBeNull();
  expect(solid(build(parts))).toEqual(solid(build(d)));
 });
 it("survives saving and reopening, and still passes the hand-edit check",()=>{
  const d=JSON.parse(JSON.stringify(build(setShoeWeld(twoWebs(true),"pad-pipe",{on:false,legM:.008})))) as Generic3dDocument;
  expect(readPvSpecFromNode(d.nodes.shoe)!.shoe).toEqual(setShoeWeld(twoWebs(true),"pad-pipe",{on:false,legM:.008}));
  expect(editedShoeParts(d,d.nodes.shoe)).toEqual([]);
 });
 it("rejects damaged parts data",()=>{
  const p=twoWebs(true),bad=(x:unknown)=>()=>parseShoe(JSON.stringify(x));
  expect(bad({...p,plates:[]})).toThrow();expect(bad({...p,plates:[p.plates![0],p.plates![0]]})).toThrow();expect(bad({...p,pad:undefined})).toThrow();
  expect(bad({...p,plates:[{...p.plates![0],id:"carrier"}]})).toThrow();expect(bad({...p,plates:[{...p.plates![0],xM:null}]})).toThrow();
  expect(bad({...defaultShoe(),plates:p.plates})).toThrow();expect(bad({...p,welds:{legM:{a:-1}}})).toThrow();
 });
 it("explains invalid layouts",()=>{
  const p=twoWebs(true),err=(d:ShoeDimensions)=>shoePartsError(d,carrier);
  expect(err(p)).toBeNull();
  expect(err(editShoePlate(p,"web-2",{zM:-.055}))).toMatch(/web-1 and web-2 overlap/);
  expect(err({...p,padArcWidthM:.1})).toMatch(/sit fully on the pad/);expect(err(setShoePad({...p,padArcWidthM:.1},false))).toBeNull();
  expect(err({...p,padArcWidthM:.45})).toMatch(/less than half/);expect(err({...p,heightM:.005})).toMatch(/height/);
  expect(err(setShoeSize(p,"gussetSpanM",.26))).toMatch(/too wide/);expect(err(setShoeSize(p,"webLengthM",.96))).toMatch(/longer than the pipe/);
  expect(err(editShoePlate(p,"web-1",{thicknessM:0}))).toMatch(/web-1/);
 });
});

describe("Editing shoe parts",()=>{
 it("adds a pad to the four-web layout and removes it again",()=>{
  const j:ShoeDimensions={...defaultShoe(),arrangement:"J"},p=setShoePad(j,true);
  expect(shoePad(j)).toBeUndefined();expect(shoePad(p)).toEqual({lengthM:.4,arcWidthM:.3,thicknessM:.00927});
  expect(p.plates).toHaveLength(5);expect(setShoePad(j,false)).toBe(j);
  expect(solid(build(setShoePad(p,false)))).toEqual(solid(build(j)));
 });
 it("goes from four webs to two webs and one gusset by count",()=>{
  const p=setShoeCounts({...defaultShoe(),arrangement:"J"},2,1);
  expect(p.plates!.map(a=>[a.id,a.xM,a.zM])).toEqual([["web-1",0,-.06],["web-2",0,.06],["gusset-3",0,0]]);
  expect(p.plates).toEqual(twoWebs(false).plates);
 });
 it("keeps even layouts even, and leaves single-plate edits alone",()=>{
  const p=setShoeSize(twoWebs(false),"gussetSpanM",.1);expect(p.plates!.map(a=>a.zM)).toEqual([-.05,.05,0]);expect(isEvenShoe(p)).toBe(true);
  const e=editShoePlate(p,"web-1",{lengthM:.2});expect(isEvenShoe(e)).toBe(false);expect(setShoeSize(e,"webThicknessM",.02).plates).toEqual(e.plates);
 });
 it("adds plates only where they fit and removes them by name",()=>{
  let d:ShoeDimensions|null=twoWebs(true);d=addShoePlate(d,"web",carrier)!;expect(d.plates!.at(-1)).toMatchObject({id:"web-4",zM:0});
  expect(removeShoePlate(d,"web-4").plates).toEqual(twoWebs(true).plates);
  let n=0;while(d&&n<20){const next:ShoeDimensions|null=addShoePlate(d,"web",carrier);if(!next)break;d=next;n++;}
  expect(n).toBeLessThan(20);expect(shoePartsError(d!,carrier)).toBeNull();
 });
});

describe("Weld lines",()=>{
 const R=.136525+.00927,y=(z:number)=>Math.sqrt(R*R-z*z),byId=(d:ShoeDimensions)=>Object.fromEntries(shoeJoints(d,carrier).map(j=>[j.id,j]));
 it("finds every joint of two webs, one gusset and a pad with hand-checked lengths",()=>{
  const j=byId(twoWebs(true));expect(Object.keys(j)).toEqual(["web-1-base","web-2-base","gusset-3-base","web-1-gusset-3","web-2-gusset-3","pad-pipe"]);
  const arc=(a:number,b:number)=>R*(Math.asin(b/R)-Math.asin(a/R));
  // Outer side full length, inner side minus the gusset thickness, two ends across the plate.
  expect(j["web-1-base"].lengthM).toBeCloseTo(.3+.29+2*arc(-.065,-.055),9);
  expect(j["gusset-3-base"].lengthM).toBeCloseTo(2*arc(-.055,.055),9);
  expect(j["web-2-gusset-3"].lengthM).toBeCloseTo(2*(.136525+.2-y(.055)),9);
  expect(j["pad-pipe"].lengthM).toBeCloseTo(2*.4+2*.3,9);
  expect(j["pad-pipe"].parts).toEqual(["pad","pipe"]);expect(j["web-1-base"].parts).toEqual(["web-1","pad"]);
 });
 it("puts every weld point on the surface it joins",()=>{
  for(const j of shoeJoints(twoWebs(true),carrier))for(const l of j.lines)for(const [,yy,z] of l){const r=Math.hypot(yy,z);if(j.id==="pad-pipe")expect(r).toBeCloseTo(.136525,9);else if(j.id.endsWith("base"))expect(r).toBeCloseTo(R,9);else expect(r).toBeGreaterThan(R-1e-9);}
 });
 it("welds straight to the pipe without a pad, and all four corners of a cross",()=>{
  const j=byId({...defaultShoe(),arrangement:"I"});expect(j["web-1-base"].parts).toEqual(["web-1","pipe"]);expect(j["pad-pipe"]).toBeUndefined();
  expect(j["web-1-gusset-2"].lines).toHaveLength(4);expect(j["web-1-base"].lines).toHaveLength(6);
 });
 it("draws only when switched on, skips joints turned off, and follows the shoe's position",()=>{
  expect(shoeWeldLines(build({...defaultShoe(),arrangement:"J"}))).toEqual([]);
  const all=shoeWeldLines(build(twoWebs(true))),less=shoeWeldLines(build(setShoeWeld(twoWebs(true),"pad-pipe",{on:false})));expect(all.length-less.length).toBe(4);
  const d=build(twoWebs(true));d.nodes.shoe={...d.nodes.shoe,transform:{position:[1,2,3],rotation:[0,0,0,1],scale:[1,1,1]}};
  expect(shoeWeldLines(d)[0].points[0][0]).toBeCloseTo(all[0].points[0][0]+1,9);
  const w=d.nodes["shoe_web-1"];d.nodes={...d.nodes,"shoe_web-1":{...w,transform:{...w.transform,position:[0,0,0]}}};expect(shoeWeldLines({...d})).toEqual([]);
 });
 it("does not change the solid",()=>{expect(solid(build({...defaultShoe(),welds:{}}))).toEqual(solid(build(defaultShoe())));});
});

describe("Solver routes for shoe parts",()=>{
 const run=(shoe:ShoeDimensions,formulation:"shell_5dof"|"tet10",elementOrder=2)=>{
  const d=build(shoe),study={id:"s",name:"s",analysisType:"linear_static",targetNodeIds:["shoe"],...shoeSetup(d.nodes.shoe,"toward",1000),meshSettings:{preset:"draft",elementOrder,curvatureRefinement:true,formulation}} as unknown as FeaStudySpec;
  return createSimulationBridge({exportBRep:vi.fn(async()=>{throw Error("REACHED CAD EXPORT");})} as unknown as SolidKernelPort).runStudy(d,study,()=>{});
 };
 it("accepts the parts list on shell and Tet10 without a pad, and Tet10 with one",async()=>{
  await expect(run(twoWebs(false),"shell_5dof")).rejects.toThrow("REACHED");await expect(run(twoWebs(false),"tet10")).rejects.toThrow("REACHED");await expect(run(twoWebs(true),"tet10")).rejects.toThrow("REACHED");
 });
 it("refuses what it cannot model",async()=>{
  await expect(run(twoWebs(true),"shell_5dof")).rejects.toThrow(/cannot model a pad/);await expect(run(twoWebs(true),"tet10",1)).rejects.toThrow(/requires Tet10/);
  // Gusset stops at the web faces: solids touch, centrelines do not.
  const short=editShoePlate(twoWebs(false),"gusset-3",{lengthM:.11});expect(shoeShellGaps(short.plates!)).toEqual(["web-1 and gusset-3","web-2 and gusset-3"]);
  await expect(run(short,"shell_5dof")).rejects.toThrow(/centrelines to meet/);await expect(run(short,"tet10")).rejects.toThrow("REACHED");
 });
 it("labels parts results and withholds stress stations on a pad",()=>{
  expect(shoeMethodLabel(twoWebs(false),"Physical Tet10")).toBe("Physical Tet10, not benchmarked");expect(shoeMethodLabel({...defaultShoe(),arrangement:"J"},"Physical Tet10")).toBe("Physical Tet10");
  expect(shoeStressSupported(twoWebs(true))).toBe(false);expect(shoeStressSupported(twoWebs(false))).toBe(true);expect(shoeStressSupported(defaultShoe())).toBe(true);
  expect(unpaddedShoeStations(shoeMeshProfile(build(twoWebs(true)).nodes.shoe)!,[.1],[0])).toEqual([]);
 });
 it("meshes two webs and one gusset as one connected shell",()=>{
  const m=unpaddedShoeShellMesh(shoeMeshProfile(build(twoWebs(false)).nodes.shoe)!,{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.01});
  expect(m.qualityStats.invertedElementCount).toBe(0);expect(m.physicalGroups).toHaveLength(3);
 });
});
