import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {compareMeshLevels,defaultShoe,type FeaMeshSettings,type FeaStudySpec,type MeshLevelReceipt,type ShoeMeshProfile,type ShoeStudyResult,type VolumeMeshPayload} from "@g3d/core-contracts";
import {GmshMesherSession} from "../../../packages/mesher-gmsh/src/mesherSession";
import {IncompleteSolidMesh,fillSolid} from "../../../packages/mesher-gmsh/src/solidMesh";
import type {GmshApi} from "../../../packages/mesher-gmsh/src/gmshRuntime";
import {weldElementSizeM} from "../src/app/shoeMeshCheck";
import {ShoeMeshCheck,finerStep} from "../src/ui/ShoeMeshCheck";
const d={...defaultShoe(),arrangement:"PARTS" as const,pad:false,plates:[{id:"web-1",kind:"web" as const,xM:0,zM:0,lengthM:.3,thicknessM:.01}]};
const p:ShoeMeshProfile={dimensions:d,innerRadiusM:.127255,hostThicknessM:.00927,lengthM:.95,origin:[0,0,0],axis:[1,0,0],up:[0,1,0],transverse:[0,0,1]};
const stress={preset:"custom" as const,minElementSizeM:.006,maxElementSizeM:.04,localJunctionElementSizeM:.012};
const faces={950001:"face_950001|pt:0,0,0.13189|n:-1,0,0|tol:0.0013905",950002:"face_950002|pt:0.95,0,0.13189|n:1,0,0|tol:0.0013905",950003:"face_950003|pt:0.475,0.336525,0|n:0,1,0|tol:0.0013905"};
const brep=()=>new Uint8Array(gunzipSync(readFileSync(new URL("./fixtures/one-web-shoe.brep.gz",import.meta.url))));
const settings=(s:Partial<FeaMeshSettings>):FeaMeshSettings=>({elementOrder:2,curvatureRefinement:true,formulation:"tet10",shoeProfile:p,...s} as FeaMeshSettings);

describe("Solid mesh that stops early",()=>{
 it("meshes the one-web shoe at the sizes that crashed, and says the second method built it",async()=>{
  const seen:string[]=[],s=new GmshMesherSession(),mesh=await s.generateVolumeMesh("a",brep(),settings(stress),faces,e=>seen.push(e.detail??""));
  expect(mesh.qualityStats.backupSolidMesh).toBe(true);expect(seen.some(x=>x.includes("same sizes"))).toBe(true);
  expect(mesh.qualityStats.invertedElementCount).toBe(0);expect(mesh.qualityStats.tet10JacobianAudit!.certified).toBe(mesh.qualityStats.elementCount);
  expect(mesh.physicalGroups.map(g=>g.name)).toEqual(["face_950001","face_950002","face_950003"]);
  // The weld elements are as fine as asked, and the next mesh goes back to the usual method.
  expect(weldElementSizeM(p,mesh)!/.012).toBeGreaterThan(.8);expect(weldElementSizeM(p,mesh)!/.012).toBeLessThan(1.1);
  const next=await s.generateVolumeMesh("b",brep(),settings({preset:"fine"}),faces);
  expect(next.qualityStats.backupSolidMesh).toBeUndefined();
  // Why the panel has to say so: the Fine preset does not make the weld elements fine.
  expect(weldElementSizeM(p,next)!/p.hostThicknessM).toBeGreaterThan(2.5);
 },60_000);
 it("reports an empty or faulted mesh as incomplete and passes other errors on",()=>{
  const fake=(generate:()=>void,nodes:number)=>{const set:number[]=[];return {set,api:{option:{setNumber:(_:string,v:number)=>set.push(v)},model:{mesh:{generate,getNodes:()=>({nodeTags:Array(nodes).fill(1),coord:[]})}}} as unknown as GmshApi};};
  const empty=fake(()=>{},0);expect(()=>fillSolid(empty.api,false)).toThrow(IncompleteSolidMesh);expect(empty.set).toEqual([1]);
  expect(()=>fillSolid(fake(()=>{throw new WebAssembly.RuntimeError("memory access out of bounds");},4).api,true)).toThrow(/Change an element size/);
  expect(()=>fillSolid(fake(()=>{throw Error("No elements in volume 1");},4).api,true)).toThrow("No elements in volume 1");
  expect(fillSolid(fake(()=>{},4).api,true).nodeTags).toHaveLength(4);
 });
});

