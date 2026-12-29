import {inventory} from "./verify_runtime_manifest.mjs";
import {mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,cpSync,rmSync} from "node:fs";
import {resolve,join,relative} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
const root=resolve(fileURLToPath(new URL("..",import.meta.url))),crate=join(root,"crates/fea-kernel-rs"),publicRoot=join(root,"apps/studio-web/public/quadratic-runtime"),temp=join(root,"crates/fea-kernel-rs/target/nx05-pack");
const hash=b=>createHash("sha256").update(b).digest("hex");
const walk=(dir)=>readdirSync(dir).flatMap(name=>{const p=join(dir,name);return statSync(p).isDirectory()?walk(p):[p]});
rmSync(publicRoot,{recursive:true,force:true});mkdirSync(publicRoot,{recursive:true});mkdirSync(temp,{recursive:true});
const info=(command,args,cwd=root)=>{const p=spawnSync(command,args,{cwd,encoding:"utf8"});if(p.status!==0)throw Error(command+" metadata unavailable");return p.stdout.trim()};
const sourceCommit=info("git",["rev-parse","HEAD"]),sourceTree=info("git",["rev-parse","HEAD^{tree}"]),rustc=info("rustc",["-Vv"],crate),wasmPack=info("wasm-pack",["--version"],crate);
const variants={};
for(const mode of ["st","mt"]){
 const out=join(temp,mode);rmSync(out,{recursive:true,force:true});
 const args=["build","--release","--target","web","--out-dir",out,"--out-name","quadratic_kernel","--no-opt","--","--locked","--features",mode==="mt"?"wasm-static-threads":"wasm",...(mode==="mt"?["-Z","build-std=panic_abort,std"]:[])];
 const env={...process.env,RUSTFLAGS:mode==="mt"?"-C target-feature=+atomics,+bulk-memory,+mutable-globals,+simd128 -Clink-arg=--shared-memory -Clink-arg=--max-memory=1717960704 -Clink-arg=--import-memory -Clink-arg=--export=__wasm_init_tls -Clink-arg=--export=__tls_size -Clink-arg=--export=__tls_align -Clink-arg=--export=__tls_base":"-C target-feature=+simd128"};
 const p=spawnSync("wasm-pack",args,{cwd:crate,env,stdio:"inherit"});if(p.status!==0)throw Error("wasm-pack "+mode+" failed");
 const bytes=readFileSync(join(out,"quadratic_kernel_bg.wasm")),sha=hash(bytes),dest=join(publicRoot,mode+"-"+sha.slice(0,16));mkdirSync(dest,{recursive:true});
 // Atomics feature alone no longer guarantees imported shared linear memory.
 const module=new WebAssembly.Module(bytes),imports=WebAssembly.Module.imports(module),memoryImports=imports.filter(i=>i.kind==="memory");
 const glue=readFileSync(join(out,"quadratic_kernel.js"),"utf8");
 if(mode==="mt"&&(memoryImports.length!==1||!(/shared\s*:\s*true/.test(glue))))throw Error("MT binary does not import shared memory");
 if(mode==="st"&&memoryImports.length!==0)throw Error("ST unexpectedly imports memory");

 for(const f of walk(out)){const rel=relative(out,f).replaceAll("\\","/");if(rel.endsWith(".js")||rel.endsWith(".wasm")){const d=join(dest,rel);mkdirSync(resolve(d,".."),{recursive:true});cpSync(f,d);}}
 variants[mode]={module:relative(publicRoot,join(dest,"quadratic_kernel.js")).replaceAll("\\","/"),wasm:relative(publicRoot,join(dest,"quadratic_kernel_bg.wasm")).replaceAll("\\","/"),sha256:sha,bytes:bytes.length,memoryLimitBytes:mode==="mt"?1717960704:null,buildFlags:{args:args.map(a=>a===out?"<output>":a),rustFlags:env.RUSTFLAGS}};
}
writeFileSync(join(publicRoot,"manifest.json"),JSON.stringify({schema:"g3d-quadratic-runtime/1",sourceCommit,sourceTree,rustc,wasmPack,variants,files:inventory(publicRoot)},null,2)+"\n");console.log(variants);
