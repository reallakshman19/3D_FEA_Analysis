import { crossVec3,dotVec3,normalizeVec3,scaleVec3,subVec3,type Vec3,type VolumeMeshPayload } from "@g3d/core-contracts";
import {point} from "./ccxSurfaceLoads";
export type ConstraintRecord={kind:string;node_indices?:number[];normal?:Vec3;direction?:Vec3;value_m?:number;axis_origin?:Vec3;axis_dir?:Vec3;fix_axial?:boolean;fix_tangential?:boolean};
type Row = [number,number,number,number];
const axes:Vec3[]=[[1,0,0],[0,1,0],[0,0,1]];
function vector(v:Vec3|undefined):Vec3 {
 if(!v||v.length!==3||!v.every(Number.isFinite))throw Error("Invalid restraint direction");
 return normalizeVec3(v);
}
function reducedRows(input:Row[]):{row:Row;pivot:number}[]{
 const rows=input.map(r=>[...r] as Row);let rank=0;const pivots:number[]=[];
 for(let col=0;col<3;col++){
  let best=rank;for(let j=rank;j<rows.length;j++)if(Math.abs(rows[j][col])>Math.abs(rows[best]?.[col]??0))best=j;
  if(rank===rows.length||Math.abs(rows[best][col])<1e-10)continue;
  [rows[rank],rows[best]]=[rows[best],rows[rank]];const a=rows[rank][col];for(let k=0;k<4;k++)rows[rank][k]/=a;
  for(let j=0;j<rows.length;j++)if(j!==rank){const b=rows[j][col];for(let k=0;k<4;k++)rows[j][k]-=b*rows[rank][k];}
  pivots.push(col);rank++;
 }
 for(let k=rank;k<rows.length;k++)if(Math.abs(rows[k][3])>1e-10)throw Error("Conflicting directional/prescribed restraints");
 return rows.slice(0,rank).map((row,i)=>({row,pivot:pivots[i]}));
}
export function renderConstraints(mesh:VolumeMeshPayload,configs:ConstraintRecord[],shell:boolean) {
 const translations=new Map<number,Row[]>(),rotations=new Map<number,Row[]>(),rings:number[][]=[],covered=new Map<number,number>();
 const store=(m:Map<number,Row[]>,i:number,v:Vec3,x=0)=>{
  if(!Number.isFinite(x))throw Error("Nonfinite prescribed displacement");
  const rows=m.get(i)??[]; rows.push([...v,x]);m.set(i,rows);
 };
 for(const c of configs){
  const nodes=c.node_indices;if(!nodes?.length||new Set(nodes).size!==nodes.length)throw Error("Unsupported or missing support binding: "+c.kind);
  for(const i of nodes){point(mesh.nodeCoordsF64,i);covered.set(i,(covered.get(i)??0)+1);}
  if(c.kind==="rigid_ring"){rings.push(nodes);continue;}
  for(const i of nodes){
   if(c.kind==="fixed"){axes.forEach(a=>store(translations,i,a));if(shell)axes.forEach(a=>store(rotations,i,a));}
   else if(c.kind==="sliding_plane")store(translations,i,vector(c.normal));
   else if(c.kind==="prescribed_displacement")store(translations,i,vector(c.direction),c.value_m??NaN);
   else if(c.kind==="shell_rotation_fixed"&&shell)store(rotations,i,vector(c.direction));
   else if(c.kind==="cylindrical_support"){
    const axis=vector(c.axis_dir);if(!c.axis_origin?.every(Number.isFinite))throw Error("Missing cylindrical origin");
    const p=subVec3(point(mesh.nodeCoordsF64,i),c.axis_origin),r=vector(subVec3(p,scaleVec3(axis,dotVec3(p,axis))));
    store(translations,i,r);if(c.fix_axial)store(translations,i,axis);if(c.fix_tangential)store(translations,i,crossVec3(axis,r));
   }else throw Error("Unsupported support kind: "+c.kind);
  }
 }
 const boundary:string[]=[],beforeStep:string[]=[];
 const emit=(m:Map<number,Row[]>,offset:number)=>{for(const [i,rows] of m)for(const {row,pivot} of reducedRows(rows)){
   const other=axes.map((_,j)=>j).filter(j=>j!==pivot&&Math.abs(row[j])>1e-12);
   if(!other.length){boundary.push(`${i+1}, ${offset+pivot+1}, ${offset+pivot+1}, ${row[3].toExponential(11)}`);continue;}
   if(Math.abs(row[3])>1e-12)throw Error("Nonzero oblique prescribed displacement is not qualified for CCX export");
   beforeStep.push("*EQUATION",String(1+other.length),[`${i+1},${offset+pivot+1},1`,...other.map(j=>`${i+1},${offset+j+1},${row[j].toExponential(11)}`)].join(","));
 }};
 emit(translations,0);emit(rotations,3);
 for(let k=0;k<rings.length;k++){
  const nodes=rings[k];
  if(nodes.some(i=>covered.get(i)!>1))throw Error("A rigid-ring node also belongs to a different constraint");
  if(nodes.length<3)throw Error("Degenerate rigid ring");
  const first=point(mesh.nodeCoordsF64,nodes[0]),a=subVec3(point(mesh.nodeCoordsF64,nodes[1]),first);
  if(!nodes.some(i=>Math.hypot(...crossVec3(a,subVec3(point(mesh.nodeCoordsF64,i),first)))>1e-14))throw Error("Collinear rigid ring");
  // No force is applied to a dummy reference node: the face loads stay distributed.
  const set=`RIGID_RING_${k+1}`;beforeStep.push(`*NSET,NSET=${set}`);
  for(let j=0;j<nodes.length;j+=12)beforeStep.push(nodes.slice(j,j+12).map(i=>i+1).join(", "));
  beforeStep.push(`*RIGID BODY,NSET=${set}`);
 }
 if(!boundary.length&&beforeStep.length===0)throw Error("No supported restraints");
 return {boundary,beforeStep,overlappingNodes:[...covered.values()].filter(x=>x>1).length};
}
