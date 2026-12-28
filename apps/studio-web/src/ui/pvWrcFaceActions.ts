import {crossVec3,composeTransformMat4,transformPointMat4,subVec3,IDENTITY_TRANSFORM,type Transform3D, type FeaStudySpec, type ShellWrcLoadSet, type TopoEntityRef, type Vec3} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
import {nozzleGeometryError} from "./pvNozzleGeometry";

/** Converts WRC 537 attachment loads (P, Vc, Vl, Mc, Ml, Mt) into a global 3D wrench at the nozzle tip. */
export function wrcLoadsToWorldWrench(
  w: ShellWrcLoadSet,
  angleDeg = 0
): { forceN: Vec3; momentNm: Vec3 } {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  // At angle=0 (+Y outward, +X far end -> station end is -X, +Z is +s):
  // P_shell = -P (+Y), Vl along -X, Vc along +Z; Mc about -X, Ml about -Z, Mt about -Y
  const rotY = (vy: number, vz: number) => vy * c - vz * s;
  const rotZ = (vy: number, vz: number) => vy * s + vz * c;
  return {
    forceN: [-w.Vl, rotY(-w.P, w.Vc), rotZ(-w.P, w.Vc)],
    momentNm: [-w.Mc, rotY(-w.Mt, -w.Ml), rotZ(-w.Mt, -w.Ml)],
  };
}


export const WRC_BENCHMARK_WRENCH_ID = "wrc_benchmark_nozzle_tip_wrench";
export const WRC_BENCHMARK_PRESSURE_ID="wrc_benchmark_wetted_pressure";

/**
 * Explicitly reconstruct the three planar physical faces of an axis-X,
 * untransformed cylindrical nozzle benchmark. IDs are stable reference keys,
 * not OCC face indices. Points lie on annular metal, not in the bore.
 * The nodal adapter refuses missing or non-planar resolved groups.
 */
export function buildWrcBenchmarkFaceActions(
  nodeId: string,
  spec: PvComponentSpec,
  w: ShellWrcLoadSet,transform:Transform3D=IDENTITY_TRANSFORM,pressurePa=0
): Pick<FeaStudySpec, "constraints" | "loads"> {
  if(spec.hostShape&&spec.hostShape!=="CYLINDER")throw Error("Use curved-shell physical setup, not cylindrical wrench mapping.");
  if(spec.kind!=="nozzle_on_shell")throw Error("Select an actual cylindrical attachment.");
  const invalid=nozzleGeometryError(spec);if(invalid)throw Error(invalid);
  if(transform.scale.some(s=>Math.abs(s-1)>1e-10))throw Error("Apply physical dimensions rather than scaling the CAD body.");
  const t = spec.wallThicknessM, rm = (spec.innerDiameterM + t) / 2;
  const ro = rm + t / 2, L = spec.lengthM;
  const station = spec.attachmentStationM ?? L / 2, height = spec.nozzleHeightM;
  const nozzleR = spec.nozzleOdM / 2, nozzleT = spec.nozzleWallM;
  const hollow=spec.attachmentKind==="nozzle"||!spec.attachmentKind||spec.attachmentKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW";
  const mat=composeTransformMat4(transform);
  const vector=(v:Vec3)=>subVec3(transformPointMat4(mat,v),transformPointMat4(mat,[0,0,0]));
  const angle = (spec.attachmentAngleDeg ?? 0) * Math.PI / 180;
  const normal: Vec3 = [0, Math.cos(angle), Math.sin(angle)];
  const tipRadius = ro + height;
  const tol = (hollow?Math.min(t,nozzleT):t)*0.2;
  function face(entityId:number, point:Vec3, n:Vec3):TopoEntityRef {
    return {nodeId,kind:"face",entityId,signature:`pt:${transformPointMat4(mat,point).join(",")}|n:${vector(n).join(",")}|tol:${tol}`};
  }
  const left = face(900001,[0,rm,0],[-1,0,0]);
  const right = face(900002,[L,rm,0],[1,0,0]);
  const tip = face(900003,[station+(hollow?nozzleR-nozzleT/2:0),tipRadius*normal[1],tipRadius*normal[2]],normal);
  tip.signature = (tip.signature??"") + "|attachmentTip:"+transformPointMat4(mat,[station,tipRadius*normal[1],tipRadius*normal[2]]).join(",");
  const wrench = wrcLoadsToWorldWrench(w, spec.attachmentAngleDeg ?? 0);
  // WRC/rigid-shell patch applies the wrench at shell midsurface. Transport
  // the moment to the actual nozzle tip so the resultant at the reference
  // station is unchanged (M_tip + r × F = M_reference).
  const r:Vec3 = [0,(tipRadius-rm)*normal[1],(tipRadius-rm)*normal[2]];
  const delta = crossVec3(r,wrench.forceN);
  const momentNm:Vec3 = [wrench.momentNm[0]-delta[0],wrench.momentNm[1]-delta[1],wrench.momentNm[2]-delta[2]];
  const loads:FeaStudySpec["loads"]=[{id:WRC_BENCHMARK_WRENCH_ID,kind:"wrench",targets:[tip],forceN:vector(wrench.forceN),momentNm:vector(momentNm)}];
  if(!Number.isFinite(pressurePa)||pressurePa<0)throw Error("Design pressure must be finite and nonnegative.");
  if(pressurePa>0){
    function cylinder(entityId:number,point:Vec3,n:Vec3,origin:Vec3,axis:Vec3,radius:number,shellRadius:number,shellRadius2?:number):TopoEntityRef{
      return {nodeId,kind:"face",entityId,signature:`pt:${transformPointMat4(mat,point).join(",")}|n:${vector(n).join(",")}|tol:${Math.max(.0005,radius*.01)}|cylinder:${radius},${shellRadius}${shellRadius2===undefined?"":","+shellRadius2}|axis:${vector(axis).join(",")}|origin:${transformPointMat4(mat,origin).join(",")}`};
    }
    const ri=ro-t;
    const targets=[cylinder(900004,[station,-ri*normal[1],-ri*normal[2]],normal,[0,0,0],[1,0,0],ri,rm,(spec.repadThicknessM??0)>0?rm+spec.repadThicknessM/2:undefined)];
    if((spec.attachmentKind??"nozzle")==="nozzle"){
      const rInner=nozzleR-nozzleT,axial=ro+height/2;
      targets.push(cylinder(900005,[station+rInner,axial*normal[1],axial*normal[2]],[-1,0,0],[station,0,0],normal,rInner,nozzleR-nozzleT/2));
    }
    loads.push({id:WRC_BENCHMARK_PRESSURE_ID,kind:"pressure",targets,pressurePa});
  }
  return {
    constraints:[{id:"wrc_benchmark_end_clamps",kind:"fixed",targets:[left,right]}],
    loads,
  };
}
