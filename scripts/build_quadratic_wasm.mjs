import {mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,cpSync,rmSync} from "node:fs";
import {resolve,join,relative} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
const root=resolve(new URL("..",import.meta.url).pathname),crate=join(root,"crates/fea-kernel-rs"),publicRoot=join(root,"apps/studio-web/public/quadratic-runtime"),temp=join(root,"crates/fea-kernel-rs/target/nx05-pack");
const hash=b=>createHash("sha256").update(b).digest("hex");
const walk=(dir)=>readdirSync(dir).flatMap(name=>{const p=join(dir,name);return statSync(p).isDirectory()?walk(p):[p]});
rmSync(publicRoot,{recursive:true,force:true});mkdirSync(publicRoot,{recursive:true});mkdirSync(temp,{recursive:true});
const variants={};
for(const mode of ["st","mt"]){
 const out=join(temp,mode);rmSync(out,{recursive:true,force:true});
 const args=["build","--release","--target","web","--out-dir",out,"--out-name","quadratic_kernel","--no-opt","--","--locked","--features",mode==="mt"?"wasm-threads":"wasm",...(mode==="mt"?["-Z","build-std=panic_abort,std"]:[])];
 const env={...process.env,RUSTFLAGS:mode==="mt"?"-C target-feature=+atomics,+bulk-memory,+mutable-globals,+simd128":"-C target-feature=+simd128"};
 const p=spawnSync("wasm-pack",args,{cwd:crate,env,stdio:"inherit"});if(p.status!==0)throw Error("wasm-pack "+mode+" failed");
 const bytes=readFileSync(join(out,"quadratic_kernel_bg.wasm")),sha=hash(bytes),dest=join(publicRoot,mode+"-"+sha.slice(0,16));mkdirSync(dest,{recursive:true});
 for(const f of walk(out)){const rel=relative(out,f).replaceAll("\\","/");if(rel.endsWith(".js")||rel.endsWith(".wasm")){const d=join(dest,rel);mkdirSync(resolve(d,".."),{recursive:true});cpSync(f,d);}}
 variants[mode]={module:relative(publicRoot,join(dest,"quadratic_kernel.js")).replaceAll("\\","/"),wasm:relative(publicRoot,join(dest,"quadratic_kernel_bg.wasm")).replaceAll("\\","/"),sha256:sha,bytes:bytes.length};
}
writeFileSync(join(publicRoot,"manifest.json"),JSON.stringify({schema:"g3d-quadratic-runtime/1",variants},null,2)+"\n");console.log(variants);
