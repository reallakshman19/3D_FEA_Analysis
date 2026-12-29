import {createHash} from "node:crypto";
import {readdirSync,readFileSync,statSync} from "node:fs";
import {join,relative} from "node:path";
export const digest = b => createHash("sha256").update(b).digest("hex");
export function inventory(root, dir=root) {
 return Object.fromEntries(readdirSync(dir).sort().flatMap(name=>{
  const p=join(dir,name);
  return statSync(p).isDirectory()?Object.entries(inventory(root,p)):[[relative(root,p).replaceAll("\\","/"),{bytes:statSync(p).size,sha256:digest(readFileSync(p))}]];
 }));
}
export function verifyRuntimeInventory(root,m,strict=false,expectedCommit,expectedTree){
 if(m.schema!=="g3d-quadratic-runtime/1")throw Error("Runtime manifest schema mismatch");
 if(expectedCommit&&m.sourceCommit!==expectedCommit||expectedTree&&m.sourceTree!==expectedTree)throw Error("Runtime source identity mismatch");
 if(!m.files){if(strict)throw Error("Runtime file hash inventory missing");return;}
 if(!/^[a-f0-9]{40}$/.test(m.sourceCommit)||! /^[a-f0-9]{40}$/.test(m.sourceTree))throw Error("Runtime provenance missing");
 const actual=inventory(root);delete actual["manifest.json"];
 const keys=Object.keys(actual).sort(),expected=Object.keys(m.files).sort();
 if(JSON.stringify(keys)!==JSON.stringify(expected))throw Error("Runtime inventory path mismatch");
 for(const name of keys)if(actual[name].bytes!==m.files[name].bytes||actual[name].sha256!==m.files[name].sha256)throw Error("Runtime file mismatch: "+name);
 if(strict&&(!m.rustc||m.wasmPack!=="wasm-pack 0.13.1"||!m.variants.st.buildFlags||!m.variants.mt.buildFlags))throw Error("Unpinned runtime toolchain or build flags");
}
