import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe,it,expect} from "vitest";
import {calculateShoeHand,createDefaultDocument,defaultShoe,reducedWall,shoePlateCounts,type ShoeDimensions} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import type {PvComponentSpec} from "../src/ui/pvPipingTypes";
import {lookupPipeDimensionsM,matchPipeSize,PIPE_SCHEDULE_TABLE,PIPE_SCHEDULES} from "../src/ui/pvPipingLibrary";
import {shoeError} from "../src/ui/pvShoeBuilder";
import {chooseShoeLayout,growShoePad,setShoeBeads,setShoeSize,setShoeWeld} from "../src/ui/shoePartsEdit";
import {pickShoePipe,setShoePipe} from "../src/ui/ShoePipeFields";
import {SHOE_STARTERS} from "../src/ui/shoeStarters";
import {applyShoeTemplate,createShoeTemplateStore,exportShoeTemplates,MAX_TEMPLATES,parseShoeTemplate,TEMPLATE_KEY,TEMPLATE_SCHEMA,toShoeTemplate,type ShoeTemplate} from "../src/ui/shoeTemplates";
import {buildRebuildPvCommand} from "../src/ui/studioHelpers";

const base=()=>makeDefaultPvSpec("pipe_shoe"),mm=(x:number)=>Number((x*1000).toFixed(6));
/** A shoe with every kind of setting a template must carry. */
function full():PvComponentSpec{
 let d:ShoeDimensions=setShoeBeads(setShoeWeld(setShoeWeld(chooseShoeLayout(defaultShoe(),"two-webs"),"web-1-base",{type:"one-side",lengthM:.12}),"gusset-3-base",{legM:.004}),true);
 d=setShoeSize(d,"heightM",.18);
 return {...pickShoePipe(base(),'12"',"Sch 10S"),name:"PS-101",materialId:"mat_sa312_316l",lengthM:1.1,shoe:d,designPressurePa:4e6,corrosionAllowanceM:.001,millTolerancePct:12.5};
}
function memory(first?:string){const m=new Map<string,string>();if(first!==undefined)m.set(TEMPLATE_KEY,first);return {m,getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);}};}

