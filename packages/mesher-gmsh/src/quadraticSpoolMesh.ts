import {quadraticEdges,type QuadraticSpoolRequest,type QuadraticSpoolMesh,type QuadraticCell,type Vec3} from "@g3d/core-contracts";
import {quadraticBoundary} from "./quadraticSpoolTopology";
export function buildQuadraticSpool(request:QuadraticSpoolRequest,cad:QuadraticSpoolMesh["cad"]):QuadraticSpoolMesh{
 const {innerM:ri,outerM:ro,lengthM:L,center,circumferential:nt,axial:nz,radial:nr,mode}=request;
 if(![ri,ro,L,...center].every(Number.isFinite)||!(ri>0&&ro>ri&&L>0)||![nt,nz,nr].every(Number.isInteger)||nt<8||nt%4||nz<1||nr<1||nr>6||nt*nz*nr>2400||!["hex20","mixed"].includes(mode))throw Error("Use 8+ circumferential divisions divisible by 4, positive axial layers, 1–6 radial layers and at most 2400 base cells.");
 const param:Vec3[]=[],coordinates:Vec3[]=[],cells:QuadraticCell[]=[],edges=new Map<string,number>();
 const add=(q:Vec3)=>{const [a,r,z]=q;param.push(q);coordinates.push([center[0]+r*Math.cos(a),center[1]+z,center[2]+r*Math.sin(a)]);return param.length-1;};
 const idx=(i:number,j:number,k:number)=>(i*nt+j%nt)*(nr+1)+k;
 for(let i=0;i<=nz;i++)for(let j=0;j<nt;j++)for(let k=0;k<=nr;k++)add([2*Math.PI*j/nt,ri+(ro-ri)*k/nr,-L/2+L*i/nz]);
 const mid=(a:number,b:number)=>{
  const key=a<b?a+":"+b:b+":"+a,old=edges.get(key);if(old!==undefined)return old;
  const A=param[a],B=param[b],da=Math.atan2(Math.sin(B[0]-A[0]),Math.cos(B[0]-A[0]));
  const id=add([A[0]+da/2,(A[1]+B[1])/2,(A[2]+B[2])/2]);edges.set(key,id);return id;
 };
 const cell=(kind:QuadraticCell["kind"],a:number[])=>cells.push({kind,nodes:[...a,...quadraticEdges[kind].map(([i,j])=>mid(a[i],a[j]))]});
 for(let i=0;i<nz;i++)for(let j=0;j<nt;j++)for(let k=0;k<nr;k++){
  const q=[idx(i,j,k),idx(i,j+1,k),idx(i,j+1,k+1),idx(i,j,k+1),idx(i+1,j,k),idx(i+1,j+1,k),idx(i+1,j+1,k+1),idx(i+1,j,k+1)];
  if(mode==="mixed"&&j%2===1){cell("wedge15",[0,1,2,4,5,6].map(v=>q[v]));cell("wedge15",[0,2,3,4,6,7].map(v=>q[v]));}
  else cell("hex20",q);
 }
 const {boundary,topology}=quadraticBoundary(cells,coordinates.length);
 const faces:QuadraticSpoolMesh["faces"]={start:[],end:[],bore:[],outer:[]};
 for(const f of boundary){const p=f.nodes.map(n=>param[n]),on=(d:number,x:number)=>p.every(v=>Math.abs(v[d]-x)<1e-10);
  if(on(2,-L/2))faces.start.push(f);else if(on(2,L/2))faces.end.push(f);else if(on(1,ri))faces.bore.push(f);else if(on(1,ro))faces.outer.push(f);else throw Error("Unexpected exterior quadratic face.");
 }
 if(Object.values(faces).some(f=>!f.length)||mode==="mixed"&&!topology.mixedInterfaces)throw Error("Missing physical boundary or mixed interface.");
 return {schema:"g3d-quadratic-spool/1",request,coordinates,cells,faces,cad,topology};
}
