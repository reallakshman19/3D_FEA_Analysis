import type {Vec3} from "./math3d";
/** Explicit mixed cells: connectivity is in CalculiX/Rust order, never an implicit Tet stride. */
export type QuadraticKind="hex20"|"wedge15";
export interface QuadraticCell {kind:QuadraticKind;nodes:number[]}
export interface QuadraticFace {nodes:number[];owner:number}
export interface QuadraticSpoolRequest {
  innerM:number;outerM:number;lengthM:number;center:Vec3;
  circumferential:number;axial:number;radial:number;mode:"hex20"|"mixed";
}
export interface QuadraticSpoolMesh {
  schema:"g3d-quadratic-spool/1";request:QuadraticSpoolRequest;
  coordinates:Vec3[];cells:QuadraticCell[];
  faces:Record<"start"|"end"|"bore"|"outer",QuadraticFace[]>;
  cad:{volumeM3:number;faceTags:Record<"start"|"end"|"bore"|"outer",number>;faceAreasM2:Record<"start"|"end"|"bore"|"outer",number>;brepSha256:string;gmshGather:Record<QuadraticKind,number[]>};
  topology:{interiorFaces:number;mixedInterfaces:number;boundaryFaces:number};
}
export const quadraticEdges={
  hex20:[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]],
  wedge15:[[0,1],[1,2],[2,0],[3,4],[4,5],[5,3],[0,3],[1,4],[2,5]]
} as const;
export const quadraticFaces={
  hex20:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]],
  wedge15:[[0,2,1],[3,4,5],[0,1,4,3],[1,2,5,4],[2,0,3,5]]
} as const;

export type SpoolMeshOptions=Pick<QuadraticSpoolRequest,"circumferential"|"axial"|"radial"|"mode">&{torqueNm:number};
export interface QuadraticSpoolExport {deck:string;receipt:{schema:string;status:string;nodeId:string;inputSha256:string|null;meshSha256:string|null;mesh:QuadraticSpoolMesh;load:{torqueNm:number;forceN:Vec3;capAreaM2:number;fixedNodes:number;expectedTwistRad:number;expectedOuterDisplacementM:number;analyticPolarMomentM4:number;material:{youngsModulusPa:number;poissonsRatio:number}}}}

/** Direct Gmsh preflight; topology is a necessary, not sufficient, sweep predicate. */
export interface QuadraticCadFace {tag:number;edgeTags:number[];areaM2:number}
export interface QuadraticCadBlock {tag:number;volumeM3:number;faceTags:number[];vertices:number;edges:number;kind:QuadraticKind|null;reason:string}
export interface QuadraticCadReport {
 schema:"g3d-quadratic-cad/1";brepSha256:string;divisions:number;
 status:"mesh_only"|"partition_required"|"meshing_refused";
 reason:string;blocks:QuadraticCadBlock[];cadFaces:QuadraticCadFace[];
 mesh?:{coordinates:Vec3[];cells:QuadraticCell[];sourceElementTags:number[];boundaryByCadFace:Record<number,QuadraticFace[]>;topology:QuadraticSpoolMesh["topology"]};
}
