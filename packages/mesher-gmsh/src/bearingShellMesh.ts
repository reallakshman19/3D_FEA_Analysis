import {projectCylinderZones,addSpanKeys,spanSize} from "./structuredZoneSizing";
import type {BearingStudy,FeaMeshSettings,PhysicalGroupSet,VolumeMeshPayload,Vec3} from "@g3d/core-contracts";
import {inspectShellTopology} from "./shellTopology";
/** Parametric cylinder shell from the authored spool and declared footprint.
 * Source bearing boundaries coincide with mesh edges, not centroid guesses. */
export function bearingShellMesh(p:BearingStudy,s:FeaMeshSettings):VolumeMeshPayload{
 const R=(p.innerM+p.outerM)/2,t=p.outerM-p.innerM,L=p.lengthM,hx=p.footprintLengthM/2,theta=p.footprintWidthM/(2*R),xc=L/2;
 if(!(R>0&&t>0&&L>0&&(p.mode==="pinch"||hx>0&&hx<xc&&(p.mode==="band"||theta>0&&theta<Math.PI/2))))throw Error("Invalid bearing footprint dimensions.");
 const coarse=s.maxElementSizeM??Math.max(.002,.6*Math.sqrt(R*t)),fine=s.localJunctionElementSizeM??Math.min(t*.35,p.mode==="pinch"?t*.5:p.footprintWidthM/3,coarse);
 const z=projectCylinderZones(s.refinementZones??[],p.origin,p.axis,p.normal,p.transverse,R,L,true);
 const g=(keys:number[],f:(a:number)=>boolean,angular=false)=>{const spans=angular?z.arc.map(v=>({lo:v.lo/R,hi:v.hi/R,h:v.h})):z.axial,v=spans.length?addSpanKeys(keys,spans):keys.sort((a,b)=>a-b),out:number[]=[];for(let i=0;i<v.length-1;i++){const a=v[i],b=v[i+1],h=spanSize(angular?z.arc:z.axial,(a+b)/2*(angular?R:1),f((a+b)/2)?fine:coarse),n=Math.max(1,Math.ceil((b-a)*(angular?R:1)/h));for(let j=0;j<n;j++)out.push(a+(b-a)*j/n);}out.push(v.at(-1)!);return out;};
 const near=p.mode==="pinch"?Math.max(2*fine,Math.sqrt(R*t)*.35):hx,angNear=p.mode==="pinch"?near/R:theta;
 const xs=g([0,xc-near,xc,xc+near,L],x=>Math.abs(x-xc)<near),angles=p.mode==="band"?g([-Math.PI,0,Math.PI],()=>false,true):g([-Math.PI,-Math.PI+angNear,-angNear,0,angNear,Math.PI-angNear,Math.PI],q=>Math.abs(q)<angNear||Math.abs(q)>Math.PI-angNear,true);
 if(xs.length*angles.length>120000)throw Error("Bearing mesh too dense; choose explicit coarser axial mesh.");
 const coords:number[]=[],tri:number[]=[],patch:number[]=[],opposite:number[]=[];
 const nt=angles.length-1,idx=(i:number,j:number)=>i*nt+j%nt;
 const point=(x:number,th:number)=>p.origin.map((o,i)=>o+x*p.axis[i]+R*(Math.cos(th)*p.normal[i]+Math.sin(th)*p.transverse[i])) as Vec3;
 for(const x of xs)for(const th of angles.slice(0,-1))coords.push(...point(x,th));
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<nt;j++){
  const a=idx(i,j),b=idx(i,j+1),c=idx(i+1,j+1),d=idx(i+1,j),x=(xs[i]+xs[i+1])/2,th=(angles[j]+angles[j+1])/2;
  // Geometric normal checked against intended radial direction.
  let q=(i+j)%2===0?[a,b,c,a,c,d]:[a,b,d,b,c,d];const A=coords.slice(a*3,a*3+3),B=coords.slice(b*3,b*3+3),C=coords.slice(c*3,c*3+3),u=B.map((v,k)=>v-A[k]),w=C.map((v,k)=>v-A[k]),n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]];
  if(n.reduce((sum,v,k)=>sum+v*(p.normal[k]*Math.cos(th)+p.transverse[k]*Math.sin(th)),0)<0)q=q.flatMap((_,k)=>k%3===0?[q[k],q[k+2],q[k+1]]:[]);
  tri.push(...q);if(Math.abs(x-xc)<hx){if(p.mode==="band"||Math.abs(th)<theta)patch.push(...q);if(p.mode!=="band"&&Math.abs(th)>Math.PI-theta)opposite.push(...q);}
 }
 const rim=(i:number)=>Array.from({length:nt},(_,j)=>[idx(i,j),idx(i,j+1)]).flat();
 const group=(name:string,ls:number[],tag:number,dim:1|2):PhysicalGroupSet=>({name,tag,dim,nodeIndices:Uint32Array.from([...new Set(ls)]),...(dim===1?{edgeSegments:Uint32Array.from(ls)}:{surfaceTris:Uint32Array.from(ls),nodesPerSurfaceTri:3 as const})});
 const groups=[group("face_960001",rim(0),100,1),group("face_960002",rim(xs.length-1),101,1),group("face_960003",patch,102,2),group("face_960004",opposite,103,2)];
 if(p.mode==="pinch"){const i=xs.findIndex(v=>Math.abs(v-xc)<1e-10),j=angles.findIndex(v=>Math.abs(v)<1e-10);if(i<0||j<0)throw Error("Pinch point not an exact mesh node.");groups[2]={...groups[2],nodeIndices:Uint32Array.of(idx(i,j))};groups[3]={...groups[3],nodeIndices:Uint32Array.of(idx(i,0))};}
 const flat=Float64Array.from(coords),conn=Uint32Array.from(tri),q=inspectShellTopology(flat,conn),n=tri.length/3;
 if(q.componentSizes.length!==1||q.degenerate||(p.mode!=="pinch"&&!patch.length)||(p.mode!=="pinch"&&p.mode!=="band"&&!opposite.length))throw Error("Invalid bearing shell topology.");
 return {nodeCoordsF64:flat,elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:conn,boundaryTriToElement:Uint32Array.from({length:n},(_,i)=>i),elementQuality:q.elementShapes,physicalGroups:groups,qualityStats:{elementCount:n,nodeCount:coords.length/3,minScaledJacobian:q.minShape,maxAspectRatio:q.maxAspect,invertedElementCount:q.degenerate},shellMeta:{isShellMesh:true,defaultThicknessM:t,approximationNotes:["Parametric carrier shell with mesh-aligned bearing footprint; source prescribed pressure and separate compression-only contact are distinct methods. User zones conservatively project to axial and circumferential grid stripes; inspect actual local sizes."]}};
}
