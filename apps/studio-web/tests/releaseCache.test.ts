import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {describe,expect,it} from "vitest";
const script=readFileSync(new URL("../public/sw.js",import.meta.url),"utf8").replace("__G3D_BUILD_VERSION__","new");
function fixture(scope="https://example.test/modeller/"){
 const actions:Record<string,(e:any)=>void>={},deleted:string[]=[],lookups:string[]=[],ownPrefix="g3d-studio:"+encodeURIComponent(scope)+":";
 const cache={match:async()=>{lookups.push("match");return "old";},put:async()=>{},addAll:async()=>{}};
 const caches={keys:async()=>[ownPrefix+"old",ownPrefix+"new","steelsections-v3","g3d-studio-static-v2","g3d-studio:"+encodeURIComponent("https://example.test/other/")+":old"],delete:async(k:string)=>deleted.push(k),open:async()=>cache};
 runInNewContext(script,{URL,caches,fetch:async()=>{throw Error("offline")},self:{registration:{scope},addEventListener:(type:string,f:any)=>actions[type]=f,skipWaiting:()=>{},clients:{claim:async()=>{}}}});
 return {actions,deleted,lookups,ownPrefix};
}
describe("release cache isolation",()=>{
 it("prunes only older caches of the same scope",async()=>{
  const f=fixture();let promise:Promise<unknown>|undefined;
  f.actions.activate({waitUntil:(p:Promise<unknown>)=>promise=p});await promise;
  expect(f.deleted).toEqual([f.ownPrefix+"old"]);
 });
 it("never serves stale runtime metadata or intercepts another app",()=>{
  const f=fixture();let intercepted=0;
  for(const [url,cache] of [["https://example.test/modeller/quadratic-runtime/manifest.json","default"],["https://example.test/modeller/index.html","no-store"],["https://example.test/other/index.html","default"],["https://example.test/modeller/assets/app-abcdefgh.js","reload"]]){
    f.actions.fetch({request:{url,method:"GET",cache},respondWith:()=>intercepted++});
  }
  expect(intercepted).toBe(0);expect(f.lookups).toEqual([]);
 });
 it("scoped immutable asset can be served offline only from own cache",async()=>{
  const f=fixture();let result:Promise<unknown>|undefined;
  f.actions.fetch({request:{url:"https://example.test/modeller/assets/app-abcdefgh.js",method:"GET",cache:"default"},respondWith:(p:Promise<unknown>)=>result=p});
  expect(await result).toBe("old");
 });
});
