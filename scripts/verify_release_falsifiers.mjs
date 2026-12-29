import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inventory,verifyRuntimeInventory} from "./verify_runtime_manifest.mjs";
const root=mkdtempSync(join(tmpdir(),"g3d-rr-"));
try{
 mkdirSync(join(root,"st-a"));
 writeFileSync(join(root,"st-a","module.js"),"module");
 writeFileSync(join(root,"st-a","kernel.wasm"),"wasm");
 const commit="a".repeat(40),tree="b".repeat(40),m={schema:"g3d-quadratic-runtime/1",sourceCommit:commit,sourceTree:tree,files:inventory(root),rustc:"pinned test",wasmPack:"wasm-pack 0.13.1",variants:{st:{buildFlags:{}},mt:{buildFlags:{}}}};
 verifyRuntimeInventory(root,m,true,commit,tree);
 assert.throws(()=>verifyRuntimeInventory(root,m,true,"c".repeat(40),tree),/identity/);
 assert.throws(()=>verifyRuntimeInventory(root,{...m,files:undefined},true,commit,tree),/inventory/);
 writeFileSync(join(root,"st-a","module.js"),"tamper");
 assert.throws(()=>verifyRuntimeInventory(root,m,true,commit,tree),/file mismatch/);
 writeFileSync(join(root,"st-a","module.js"),"module");
 writeFileSync(join(root,"st-a","unknown.js"),"extra");
 assert.throws(()=>verifyRuntimeInventory(root,m,true,commit,tree),/path mismatch/);
 console.log("Release inventory: positive control + 4 falsifiers passed.");
}finally{rmSync(root,{recursive:true,force:true});}
