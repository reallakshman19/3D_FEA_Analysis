import {certifyTet10} from "./tet10Validity";
import type { ElementQualityStats } from "@g3d/core-contracts";

const SQRT2 = Math.SQRT2;
const TWO_SQRT6 = 2 * Math.sqrt(6);
const TET_LOCAL_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3],
];

// Gmsh TET10 edge ordering.
const TET10_EDGE_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 0], [0, 3], [2, 3], [1, 3],
];

/** Straightens shared midside nodes only when the quadratic mapping is detected invalid.
 * All elements are independently re-audited after healing; unresolved bounds are never certified. */
export function healCurvedTet10Elements(nodeCoordsF64: Float64Array, elementConn: Int32Array, retainCurvature=false,boundaryMidsides?:ReadonlySet<number>): number {
  const elemCount = Math.floor(elementConn.length / 10);
  let healedElems = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    let fixedThisPass = 0;
    for (let e = 0; e < elemCount; e += 1) {
      const base = e * 10;
      if (certifyTet10(nodeCoordsF64, elementConn, base) !== "invalid") continue;
      const edges = TET10_EDGE_CORNERS.map(([ca,cb],m) => {
        const ia=elementConn[base+ca]*3,ib=elementConn[base+cb]*3,im=elementConn[base+4+m]*3;
        return {im, original:Array.from(nodeCoordsF64.slice(im,im+3)), midpoint:[0,1,2].map(k=>(nodeCoordsF64[ia+k]+nodeCoordsF64[ib+k])/2)};
      });
      // Search only certified local alternatives. Minimize displacement of
      // physical exterior midsides before considering whole-element relaxation.
      if(boundaryMidsides){
        const steps=[.125,.25,.5,.75,.875,1],groups=edges.map((_,i)=>[i]),inside=edges.flatMap((q,i)=>boundaryMidsides.has(q.im/3)?[]:[i]);
        if(inside.length>1)groups.push(inside);
        let best:{ids:number[];fraction:number;cost:number}|undefined;
        const apply=(ids:number[],fraction:number)=>{for(const i of ids){const {im,original,midpoint}=edges[i];for(let k=0;k<3;k++)nodeCoordsF64[im+k]=original[k]+fraction*(midpoint[k]-original[k]);}};
        for(const ids of groups)for(const fraction of steps){
          apply(ids,fraction);
          const valid=certifyTet10(nodeCoordsF64,elementConn,base)==="certified";
          apply(ids,0);
          if(!valid)continue;
          const cost=ids.reduce((s,i)=>{const q=edges[i],d=q.original.reduce((v,x,k)=>v+(q.midpoint[k]-x)**2,0);return s+d*fraction*fraction*(boundaryMidsides.has(q.im/3)?16:1);},0);
          if(!best||cost<best.cost)best={ids,fraction,cost};
          break;
        }
        if(best){apply(best.ids,best.fraction);fixedThisPass++;continue;}
      }
      // An explicit opt-in diagnostic policy with complete determinant recertification.
      // Existing callers retain full straightening by default.
      for (const fraction of retainCurvature ? [.125,.25,.5,.75,.875,1] : [1]) {
        for (const {im,original,midpoint} of edges) for(let k=0;k<3;k++)
          nodeCoordsF64[im+k]=original[k]+fraction*(midpoint[k]-original[k]);
        if(!retainCurvature||certifyTet10(nodeCoordsF64,elementConn,base)==="certified")break;
      }
      fixedThisPass += 1;
    }
    healedElems += fixedThisPass;
    if (fixedThisPass === 0) break;
  }
  return healedElems;
}

export function canonicalTriKey(a: number, b: number, c: number): string {
  let x = a, y = b, z = c;
  if (x > y) [x, y] = [y, x];
  if (y > z) [y, z] = [z, y];
  if (x > y) [x, y] = [y, x];
  return `${x}:${y}:${z}`;
}

function edgeLen(coords: Float64Array, i: number, j: number): number {
  const i3 = i * 3, j3 = j * 3;
  return Math.hypot(coords[j3] - coords[i3], coords[j3 + 1] - coords[i3 + 1], coords[j3 + 2] - coords[i3 + 2]);
}

