import type {QuadraticSpoolMesh,Vec3} from "@g3d/core-contracts";
// CalculiX 2.21 input fields accept bounded numeric card widths.
const number=(n:number)=>{if(!Number.isFinite(n))throw Error("Nonfinite deck value");return n.toExponential(11);};
const q=[[-Math.sqrt(3/5),5/9],[0,8/9],[Math.sqrt(3/5),5/9]];
const shape=(n:number,r:number,s:number)=>n===8?[
 -(1-r)*(1-s)*(1+r+s)/4,-(1+r)*(1-s)*(1-r+s)/4,
 -(1+r)*(1+s)*(1-r-s)/4,-(1-r)*(1+s)*(1+r-s)/4,
 (1-r*r)*(1-s)/2,(1+r)*(1-s*s)/2,(1-r*r)*(1+s)/2,(1-r)*(1-s*s)/2
]:[(1-r-s)*(1-2*r-2*s),r*(2*r-1),s*(2*s-1),4*r*(1-r-s),4*r*s,4*s*(1-r-s)];
/** Consistent distributed cap traction t=(z,0,-x) scaled to exact signed
 * applied torque; no cap rigid coupling. Integrate actual curved face shape. */
export function quadraticSpoolLoads(mesh:QuadraticSpoolMesh,torqueNm:number){
 if(!Number.isFinite(torqueNm)||torqueNm===0)throw Error("Enter a nonzero finite signed torque.");
 const {coordinates,request:{center}}=mesh,loads=coordinates.map(()=>[0,0,0] as Vec3);
 let capArea=0;
 for(const face of mesh.faces.end){const ids=face.nodes,n=ids.length;
  if(n!==6&&n!==8)throw Error("Unsupported quadratic cap face.");
  for(const [u,wu] of q)for(const [v,wv] of q){
   const r=n===8?u:(1+u)/2,s=n===8?v:(1+v)*(1-r)/2,w=wu*wv*(n===8?1:(1-r)/4);
   const N=shape(n,r,s),h=1e-5;
   // These serendipity/triangular polynomials are degree <=2 per variable,
   // so centered derivatives are algebraically exact up to floating roundoff.
   const dr=shape(n,r+h,s).map((x,i)=>(x-shape(n,r-h,s)[i])/(2*h)),
         ds=shape(n,r,s+h).map((x,i)=>(x-shape(n,r,s-h)[i])/(2*h));
   const sum=(a:number[],k:number)=>a.reduce((z,x,i)=>z+x*(coordinates[ids[i]][k]-center[k]),0);
   const x=sum(N,0),z=sum(N,2),jac=sum(dr,2)*sum(ds,0)-sum(dr,0)*sum(ds,2);
   if(!(jac>0)||!Number.isFinite(jac))throw Error("Nonpositive cap face orientation/Jacobian.");
   capArea+=jac*w;ids.forEach((id,i)=>{loads[id][0]+=N[i]*z*jac*w;loads[id][2]-=N[i]*x*jac*w;});
  }
 }
 const total=()=>loads.reduce((a,f,i)=>a+(coordinates[i][2]-center[2])*f[0]-(coordinates[i][0]-center[0])*f[2],0);
 const raw=total();if(!(raw>0))throw Error("Invalid torsional cap integration.");
 const scale=torqueNm/raw;loads.forEach(f=>{f[0]*=scale;f[2]*=scale;});
 const forceN=loads.reduce((a,f)=>a.map((x,i)=>x+f[i]) as Vec3,[0,0,0] as Vec3);
 return {loads,forceN,torqueNm:total(),capAreaM2:capArea};
}
export function quadraticSpoolDeck(mesh:QuadraticSpoolMesh,material:{youngsModulusPa:number;poissonsRatio:number},torqueNm:number){
 const E=material.youngsModulusPa,nu=material.poissonsRatio;if(!(E>0)||!Number.isFinite(E)||!Number.isFinite(nu)||nu<=-1||nu>=.5)throw Error("Assign valid elastic material.");
 const integrated=quadraticSpoolLoads(mesh,torqueNm),fixed=[...new Set(mesh.faces.start.flatMap(f=>f.nodes))].sort((a,b)=>a-b);
 const lines=["*HEADING","NX04 physical swept spool - SI units; separate external torsion benchmark","*NODE",
  ...mesh.coordinates.map((p,i)=>[i+1,...p.map(number)].join(","))];
 for(const [kind,type] of [["hex20","C3D20R"],["wedge15","C3D15"]] as const){
  const cells=mesh.cells.map((c,i)=>({c,i})).filter(({c})=>c.kind===kind);if(!cells.length)continue;
  lines.push("*ELEMENT, TYPE="+type+", ELSET="+type);
  for(const {c,i}of cells){const ids=c.nodes.map(n=>n+1);lines.push([i+1,...ids.slice(0,14)].join(",")+",",ids.slice(14).join(","));}
 }
 lines.push("*MATERIAL, NAME=MAT","*ELASTIC",number(E)+","+number(nu));
 for(const [kind,type]of [["hex20","C3D20R"],["wedge15","C3D15"]] as const)if(mesh.cells.some(c=>c.kind===kind))lines.push("*SOLID SECTION, ELSET="+type+", MATERIAL=MAT");
 lines.push("*BOUNDARY",...fixed.map(i=>(i+1)+",1,3,0"),"*STEP","*STATIC","*CLOAD");
 integrated.loads.forEach((f,i)=>f.forEach((v,k)=>{if(v!==0)lines.push([i+1,k+1,number(v)].join(","));}));
 lines.push("*NODE FILE","U,RF","*EL FILE","S","*END STEP");
 const {innerM:a,outerM:b,lengthM:L}=mesh.request,J=Math.PI/2*(b**4-a**4),G=E/(2*(1+nu));
 return {text:lines.join("\n")+"\n",receipt:{...integrated,loads:undefined,fixedNodes:fixed.length,expectedTwistRad:torqueNm*L/(G*J),expectedOuterDisplacementM:torqueNm*L*b/(G*J),analyticPolarMomentM4:J,material}};
}
