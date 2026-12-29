import type {QuadraticTrunnionMesh,QuadraticTrunnionHalfMesh,Vec3} from "@g3d/core-contracts";
import {mirrorQuadraticMesh} from "./quadraticMirror";
export function buildTrunnionHalf(quarter:QuadraticTrunnionMesh):QuadraticTrunnionHalfMesh{
 const r=quarter.request,L=r.lengthM,top=r.outerM+r.projectionM,Rs=r.outerM+r.padThicknessM,T=Rs-r.innerM;
 const {coordinates,cells,boundary,topology}=mirrorQuadraticMesh(quarter.coordinates,quarter.cells,0,L/2);
 const faces:QuadraticTrunnionHalfMesh["faces"]={symZ:[],ends:[],cap:[],physicalExterior:[]};
 for(const f of boundary){const on=(k:number,v:number)=>f.nodes.every(n=>Math.abs(coordinates[n][k]-v)<1e-9);const type=on(2,0)?"symZ":on(0,0)||on(0,L)?"ends":on(1,top)?"cap":"physicalExterior";faces[type].push(f);}
 if(Object.values(faces).some(f=>!f.length))throw Error("Incomplete EX half boundary.");
 const gauges:QuadraticTrunnionHalfMesh["gauges"]=quarter.gauges.map(q=>({...q,location:"D",touchingCells:cells.flatMap((c,i)=>c.nodes.includes(q.node)?[i]:[])}));
 for(const [surface,R]of [["outer",Rs],["inner",r.innerM]] as const)for(const frac of [.4,1]){
  const distanceM=frac*T,pointM:Vec3=[L/2-r.attachmentOuterM-distanceM,R,0];
  const found=coordinates.flatMap((p,i)=>Math.hypot(...p.map((v,k)=>v-pointM[k]))<1e-9?[i]:[]);
  if(found.length!==1)throw Error("Physical EX A gauge missing/ambiguous.");
  const node=found[0];if(!faces.physicalExterior.some(f=>f.nodes.includes(node)))throw Error("Physical EX A gauge not on actual radial exterior mesh.");
  gauges.push({location:"A",surface,node,pointM,angleRad:0,distanceM,touchingCells:cells.flatMap((c,i)=>c.nodes.includes(node)?[i]:[])});
 }
 return {schema:"g3d-quadratic-trunnion-half/1",request:r,coordinates,cells,faces,gauges,topology,cad:{...quarter.cad,halfGaugeFaceTags:[]}};
}