describe("Shoe templates",()=>{
 it("carries the whole shoe through save, file and load",()=>{
  const s=full();expect(shoeError(s)).toBeNull();
  const t=parseShoeTemplate(JSON.parse(JSON.stringify(toShoeTemplate(s,"  My   shoe "))));expect(t.name).toBe("My shoe");
  const back=applyShoeTemplate(base(),t);
  expect(back.name).toBe("My shoe");expect(back.shoe).toEqual(s.shoe);
  for(const k of ["materialId","nps","schedule","lengthM","designPressurePa","corrosionAllowanceM","millTolerancePct"] as const)expect(back[k]).toEqual(s[k]);
  expect(back.innerDiameterM).toBeCloseTo(s.innerDiameterM,12);expect(back.wallThicknessM).toBe(s.wallThicknessM);
  expect(back.shoe).not.toBe(t.shoe);
 });
 it("keeps a name the user typed, but replaces one set by a template",()=>{
  const t=SHOE_STARTERS[0];expect(applyShoeTemplate({...base(),name:"PS-7"},t).name).toBe("PS-7");
  expect(applyShoeTemplate({...base(),name:SHOE_STARTERS[1].name},t,SHOE_STARTERS.map(o=>o.name)).name).toBe(t.name);
 });
 it("clears an old mill tolerance when the template has none, and leaves design data alone when it has no design",()=>{
  const {millTolerancePct:_m,...rest}=full();
  expect(applyShoeTemplate({...base(),millTolerancePct:10},toShoeTemplate(rest,"a")).millTolerancePct).toBeUndefined();
  const s=applyShoeTemplate({...base(),designPressurePa:7e6,millTolerancePct:10},SHOE_STARTERS[0]);expect([s.designPressurePa,s.millTolerancePct]).toEqual([7e6,10]);
 });
 it("offers four valid starters with the requested sizes, and names their assumptions",()=>{
  const rows=SHOE_STARTERS.map(t=>{const s=applyShoeTemplate(base(),t);expect(parseShoeTemplate(t)).toEqual(t);expect(shoeError(s)).toBeNull();expect(buildPvSolidNodes(s,"x").nodes.length).toBeGreaterThan(3);expect(t.note).toMatch(/Assumed/);expect(t.design).toBeUndefined();
   const n=shoePlateCounts(t.shoe);return [s.nps,s.materialId,n.webs,n.gussets,mm(t.shoe.webLengthM),t.shoe.pad?mm(t.shoe.padThicknessM):0];});
  expect(rows).toEqual([['4"',"mat_sa106_b",1,0,200,0],['8"',"mat_sa106_b",2,1,600,0],['12"',"mat_sa312_316l",2,1,400,9.53],['20"',"mat_sa106_b",3,1,500,12]]);
 });
 it("refuses damaged or impossible templates with a reason",()=>{
  const t=toShoeTemplate(full(),"x"),bad=(change:object)=>()=>parseShoeTemplate({...t,...change});
  expect(bad({name:" "})).toThrow(/name/);expect(bad({name:"n".repeat(81)})).toThrow(/80/);expect(bad({materialId:"mine"})).toThrow(/material/);
  expect(bad({lengthM:.2})).toThrow(/pipe/);expect(bad({wallThicknessM:.2})).toThrow(/wall/);expect(bad({outerDiameterM:NaN})).toThrow(/diameter/);
  expect(bad({shoe:{...t.shoe,plates:[]}})).toThrow();expect(bad({design:{...t.design,millTolerancePct:100}})).toThrow(/below 100/);expect(bad({design:{pressurePa:-1,corrosionAllowanceM:0}})).toThrow(/pressure/);
  expect(()=>parseShoeTemplate(null)).toThrow();expect(()=>toShoeTemplate({...full(),lengthM:.1},"x")).toThrow(/pipe/);
 });
});