function triArea(coords: Float64Array, a: number, b: number, c: number): number {
  const a3 = a * 3, b3 = b * 3, c3 = c * 3;
  const ux = coords[b3] - coords[a3], uy = coords[b3 + 1] - coords[a3 + 1], uz = coords[b3 + 2] - coords[a3 + 2];
  const vx = coords[c3] - coords[a3], vy = coords[c3 + 1] - coords[a3 + 1], vz = coords[c3 + 2] - coords[a3 + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

export function auditTetrahedralQuality(
  nodeCoordsF64: Float64Array,
  elementConn: Int32Array,
  elementType: "tet4" | "tet10"
): { elementQuality: Float32Array; qualityStats: ElementQualityStats } {
  const stride = elementType === "tet10" ? 10 : 4;
  const elementCount = Math.floor(elementConn.length / stride);
  const nodeCount = Math.floor(nodeCoordsF64.length / 3);
  const elementQuality = new Float32Array(elementCount);

  let minScaledJacobian = elementCount > 0 ? Number.POSITIVE_INFINITY : 0;
  let maxAspectRatio = 0;
  let invertedElementCount = 0, certified = 0, invalid = 0, unresolved = 0;

  for (let e = 0; e < elementCount; e += 1) {
    const base = e * stride;
    const n0 = elementConn[base], n1 = elementConn[base + 1], n2 = elementConn[base + 2], n3 = elementConn[base + 3];
    const i0 = n0 * 3, i1 = n1 * 3, i2 = n2 * 3, i3 = n3 * 3;
    const e01x = nodeCoordsF64[i1] - nodeCoordsF64[i0], e01y = nodeCoordsF64[i1 + 1] - nodeCoordsF64[i0 + 1], e01z = nodeCoordsF64[i1 + 2] - nodeCoordsF64[i0 + 2];
    const e02x = nodeCoordsF64[i2] - nodeCoordsF64[i0], e02y = nodeCoordsF64[i2 + 1] - nodeCoordsF64[i0 + 1], e02z = nodeCoordsF64[i2 + 2] - nodeCoordsF64[i0 + 2];
    const e03x = nodeCoordsF64[i3] - nodeCoordsF64[i0], e03y = nodeCoordsF64[i3 + 1] - nodeCoordsF64[i0 + 1], e03z = nodeCoordsF64[i3 + 2] - nodeCoordsF64[i0 + 2];

    const det6V =
      e01x * (e02y * e03z - e02z * e03y) -
      e01y * (e02x * e03z - e02z * e03x) +
      e01z * (e02x * e03y - e02y * e03x);

    const l01 = Math.hypot(e01x, e01y, e01z), l02 = Math.hypot(e02x, e02y, e02z), l03 = Math.hypot(e03x, e03y, e03z);
    const l12 = edgeLen(nodeCoordsF64, n1, n2), l13 = edgeLen(nodeCoordsF64, n1, n3), l23 = edgeLen(nodeCoordsF64, n2, n3);
    const maxProd = Math.max(l01 * l02 * l03, l01 * l12 * l13, l02 * l12 * l23, l03 * l13 * l23);
    const scaledJac = maxProd > 1e-24 ? (SQRT2 * det6V) / maxProd : 0;

    elementQuality[e] = Math.max(-1, Math.min(1, scaledJac));
    if (scaledJac < minScaledJacobian) minScaledJacobian = scaledJac;
    let mappedInvalid=false;
    if(elementType==="tet10"){
      const validity=certifyTet10(nodeCoordsF64,elementConn,base);
      if(validity==="certified")certified++;
      else if(validity==="invalid"){invalid++;mappedInvalid=true;invertedElementCount++;elementQuality[e]=Math.min(0,elementQuality[e]);}
      else {unresolved++;elementQuality[e]=Math.min(0,elementQuality[e]);}
    }
    if (det6V <= 1e-24) { if(!mappedInvalid)invertedElementCount += 1; maxAspectRatio = Math.max(maxAspectRatio, 1e6); continue; }

    const totalArea =
      triArea(nodeCoordsF64, n0, n1, n2) + triArea(nodeCoordsF64, n0, n1, n3) +
      triArea(nodeCoordsF64, n1, n2, n3) + triArea(nodeCoordsF64, n2, n0, n3);
    const inradius = totalArea > 1e-24 ? (3 * (det6V / 6)) / totalArea : 0;
    const lMax = Math.max(l01, l02, l03, l12, l13, l23);
    const aspectRatio = inradius > 1e-24 ? lMax / (TWO_SQRT6 * inradius) : 1e6;
    if (aspectRatio > maxAspectRatio) maxAspectRatio = aspectRatio;
  }

  return {
    elementQuality,
    qualityStats: {
      elementCount, nodeCount,
      minScaledJacobian: Number.isFinite(minScaledJacobian) ? minScaledJacobian : 0,
      maxAspectRatio, invertedElementCount,
      ...(elementType==="tet10"?{tet10JacobianAudit:{certified,invalid,unresolved}}:{}),
    },
  };
}

export interface BoundarySkinExtraction {
  boundaryTriIndices: Uint32Array;
  boundaryTriToElement: Uint32Array;
  triKeyToBoundaryIdx: Map<string, number>;
}

export function extractBoundarySkin(elementConn: Int32Array, elementType: "tet4" | "tet10"): BoundarySkinExtraction {
  const stride = elementType === "tet10" ? 10 : 4;
  const elementCount = Math.floor(elementConn.length / stride);
  const faceMap = new Map<string, { a: number; b: number; c: number; elemIdx: number; count: number }>();

  for (let e = 0; e < elementCount; e += 1) {
    const base = e * stride;
    for (let f = 0; f < 4; f += 1) {
      const [la, lb, lc] = TET_LOCAL_FACES[f];
      const a = elementConn[base + la], b = elementConn[base + lb], c = elementConn[base + lc];
      const key = canonicalTriKey(a, b, c);
      const existing = faceMap.get(key);
      if (existing) existing.count += 1;
      else faceMap.set(key, { a, b, c, elemIdx: e, count: 1 });
    }
  }

  let exteriorCount = 0;
  for (const slot of faceMap.values()) if (slot.count === 1) exteriorCount += 1;

  const boundaryTriIndices = new Uint32Array(exteriorCount * 3);
  const boundaryTriToElement = new Uint32Array(exteriorCount);
  const triKeyToBoundaryIdx = new Map<string, number>();

  let triIdx = 0;
  for (const [key, slot] of faceMap) {
    if (slot.count !== 1) continue;
    const base = triIdx * 3;
    boundaryTriIndices[base] = slot.a;
    boundaryTriIndices[base + 1] = slot.b;
    boundaryTriIndices[base + 2] = slot.c;
    boundaryTriToElement[triIdx] = slot.elemIdx;
    triKeyToBoundaryIdx.set(key, triIdx);
    triIdx += 1;
  }
  return { boundaryTriIndices, boundaryTriToElement, triKeyToBoundaryIdx };
}
