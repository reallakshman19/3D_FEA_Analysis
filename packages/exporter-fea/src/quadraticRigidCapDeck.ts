import {capPhysicalRows,generalizedCapLoads,trunnionHalfAction,type QuadraticTrunnionHalfMesh} from "@g3d/core-contracts";
const number=(n:number)=>{if(!Number.isFinite(n))throw Error("Nonfinite deck value");return n.toExponential(11);};
/** Explicit equations for independently translating/rotating rigid cap.
 * Two virtual proxy nodes are algebraic references, never volume cells.
 * Rotation proxy length scale and work-conjugate loads are in the receipt. */
export function quadraticTrunnionMomentDeck(mesh:QuadraticTrunnionHalfMesh,material:{youngsModulusPa:number;poissonsRatio:number},action:"ML"|"MC"|"MT"){
 const E=material.youngsModulusPa,nu=material.poissonsRatio;if(!(E>0)||!Number.isFinite(E)||!Number.isFinite(nu)||nu<=-1||nu>=.5)throw Error("Assign valid elastic material.");
 const r=mesh.request,k=trunnionHalfAction(action,[r.lengthM/2,r.outerM+r.projectionM,0]),N=mesh.coordinates.length,tRef=N+1,rRef=N+2;
 const nodes=(f:keyof QuadraticTrunnionHalfMesh["faces"])=>[...new Set(mesh.faces[f].flatMap(a=>a.nodes))].sort((a,b)=>a-b);
 const fixed=new Set<string>(),equations:string[]=[];
 const hold=(i:number,d:number)=>fixed.add(`${i},${d},${d},0`);
 for(const i of nodes("ends"))for(const d of [1,2,3])hold(i+1,d);
 for(const i of nodes("symZ"))for(const d of k.symmetry==="even"?[3]:[1,2])hold(i+1,d);
 for(let j=0;j<6;j++){const active=j<3?k.translationActive.includes(j):k.rotationActive.includes(j-3);if(!active)hold(j<3?tRef:rRef,j%3+1);}
 let tied=0;
 for(const i of nodes("cap")){
  const rows=capPhysicalRows(mesh.coordinates[i],k);
  for(let d=0;d<3;d++){
   const terms=[`${i+1},${d+1},1`];for(let j=0;j<6;j++){
    const active=j<3?k.translationActive.includes(j):k.rotationActive.includes(j-3),v=rows[d][j];
    if(active&&Math.abs(v)>1e-12)terms.push(`${j<3?tRef:rRef},${j%3+1},${number(-v)}`);
   }
   const isFixed=fixed.has(`${i+1},${d+1},${d+1},0`);
   if(terms.length===1){hold(i+1,d+1);continue;}
   if(isFixed)throw Error("Rigid cap kinematics conflict with physical symmetry or clamps.");
   equations.push("*EQUATION",String(terms.length),...Array.from({length:Math.ceil(terms.length/3)},(_,i)=>terms.slice(i*3,i*3+3).join(",")));tied++;
  }
 }
 if(!tied)throw Error("No rigid cap displacement equations.");
 const coords=[...mesh.coordinates,k.referenceM,k.referenceM],lines=["*HEADING","Physical outside-pad EX half with source rigid cap moments, SI","*NODE",...coords.map((p,i)=>[i+1,...p.map(number)].join(",")),"*ELEMENT, TYPE=C3D20R, ELSET=ALL"];
 for(const [i,c]of mesh.cells.entries()){if(c.kind!=="hex20")throw Error("Unsupported EX cell");const ids=c.nodes.map(n=>n+1);lines.push([i+1,...ids.slice(0,14)].join(",")+",",ids.slice(14).join(","));}
 lines.push("*NSET, NSET=CAPREF",tRef+","+rRef,"*MATERIAL, NAME=MAT","*ELASTIC",number(E)+","+number(nu),"*SOLID SECTION, ELSET=ALL, MATERIAL=MAT","*BOUNDARY",...fixed,...equations,"*STEP","*STATIC","*CLOAD");
 generalizedCapLoads(k).forEach((v,j)=>{if(v!==0)lines.push([j<3?tRef:rRef,j%3+1,number(v)].join(","));});
 lines.push("*NODE PRINT, NSET=CAPREF","U","*NODE FILE","U,RF","*EL FILE","S","*END STEP");
 return {text:lines.join("\n")+"\n",load:{action,material,kinematics:k,physicalNodeCount:N,translationReference:tRef-1,rotationReference:rRef-1,tied}};
}
