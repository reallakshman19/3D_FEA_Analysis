import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {defaultShoe,type FeaMeshSettings,type ShoeMeshProfile,type WorkerProgress} from "@g3d/core-contracts";
import {GmshMesherClient} from "../../../packages/mesher-gmsh/src/gmshMesherClient";
import {GmshMesherSession} from "../../../packages/mesher-gmsh/src/mesherSession";
import {fillLimitMs} from "../../../packages/mesher-gmsh/src/solidMesh";
import {SHOE_STARTERS} from "../src/ui/shoeStarters";
import {shoeStressMesh} from "../src/ui/shoeStressMesh";

type Sent={reqId:string;type:string;payload:{backupOnly?:boolean;brepBytes?:Uint8Array}};
/** Stands in for the browser's worker: it records what it is sent and answers only when told to. */
class FakeWorker{
 static all:FakeWorker[]=[];onmessage:((e:{data:unknown})=>void)|null=null;onerror=null;sent:Sent[]=[];ended=false;
 constructor(){FakeWorker.all.push(this);}
 postMessage(m:Sent){this.sent.push(m);}
 terminate(){this.ended=true;}
 say(m:object){this.onmessage!({data:{reqId:this.sent.at(-1)!.reqId,...m}});}
 fill(stage:string,stopAfterMs:number){this.say({kind:"progress",progress:45,stage,stopAfterMs});}
}
const settings={elementOrder:2} as FeaMeshSettings,bytes=()=>new Uint8Array([1,2,3]);
/** Lets promises settle without moving the clock. */
const settle=()=>vi.advanceTimersByTimeAsync(0);

describe("A solid mesh that never ends",()=>{
 beforeEach(()=>{FakeWorker.all=[];vi.useFakeTimers();vi.stubGlobal("Worker",FakeWorker);});
 afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
 it("ends the stuck worker and builds the mesh with the second method in a new one",async()=>{
  const seen:WorkerProgress[]=[],job=new GmshMesherClient().generateVolumeMesh(bytes(),settings,{},e=>seen.push(e));await settle();
  const first=FakeWorker.all[0];expect(first.sent[0].payload.backupOnly).toBe(false);
  first.fill("fill",10_000);await vi.advanceTimersByTimeAsync(9_999);expect(first.ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1);expect(first.ended).toBe(true);
  const second=FakeWorker.all[1];expect(second.sent[0].payload).toMatchObject({backupOnly:true});expect([...second.sent[0].payload.brepBytes!]).toEqual([1,2,3]);
  expect(seen.some(e=>e.detail?.includes("got stuck")&&e.detail.includes("same sizes"))).toBe(true);
  second.say({kind:"response",ok:true,result:"mesh"});await expect(job).resolves.toBe("mesh");
 });
 it("leaves a worker alone that moves on or finishes in time",async()=>{
  const client=new GmshMesherClient(),job=client.generateVolumeMesh(bytes(),settings,{});await settle();const w=FakeWorker.all[0];
  w.fill("fill",10_000);await vi.advanceTimersByTimeAsync(9_000);w.say({kind:"progress",progress:75,stage:"extract"});await vi.advanceTimersByTimeAsync(60_000);
  w.say({kind:"response",ok:true,result:"mesh"});await expect(job).resolves.toBe("mesh");await vi.advanceTimersByTimeAsync(60_000);
  expect(w.ended).toBe(false);expect(FakeWorker.all).toHaveLength(1);
 });
 it("stops with advice when the second method gets stuck as well, and can mesh again after that",async()=>{
  const client=new GmshMesherClient(),job=client.generateVolumeMesh(bytes(),settings,{}).catch((e:Error)=>e.message);await settle();
  FakeWorker.all[0].fill("fill",10_000);await vi.advanceTimersByTimeAsync(10_000);
  FakeWorker.all[1].fill("fill-backup",40_000);await vi.advanceTimersByTimeAsync(40_000);
  expect(await job).toContain("Change an element size by a few percent");expect(FakeWorker.all).toHaveLength(2);
  const next=client.generateVolumeMesh(bytes(),settings,{});await settle();FakeWorker.all[2].say({kind:"response",ok:true,result:"mesh"});await expect(next).resolves.toBe("mesh");
 });
 it("passes other errors on without a second try",async()=>{
  const job=new GmshMesherClient().generateVolumeMesh(bytes(),settings,{}).catch((e:Error)=>e.message);await settle();
  FakeWorker.all[0].fill("fill",10_000);FakeWorker.all[0].say({kind:"response",ok:false,error:{code:"MESHER_ERROR",message:"No face"}});
  expect(await job).toBe("[MESHER_ERROR] No face");await vi.advanceTimersByTimeAsync(60_000);expect(FakeWorker.all).toHaveLength(1);
 });
 it("drops the time limit when the worker crashes, so that it cannot end the next job",async()=>{
  const client=new GmshMesherClient(),job=client.generateVolumeMesh(bytes(),settings,{}).catch((e:Error)=>e.message);await settle();const w=FakeWorker.all[0];
  w.fill("fill",10_000);(w.onerror as unknown as (e:{message:string})=>void)({message:"crashed"});expect(await job).toBe("crashed");
  const next=client.generateVolumeMesh(bytes(),settings,{});await settle();await vi.advanceTimersByTimeAsync(20_000);expect(w.ended).toBe(false);
  w.say({kind:"response",ok:true,result:"mesh"});await expect(next).resolves.toBe("mesh");
 });
 it("allows more time on a slower computer and for the second method",()=>{
  expect(fillLimitMs(500,false)).toBe(10_000);expect(fillLimitMs(6_000,false)).toBe(48_000);expect(fillLimitMs(6_000,true)).toBeGreaterThan(fillLimitMs(6_000,false));expect(fillLimitMs(undefined,false)).toBeGreaterThan(60_000);
 });
});

