import type {Vec3,VolumeMeshPayload} from "@g3d/core-contracts";

/** Gmsh Tet10 edge ordering (the same convention as surfaceStationProjection).
 * Direct displacement-gradient stress on the chosen element's curved face.
 * The six components use the solver's [xx, yy, zz, xy, yz, zx] convention. */
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
const dl=[[-1,-1,-1],[1,0,0],[0,1,0],[0,0,1]];
const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a:number[],b:number[])=>a.reduce((s,x,i)=>s+x*b[i],0);

export interface StationMaterial {elasticModulusPa:number;poissonsRatio:number}
export function tet10ShapeDerivatives(l:number[]):number[][]{
 return [...dl.map((d,i)=>d.map(x=>(4*l[i]-1)*x)),
  ...edges.map(([i,j])=>dl[i].map((x,k)=>4*(x*l[j]+dl[j][k]*l[i])))];
}
export function tet10LinearElasticStress(coords:Vec3[],displacement:Vec3[],l:number[],material:StationMaterial):number[]|null{
 const {elasticModulusPa:E,poissonsRatio:nu}=material;
 if(coords.length!==10||displacement.length!==10||l.length!==4||!l.every(x=>Number.isFinite(x)&&x>=-1e-7&&x<=1+1e-7)||Math.abs(l.reduce((s,x)=>s+x,0)-1)>1e-7||[...coords,...displacement].some(a=>a.length!==3||!a.every(Number.isFinite))||!(Number.isFinite(E)&&E>0&&nu>-.999&&nu<.5))return null;
 const d=tet10ShapeDerivatives(l);
 const jac=[0,1,2].map(j=>[0,1,2].map(k=>coords.reduce((s,x,i)=>s+(x[k]-coords[0][k])*d[i][j],0)));
 const adj=[cross(jac[1],jac[2]),cross(jac[2],jac[0]),cross(jac[0],jac[1])];
 const det=dot(jac[0],adj[0]),scale=jac.reduce((s,a)=>s*Math.hypot(...a),1);
 if(!(det>1e-12*scale&&scale>0))return null;
 const grads=d.map(a=>[0,1,2].map(k=>a.reduce((s,x,j)=>s+x*adj[j][k]/det,0)));
 const grad=[0,1,2].map(i=>[0,1,2].map(j=>displacement.reduce((s,u,k)=>s+(u[i]-displacement[0][i])*grads[k][j],0)));
 const mu=E/(2*(1+nu)),lambda=E*nu/((1+nu)*(1-2*nu)),trace=grad[0][0]+grad[1][1]+grad[2][2];
 const tensor=[0,1,2].map(i=>lambda*trace+2*mu*grad[i][i]);
 for(const [i,j] of [[0,1],[1,2],[2,0]])tensor.push(mu*(grad[i][j]+grad[j][i]));
 return tensor.every(Number.isFinite)?tensor:null;
}
export function tet10StationStress(mesh:VolumeMeshPayload,displacement:Float32Array,faceIndex:number,corners:number[],bary:number[],material:StationMaterial){
 const e=mesh.boundaryTriToElement[faceIndex];
 if(!Number.isInteger(e)||e<0||mesh.elementType!=="tet10"||displacement.length!==mesh.nodeCoordsF64.length)return null;
 const ids=Array.from(mesh.elementConn.slice(e*10,e*10+10)),l=[0,0,0,0];
 if(ids.length!==10||new Set(ids).size!==10||corners.length!==3||new Set(corners).size!==3||bary.length!==3)return null;
 for(let k=0;k<3;k++){const j=ids.slice(0,4).indexOf(corners[k]);if(j<0)return null;l[j]=bary[k];}
 const p=ids.map(i=>Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3);
 const u=ids.map(i=>Array.from(displacement.slice(3*i,3*i+3)) as Vec3);
 return tet10LinearElasticStress(p,u,l,material);
}
/** Plane stress component and intensity: project the signed tensor first,
 * and only then calculate principal differences. Never add intensities. */
export function stationTensorComponent(s:number[],a:Vec3,b:Vec3){
 return a[0]*(s[0]*b[0]+s[3]*b[1]+s[5]*b[2])+
        a[1]*(s[3]*b[0]+s[1]*b[1]+s[4]*b[2])+
        a[2]*(s[5]*b[0]+s[4]*b[1]+s[2]*b[2]);
}
export function stationPlaneIntensity(x:number,y:number,tau:number){
 const m=(x+y)/2,r=Math.hypot((x-y)/2,tau);
 return Math.max(Math.abs(m+r),Math.abs(m-r),2*r);
}
export function structuralHotspot(near:number,far:number){
 // Source-specific rounded linear extrapolation at 0.4t and 1.0t.
 return 1.67*near-.67*far;
}
