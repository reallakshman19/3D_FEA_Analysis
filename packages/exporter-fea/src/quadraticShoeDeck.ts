import type {QuadraticShoeMesh,QuadraticTrunnionMesh} from "@g3d/core-contracts";
const number=(n:number)=>{if(!Number.isFinite(n))throw Error("Nonfinite deck value");return n.toExponential(11);};
/** W-only source-equivalent rigid base, x and z symmetry, physically clamped carrier end. */
function symmetricDeck(mesh:QuadraticShoeMesh|QuadraticTrunnionMesh,material:{youngsModulusPa:number;poissonsRatio:number},fullForceN:number,heading:string){
 const E=material.youngsModulusPa,nu=material.poissonsRatio;if(!(E>0)||!Number.isFinite(E)||!Number.isFinite(nu)||nu<=-1||nu>=.5)throw Error("Assign valid elastic material.");
 const nodes=(k:keyof QuadraticShoeMesh["faces"])=>[...new Set(mesh.faces[k].flatMap(f=>f.nodes))].sort((a,b)=>a-b);
 const base=nodes("base"),master=base[0],fixed=new Set<string>(),hold=(id:number,k:number)=>fixed.add(`${id+1},${k},${k},0`);
 nodes("symX").forEach(id=>hold(id,1));nodes("symZ").forEach(id=>hold(id,3));nodes("end").forEach(id=>[1,2,3].forEach(k=>hold(id,k)));
 base.forEach(id=>{hold(id,1);hold(id,3);if(fixed.has(`${id+1},2,2,0`))throw Error("Rigid base overlaps clamped end.");});
 const lines=["*HEADING",heading,"*NODE",...mesh.coordinates.map((p,i)=>[i+1,...p.map(number)].join(",")),"*ELEMENT, TYPE=C3D20R, ELSET=ALL"];
 for(const [i,c]of mesh.cells.entries()){if(c.kind!=="hex20")throw Error("Unsupported quarter block cell");const n=c.nodes.map(v=>v+1);lines.push([i+1,...n.slice(0,14)].join(",")+",",n.slice(14).join(","));}
 lines.push("*MATERIAL, NAME=MAT","*ELASTIC",number(E)+","+number(nu),"*SOLID SECTION, ELSET=ALL, MATERIAL=MAT","*BOUNDARY",...fixed);
 for(const i of base.slice(1))lines.push("*EQUATION","2",`${i+1},2,1,${master+1},2,-1`);
 lines.push("*STEP","*STATIC","*CLOAD",`${master+1},2,${fullForceN/4}`,"*NODE FILE","U,RF","*EL FILE","S","*END STEP");
 return {text:lines.join("\n")+"\n",load:{fullForceN,quarterForceN:fullForceN/4,masterNode:master,material}};
}

export function quadraticShoeDeck(mesh:QuadraticShoeMesh,material:{youngsModulusPa:number;poissonsRatio:number}){return symmetricDeck(mesh,material,-1000,"Physical outside-pad Type E W-quarter - SI units, no weld bead");}
export function quadraticTrunnionDeck(mesh:QuadraticTrunnionMesh,material:{youngsModulusPa:number;poissonsRatio:number}){return symmetricDeck(mesh,material,1000,"Physical outside-pad wrapped EX FA-quarter - SI units, no weld bead");}