it("builds the 4 inch starter shoe with the second method, at the size where the first never ends",async()=>{
 const t=SHOE_STARTERS[0],wallM=t.wallThicknessM,c={outerRadiusM:t.outerDiameterM/2,wallM,lengthM:t.lengthM},mesh=shoeStressMesh(t.shoe,c,wallM,false);
 expect(mesh.localJunctionElementSizeM).toBe(.007);
 const p:ShoeMeshProfile={dimensions:{...defaultShoe(),...t.shoe},innerRadiusM:c.outerRadiusM-wallM,hostThicknessM:wallM,lengthM:c.lengthM,origin:[0,0,0],axis:[1,0,0],up:[0,1,0],transverse:[0,0,1]};
 const brep=new Uint8Array(gunzipSync(readFileSync(new URL("./fixtures/one-web-4in-shoe.brep.gz",import.meta.url)))),limits:(number|undefined)[]=[];
 const faces={950001:"face_950001|pt:0,0,0.05414|n:-1,0,0|tol:0.000855",950002:"face_950002|pt:0.7,0,0.05414|n:1,0,0|tol:0.000855"};
 const r=await new GmshMesherSession().generateVolumeMesh("a",brep,{...mesh,elementOrder:2,curvatureRefinement:true,formulation:"tet10",shoeProfile:p} as FeaMeshSettings,faces,e=>{if(e.stage?.startsWith("fill"))limits.push(e.stopAfterMs);},undefined,true);
 expect(r.qualityStats.backupSolidMesh).toBe(true);expect(r.qualityStats.invertedElementCount).toBe(0);expect(r.qualityStats.tet10JacobianAudit!.certified).toBe(r.qualityStats.elementCount);
 expect(r.qualityStats.elementCount).toBeGreaterThan(15_000);expect(r.qualityStats.elementCount).toBeLessThan(28_500);expect(limits).toHaveLength(1);expect(limits[0]).toBeGreaterThanOrEqual(40_000);
},60_000);
