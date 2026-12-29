import {verifyRuntimeInventory} from "./verify_runtime_manifest.mjs";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {createHash} from "node:crypto";
import { brotliCompressSync } from "node:zlib";

const distDir = resolve("apps/studio-web/dist");
const MAX_EAGER_BROTLI_BYTES = 250 * 1024;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const failures = [];
let allFiles = [];
try { allFiles = walk(distDir); } catch {
  console.error(`FAIL: dist directory not found at ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

const indexHtml = readFileSync(join(distDir, "index.html"), "utf-8");
if (/["']\/assets\//.test(indexHtml)) {
  failures.push("index.html contains root-relative '/assets/' URLs (breaks subpath static hosting).");
}

const headersPath = join(distDir, "_headers");
if (!existsSync(headersPath)) {
  failures.push("dist/_headers is missing (add apps/studio-web/public/_headers for COOP/COEP).");
} else {
  const headersText = readFileSync(headersPath, "utf-8");
  if (!/Cross-Origin-Opener-Policy:\s*same-origin/i.test(headersText)) failures.push("dist/_headers missing COOP same-origin.");
  if (!/Cross-Origin-Embedder-Policy:\s*require-corp/i.test(headersText)) failures.push("dist/_headers missing COEP require-corp.");
}

for (const requiredFile of ["manifest.webmanifest", "sw.js"]) {
  if (!existsSync(join(distDir, requiredFile))) failures.push(`dist/${requiredFile} is missing (PWA offline WASM caching).`);
}

const eagerRefs = [...indexHtml.matchAll(/(?:src|href)=["'](\.\/assets\/[^"']+)["']/g)].map((m) => m[1]);
let eagerBrotliBytes = 0;
for (const ref of eagerRefs) {
  if (/(\.wasm|mesher-gmsh|solver-fea)/i.test(ref)) failures.push(`index.html eagerly references lazy-only asset: ${ref}`);
  const abs = resolve(distDir, ref);
  if (existsSync(abs) && (ref.endsWith(".js") || ref.endsWith(".css"))) {
    eagerBrotliBytes += brotliCompressSync(readFileSync(abs)).byteLength;
  }
}
if (eagerBrotliBytes > MAX_EAGER_BROTLI_BYTES) {
  failures.push(`Eager JS+CSS Brotli size ${(eagerBrotliBytes / 1024).toFixed(1)} KB exceeds ${(MAX_EAGER_BROTLI_BYTES / 1024).toFixed(0)} KB budget.`);
}

const nodeBuiltinRe = /["']node:(fs|path|crypto|os|url|stream|buffer|http|https|net|child_process|worker_threads)["']/;
for (const file of allFiles) {
  if (!file.endsWith(".js") && !file.endsWith(".mjs") && !file.endsWith(".html")) continue;
  const text = readFileSync(file, "utf-8");
  const rel = file.slice(distDir.length + 1).replaceAll("\\", "/");
  if (file.endsWith(".js") || file.endsWith(".mjs")) {
    const m = text.match(nodeBuiltinRe);
    if (m) failures.push(`${rel} contains Node.js built-in reference: ${m[0]}`);
    if (/["']\/assets\//.test(text)) failures.push(`${rel} contains root-relative '/assets/' path leak.`);
  }
}

const runtimeManifest=join(distDir,"quadratic-runtime/manifest.json");
if(process.env.G3D_REQUIRE_QUADRATIC==="1"&&!existsSync(runtimeManifest))failures.push("Required fresh quadratic WASM runtime is missing.");
if(existsSync(runtimeManifest)){
 try{
  const m=JSON.parse(readFileSync(runtimeManifest,"utf8")),root=join(distDir,"quadratic-runtime");
  verifyRuntimeInventory(root,m,process.env.G3D_REQUIRE_QUADRATIC==="1",process.env.G3D_EXPECT_QUADRATIC_SHA,process.env.G3D_EXPECT_QUADRATIC_TREE);
  if(m.schema!=="g3d-quadratic-runtime/1"||(process.env.G3D_EXPECT_QUADRATIC_SHA&&m.sourceCommit!==process.env.G3D_EXPECT_QUADRATIC_SHA))throw Error("Quadratic runtime source identity mismatch");
  for(const mode of ["st","mt"]){
   const v=m.variants[mode],dir=mode+"-"+v.sha256.slice(0,16);
   if(!/^[a-f0-9]{64}$/.test(v.sha256)||v.module!==dir+"/quadratic_kernel.js"||v.wasm!==dir+"/quadratic_kernel_bg.wasm")throw Error("Invalid "+mode+" descriptor");
   const bytes=readFileSync(join(root,v.wasm));if(bytes.length!==v.bytes||createHash("sha256").update(bytes).digest("hex")!==v.sha256||!existsSync(join(root,v.module)))throw Error(mode+" asset hash or glue mismatch");
   const imports=WebAssembly.Module.imports(new WebAssembly.Module(bytes)).filter(i=>i.kind==="memory");if(imports.length!==(mode==="mt"?1:0))throw Error(mode+" memory import mismatch");
   if(mode==="mt"&&(v.memoryLimitBytes!==1717960704||!new RegExp("maximum\\s*:\\s*"+(v.memoryLimitBytes/65536)+"\\b").test(readFileSync(join(root,v.module),"utf8"))))throw Error("MT linear memory cap mismatch");
  }
  if(m.variants.st.sha256===m.variants.mt.sha256)throw Error("ST and MT are not distinct");
 }catch(e){failures.push(String(e));}
}

if (failures.length > 0) {
  console.error("Static dist gate FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`Static dist gate PASSED (${allFiles.length} files, eager entry ${(eagerBrotliBytes / 1024).toFixed(1)} KB brotli).`);
