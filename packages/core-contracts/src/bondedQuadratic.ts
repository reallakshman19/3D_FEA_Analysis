import type {Vec3} from "./math3d";
import type {QuadraticCell,QuadraticFace} from "./quadraticMesh";
export interface BondedBody {
 id:string; center:Vec3; size:Vec3;
 material:{youngsModulusPa:number;poissonsRatio:number};
 axial:number; transverse:number;
}
export interface BondedRequest {
 left:BondedBody; right:BondedBody; master:"left"|"right";
 forceN:Vec3; momentNm:Vec3; patch?:boolean;
}
export interface BondedMesh {
 schema:"g3d-quadratic-bonded/1"; request:BondedRequest;
 coordinates:Vec3[];cells:QuadraticCell[];
 faces:Record<"start"|"end"|"exterior",QuadraticFace[]>;
 bodySplit:number;
 ties:{slave:number;masters:{node:number;weight:number}[]}[];
}
export interface BondedLoad {
 center:Vec3; forceN:Vec3;momentNm:Vec3;
 appliedForceN:Vec3;appliedMomentNm:Vec3;
}
export interface BondedExport {
 deck:string;receipt:{schema:string;status:string;nodeId:string;meshSha256:string|null;mesh:BondedMesh;load:BondedLoad};
}
export function wrenchAt(coordinates:Vec3[], forces:ArrayLike<number>,center:Vec3,ids?:number[]){
 const force:Vec3=[0,0,0],moment:Vec3=[0,0,0];
 for(const i of ids??coordinates.map((_,i)=>i)){
  const [x,y,z]=coordinates[i].map((a,k)=>a-center[k]),[fx,fy,fz]=[forces[3*i],forces[3*i+1],forces[3*i+2]];
  force[0]+=fx;force[1]+=fy;force[2]+=fz;
  moment[0]+=y*fz-z*fy;moment[1]+=z*fx-x*fz;moment[2]+=x*fy-y*fx;
 }
 return {force,moment};
}
export function q8(s:number,t:number){
 return [
  -(1-s)*(1-t)*(1+s+t)/4,-(1+s)*(1-t)*(1-s+t)/4,
  -(1+s)*(1+t)*(1-s-t)/4,-(1-s)*(1+t)*(1+s-t)/4,
  (1-s*s)*(1-t)/2,(1+s)*(1-t*t)/2,(1-s*s)*(1+t)/2,(1-s)*(1-t*t)/2
 ];
}
export type BondedOptions=Pick<BondedRequest,"master"|"forceN"|"momentNm">&{leftId:string;rightId:string;leftAxial:number;rightAxial:number;leftTransverse:number;rightTransverse:number;patch:boolean};
