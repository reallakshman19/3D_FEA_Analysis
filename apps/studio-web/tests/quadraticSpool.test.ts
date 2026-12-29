import {describe,it,expect} from "vitest";
import createGmsh from "@loumalouomega/gmsh-wasm";
import {gmshQuadraticGather,extractGmshQuadraticCells} from "../../../packages/mesher-gmsh/src/quadraticGmshOrder";
import {buildQuadraticSpool} from "../../../packages/mesher-gmsh/src/quadraticSpoolMesh";
import {quadraticBoundary} from "../../../packages/mesher-gmsh/src/quadraticSpoolTopology";
import {quadraticSpoolDeck} from "../../../packages/exporter-fea/src/quadraticSpoolDeck";
import type {QuadraticSpoolMesh,QuadraticSpoolRequest} from "@g3d/core-contracts";
const cad:QuadraticSpoolMesh["cad"]={volumeM3:Math.PI*(.1**2-.08**2),faceTags:{start:1,end:2,bore:3,outer:4},faceAreasM2:{start:0,end:0,bore:0,outer:0},brepSha256:"test-only",gmshGather:{hex20:[],wedge15:[]}};
const r:QuadraticSpoolRequest={innerM:.08,outerM:.1,lengthM:1,center:[0,0,0],circumferential:16,axial:8,radial:1,mode:"mixed"};
describe("NX04 explicit mixed quadratic CAD sweep",()=>{
 it("derives exact pinned WASM Gmsh node order and rejects complete variants",async()=>{
  const g=await createGmsh();g.initialize();try{
   expect(gmshQuadraticGather("hex20",g.model.mesh.getElementProperties(17))).toEqual([0,1,2,3,4,5,6,7,8,11,13,9,16,18,19,17,10,12,14,15]);
   expect(gmshQuadraticGather("wedge15",g.model.mesh.getElementProperties(18))).toEqual([0,1,2,3,4,5,6,9,7,12,14,13,8,10,11]);
   expect(()=>gmshQuadraticGather("hex20",g.model.mesh.getElementProperties(12))).toThrow(/truncation/);
   expect(()=>gmshQuadraticGather("wedge15",g.model.mesh.getElementProperties(13))).toThrow(/truncation/);
  }finally{g.finalize();}
 },30000);
 it("extracts actual Gmsh Hex20 from re-imported CAD, and asymmetric extruded Prism15; validates each edge rather than just an assumed map",async()=>{
  const g=await createGmsh();g.initialize();g.option.setNumber("General.Terminal",0);
  const verify=(kind:"hex20"|"wedge15")=>{
   const actual=extractGmshQuadraticCells(g.model.mesh.getNodes(),g.model.mesh.getElements(3),t=>g.model.mesh.getElementProperties(t));
   expect(actual.cells).toHaveLength(1);expect(actual.cells[0].kind).toBe(kind);
   const {nodes}=actual.cells[0],nc=kind==="hex20"?8:6,edges=kind==="hex20"?[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]]:[[0,1],[1,2],[2,0],[3,4],[4,5],[5,3],[0,3],[1,4],[2,5]];
   for(const [[a,b],i] of edges.map((e,i)=>[e,i] as const))for(let k=0;k<3;k++)expect(actual.coordinates[nodes[nc+i]][k]).toBeCloseTo((actual.coordinates[nodes[a]][k]+actual.coordinates[nodes[b]][k])/2,10);
   expect(quadraticBoundary(actual.cells,actual.coordinates.length).boundary).toHaveLength(kind==="hex20"?6:5);
  };
  try{
   g.model.add("actual_hex");g.model.occ.addBox(0,0,0,.2,.3,.4);g.model.occ.synchronize();g.write("/nx04box.brep");const b=g.FS.readFile("/nx04box.brep");
   g.clear();g.model.add("imported_hex");g.FS.writeFile("/nx04box2.brep",b);g.model.occ.importShapes("/nx04box2.brep");g.model.occ.synchronize();
   g.option.setNumber("Mesh.CharacteristicLengthMin",.4);g.option.setNumber("Mesh.CharacteristicLengthMax",.4);g.option.setNumber("Mesh.ElementOrder",2);g.option.setNumber("Mesh.SecondOrderIncomplete",1);g.model.mesh.setTransfiniteAutomatic([],2.35,true);g.model.mesh.generate(3);verify("hex20");
   g.clear();g.model.add("actual_wedge");
   const points=[[0,0,0],[.2,0,0],[.05,.3,0]].map(p=>g.model.occ.addPoint(p[0],p[1],p[2],.5));
   const curves=points.map((a,i)=>g.model.occ.addLine(a,points[(i+1)%3]));
   const f=g.model.occ.addPlaneSurface([g.model.occ.addCurveLoop(curves)]);g.model.occ.extrude([2,f],0,0,.4,[1],[],true);g.model.occ.synchronize();g.model.mesh.generate(3);verify("wedge15");
  }finally{g.finalize();}
 },30000);
 it("preserves shared midside nodes at all mixed interfaces, all four boundary groups",()=>{
  const m=buildQuadraticSpool(r,cad);expect(m.cells.filter(c=>c.kind==="hex20")).toHaveLength(64);expect(m.cells.filter(c=>c.kind==="wedge15")).toHaveLength(128);expect(m.topology.mixedInterfaces).toBe(128);expect(m.faces.start).toHaveLength(24);expect(m.faces.end).toHaveLength(24);
  const bad=structuredClone(m.cells);[bad[0].nodes[8],bad[0].nodes[9]]=[bad[0].nodes[9],bad[0].nodes[8]];expect(()=>quadraticBoundary(bad,m.coordinates.length)).toThrow(/midside/);
 });
 it("retains distinct all-hex and mixed counts and signed integrated cap torque",()=>{
  for(const mode of ["hex20","mixed"] as const){const m=buildQuadraticSpool({...r,mode},cad);const d=quadraticSpoolDeck(m,{youngsModulusPa:200e9,poissonsRatio:.3},1000);
   expect(d.receipt.torqueNm).toBeCloseTo(1000,8);expect(Math.hypot(...d.receipt.forceN)).toBeLessThan(1e-8);expect(Math.abs(d.receipt.capAreaM2/cad.volumeM3-1)).toBeLessThan(.001);expect(d.receipt.expectedTwistRad).toBeCloseTo(.000140177,9);
   // CCX numeric card fields must fit even for near-zero curved coordinates.
   let section="";for(const l of d.text.split("\n")){if(l.startsWith("*"))section=l;else if(l&&["*NODE","*CLOAD","*ELASTIC"].includes(section)){const values=l.split(",");const nums=section==="*NODE"?values.slice(1):section==="*CLOAD"?values.slice(2):values;expect(nums.every(v=>v.length<=20&&Number.isFinite(Number(v)))).toBe(true);}}
   expect(d.text).toContain("C3D20R");expect(d.text.includes("C3D15")).toBe(mode==="mixed");
  }
 });
 it("rejects unsupported sizing rather than silently reducing cells",()=>{expect(()=>buildQuadraticSpool({...r,circumferential:9},cad)).toThrow();expect(()=>buildQuadraticSpool({...r,axial:999},cad)).toThrow();});
});
