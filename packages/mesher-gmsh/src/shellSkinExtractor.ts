import {externalPadSectionNote} from "./padReferenceSection";
import {classifyExactBranchFaces,isExactOpenBranch} from "./exactBranchFaces";
import {branchMidsurfaceLimits,createBranchMidsurfaceProjector,type BranchSkinKind} from "./branchMidsurface";
import type { PhysicalGroupSet, Vec3, VolumeMeshPayload,CylindricalNozzleMeshProfile,CurvedAttachmentMeshProfile } from "@g3d/core-contracts";
import { matchBoundaryFaceByGeometry, type ParsedFaceHint } from "./faceGeoMatch";
import {classifyCurvedWall,inCurvedFootprint} from "./curvedShellProfile";
import {isHostBore,inRigidFootprint,footprintCentroid} from "./rigidFootprint";
import {inspectShellTopology} from "./shellTopology";
import {padBoreFace,padBoreThickness} from "./padShellSurface";
import {exteriorRadii,sourceCylinderDeviation} from "./wettedCylinder";
import {multiBoreFace,multiPlugAt} from "./multiAttachmentSkin";
import {classifyNozzleOuterSkin} from "./nozzleMeshProfile";
import type { GmshApi } from "./gmshRuntime";

interface RawFaceTris {
  bTag: number;
  tris: number[]; // raw Gmsh node tags (3 per tri)
  nodeTags: Set<number>;
  normals: Vec3[];
  centroids: Vec3[];
  area: number;
  stripWidth: number;
}

