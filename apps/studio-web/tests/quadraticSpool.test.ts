import {describe,it,expect} from "vitest";
import createGmsh from "@loumalouomega/gmsh-wasm";
import {gmshQuadraticGather} from "../../../packages/mesher-gmsh/src/quadraticGmshOrder";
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
 it("preserves shared midside nodes at all mixed interfaces, all four boundary groups",()=>{
  const m=buildQuadraticSpool(r,cad);expect(m.cells.filter(c=>c.kind==="hex20")).toHaveLength(64);expect(m.cells.filter(c=>c.kind==="wedge15")).toHaveLength(128);expect(m.topology.mixedInterfaces).toBe(128);expect(m.faces.start).toHaveLength(24);expect(m.faces.end).toHaveLength(24);
  const bad=structuredClone(m.cells);[bad[0].nodes[8],bad[0].nodes[9]]=[bad[0].nodes[9],bad[0].nodes[8]];expect(()=>quadraticBoundary(bad,m.coordinates.length)).toThrow(/midside/);
 });
 it("retains distinct all-hex and mixed counts and signed integrated cap torque",()=>{
  for(const mode of ["hex20","mixed"] as const){const m=buildQuadraticSpool({...r,mode},cad);const d=quadraticSpoolDeck(m,{youngsModulusPa:200e9,poissonsRatio:.3},1000);
   expect(d.receipt.torqueNm).toBeCloseTo(1000,8);expect(Math.hypot(...d.receipt.forceN)).toBeLessThan(1e-8);expect(Math.abs(d.receipt.capAreaM2/cad.volumeM3-1)).toBeLessThan(.001);expect(d.receipt.expectedTwistRad).toBeCloseTo(.000140177,9);
   expect(d.text).toContain("C3D20R");expect(d.text.includes("C3D15")).toBe(mode==="mixed");
  }
 });
 it("rejects unsupported sizing rather than silently reducing cells",()=>{expect(()=>buildQuadraticSpool({...r,circumferential:9},cad)).toThrow();expect(()=>buildQuadraticSpool({...r,axial:999},cad)).toThrow();});
});