describe("Shoe mesh check",()=>{
 const level=(sha:string,elements:number,um:number,weldStress?:Record<string,number>):MeshLevelReceipt=>({meshSha:sha,elements,metrics:[{id:"shoe movement",unit:"µm",value:um,origin:"k"}],weldStress});
 const show=(o:{size?:number;elements?:number;levels?:MeshLevelReceipt[];mesh?:Partial<FeaMeshSettings>;errorText?:string})=>renderToStaticMarkup(createElement(ShoeMeshCheck,{study:{meshSettings:settings(o.mesh??{preset:"draft"})} as FeaStudySpec,wallM:.01,stress,errorText:o.errorText,onChange:()=>{},
  solved:o.size?{movementUm:1,key:"k",method:"m",weldElementM:o.size} as ShoeStudyResult:undefined,mesh:{qualityStats:{elementCount:o.elements??10_000},...(o.levels?{meshQualification:{convergence:compareMeshLevels(o.levels)}}:{})} as VolumeMeshPayload}));
 it("compares the two finest meshes, and weld stress only where both recovered it",()=>{
  const r=compareMeshLevels([level("b",200,10.5,{a:-90,b:300,c:10}),level("a",100,10,{a:-100,c:9})]);
  expect(r.status).toBe("incomplete");expect(r.latest).toEqual({fromElements:100,toElements:200,rows:[{id:"shoe movement",changePct:5}],weldStressPct:10});
  expect(compareMeshLevels([level("a",100,10)]).latest).toBeUndefined();
  expect(compareMeshLevels([level("a",100,10,{a:1}),level("b",200,10,{b:1})]).latest!.weldStressPct).toBeUndefined();
 });
 it("says when the welds are too coarse and offers the stress mesh",()=>{
  const t=show({size:.03});expect(t).toContain("Too coarse at the welds");expect(t).toContain("3.0 times the 10.0 mm pipe wall");expect(t).toContain("Use stress mesh (12.0 mm at welds)");expect(t).not.toContain("Make mesh finer");
 });
 it("gives the shell the same advice, with its own figures",()=>{
  const plain=show({mesh:{formulation:"shell_5dof",preset:"standard"}});expect(plain).toContain("up to 9% away from CalculiX");expect(plain).toContain("Use stress mesh");expect(plain).not.toContain("Too coarse");
  const at=(junction:number,room:number)=>renderToStaticMarkup(createElement(ShoeMeshCheck,{study:{meshSettings:settings({...stress,formulation:"shell_5dof",localJunctionElementSizeM:junction})} as FeaStudySpec,wallM:.01,stress:{...stress,localJunctionElementSizeM:room},onChange:()=>{}}));
  expect(at(.003,.003)).toContain("within 7% of CalculiX");expect(at(.003,.003)).toContain("Press Solve Shell FE");expect(at(.0045,.0045)).toContain("too long for the mesh that came closest");
 });
 it("does not call a mesh settled while the weld stress still moves",()=>{
  const at=(x:number)=>show({size:.012,mesh:stress,levels:[level("a",100,10,{a:100}),level("b",200,10.1,{a:x})]});
  expect(at(120)).toContain("largest weld stress +20.0%. The result still changes by more than 3%. Make the mesh finer");
  expect(at(102)).toContain("good sign but not a proof");expect(at(102)).toContain("Make mesh finer (9.6 mm at welds)");
  expect(show({size:.012,mesh:stress,levels:[level("a",100,10),level("b",200,10.1)]})).toContain("No weld stress could be compared");
 });
 it("keeps the finer mesh inside browser memory and explains a memory stop",()=>{
  expect(finerStep(10_000)).toBe(.8);expect(finerStep(21_498)).toBeCloseTo(.859,3);expect(finerStep(29_064)).toBeUndefined();
  const full=show({size:.012,elements:29_064,mesh:stress});expect(full).toContain("near the largest one the browser can solve");expect(full).not.toContain("Make mesh finer");
  const stop=show({mesh:{...stress,localJunctionElementSizeM:.008},errorText:"[MEMORY_LIMIT] Generic(OutOfMemory)"});expect(stop).toContain("more memory than the browser allows");expect(stop).toContain("Use stress mesh");
 });
});