describe("Template storage",()=>{
 const named=(name:string,L=1.1)=>toShoeTemplate({...full(),lengthM:L},name);
 it("saves, replaces, renames and deletes, ignoring case and spacing in names",()=>{
  const s=createShoeTemplateStore(()=>disk),disk=memory();let calls=0;const stop=s.subscribe(()=>{calls++;});
  expect(s.get().templates).toEqual([]);expect(s.get()).toBe(s.get());
  s.save(named('12" shoe'));s.save(named('4" shoe'));expect(s.get().templates.map(t=>t.name)).toEqual(['4" shoe','12" shoe']);
  s.save(named('12"  SHOE',1.3));expect(s.get().templates).toHaveLength(2);expect(s.get().templates.find(t=>/SHOE/.test(t.name))!.lengthM).toBe(1.3);
  expect(()=>s.rename('4" shoe','12" shoe')).toThrow(/already exists/);s.rename('4" shoe','4" Shoe B');expect(s.has('4" shoe b')).toBe(true);
  s.remove('4" shoe b');expect(s.get().templates).toHaveLength(1);expect(calls).toBe(5);stop();
 });
 it("sees changes made in another tab and does not undo them",()=>{
  const disk=memory(),a=createShoeTemplateStore(()=>disk),b=createShoeTemplateStore(()=>disk);
  a.save(named("one"));expect(b.get().templates).toHaveLength(1);b.save(named("two"));a.save(named("three"));expect(b.get().templates.map(t=>t.name)).toEqual(["one","three","two"]);
 });
 it("imports without replacing anything",()=>{
  const s=createShoeTemplateStore(()=>disk),disk=memory();s.save(named("one"));const file=exportShoeTemplates(s.get().templates);
  expect(s.import(file)).toEqual({added:0,skipped:1,refused:[]});
  const other=exportShoeTemplates([named("one",1.4),named("two"),{...named("bad"),lengthM:0}]),r=s.import(other);
  expect([r.added,r.skipped,r.refused.length]).toEqual([2,0,1]);expect(s.get().templates.map(t=>t.name)).toEqual(["one","one (2)","two"]);expect(s.get().templates[0].lengthM).toBe(1.1);
  expect(()=>s.import("{}")).toThrow(/not a shoe template file/);expect(()=>s.import("x")).toThrow(/not a shoe template file/);expect(()=>s.import('{"schema":"shoe-templates/2","templates":[]}')).toThrow(/newer version/);
 });
 it("keeps stored templates it cannot read",()=>{
  const odd={...named("odd"),materialId:"future"},disk=memory(JSON.stringify({schema:TEMPLATE_SCHEMA,templates:[named("one"),odd]})),s=createShoeTemplateStore(()=>disk);
  expect(s.get().problem).toMatch(/1 saved template cannot be read/);s.save(named("two"));
  expect(JSON.parse(disk.m.get(TEMPLATE_KEY)!).templates.map((t:ShoeTemplate)=>t.name)).toEqual(["one","two","odd"]);
 });
 it("never overwrites newer data, and sets damaged data aside",()=>{
  const newer='{"schema":"shoe-templates/2","templates":[1]}',a=memory(newer),s=createShoeTemplateStore(()=>a);expect(s.get().problem).toMatch(/newer version/);expect(()=>s.save(named("x"))).toThrow(/newer version/);expect(a.m.get(TEMPLATE_KEY)).toBe(newer);
  const b=memory("{broken"),t=createShoeTemplateStore(()=>b);expect(t.get().problem).toMatch(/damaged/);t.save(named("x"));expect(b.m.get(`${TEMPLATE_KEY}.damaged`)).toBe("{broken");expect(t.get()).toEqual({templates:[expect.objectContaining({name:"x"})]});
 });
 it("reports blocked or full storage instead of pretending to save",()=>{
  const blocked=createShoeTemplateStore(()=>{throw Error("denied");});expect(blocked.get().problem).toMatch(/blocks storage/);expect(blocked.get()).toBe(blocked.get());expect(()=>blocked.save(named("x"))).toThrow(/blocks storage/);
  const full=createShoeTemplateStore(()=>({getItem:()=>null,setItem:()=>{throw Error("quota");}}));expect(()=>full.save(named("x"))).toThrow(/could not store/);
  const many=memory(exportShoeTemplates(Array.from({length:MAX_TEMPLATES},(_,i)=>named(`t${i}`)))),s=createShoeTemplateStore(()=>many);expect(()=>s.save(named("one more"))).toThrow(/At most/);
 });
});

describe("Pipe size of a shoe",()=>{
 it("agrees with the pipe walls already used for flanges",()=>{
  const rust=readFileSync(resolve(__dirname,"../../../crates/fea-kernel-rs/src/flange_db.rs"),"utf8");
  for(const r of PIPE_SCHEDULE_TABLE){const m=rust.match(new RegExp(`"${r.nps.replace('"',"")}" => \\(([\\d.]+), ([\\d.]+), Some\\(([\\d.]+)\\)\\)`))!;expect([r.schedules.STD,r.schedules.XS,r.schedules["Sch 160"]]).toEqual(m.slice(1).map(Number));}
 });
 it("recognises every listed size, and calls others custom",()=>{
  for(const r of PIPE_SCHEDULE_TABLE)for(const s of PIPE_SCHEDULES){const p=lookupPipeDimensionsM(r.nps,s);expect(matchPipeSize(p.odM,p.wtM,s)).toEqual({nps:r.nps,schedule:s});}
  expect(matchPipeSize(.13,.005)).toEqual({});expect(matchPipeSize(.3239,.009)).toEqual({nps:'12"',schedule:undefined});expect(matchPipeSize(.27305,.00927)).toEqual({nps:'10"',schedule:"STD"});
 });
 it("keeps the outside diameter when the wall changes",()=>{
  const s=pickShoePipe(base(),'12"',"Sch 40"),od=(x:PvComponentSpec)=>mm(x.innerDiameterM+2*x.wallThicknessM);
  expect([od(s),mm(s.wallThicknessM),s.nps,s.schedule]).toEqual([323.9,10.31,'12"',"Sch 40"]);
  const thin=setShoePipe(s,{wtM:.009});expect([od(thin),mm(thin.wallThicknessM)]).toEqual([323.9,9]);
  expect(od(pickShoePipe(thin,'8"',undefined))).toBe(219.1);expect(mm(pickShoePipe(thin,'8"',undefined).wallThicknessM)).toBe(9);
  expect(od(setShoePipe(s,{idM:.3}))).toBe(320.62);expect(shoeError(setShoePipe(s,{odM:.005}))).toMatch(/pipe/);
 });
});

