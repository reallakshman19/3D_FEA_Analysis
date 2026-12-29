import {q8,wrenchAt,type Vec3,type BondedMesh,type BondedLoad} from "@g3d/core-contracts";
const num=(x:number)=>{if(!Number.isFinite(x))throw Error("Nonfinite deck value");return x.toExponential(14);};
/** Consistent Q8 face integration of linear traction:
 * tx=N/A + My*z/Iy - Mz*y/Iz; transverse direct shears plus torsion
 * equilibrated by polar second moment (not Saint-Venant warping stress). */
export function bondedDeck(mesh:BondedMesh):{text:string;load:BondedLoad}{
 const {request:r,coordinates:xyz,cells,faces}=mesh,{forceN:F,momentNm:M,right:b}=r;
 const center:Vec3=[b.center[0]+b.size[0]/2,b.center[1],b.center[2]];
 const A=b.size[1]*b.size[2],Iy=A*b.size[2]**2/12,Iz=A*b.size[1]**2/12;
 const forces=new Float64Array(xyz.length*3),g=[-Math.sqrt(3/5),0,Math.sqrt(3/5)],w=[5/9,8/9,5/9];
 // end face node order is y+, z+; use actual Q8 shape functions.
 for(const f of faces.end)for(let i=0;i<3;i++)for(let j=0;j<3;j++){
  const N=q8(g[i],g[j]),p=[0,1,2].map(k=>N.reduce((v,a,n)=>v+a*xyz[f.nodes[n]][k],0));
  const y=p[1]-center[1],z=p[2]-center[2],t=[F[0]/A+M[1]*z/Iy-M[2]*y/Iz,F[1]/A-M[0]*z/(Iy+Iz),F[2]/A+M[0]*y/(Iy+Iz)];
  const dv=A/(4*b.transverse**2)*w[i]*w[j];
  f.nodes.forEach((n,k)=>{for(let d=0;d<3;d++)forces[3*n+d]+=N[k]*t[d]*dv;});
 }
 const integrated=wrenchAt(xyz,forces,center);
 for(let i=0;i<3;i++)if(Math.abs(integrated.force[i]-F[i])>1e-8*Math.max(1,Math.abs(F[i]))||Math.abs(integrated.moment[i]-M[i])>1e-8*Math.max(1,Math.abs(M[i])))throw Error("Applied traction failed six-resultant conservation.");
 const lines=["*HEADING","NX06 bonded planar boxes; one-way signed beam cut resultants, SI","*NODE",...xyz.map((p,i)=>[i+1,...p.map(num)].join(","))];
 for(const [start,end,name]of [[0,mesh.bodySplit,"LEFT"],[mesh.bodySplit,cells.length,"RIGHT"]] as const){
  lines.push("*ELEMENT, TYPE=C3D20R, ELSET="+name);
  for(let i=start;i<end;i++){const ids=cells[i].nodes.map(n=>n+1);lines.push([i+1,...ids.slice(0,14)].join(",")+",",ids.slice(14).join(","));}
 }
 for(const [name,body]of [["LEFT",r.left],["RIGHT",r.right]] as const)lines.push("*MATERIAL, NAME="+name,"*ELASTIC",num(body.material.youngsModulusPa)+","+num(body.material.poissonsRatio),"*SOLID SECTION, ELSET="+name+", MATERIAL="+name);
 const start=[...new Set(faces.start.flatMap(f=>f.nodes))],end=[...new Set(faces.end.flatMap(f=>f.nodes))];
 lines.push("*NSET, NSET=END",...end.map(n=>String(n+1)),"*BOUNDARY",...start.map(n=>[n+1,1,3,0].join(",")));
 for(const tie of mesh.ties)for(let d=1;d<=3;d++){
  const terms=[(tie.slave+1)+","+d+",1",...tie.masters.map(m=>[m.node+1,d,num(-m.weight)].join(","))];
  lines.push("*EQUATION",String(terms.length),...Array.from({length:Math.ceil(terms.length/3)},(_,i)=>terms.slice(i*3,i*3+3).join(",")));
 }
 lines.push("*STEP","*STATIC","*CLOAD");
 forces.forEach((x,i)=>{if(Math.abs(x)>1e-14)lines.push([Math.floor(i/3)+1,i%3+1,num(x)].join(","));});
 lines.push("*NODE PRINT, NSET=END","U","*NODE FILE","U,RF","*EL FILE","S","*END STEP");
 return {text:lines.join("\n")+"\n",load:{center,forceN:F,momentNm:M,appliedForceN:integrated.force,appliedMomentNm:integrated.moment}};
}
