import type {QuadraticCell,Vec3} from "@g3d/core-contracts";
import {quadraticBoundary} from "./quadraticSpoolTopology";
/** Reflect an explicitly checked half/quarter block mesh through a symmetry
 * plane. Nodes on that plane are reused by identity, not fuzzy global welding.
 * Reverse the natural through-thickness axis to retain positive orientation.
 */
const flip={hex20:[4,5,6,7,0,1,2,3,12,13,14,15,8,9,10,11,16,17,18,19],wedge15:[3,4,5,0,1,2,9,10,11,6,7,8,12,13,14]} as const;
export function mirrorQuadraticMesh(coordinates:Vec3[],cells:QuadraticCell[],axis:0|1|2,datum:number){
 if(!Number.isFinite(datum)||coordinates.some(p=>p[axis]<datum-1e-10))throw Error("Input must occupy one chosen half-space.");
 const out=coordinates.map(p=>[...p] as Vec3),mirror:number[]=[];
 for(const [i,p]of coordinates.entries()){
  if(Math.abs(p[axis]-datum)<=1e-10){if(p[axis]!==datum)out[i][axis]=datum;mirror.push(i);continue;}
  const q=[...p] as Vec3;q[axis]=2*datum-q[axis];mirror.push(out.length);out.push(q);
 }
 if(out.length>60000||2*cells.length>36000)throw Error("Mirrored model exceeds explicit per-fixture work budget.");
 const expanded=[...cells.map(c=>({kind:c.kind,nodes:[...c.nodes]})),...cells.map(c=>({kind:c.kind,nodes:flip[c.kind].map(k=>mirror[c.nodes[k]])}))];
 const topo=quadraticBoundary(expanded,out.length);
 if(topo.boundary.some(f=>f.nodes.every(i=>Math.abs(out[i][axis]-datum)<=1e-10)))throw Error("Unpaired reflection plane face.");
 return {coordinates:out,cells:expanded,mirror,...topo};
}
