import type {Vec3} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
/** An upper bound on distance to the actual trimmed 1D CAD curve. Gmsh WASM
 * getClosestPoint can return a valid XYZ with an unrelated parameter; its
 * isInside check then falsely rejects the line interior. GetValue only at
 * bounded curve parameters gives physical witnesses without that ambiguity. */
export function trimmedCurveDistance(g:GmshApi,tag:number):(p:Vec3)=>number {
 const b=g.model.getParametrizationBounds(1,tag),a=b.min[0],z=b.max[0],n=96;
 if(!Number.isFinite(a)||!Number.isFinite(z)||z<=a)return ()=>Infinity;
 const ts=Array.from({length:n+1},(_,i)=>a+(z-a)*i/n),samples=g.model.getValue(1,tag,ts).coord;
 if(samples.length!==3*ts.length||!samples.every(Number.isFinite))return ()=>Infinity;
 const dist=(p:Vec3,q:number[],offset=0)=>q.length>=offset+3&&q.slice(offset,offset+3).every(Number.isFinite)?Math.hypot(p[0]-q[offset],p[1]-q[offset+1],p[2]-q[offset+2]):Infinity;
 return p=>{
  let best=Infinity,index=0;for(let i=0;i<=n;i++){const d=dist(p,samples,3*i);if(d<best){best=d;index=i;}}
  let lo=ts[Math.max(0,index-1)],hi=ts[Math.min(n,index+1)];
  const value=(t:number)=>dist(p,g.model.getValue(1,tag,[t]).coord);
  // Bounded refinement around the closest sampled physical point. A miss may
  // conservatively refuse an unusual curve; no extrapolated point can pass.
  for(let i=0;i<24;i++){const t1=lo+(hi-lo)/3,t2=hi-(hi-lo)/3;
   const d1=value(t1),d2=value(t2);best=Math.min(best,d1,d2);if(d1<=d2)hi=t2;else lo=t1;}
  return best;
 };
}