function sub3(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm3(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }

function rayTriangleHit(
  orig: Vec3, dir: Vec3, a: Vec3, b: Vec3, c: Vec3, minT: number, maxT: number
): number | null {
  const e1 = sub3(b, a), e2 = sub3(c, a);
  const h = cross3(dir, e2);
  const det = dot3(e1, h);
  if (Math.abs(det) < 1e-14) return null;
  const inv = 1 / det;
  const s = sub3(orig, a);
  const u = inv * dot3(s, h);
  if (u < -1e-4 || u > 1.0001) return null;
  const q = cross3(s, e1);
  const v = inv * dot3(dir, q);
  if (v < -1e-4 || u + v > 1.0001) return null;
  const t = inv * dot3(e2, q);
  return t >= minT && t <= maxT ? t : null;
}

function buildConeDirs(n: Vec3): Vec3[] {
  const seed: Vec3 = Math.abs(n[0]) < 0.85 ? [1, 0, 0] : [0, 1, 0];
  const t1Raw = cross3(n, seed);
  const t1Len = norm3(t1Raw) || 1;
  const t1: Vec3 = [t1Raw[0] / t1Len, t1Raw[1] / t1Len, t1Raw[2] / t1Len];
  const t2 = cross3(n, t1);
  const c = 0.94, s = 0.34; // ~20 deg cone
  return [
    n,
    [c * n[0] + s * t1[0], c * n[1] + s * t1[1], c * n[2] + s * t1[2]],
    [c * n[0] - s * t1[0], c * n[1] - s * t1[1], c * n[2] - s * t1[2]],
    [c * n[0] + s * t2[0], c * n[1] + s * t2[1], c * n[2] + s * t2[2]],
    [c * n[0] - s * t2[0], c * n[1] - s * t2[1], c * n[2] - s * t2[2]],
  ];
}

export function buildGeneralShellFromGmsh2D(
  gmsh: GmshApi,
  boundaryFaceTags: ReadonlySet<number>,
  requestedTargets: Array<{ faceId: number; hint: ParsedFaceHint }>,
  defaultThicknessM: number,
  diagM: number,
  profile?:CylindricalNozzleMeshProfile,curved?:CurvedAttachmentMeshProfile
): VolumeMeshPayload {
  const { nodeTags: rawTags, coord: rawCoord } = gmsh.model.mesh.getNodes();
  const posByTag = new Map<number, Vec3>();
  for (let i = 0; i < rawTags.length; i += 1) {
    const i3 = i * 3;
    posByTag.set(Math.trunc(rawTags[i]), [rawCoord[i3], rawCoord[i3 + 1], rawCoord[i3 + 2]]);
  }

  const allTris: Array<{ bTag: number; v: [Vec3, Vec3, Vec3]; norm: Vec3 }> = [];
  const faces = new Map<number, RawFaceTris>();

  for (const bTag of boundaryFaceTags) {
    const { elementTypes, nodeTags: nodeLists } = gmsh.model.mesh.getElements(2, bTag);
    const tris: number[] = [];
    const nodeTags = new Set<number>();
    const normals: Vec3[] = [];
    const centroids: Vec3[] = [];
    const edgeCnt = new Map<string, { u: number; v: number; c: number }>();
    let area = 0;

    for (let b = 0; b < elementTypes.length; b += 1) {
      const kind = Math.trunc(elementTypes[b]);
      if (kind !== 2 && kind !== 9) continue;
      const stride = kind === 9 ? 6 : 3;
      const flat = nodeLists[b];
      for (let i = 0; i + 2 < flat.length; i += stride) {
        const a = Math.trunc(flat[i]), bb = Math.trunc(flat[i + 1]), cc = Math.trunc(flat[i + 2]);
        const pa = posByTag.get(a), pb = posByTag.get(bb), pc = posByTag.get(cc);
        if (!pa || !pb || !pc) continue;
        const av = cross3(sub3(pb, pa), sub3(pc, pa));
        const dbl = norm3(av);
        if (dbl <= 1e-18) continue;
        const triN: Vec3 = [av[0] / dbl, av[1] / dbl, av[2] / dbl];
        area += 0.5 * dbl;
        tris.push(a, bb, cc);
        nodeTags.add(a); nodeTags.add(bb); nodeTags.add(cc);
        normals.push(triN);
        centroids.push([(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3]);
        allTris.push({ bTag, v: [pa, pb, pc], norm: triN });

        for (const [u, v] of [[a, bb], [bb, cc], [cc, a]] as const) {
          const lo = Math.min(u, v), hi = Math.max(u, v);
          const k = `${lo}:${hi}`;
          const prev = edgeCnt.get(k);
          if (prev) prev.c += 1; else edgeCnt.set(k, { u: lo, v: hi, c: 1 });
        }
      }
    }
    let perim = 0;
    for (const e of edgeCnt.values()) {
      if (e.c === 1) {
        const pu = posByTag.get(e.u), pv = posByTag.get(e.v);
        if (pu && pv) perim += norm3(sub3(pv, pu));
      }
    }
    if (tris.length >= 3) {
      faces.set(bTag, { bTag, tris, nodeTags, normals, centroids, area, stripWidth: perim > 1e-12 ? (4 * area) / perim : diagM });
    }
  }

  // Classify faces: rim strips vs outer shell vs inner cavity via paired wall thickness & cavity ray test
  const rimFaces = new Set<number>();
  const outerFaces = new Set<number>();
  const innerToOuter = new Map<number, number[]>();
  const frontRate = new Map<number, number>();
  const pairedMates = new Map<number, Map<number, number>>();

  for (const [bTag, f] of faces) {
    const step = Math.max(1, Math.floor(f.centroids.length / 8));
    let frontHits = 0, frontTotal = 0, backHits = 0, sampleCount = 0;
    const mates = new Map<number, number>();

    for (let idx = 0; idx < f.centroids.length && sampleCount < 8; idx += step) {
      sampleCount += 1;
      const p = f.centroids[idx], n = f.normals[idx];

      // Back wall pairing inside solid (-n) over thickness [0.25*T, 2.2*T]
      let bestBack = Infinity, mateTag = -1;
      for (const t of allTris) {
        if (t.bTag === bTag || dot3(t.norm, n) > -0.65) continue;
        const hit = rayTriangleHit(p, [-n[0], -n[1], -n[2]], t.v[0], t.v[1], t.v[2], 0.25 * defaultThicknessM, 2.2 * defaultThicknessM);
        if (hit !== null && hit < bestBack) { bestBack = hit; mateTag = t.bTag; }
      }
      if (mateTag >= 0) {
        backHits += 1;
        mates.set(mateTag, (mates.get(mateTag) ?? 0) + 1);
      }

      // Front cavity visibility along +n cone
      for (const d of buildConeDirs(n)) {
        frontTotal += 1;
        let hitOther = false;
        for (const t of allTris) {
          if (t.bTag === bTag) continue;
          if (rayTriangleHit(p, d, t.v[0], t.v[1], t.v[2], 0.2 * defaultThicknessM, 5 * diagM) !== null) {
            hitOther = true;
            break;
          }
        }
        if (hitOther) frontHits += 1;
      }
    }

    frontRate.set(bTag, frontTotal > 0 ? frontHits / frontTotal : 0);
    pairedMates.set(bTag, mates);
    if (f.stripWidth < 2.6 * defaultThicknessM && backHits / Math.max(1, sampleCount) < 0.35) {
      rimFaces.add(bTag);
    }
  }

  for (const [bTag] of faces) {
    if (rimFaces.has(bTag)) continue;
    const rate = frontRate.get(bTag) ?? 0;
    const mates = pairedMates.get(bTag);
    let bestMate = -1, bestVotes = 0;
    if (mates) {
      for (const [m, c] of mates) {
        if (!rimFaces.has(m) && c > bestVotes) { bestVotes = c; bestMate = m; }
      }
    }
    const mateRate = bestMate >= 0 ? (frontRate.get(bestMate) ?? 0) : 0;
    const isInner = bestMate >= 0 ? rate > mateRate + 0.08 : rate >= 0.65;
    if (isInner && mates) {
      const outerMates = [...mates.keys()].filter((m) => !rimFaces.has(m) && (frontRate.get(m) ?? 1) < rate);
      if (outerMates.length > 0) innerToOuter.set(bTag, outerMates);
    } else if (!isInner) {
      outerFaces.add(bTag);
    }
  }

  if (outerFaces.size === 0) {
    for (const [bTag] of faces) if (!rimFaces.has(bTag)) outerFaces.add(bTag);
    if (outerFaces.size === 0) for (const [bTag] of faces) outerFaces.add(bTag);
  }

  const branchSkinKinds=new Map<number,BranchSkinKind>();
  if(isExactOpenBranch(profile)){
    const kinds=classifyExactBranchFaces(profile,[...faces].map(([tag,f])=>({tag,points:[...f.nodeTags].map(t=>posByTag.get(t)!),normals:f.normals})),requestedTargets.map(t=>t.hint));
    outerFaces.clear();rimFaces.clear();innerToOuter.clear();
    for(const [tag,k] of kinds){
      if(k==="rim")rimFaces.add(tag);
      else if(k==="hostOuter"||k==="neckOuter"){
        outerFaces.add(tag);
        const kind:BranchSkinKind=k==="hostOuter"?"host":"neck";
        for(const node of faces.get(tag)!.nodeTags){
          const prev=branchSkinKinds.get(node);
          branchSkinKinds.set(node,prev&&prev!==kind?"shared":kind);
        }
      }else innerToOuter.set(tag,[...kinds].filter(([,v])=>v===(k==="hostInner"?"hostOuter":"neckOuter")).map(([t])=>t));
    }
  }
  const padBoreKinds=new Map<number,"host"|"neck">();
  const multi=profile?.additionalProfiles?.length?[profile,...profile.additionalProfiles]:undefined;
  const multiKinds=new Map<number,{host:boolean;thickness:number}>();
  if(multi){
    if(multi.some(p=>p.padThicknessM))throw Error("Multi-attachment shell repad thickness transition is not qualified; use Tet10.");
    for(const [tag,f] of faces){const k=multiBoreFace(multi,[...f.nodeTags].map(t=>posByTag.get(t)!));if(k)multiKinds.set(tag,k);}
    if(![...multiKinds.values()].some(k=>k.host))throw Error("Shared-shell host bore missing.");
    outerFaces.clear();for(const t of multiKinds.keys())outerFaces.add(t);
  }
  const rigid=multi?undefined:profile?.rigidFootprint;
  if(!multi&&profile&&rigid){
    for(const [tag,f] of faces){if(isHostBore(profile,[...f.nodeTags].map(t=>posByTag.get(t)!)))padBoreKinds.set(tag,"host");}
    if(!padBoreKinds.size)throw Error("Equivalent stiff footprint requires the actual continuous host bore.");
    outerFaces.clear();for(const t of padBoreKinds.keys())outerFaces.add(t);
  } else if(!multi&&profile?.padThicknessM){
    // The pad exterior has an offset step and sidewall. Build a continuous
    // shell on the real wetted bore instead, with region-specific thickness.
    for(const [tag,f] of faces){const k=padBoreFace(profile,[...f.nodeTags].map(t=>posByTag.get(t)!));if(k)padBoreKinds.set(tag,k);}
    if(![...padBoreKinds.values()].includes("host")||![...padBoreKinds.values()].includes("neck"))throw Error("Pad shell needs both continuous host and neck bore surfaces.");
    outerFaces.clear();for(const t of padBoreKinds.keys())outerFaces.add(t);
  }
  const curvedKinds=new Map<number,"HOST"|"NECK">();
  if(curved){for(const [tag,f] of faces){const k=classifyCurvedWall(curved,[...f.nodeTags].map(t=>posByTag.get(t)!));if(k)curvedKinds.set(tag,k);}
    if(![...curvedKinds.values()].includes("HOST")||!curved.solidAttachment&&![...curvedKinds.values()].includes("NECK"))throw Error("Cannot identify curved host/attachment exterior surfaces.");
    outerFaces.clear();for(const t of curvedKinds.keys())outerFaces.add(t);
  }
  const curvedPlug=Boolean(curved?.equivalentFootprint),padBore=padBoreKinds.size>0||curvedPlug||Boolean(multi);
  if(curved||multi){for(const {hint} of requestedTargets){if(!hint.point||!hint.normal||hint.cylinder||(curvedPlug&&hint.attachmentTip))continue;const r=matchBoundaryFaceByGeometry(gmsh,boundaryFaceTags,hint.point,hint.normal,hint.toleranceM);if(r!==null&&!outerFaces.has(r))rimFaces.add(r);}}
  // Remap kept outer nodes to dense 0..N-1 & offset smoothly inward by -T/2 onto midsurface
  const gmshToShellIdx = new Map<number, number>();
  const shellRawTags: number[] = [];
  const nodeNormals = new Map<number, Vec3>();
  const nodeThickness=new Map<number,{sum:number;count:number}>();
  const elementThicknesses:number[]=[];
  const rimBoundNormals = new Map<number, Vec3[]>();
  for (const rTag of rimFaces) {
    const rf = faces.get(rTag)!;
    const avgN = rf.normals[0];
    for (const nt of rf.nodeTags) {
      const list = rimBoundNormals.get(nt) ?? [];
      list.push(avgN);
      rimBoundNormals.set(nt, list);
    }
  }

  const triIndicesList: number[] = [];
  const footprintTris:number[]=[];
  const multiFootprints=new Map<CylindricalNozzleMeshProfile,number[]>();
  const faceToShellTriRange = new Map<number, { triStart: number; triCount: number; nodes: Set<number> }>();

  for (const oTag of outerFaces) {
    const f = faces.get(oTag)!;
    const faceThickness=profile&&!padBore?classifyNozzleOuterSkin(profile,[...f.nodeTags].map(t=>posByTag.get(t)!)):defaultThicknessM;
    const triStart = triIndicesList.length / 3;
    const localNodes = new Set<number>();
    for (let i = 0; i < f.tris.length; i += 3) {
      const normal = f.normals[i / 3],n:Vec3=padBore?[-normal[0],-normal[1],-normal[2]]:normal;
      const inPlug=Boolean(rigid&&profile&&inRigidFootprint(profile,f.centroids[i/3])||curvedPlug&&curved&&inCurvedFootprint(curved,f.centroids[i/3]));
      const multiKind=multiKinds.get(oTag),multiPlug=multi&&multiKind?.host?multiPlugAt(multi,f.centroids[i/3]):undefined;
      const thickness=multiKind?multiKind.thickness*(multiPlug?.rigidFootprint?.plugFactor??1):curved?(curvedKinds.get(oTag)==="NECK"?curved.attachmentThicknessM:curved.hostThicknessM*(inPlug?10:1)):rigid&&profile?profile.hostThicknessM*(inPlug?rigid.plugFactor:1):padBore&&profile?padBoreThickness(profile,padBoreKinds.get(oTag)!,f.centroids[i/3]):faceThickness;
      elementThicknesses.push(thickness);
      for (let k = 0; k < 3; k += 1) {
        const gt = f.tris[i + (padBore&&k>0?3-k:k)];
        let sIdx = gmshToShellIdx.get(gt);
        if (sIdx === undefined) {
          sIdx = shellRawTags.length;
          gmshToShellIdx.set(gt, sIdx);
          shellRawTags.push(gt);
        }
        triIndicesList.push(sIdx);
        localNodes.add(sIdx);
        const prev = nodeNormals.get(gt) ?? [0, 0, 0];
        nodeNormals.set(gt, [prev[0] + n[0], prev[1] + n[1], prev[2] + n[2]]);
        const nt=nodeThickness.get(gt)??{sum:0,count:0};nt.sum+=multiKind?multiKind.thickness:curvedPlug&&curved?curved.hostThicknessM:rigid&&profile?profile.hostThicknessM:thickness;nt.count++;nodeThickness.set(gt,nt);
      }
      if(inPlug)footprintTris.push(...triIndicesList.slice(-3));
      if(multiPlug){const a=multiFootprints.get(multiPlug)??[];a.push(...triIndicesList.slice(-3));multiFootprints.set(multiPlug,a);}
    }
    faceToShellTriRange.set(oTag, { triStart, triCount: f.tris.length / 3, nodes: localNodes });
  }

  const branchProjector=isExactOpenBranch(profile)?createBranchMidsurfaceProjector(profile,branchMidsurfaceLimits(
    profile,
    shellRawTags.filter(t=>branchSkinKinds.get(t)!=="neck").map(t=>posByTag.get(t)!),
    shellRawTags.filter(t=>branchSkinKinds.get(t)!=="host").map(t=>posByTag.get(t)!),
  )):undefined;
  const shellNodeCount = shellRawTags.length;
  const nodeCoordsF64 = new Float64Array(shellNodeCount * 3);
  for (let i = 0; i < shellNodeCount; i += 1) {
    const gt = shellRawTags[i];
    const p = posByTag.get(gt)!;
    if(branchProjector){nodeCoordsF64.set(branchProjector.project(p,branchSkinKinds.get(gt)),i*3);continue;}
    let ns = nodeNormals.get(gt) ?? [0, 1, 0];
    // Constrain offset at rim edges to stay parallel to rim end planes (preserve cylinder length)
    const rList = rimBoundNormals.get(gt);
    if (rList) {
      for (const rn of rList) {
        const d = dot3(ns, rn);
        ns = [ns[0] - d * rn[0], ns[1] - d * rn[1], ns[2] - d * rn[2]];
      }
    }
    const len = norm3(ns);
    const nt=nodeThickness.get(gt);
    const shift = len > 1e-8 ? 0.5 * (nt?nt.sum/nt.count:defaultThicknessM) : 0;
    const ux = len > 1e-8 ? ns[0] / len : 0;
    const uy = len > 1e-8 ? ns[1] / len : 0;
    const uz = len > 1e-8 ? ns[2] / len : 0;
    nodeCoordsF64[i * 3] = p[0] + (padBore?1:-1)*shift * ux;
    nodeCoordsF64[i * 3 + 1] = p[1] + (padBore?1:-1)*shift * uy;
    nodeCoordsF64[i * 3 + 2] = p[2] + (padBore?1:-1)*shift * uz;
  }

  const elemCount = triIndicesList.length / 3;
  const boundaryTriIndices = Uint32Array.from(triIndicesList);
  const topology=inspectShellTopology(nodeCoordsF64,boundaryTriIndices);
  if((profile||curved)&&topology.componentSizes.length!==1)throw Error("Disconnected shell skin for one attachment: "+topology.componentSizes.join(", ")+" nodes. Review shell representation.");
  if(topology.degenerate>0)throw Error("Degenerate triangles after midsurface offset: "+topology.degenerate);
  const boundaryTriToElement = Uint32Array.from({ length: elemCount }, (_, i) => i);
  const elementQuality = topology.elementShapes;

  // Map user-picked PhysicalGroups onto extracted shell faces, inner-paired outer faces, or shared rim edges
  const physicalGroups: PhysicalGroupSet[] = [];
  let nextPgTag = 100;
  for (const { faceId, hint } of requestedTargets) {
    let matchedTag: number | null = null;
    if (hint.point) matchedTag = matchBoundaryFaceByGeometry(gmsh, boundaryFaceTags, hint.point, hint.normal, hint.toleranceM);
    else if (boundaryFaceTags.has(faceId)) matchedTag = faceId;
    if (matchedTag === null) {
      if (hint.toleranceM !== undefined) throw new Error(`Qualified benchmark face ${hint.cleanName} not found on CAD geometry.`);
      continue;
    }

    const selectedMulti=hint.attachmentTip&&multi?.find(p=>p.rigidFootprint&&Math.hypot(...hint.attachmentTip!.map((x,i)=>x-p.rigidFootprint!.tipCenter[i]))<=1e-6);
    if(selectedMulti){
      const plug=selectedMulti.rigidFootprint!,tris=multiFootprints.get(selectedMulti)??[];
      if(tris.length<9)throw Error("Multi-attachment footprint mesh too coarse; refine.");
      const {areaM2,centroid}=footprintCentroid(nodeCoordsF64,tris);
      physicalGroups.push({tag:nextPgTag++,name:hint.cleanName,dim:2,nodeIndices:Uint32Array.from([...new Set(tris)]),surfaceTris:Uint32Array.from(tris),nodesPerSurfaceTri:3,qualifiedFootprint:{tipCenter:plug.tipCenter,centroid,areaM2,plugFactor:plug.plugFactor}});
    } else if((rigid||curvedPlug)&&hint.attachmentTip){
      const tipCenter=rigid?.tipCenter??curved!.tipCenter,plugFactor=rigid?.plugFactor??10;
      if(Math.hypot(...hint.attachmentTip.map((x,i)=>x-tipCenter[i]))>1e-6||footprintTris.length<9)throw Error("Explicit attachment tip or equivalent footprint mesh is invalid; refine the mesh.");
      const {areaM2,centroid}=footprintCentroid(nodeCoordsF64,footprintTris);
      physicalGroups.push({tag:nextPgTag++,name:hint.cleanName,dim:2,nodeIndices:Uint32Array.from([...new Set(footprintTris)].sort((a,b)=>a-b)),surfaceTris:Uint32Array.from(footprintTris),nodesPerSurfaceTri:3,qualifiedFootprint:{tipCenter,centroid,areaM2,plugFactor}});
    } else if(hint.cylinder){
      // The nearest picked surface is only an anchor. Select the complete
      // exact cylindrical skin by original B-Rep vertices; ray-pairing near
      // a nozzle/host junction can otherwise bind unrelated faces.
      const c=hint.cylinder,outer=exteriorRadii(c),rs=padBore?[c.innerRadiusM]:outer,tol=Math.max(1e-7,(outer[0]-c.innerRadiusM)*1e-3);
      const anchor=faces.get(matchedTag)!;
      if(sourceCylinderDeviation([...anchor.nodeTags].map(t=>posByTag.get(t)!),c,c.innerRadiusM)>tol)throw Error("Qualified pressure anchor is not the wetted inner cylinder.");
      const nodes=new Set<number>(),surf:number[]=[];let maxDeviationM=0;
      for(const rad of rs){
        let found=false;
        for(const [tag,info] of faceToShellTriRange){
          const f=faces.get(tag)!;
          const deviation=sourceCylinderDeviation([...f.nodeTags].map(t=>posByTag.get(t)!),c,rad);
          if(deviation>tol)continue;
          found=true;maxDeviationM=Math.max(maxDeviationM,deviation);
          for(const n of info.nodes)nodes.add(n);
          for(let k=0;k<info.triCount*3;k++)surf.push(boundaryTriIndices[info.triStart*3+k]);
        }
        if(!found)throw Error("Qualified wetted cylinder is missing its corresponding exterior skin.");
      }
      let maxOffsetM=0;
      for(const n of nodes){const p=posByTag.get(shellRawTags[n])!;maxOffsetM=Math.max(maxOffsetM,Math.hypot(...p.map((v,i)=>v-nodeCoordsF64[3*n+i])));}
      physicalGroups.push({tag:nextPgTag++,name:hint.cleanName,dim:2,nodeIndices:Uint32Array.from([...nodes].sort((a,b)=>a-b)),surfaceTris:Uint32Array.from(surf),nodesPerSurfaceTri:3,shellOutwardPressure:true,qualifiedCylinder:{innerRadiusM:c.innerRadiusM,outerRadiiM:outer,maxDeviationM,maxOffsetM,sourceSurface:padBore?"inner":"outer"}});
    } else if (outerFaces.has(matchedTag) && faceToShellTriRange.has(matchedTag)) {
      const info = faceToShellTriRange.get(matchedTag)!;
      const surf = boundaryTriIndices.slice(info.triStart * 3, (info.triStart + info.triCount) * 3);
      physicalGroups.push({
        tag: nextPgTag++, name: hint.cleanName, dim: 2,
        nodeIndices: Uint32Array.from([...info.nodes].sort((a, b) => a - b)),
        surfaceTris: surf, nodesPerSurfaceTri: 3, shellOutwardPressure: false,
      });
    } else if (innerToOuter.has(matchedTag)) {
      const mates = innerToOuter.get(matchedTag)!.filter((m) => faceToShellTriRange.has(m));
      if (mates.length === 0) continue;
      const nodes = new Set<number>();
      const surf: number[] = [];
      for (const m of mates) {
        const info = faceToShellTriRange.get(m)!;
        for (const n of info.nodes) nodes.add(n);
        for (let k = 0; k < info.triCount * 3; k += 1) surf.push(boundaryTriIndices[info.triStart * 3 + k]);
      }
      physicalGroups.push({
        tag: nextPgTag++, name: hint.cleanName, dim: 2,
        nodeIndices: Uint32Array.from([...nodes].sort((a, b) => a - b)),
        surfaceTris: Uint32Array.from(surf), nodesPerSurfaceTri: 3, shellOutwardPressure: true,
      });
    } else if (rimFaces.has(matchedTag)||padBore||curved) {
      const rf = faces.get(matchedTag)!;
      const sharedShellNodes = new Set<number>();
      for (const gt of rf.nodeTags) {
        const sIdx = gmshToShellIdx.get(gt);
        if (sIdx !== undefined) sharedShellNodes.add(sIdx);
      }
      const edgeSegs: number[] = [];
      const seenSeg = new Set<string>();
      for (let t = 0; t < elemCount; t += 1) {
        const a = boundaryTriIndices[t * 3], b = boundaryTriIndices[t * 3 + 1], c = boundaryTriIndices[t * 3 + 2];
        for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
          if (sharedShellNodes.has(u) && sharedShellNodes.has(v)) {
            const key = u < v ? `${u}:${v}` : `${v}:${u}`;
            if (!seenSeg.has(key)) { seenSeg.add(key); edgeSegs.push(u, v); }
          }
        }
      }
      if (sharedShellNodes.size > 0) {
        physicalGroups.push({
          tag: nextPgTag++, name: hint.cleanName, dim: 1,
          nodeIndices: Uint32Array.from([...sharedShellNodes].sort((a, b) => a - b)),
          edgeSegments: Uint32Array.from(edgeSegs),
        });
      }
    }
  }

  for (const {hint} of requestedTargets) {
    if (hint.toleranceM !== undefined && !physicalGroups.some(g=>g.name===hint.cleanName && g.nodeIndices.length>0)) {
      throw new Error(`Qualified benchmark face ${hint.cleanName} not mapped to shell nodes.`);
    }
  }

  return {
    nodeCoordsF64,
    elementConn: new Int32Array(0),
    elementType: "tet4",
    boundaryTriIndices,
    boundaryTriToElement,
    elementQuality,
    physicalGroups,
    qualityStats: { elementCount: elemCount, nodeCount: shellNodeCount, minScaledJacobian: topology.minShape, maxAspectRatio: topology.maxAspect, invertedElementCount: topology.degenerate },
    shellMeta: { isShellMesh: true, defaultThicknessM,...(padBore?{pressureReferenceCoordsF64:Float64Array.from(shellRawTags.flatMap(t=>posByTag.get(t)!))}:{}),...((profile||curved)?{elementThicknessesM:Float64Array.from(elementThicknesses),...(multi?{approximationNotes:["Shared continuous bore-side shell; solid attachment footprints use explicit LAFEA-style stiff regions. Combined interaction is not source-qualified; consult physical Tet10."]}:curved?{approximationNotes:[curvedPlug?"Curved stiff footprint (10× thickness) is an unvalidated engineering surrogate; no spherical LAFEA witness.":"Curved CAD shell with separate nominal host/neck thickness; actual head wall uses concentric ellipsoidal surfaces."]}:rigid?{approximationNotes:[`General Tri3 equivalent stiff footprint (LAFEA thickness ×${rigid.plugFactor}); host-only surrogate, footprint edge is centroid-mapped, not physical attachment stress.`]}:branchProjector?{approximationNotes:[branchProjector.continuous?"Open branch uses continuous exact host/neck midsurface reparameterization with fixed physical end planes; assess actual mesh convergence.":"Open branch ends truncate the continuous saddle map; radial-offset shell is provisional. Compare the equivalent physical Tet10 geometry."]}:profile?.padThicknessM?{approximationNotes:["Pad shell uses continuous bore-side mesh, region-specific shell+pad thickness and averaged midsurface transition. The pad edge is not conformally partitioned; local stress is provisional, compare with Tet10.",externalPadSectionNote(profile.hostThicknessM,profile.padThicknessM)]}:{})}:{}) },
  };
}
