import type {GmshApi} from "./gmshRuntime";
/** Gmsh stopped while filling the solid. In this WASM build boundary recovery can end
 * early without an error, which leaves a half-built mesh that faults when it is read. */
export class IncompleteSolidMesh extends Error {}
export const isWasmFault=(e:unknown)=>/memory access out of bounds|RuntimeError|unreachable/i.test(e instanceof Error?`${e.name}: ${e.message}`:String(e));
/** How long filling the solid may take before it counts as stuck. Boundary recovery can also run in circles
 * for ever, and nothing inside the WASM can stop it. The surface mesh, made just before on the same computer,
 * is the yardstick: on every shoe and trunnion tried the solid took less than twice as long, on a plain block three times. */
export const fillLimitMs=(surfaceMs:number|undefined,backup:boolean)=>(surfaceMs===undefined?180_000:Math.max(10_000,8*surfaceMs))*(backup?4:1);
/** Fills the solid and returns its nodes. The backup is Gmsh's frontal method, which
 * recovers the boundary another way and keeps every element size as given. */
export function fillSolid(gmsh:GmshApi,backup:boolean){
 gmsh.option.setNumber("Mesh.Algorithm3D",backup?4:1);
 try{
  gmsh.model.mesh.generate(3);
  const nodes=gmsh.model.mesh.getNodes();
  if(nodes.nodeTags.length)return nodes;
 }catch(e){if(!isWasmFault(e))throw e;}
 throw new IncompleteSolidMesh("The mesh library stopped before the solid was filled, with both of its methods. Change an element size by a few percent, then solve again.");
}