describe("Shoe design data",()=>{
 it("survives saving, and is not invented for older files",()=>{
  const node=(s:PvComponentSpec)=>{const b=buildPvSolidNodes(s,"shoe");return b.nodes.find(n=>n.id==="shoe")!;};
  expect(readPvSpecFromNode(JSON.parse(JSON.stringify(node(full()))))!.millTolerancePct).toBe(12.5);
  const old=node(base());expect(old.metadata).not.toHaveProperty("pvMillTolPct");expect(readPvSpecFromNode(old)!.millTolerancePct).toBeUndefined();
 });
 it("shows the wall the hand check uses",()=>{
  const w=reducedWall(10.31,12.5,1.5);expect(w).toBeCloseTo(7.52125,10);
  const r=calculateShoeHand({plates:[{kind:"web",x:0,z:0,length:300,thickness:10,bothFaces:true}],outerDiameter:323.9,wall:10.31,corrosion:1.5,millTolerancePct:12.5,height:150,leg:6,W:1000,WL:0,WC:0,pressure:4,Sc:100,Sh:100,factorCold:1.25,factorHot:.25,totalLimit:false,thermal:false,shoeAllowable:100});
  expect(r.wall).toBe(w);
 });
 it("applies a template's material to an existing shoe, and undo restores it",()=>{
  const doc=createDefaultDocument("d","d"),built=buildPvSolidNodes(base(),"shoe");for(const n of built.nodes)doc.nodes[n.id]=n;doc.rootNodeIds=["shoe"];
  const c=buildRebuildPvCommand(doc,doc.nodes.shoe,applyShoeTemplate(readPvSpecFromNode(doc.nodes.shoe)!,SHOE_STARTERS[2]));
  const set=c.forwardOps.filter(o=>o.type==="setNode").map(o=>(o as {node:{materialId?:string}}).node.materialId);expect(new Set(set)).toEqual(new Set(["mat_sa312_316l"]));
  expect(c.forwardOps.some(o=>o.type==="setMaterial")).toBe(true);
  expect(c.inverseOps).toContainEqual({type:"setNode",node:doc.nodes.shoe});
 });
 it("grows a pad to fit, and never shrinks it",()=>{
  const d=setShoeSize(chooseShoeLayout(defaultShoe(),"two-webs"),"webLengthM",.5),s={...base(),shoe:d};expect(shoeError(s)).toMatch(/fully on the pad/);
  const c={outerRadiusM:s.innerDiameterM/2+s.wallThicknessM,wallM:s.wallThicknessM,lengthM:s.lengthM},g=growShoePad(d,c);expect(mm(g.padLengthM)).toBe(550);expect(g.padArcWidthM).toBe(d.padArcWidthM);expect(shoeError({...s,shoe:g})).toBeNull();
  const wide=growShoePad(setShoeSize(d,"gussetSpanM",.225),c);expect(wide.padArcWidthM).toBeGreaterThan(d.padArcWidthM);expect(shoeError({...s,shoe:wide})).toBeNull();
 });
});
