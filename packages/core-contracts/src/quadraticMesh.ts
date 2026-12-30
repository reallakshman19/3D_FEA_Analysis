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
export interface QuadraticCadBlock {tag:number;volumeM3:number;boundsM?:number[];centerOfMassM?:Vec3;faceTags:number[];vertices:number;edges:number;kind:QuadraticKind|null;reason:string}
export interface QuadraticCadReport {
 schema:"g3d-quadratic-cad/1";brepSha256:string;divisions:number;
 status:"mesh_only"|"partition_required"|"meshing_refused";
 reason:string;blocks:QuadraticCadBlock[];cadFaces:QuadraticCadFace[];
 mesh?:{coordinates:Vec3[];cells:QuadraticCell[];sourceElementTags:number[];boundaryByCadFace:Record<number,QuadraticFace[]>;topology:QuadraticSpoolMesh["topology"]};
}

/** Padded Type E, physical outside pad, W-only doubly symmetric benchmark. */
export interface QuadraticShoeRequest {
 innerM:number;outerM:number;lengthM:number;dimensions:import("./shoeTypes").ShoeDimensions;
 fineM:number;coarseM:number;wallLayers:number;padLayers:number;gaugeFineM?:number;
}
export interface QuadraticShoeMesh {
 schema:"g3d-quadratic-shoe-quarter/1";request:QuadraticShoeRequest;coordinates:Vec3[];cells:QuadraticCell[];
 faces:Record<"symX"|"symZ"|"end"|"base"|"physicalExterior",QuadraticFace[]>;
 gauges:{node:number;pointM:Vec3;angleRad:number;distanceM:number;touchingCells:number[]}[];
 cad:{brepSha256:string;fullVolumeM3:number;analyticFullVolumeM3:number;faceCount:number;gaugeFaceTags:number[]};
 topology:QuadraticSpoolMesh["topology"];
}
export type ShoeMeshOptions=Pick<QuadraticShoeRequest,"fineM"|"coarseM"|"wallLayers"|"padLayers"|"gaugeFineM">;
export interface QuadraticShoeExport {deck:string;receipt:{schema:string;status:string;nodeId:string;meshSha256:string|null;mesh:QuadraticShoeMesh;load:{fullForceN:number;quarterForceN:number;masterNode:number;material:{youngsModulusPa:number;poissonsRatio:number}}}}

/** Centred hollow wrapped-pad EX, actual outside pad, FA-only symmetric action. */
export interface QuadraticTrunnionRequest {
 innerM:number;outerM:number;lengthM:number;attachmentOuterM:number;attachmentWallM:number;projectionM:number;padWidthM:number;padThicknessM:number;
 sideDivisions:number;fineRatio:number;coarseRatio:number;wallLayers:number;padLayers:number;tubeLayers:number;
}
export interface QuadraticTrunnionMesh {
 schema:"g3d-quadratic-trunnion-quarter/1";request:QuadraticTrunnionRequest;coordinates:Vec3[];cells:QuadraticCell[];
 faces:Record<"symX"|"symZ"|"end"|"base"|"physicalExterior",QuadraticFace[]>;
 gauges:{node:number;pointM:Vec3;angleRad:number;distanceM:number;surface:"outer"|"inner";touchingCells:number[]}[];
 padEdgeWitnessPoints:Vec3[];
 cad:{brepSha256:string;fullVolumeM3:number;analyticFullVolumeM3:number;faceCount:number;gaugeFaceTags:number[];padEdgeMaxGapM:number;planeTags?:{start:number;end:number;cap:number};boundsM?:number[];centerOfMassM?:Vec3;addedVolumeErrorPct?:number};
 topology:QuadraticSpoolMesh["topology"];
}

export type TrunnionMeshOptions=Pick<QuadraticTrunnionRequest,"sideDivisions"|"fineRatio"|"coarseRatio"|"wallLayers"|"padLayers"|"tubeLayers">;
export interface QuadraticTrunnionExport {deck:string;receipt:{schema:string;status:string;nodeId:string;meshSha256:string|null;mesh:QuadraticTrunnionMesh;load:{fullForceN:number;quarterForceN:number;masterNode:number;material:{youngsModulusPa:number;poissonsRatio:number}}}}

/** EX physical half across transverse plane: carries separate even/odd
 * moment fixtures. A stress reading at a CAD location is not a code check. */
export interface QuadraticTrunnionHalfMesh {
 schema:"g3d-quadratic-trunnion-half/1";request:QuadraticTrunnionRequest;coordinates:Vec3[];cells:QuadraticCell[];
 cad:QuadraticTrunnionMesh["cad"]&{halfGaugeFaceTags:number[]};
 faces:Record<"symZ"|"ends"|"cap"|"physicalExterior",QuadraticFace[]>;
 gauges:{location:"A"|"D";surface:"outer"|"inner";node:number;pointM:Vec3;angleRad:number;distanceM:number;touchingCells:number[]}[];
 topology:QuadraticSpoolMesh["topology"];
}

export interface QuadraticTrunnionMomentExport {deck:string;receipt:{schema:string;status:string;nodeId:string;meshSha256:string|null;mesh:QuadraticTrunnionHalfMesh;load:{action:"ML"|"MC"|"MT";material:{youngsModulusPa:number;poissonsRatio:number};kinematics:import("./quadraticRigidCap").CapKinematics;physicalNodeCount:number;translationReference:number;rotationReference:number;tied:number}}}
