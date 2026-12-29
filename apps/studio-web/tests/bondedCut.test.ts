import {describe,it,expect} from "vitest";
import {meshBondedBlocks} from "../../../packages/mesher-gmsh/src/bondedBlocks";
import {bondedDeck} from "../../../packages/exporter-fea/src/bondedDeck";
import {q8,bondedBoxIds,createDefaultDocument,DEFAULT_MATERIAL_ID,IDENTITY_TRANSFORM,type BondedRequest,type PrimitiveNode} from "@g3d/core-contracts";
const input=():BondedRequest=>({
 left:{id:"L",center:[-.3,.2,-.1],size:[.6,.4,.3],material:{youngsModulusPa:200e9,poissonsRatio:0},axial:2,transverse:2},
 right:{id:"R",center:[.2,.2,-.1],size:[.4,.4,.3],material:{youngsModulusPa:70e9,poissonsRatio:0},axial:2,transverse:4},
 master:"left",forceN:[1000,-300,200],momentNm:[80,-130,70]
});
describe("NX06 bonded cut",()=>{
 it("excludes boolean construction operands even when root-list members",()=>{
  const doc=createDefaultDocument();
  const box=(id:string):PrimitiveNode=>({id,type:"primitive",name:id,visible:true,materialId:DEFAULT_MATERIAL_ID,transform:IDENTITY_TRANSFORM,op:{kind:"box",size:[.6,.4,.3],centered:true},modifiers:[]});
  doc.nodes.left=box("left");doc.nodes.right=box("right");doc.nodes.web=box("web");doc.nodes.gusset=box("gusset");
  doc.nodes.assembly={id:"assembly",name:"Generated shoe union",type:"boolean",booleanOp:"union",operandIds:["web","gusset"],visible:true,materialId:DEFAULT_MATERIAL_ID,transform:IDENTITY_TRANSFORM,modifiers:[]};
  doc.rootNodeIds=["web","gusset","assembly"];expect(bondedBoxIds(doc)).toEqual([]);
  doc.rootNodeIds.push("left","right");expect(bondedBoxIds(doc)).toEqual(["left","right"]);
 });

 it("preserves six signed resultants with translated origin and both master choices",()=>{
  for(const master of ["left","right"] as const){
   const r=input();r.master=master;if(master==="right"){r.left.transverse=4;r.right.transverse=2;}const m=meshBondedBlocks(r),d=bondedDeck(m);
   expect(m.cells.length).toBe(40);expect(m.bodySplit).toBe(master==="left"?8:32);
   expect(d.text).toContain("*SOLID SECTION, ELSET=RIGHT, MATERIAL=RIGHT");
   for(let k=0;k<3;k++){expect(d.load.appliedForceN[k]).toBeCloseTo(r.forceN[k],8);expect(d.load.appliedMomentNm[k]).toBeCloseTo(r.momentNm[k],8);}
   for(const t of m.ties){
    expect(t.masters.every(a=>a.node!==t.slave)).toBe(true);
    expect(t.masters.reduce((v,a)=>v+a.weight,0)).toBeCloseTo(1,10);
    for(let k=0;k<3;k++)expect(t.masters.reduce((v,a)=>v+a.weight*m.coordinates[a.node][k],0)).toBeCloseTo(m.coordinates[t.slave][k],10);
   }
   expect(new Set(m.cells.flatMap(c=>c.nodes)).size).toBe(m.coordinates.length);
  }
 });
 it("reverses all applied quantities",()=>{const r=input();r.forceN=r.forceN.map(x=>-x) as typeof r.forceN;r.momentNm=r.momentNm.map(x=>-x) as typeof r.momentNm;const d=bondedDeck(meshBondedBlocks(r));expect(d.load.appliedForceN[0]).toBeCloseTo(-1000);expect(d.load.appliedMomentNm[1]).toBeCloseTo(130);});
 it("refuses noncoincident, overlap, repeated body, unequal section and invalid material",()=>{
  for(const mutate of [(r:BondedRequest)=>r.right.center[0]+=.001,(r:BondedRequest)=>r.right.center[0]-=.001,(r:BondedRequest)=>r.right.id=r.left.id,(r:BondedRequest)=>r.right.size[2]+=.001,(r:BondedRequest)=>r.right.material.poissonsRatio=.5]){
   const r=input();mutate(r);expect(()=>meshBondedBlocks(r)).toThrow();
  }
 });
 it("refuses nonnested or coarser slave",()=>{const r=input();r.right.transverse=3;expect(()=>meshBondedBlocks(r)).toThrow(/integer multiple/);r.right.transverse=4;r.master="right";expect(()=>meshBondedBlocks(r)).toThrow(/integer multiple/);});
 it("Q8 partition of unity and signed shape weights",()=>{expect(q8(0,0)).toEqual([-.25,-.25,-.25,-.25,.5,.5,.5,.5]);expect(q8(.37,-.23).reduce((a,b)=>a+b,0)).toBeCloseTo(1,12);});
});
