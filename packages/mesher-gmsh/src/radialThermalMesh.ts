import {crossVec3,normalizeVec3,type RadialThermalSettings,type FeaMeshSettings,type VolumeMeshPayload} from "@g3d/core-contracts";
import {inspectShellTopology} from "./shellTopology";
import type {GmshApi} from "./gmshRuntime";
/** For thick-wall axisymmetric radial conduction the thermal unknowns are
 * radial FE layers, NOT a structural Kirchhoff shell. A verified CAD envelope
 * gives a visualization mesh on the exact analytic midsurface. */
export function radialThermalMesh(gmsh:GmshApi,volume:number,p:RadialThermalSettings,s:FeaMeshSettings):VolumeMeshPayload{
 const R=(p.innerM+p.outerM)/2,t=p.outerM-p.innerM,L=p.lengthM,expected=Math.PI*(p.outerM*p.outerM-p.innerM*p.innerM)*L;
 if(!(R>0&&t>0&&L>0))throw Error("Invalid radial thermal CAD dimensions.");
 const vol=gmsh.model.occ.getMass(3,volume).mass,center=gmsh.model.occ.getCenterOfMass(3,volume),box=gmsh.model.getBoundingBox(3,volume);
 const mid=p.origin.map((o,k)=>o+L*p.axis[k]/2);
 const target=[center.x,center.y,center.z],lo=[box.xmin,box.ymin,box.zmin],hi=[box.xmax,box.ymax,box.zmax];
 const extent=p.axis.map(v=>Math.abs(v)*L/2+p.outerM*Math.sqrt(Math.max(0,1-v*v)));
 const tol=Math.max(1e-6,1e-4*L,1e-4*p.outerM);
 if(!Number.isFinite(vol)||Math.abs(vol/expected-1)>1e-5||target.some((v,k)=>Math.abs(v-mid[k])>tol)||lo.some((v,k)=>Math.abs(v-mid[k]+extent[k])>tol)||hi.some((v,k)=>Math.abs(v-mid[k]-extent[k])>tol))throw Error("Radial layer CAD volume or envelope differs from authored spool.");
 const e=normalizeVec3(crossVec3(p.axis,Math.abs(p.axis[0])<.8?[1,0,0]:[0,1,0])),f=crossVec3(p.axis,e),h=s.maxElementSizeM??Math.min(L/4,R*.15);
 const nt=Math.max(32,Math.ceil(2*Math.PI*R/h)),nx=Math.max(2,Math.ceil(L/h));if(nt*(nx+1)>100000)throw Error("Radial thermal visualization mesh too dense.");
 const coords:number[]=[],tri:number[]=[];
 for(let j=0;j<=nx;j++)for(let i=0;i<nt;i++){const a=2*Math.PI*i/nt,x=L*j/nx;coords.push(...p.origin.map((o,k)=>o+x*p.axis[k]+R*(Math.cos(a)*e[k]+Math.sin(a)*f[k])));}
 const idx=(j:number,i:number)=>j*nt+i%nt;
 for(let j=0;j<nx;j++)for(let i=0;i<nt;i++){const a=idx(j,i),b=idx(j,i+1),c=idx(j+1,i+1),d=idx(j+1,i);tri.push(a,b,c,a,c,d);}
 const flat=Float64Array.from(coords),conn=Uint32Array.from(tri),q=inspectShellTopology(flat,conn),n=tri.length/3;
 if(q.degenerate||q.componentSizes.length!==1)throw Error("Invalid radial thermal surface topology.");
 return{nodeCoordsF64:flat,elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:conn,boundaryTriToElement:Uint32Array.from({length:n},(_,i)=>i),elementQuality:q.elementShapes,physicalGroups:[{name:"face_940001",tag:100,dim:2,nodeIndices:Uint32Array.from({length:flat.length/3},(_,i)=>i),surfaceTris:conn.slice(),nodesPerSurfaceTri:3}],qualityStats:{elementCount:n,nodeCount:flat.length/3,minScaledJacobian:q.minShape,maxAspectRatio:q.maxAspect,invertedElementCount:q.degenerate},shellMeta:{isShellMesh:true,defaultThicknessM:t,approximationNotes:["Exact authored annular CAD volume/envelope verified; analytic cylinder midsurface for radial layered thermal FE only. Thick wall structural Shell FE is not qualified."]}};
}
