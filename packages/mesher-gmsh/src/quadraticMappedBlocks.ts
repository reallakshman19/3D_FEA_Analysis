import {quadraticEdges,type QuadraticCell,type Vec3} from "@g3d/core-contracts";
const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const points=[...corners,...quadraticEdges.hex20.map(([i,j])=>corners[i].map((x,k)=>(x+corners[j][k])/2))];
const reversed=[4,5,6,7,0,1,2,3,12,13,14,15,8,9,10,11,16,17,18,19];
export const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
export function gradedBlockGrid(a:number,b:number,fine:number,coarse:number,at:"both"|"start"|"end"="both"){
 const L=b-a;if(!(L>1e-12&&fine>0&&coarse>0))throw Error("Invalid mapped block interval.");
 const step=1000,acc=[0];for(let i=0;i<step;i++){const s=(i+.5)*L/step,dist=at==="start"?s:at==="end"?L-s:Math.min(s,L-s);acc.push(acc[i]+L/step/Math.min(coarse,fine+.5*dist));}
 const n=Math.max(1,Math.ceil(acc[step]-1e-9)),out=[a];let j=1;for(let i=1;i<n;i++){const t=i*acc[step]/n;while(acc[j]<t)j++;out.push(a+(j-1+(t-acc[j-1])/(acc[j]-acc[j-1]))*L/step);}return [...out,b];
}
/** Curved 20-node mapped blocks, exact endpoint and shared edge-node identity.
 * Corner determinant is an orientation screen, not a curved Jacobian proof. */
export class MappedQuadraticBlocks {
 readonly coordinates:Vec3[]=[];readonly cells:QuadraticCell[]=[];private ids=new Map<string,number>();
 private key(q:Vec3){return q.map(x=>Math.round(x/1e-10)).join(":");}
 find(q:Vec3){return this.ids.get(this.key(q));}
 brick(map:(u:number,v:number,w:number)=>Vec3){
  if(this.cells.length>=18000)throw Error("Mapped cell budget exceeded.");
  let q=points.map(v=>map(v[0],v[1],v[2]));const [a,b,c]=[1,3,4].map(i=>q[i].map((x,k)=>x-q[0][k]));
  const J=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  if(Math.abs(J)<1e-18||!Number.isFinite(J))throw Error("Degenerate mapped block.");if(J<0)q=reversed.map(i=>q[i]);
  const ids=q.map(p=>{const old=this.find(p);if(old!==undefined){if(Math.hypot(...p.map((x,i)=>x-this.coordinates[old][i]))>1.5e-10)throw Error("Ambiguous shared node.");return old;}if(this.coordinates.length>=30000)throw Error("Mapped node budget exceeded.");const n=this.coordinates.length;this.coordinates.push(p);this.ids.set(this.key(p),n);return n;});if(new Set(ids).size!==20)throw Error("Collapsed mapped element.");this.cells.push({kind:"hex20",nodes:ids});
 }
}
