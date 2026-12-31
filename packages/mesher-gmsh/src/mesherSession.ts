import {bindShoePhysicalFaces} from "./shoePhysicalFaces";
import {pipeBoreFaces,withPipeBore} from "./pipeBore";
import {configureShoeField} from "./shoeMeshField";
import {configureTrunnionField} from "./trunnionMeshField";
import {auditBranchCapGeometry} from "./branchCapGeometry";
import {auditBoundaryMotion} from "./boundaryMotionAudit";
import {addZoneFields,activateMeshFields,withZoneAudit} from "./localMeshZones";
import {radialThermalMesh} from "./radialThermalMesh";
import {trunnionShellMesh} from "./trunnionShellMesh";
import {conformalBandTet10} from "./conformalBandTet10";
import {configureBearingField} from "./bearingMeshField";
import {bearingShellMesh} from "./bearingShellMesh";
import {shoeShellMesh} from "./shoeShellMesh";
import {unpaddedShoeShellMesh} from "./unpaddedShoeShellMesh";
import {
  SHOE_BORE_FACE,
  TRUNNION_BORE_FACE,
  trunnionPipe,
  isCancelBufferTriggered,
  type FeaMeshSettings,
  type PhysicalGroupSet,
  type VolumeMeshPayload,
  type WorkerProgress,
} from "@g3d/core-contracts";
import {configureCurvedJunction} from "./curvedShellProfile";
import {configureSaddleRingField} from "./saddleRingField";
import {configureNozzleJunctionField} from "./nozzleMeshProfile";
import { matchBoundaryFaceByGeometry, parseFaceHint } from "./faceGeoMatch";
import { descendantBoundaryTags, nativeFaceHistory, type DimTag } from "./fragmentFaceHistory";
import { buildGeneralShellFromGmsh2D } from "./shellSkinExtractor";
import { disposeGmshWasm, loadGmshWasm, type GmshApi } from "./gmshRuntime";
import { IncompleteSolidMesh, fillLimitMs, fillSolid, isWasmFault } from "./solidMesh";
import { auditTetrahedralQuality, canonicalTriKey, extractBoundarySkin, healCurvedTet10Elements } from "./meshQuality";

const GMSH_TRI3 = 2;
const GMSH_TET4 = 4;
const GMSH_TRI6 = 9;
const GMSH_TET10 = 11;

export function resolveMeshSizesFromBounds(
  bounds: readonly [number, number, number, number, number, number],
  settings: FeaMeshSettings
): { minSize: number; maxSize: number } {
  const diag = Math.max(1e-6, Math.hypot(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]));
  const presetScale: Record<FeaMeshSettings["preset"], number> = {
    draft: 0.12, standard: 0.065, fine: 0.032, custom: 0.065,
  };
  const maxSize =
    settings.maxElementSizeM && Number.isFinite(settings.maxElementSizeM) && settings.maxElementSizeM > 0
      ? settings.maxElementSizeM
      : diag * presetScale[settings.preset];
  const minSize =
    settings.minElementSizeM && Number.isFinite(settings.minElementSizeM) && settings.minElementSizeM > 0
      ? Math.min(settings.minElementSizeM, maxSize)
      : Math.max(diag * 0.004, maxSize * 0.15);
  if(settings.preset==="custom"&&settings.minElementSizeM&&settings.maxElementSizeM&&settings.minElementSizeM>settings.maxElementSizeM)throw Error("Custom minimum element size must not exceed maximum.");
  if(settings.preset==="custom"&&settings.localJunctionElementSizeM!==undefined&&(!Number.isFinite(settings.localJunctionElementSizeM)||settings.localJunctionElementSizeM<=0||settings.localJunctionElementSizeM>maxSize||(settings.minElementSizeM!==undefined&&settings.localJunctionElementSizeM<settings.minElementSizeM)))throw Error("Custom junction size must be between minimum and maximum.");
  return { minSize, maxSize };
}

function detectCadFormat(bytes: Uint8Array): "step" | "brep" {
  const head = new TextDecoder("ascii").decode(bytes.subarray(0, Math.min(64, bytes.byteLength)));
  return head.trimStart().startsWith("ISO-10303-21;") ? "step" : "brep";
}

function assertNotCancelled(cancelBuffer?: SharedArrayBuffer): void {
  if (isCancelBufferTriggered(cancelBuffer)) throw new Error("[CANCELLED] Meshing aborted by user.");
}

function unpackDimTags(flat: ReadonlyArray<number>): DimTag[] {
  const out: DimTag[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out.push([Math.trunc(flat[i]), Math.trunc(flat[i + 1])] as const);
  }
  return out;
}

function packDimTags(pairs: ReadonlyArray<DimTag>): number[] {
  const out: number[] = [];
  for (const [d, t] of pairs) out.push(d, t);
  return out;
}

function readStrictConnectivity(
  gmsh: GmshApi,
  dim: number,
  tag: number,
  expectedType: number,
  width: number,
  tagToZeroBasedNode: ReadonlyMap<number, number>
): number[] {
  const { elementTypes: types, elementTags: elemTagsList, nodeTags: nodeTagsList } =
    gmsh.model.mesh.getElements(dim, tag);
  const out: number[] = [];
  for (let b = 0; b < types.length; b += 1) {
    const kind = Math.trunc(types[b]);
    const elemCount = elemTagsList[b].length;
    const flat = nodeTagsList[b];
    if (kind !== expectedType || flat.length !== elemCount * width) {
      throw new Error(`Unexpected Gmsh element type ${kind} (expected ${expectedType}) or width mismatch.`);
    }
    for (let i = 0; i < flat.length; i += 1) {
      const idx = tagToZeroBasedNode.get(Math.trunc(flat[i]));
      if (idx === undefined) throw new Error(`Element references unknown Gmsh node tag ${flat[i]}.`);
      out.push(idx);
    }
  }
  return out;
}

export class GmshMesherSession {
  async init(): Promise<void> { await loadGmshWasm(); }

  async generateVolumeMesh(
    reqId: string,
    brepBytes: Uint8Array,
    settings: FeaMeshSettings,
    faceTagMap: Record<number, string>,
    emitProgress?: (ev: WorkerProgress) => void,
    cancelBuffer?: SharedArrayBuffer,
    /** The first method got stuck in an earlier worker, so start with the second. */
    backupOnly = false
  ): Promise<VolumeMeshPayload> {
    const run = (backup: boolean) => this.meshOnce(reqId, brepBytes, settings, faceTagMap, emitProgress, cancelBuffer, backup);
    if (!backupOnly) try { return await run(false); } catch (err) {
      if (!(err instanceof IncompleteSolidMesh)) throw err;
      emitProgress?.({ reqId, kind: "progress", progress: 5, stage: "mesh", detail: "The first solid mesh method stopped early. Trying the second one at the same sizes" });
    }
    const mesh = await run(true);
    mesh.qualityStats.backupSolidMesh = true;
    return mesh;
  }

  private async meshOnce(
    reqId: string,
    brepBytes: Uint8Array,
    settings: FeaMeshSettings,
    faceTagMap: Record<number, string>,
    emitProgress: ((ev: WorkerProgress) => void) | undefined,
    cancelBuffer: SharedArrayBuffer | undefined,
    backup: boolean
  ): Promise<VolumeMeshPayload> {
    if (!brepBytes || brepBytes.byteLength === 0) throw new Error("Empty CAD payload passed to mesher.");
    const report = (progress: number, stage: string, detail?: string) =>
      emitProgress?.({ reqId, kind: "progress", progress, stage, detail });

    assertNotCancelled(cancelBuffer);
    report(5, "init", "Loading Gmsh WASM kernel");
    const gmsh = await loadGmshWasm();

    const ext = detectCadFormat(brepBytes);
    const virtualPath = `/in_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;

    try {
      assertNotCancelled(cancelBuffer);
      report(15, "import", `Importing lossless .${ext} geometry`);
      gmsh.clear();
      gmsh.model.add("fea_body");
      gmsh.FS.writeFile(virtualPath, brepBytes);
      gmsh.model.occ.importShapes(virtualPath);
      gmsh.model.occ.synchronize();

      let volumes: DimTag[] = unpackDimTags(gmsh.model.getEntities(3).dimTags);
      if (volumes.length === 0) throw new Error("Imported CAD payload contains no 3D solid volumes.");
      const zones=settings.refinementZones??[];
      if(settings.shoeProfile?.dimensions.arrangement&&volumes.length!==1)throw Error("Unpadded shoe requires one physically joined solid.");
      if(zones.some(z=>z.enabled)&&settings.formulation==="shell_5dof"&&settings.radialThermalProfile)throw Error("Radial layered thermal mesh uses the physical through-wall layer setting, not a structural mesh zone. Use Tet10 for local 3D refinement.");
      if(settings.formulation==="shell_5dof"&&settings.radialThermalProfile){if(volumes.length!==1)throw Error("Radial thermal CAD must be one annular volume.");const mesh=radialThermalMesh(gmsh,volumes[0][1],settings.radialThermalProfile,settings);report(100,"done",`Verified radial thermal visualization: ${mesh.qualityStats.elementCount} Tri3`);return withZoneAudit(mesh,zones);}
      if(settings.formulation==="shell_5dof"&&settings.cylindricalNozzleProfile?.trunnionProjectionM){if(volumes.length!==1)throw Error("Trunnion CAD must be a single connected solid.");const plain=trunnionShellMesh(settings.cylindricalNozzleProfile,settings),mesh=TRUNNION_BORE_FACE in faceTagMap?withPipeBore(plain,trunnionPipe(settings.cylindricalNozzleProfile),TRUNNION_BORE_FACE):plain;report(100,"done",`Conformal closed-trunnion shell: ${mesh.qualityStats.elementCount} Tri3`);return withZoneAudit(mesh,zones);}
      if(settings.formulation==="shell_5dof"&&settings.bearingProfile){const mesh=bearingShellMesh(settings.bearingProfile,settings);report(100,"done",`Mesh-aligned bearing shell: ${mesh.qualityStats.elementCount} Tri3`);return withZoneAudit(mesh,zones);}
      if(settings.formulation==="shell_5dof"&&settings.shoeProfile){if(volumes.length!==1)throw Error("Shoe CAD must be one physically joined solid for parametric shell derivation.");const plain=settings.shoeProfile.dimensions.arrangement?unpaddedShoeShellMesh(settings.shoeProfile,settings):shoeShellMesh(settings.shoeProfile,settings),mesh=SHOE_BORE_FACE in faceTagMap?withPipeBore(plain,settings.shoeProfile,SHOE_BORE_FACE):plain;report(100,"done",`Parametric shoe midsurfaces: ${mesh.qualityStats.elementCount} Tri3 elements`);return withZoneAudit(mesh,zones);}

      if(settings.bearingConformalSolid&&settings.bearingProfile&&settings.formulation!=="shell_5dof"){if(volumes.length!==1||settings.elementOrder!==2)throw Error("Conformal band requires one authored annular solid and Tet10.");const m=conformalBandTet10(gmsh,volumes[0][1],settings.bearingProfile,settings);report(100,"done",`Conformal curved band: ${m.qualityStats.elementCount} Tet10`);return m;}
      const preFragmentFaces = unpackDimTags(gmsh.model.getEntities(2).dimTags).map(([, t]) => t);
      let faceHistory: Map<number, Set<number>> | null = null;

      if (volumes.length > 1) {
        assertNotCancelled(cancelBuffer);
        report(25, "fragment", `Conformal OCC fragmentation (${volumes.length} solids)`);
        const { outDimTagsMap: volMaps } = gmsh.model.occ.fragment(
          packDimTags(volumes.slice(0, 1)),
          packDimTags(volumes.slice(1))
        );
        gmsh.model.occ.synchronize();
        const parts = volMaps.map(
          (flat) => new Set(unpackDimTags(flat).filter(([d]) => d === 3).map(([, t]) => t))
        );
        const unionTags = new Set<number>();
        let sumCount = 0;
        for (const p of parts) { sumCount += p.size; for (const t of p) unionTags.add(t); }
        if (parts.length !== volumes.length || parts.some((p) => p.size === 0) || sumCount !== unionTags.size) {
          throw new Error("Conformal fragment partition produced overlapping or unowned solid material.");
        }
        volumes = [...unionTags].sort((a, b) => a - b).map((t) => [3, t] as const);
        const postFaces = unpackDimTags(gmsh.model.getEntities(2).dimTags);
        if (postFaces.length === preFragmentFaces.length) {
          faceHistory = nativeFaceHistory(preFragmentFaces, postFaces.map((dt) => [dt]));
        }
      }

      const boundaryFaceTags = new Set(
        unpackDimTags(gmsh.model.getBoundary(packDimTags(volumes), true, false).outDimTags)
          .filter(([d]) => d === 2)
          .map(([, t]) => t)
      );
      if (boundaryFaceTags.size === 0) throw new Error("Solid has no exterior 2D boundary faces.");

      const bbox = gmsh.model.getBoundingBox(-1, -1);
      const diag = Math.max(1e-6, Math.hypot(bbox.xmax - bbox.xmin, bbox.ymax - bbox.ymin, bbox.zmax - bbox.zmin));
      let { minSize, maxSize } = resolveMeshSizesFromBounds(
        [bbox.xmin, bbox.ymin, bbox.zmin, bbox.xmax, bbox.ymax, bbox.zmax],
        settings
      );
      let totalVol = 0;
      let totalArea = 0;
      for (const [, vTag] of volumes) totalVol += Math.abs(gmsh.model.occ.getMass(3, vTag).mass);
      for (const fTag of boundaryFaceTags) totalArea += Math.abs(gmsh.model.occ.getMass(2, fTag).mass);
      const estThick = totalArea > 1e-12 ? (2 * totalVol) / totalArea : diag;
      const isThinWall = diag / Math.max(1e-6, estThick) > 35;
      if (isThinWall && settings.preset !== "custom") {
        // Guard curved thin shells against chord-sagitta PLC self-intersections
        minSize = Math.min(minSize, Math.max(estThick * 0.85, diag * 0.002));
        maxSize = Math.min(maxSize, Math.max(estThick * 8.0, minSize * 5.0));
      }
      gmsh.model.addPhysicalGroup(3, volumes.map(([, t]) => t), 1, "solid_domain");

      const parsedEntries = Object.entries(faceTagMap)
        .map(([rawId, rawName]) => ({ faceId: Number(rawId), hint: parseFaceHint(rawName) }))
        .filter((e) => Number.isSafeInteger(e.faceId));

      const needsGeomPass = parsedEntries.some((e) => e.hint.point !== null && (!faceHistory || e.hint.toleranceM !== undefined));

      assertNotCancelled(cancelBuffer);
      const isGeneralShell = settings.formulation === "shell_5dof";
      report(40, "mesh", isGeneralShell
        ? "Extracting 2D midsurface Tri3 shell mesh"
        : `Generating ${settings.elementOrder === 2 ? "Tet10" : "Tet4"} volume mesh${isThinWall ? " (thin-shell sagitta guard)" : ""}`);
      const meshFields:number[]=[];
      if(settings.useSaddleRingRefinement&&(isGeneralShell||settings.elementOrder===2)&&(!settings.cylindricalNozzleProfile?.exactBranchMidsurface||settings.preset!=="custom"||settings.localJunctionElementSizeM===undefined))throw Error("Saddle-ring refinement requires an open unpadded cylindrical branch and explicit custom junction size.");
      if(settings.cylindricalNozzleProfile && (settings.preset!=="custom"||settings.localJunctionElementSizeM!==undefined)){
        const saddle=settings.useSaddleRingRefinement&&(isGeneralShell||settings.elementOrder===2);
        const toe=!isGeneralShell&&settings.preset==="custom"&&settings.cylindricalNozzleProfile.toeRefinement;
        const local=toe?configureTrunnionField(gmsh,settings.cylindricalNozzleProfile,maxSize,settings.localJunctionElementSizeM!,meshFields):saddle?configureSaddleRingField(gmsh,settings.cylindricalNozzleProfile,maxSize,settings.localJunctionElementSizeM,meshFields,!isGeneralShell)
          :configureNozzleJunctionField(gmsh,settings.cylindricalNozzleProfile,isGeneralShell?"shell_5dof":"solid",settings.preset,maxSize,settings.preset==="custom"?settings.localJunctionElementSizeM:undefined,meshFields);
        minSize=Math.min(minSize,local);
      }
      if(settings.curvedAttachmentProfile&&(settings.preset!=="custom"||settings.localJunctionElementSizeM!==undefined)){const local=configureCurvedJunction(gmsh,settings.curvedAttachmentProfile,isGeneralShell,settings.preset,maxSize,settings.preset==="custom"?settings.localJunctionElementSizeM:undefined,meshFields);minSize=Math.min(minSize,local);}
      if(settings.bearingProfile&&!isGeneralShell)minSize=Math.min(minSize,configureBearingField(gmsh,settings.bearingProfile,maxSize,settings.preset==="custom"?settings.localJunctionElementSizeM:undefined,meshFields));
      if(settings.shoeProfile&&!isGeneralShell&&settings.preset==="custom"&&settings.localJunctionElementSizeM!==undefined)minSize=Math.min(minSize,configureShoeField(gmsh,settings.shoeProfile,maxSize,settings.localJunctionElementSizeM,meshFields));
      minSize=Math.min(minSize,addZoneFields(gmsh,zones,maxSize,meshFields));activateMeshFields(gmsh,meshFields);
      gmsh.option.setNumber("Mesh.ElementOrder", isGeneralShell ? 1 : settings.elementOrder);
      gmsh.option.setNumber("Mesh.CharacteristicLengthMin", minSize);
      gmsh.option.setNumber("Mesh.CharacteristicLengthMax", maxSize);
      const curvPts = settings.curvatureRefinement ? (isThinWall || isGeneralShell ? 24 : 12) : 0;
      gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", curvPts);
      if (isThinWall || isGeneralShell) gmsh.option.setNumber("Mesh.Algorithm", 6);
      gmsh.option.setNumber("Mesh.Optimize", 1);
      gmsh.option.setNumber("Mesh.OptimizeNetgen", 0);
      gmsh.option.setNumber("Mesh.SaveAll", 1);

      if (isGeneralShell) {
        gmsh.model.mesh.generate(2);
        const defaultT = settings.shellThicknessM && settings.shellThicknessM > 0 ? settings.shellThicknessM : Math.max(1e-4, estThick);
        report(92, "extract", "Classifying shell skin & offsetting midsurface");
        const shellMesh = buildGeneralShellFromGmsh2D(gmsh, boundaryFaceTags, parsedEntries, defaultT, diag,settings.cylindricalNozzleProfile,settings.curvedAttachmentProfile);
        report(100, "done", `${shellMesh.qualityStats.elementCount.toLocaleString()} Tri3 shell elements (t=${(defaultT * 1000).toFixed(1)} mm)`);
        return withZoneAudit(shellMesh,zones);
      }

      let surfaceMs: number | undefined;
      if (needsGeomPass) {
        const start = performance.now();
        gmsh.model.mesh.generate(2);
        surfaceMs = performance.now() - start;
      }

      const shoeFaces=settings.shoeProfile?.dimensions.arrangement?bindShoePhysicalFaces(gmsh,boundaryFaceTags,settings.shoeProfile):undefined;
      const resolvedFaceGroups: Array<{ tag: number; name: string; surfaceTags: number[] }> = [];
      let nextGroupTag = 100;
      for (const { faceId, hint } of parsedEntries) {
        let surfaceTags: number[] = [];
        if(settings.shoeProfile&&faceId===SHOE_BORE_FACE)surfaceTags=pipeBoreFaces(gmsh,boundaryFaceTags,settings.shoeProfile);
        else if(settings.cylindricalNozzleProfile&&faceId===TRUNNION_BORE_FACE)surfaceTags=pipeBoreFaces(gmsh,boundaryFaceTags,trunnionPipe(settings.cylindricalNozzleProfile));
        else if(shoeFaces?.groups.has(faceId))surfaceTags=shoeFaces.groups.get(faceId)!;
        else if (hint.toleranceM !== undefined && hint.point) {
          const matched = matchBoundaryFaceByGeometry(gmsh, boundaryFaceTags, hint.point, hint.normal, hint.toleranceM);
          if (matched !== null) surfaceTags = [matched];
        } else if (faceHistory && faceHistory.has(faceId)) {
          surfaceTags = descendantBoundaryTags([faceId], faceHistory, boundaryFaceTags);
        } else if (hint.point && !faceHistory) {
          const matched = matchBoundaryFaceByGeometry(gmsh, boundaryFaceTags, hint.point, hint.normal);
          if (matched !== null) surfaceTags = [matched];
        } else if (boundaryFaceTags.has(faceId)) {
          surfaceTags = [faceId];
        }
        if (hint.toleranceM !== undefined && surfaceTags.length === 0) throw new Error(`Qualified benchmark face ${hint.cleanName} not found on CAD geometry.`);
        if (surfaceTags.length > 0) {
          const pgTag = gmsh.model.addPhysicalGroup(2, surfaceTags, nextGroupTag++, hint.cleanName);
          resolvedFaceGroups.push({ tag: pgTag, name: hint.cleanName, surfaceTags });
        }
      }

      assertNotCancelled(cancelBuffer);
      emitProgress?.({ reqId, kind: "progress", progress: 45, stage: backup ? "fill-backup" : "fill", detail: "Filling the solid", stopAfterMs: fillLimitMs(surfaceMs, backup) });
      const { nodeTags: rawNodeTags, coord: rawNodeCoords } = fillSolid(gmsh, backup);

      assertNotCancelled(cancelBuffer);
      report(75, "extract", "Extracting flat f64 coordinates & connectivity");
      const nodeCount = rawNodeTags.length;
      const nodeCoordsF64 = new Float64Array(nodeCount * 3);
      const tagToIndex = new Map<number, number>();
      for (let i = 0; i < nodeCount; i += 1) {
        tagToIndex.set(Math.trunc(rawNodeTags[i]), i);
        const i3 = i * 3;
        nodeCoordsF64[i3] = rawNodeCoords[i3];
        nodeCoordsF64[i3 + 1] = rawNodeCoords[i3 + 1];
        nodeCoordsF64[i3 + 2] = rawNodeCoords[i3 + 2];
      }

      const elementType: "tet4" | "tet10" = settings.elementOrder === 2 ? "tet10" : "tet4";
      const tetCode = elementType === "tet10" ? GMSH_TET10 : GMSH_TET4;
      const tetWidth = elementType === "tet10" ? 10 : 4;
      const triCode = elementType === "tet10" ? GMSH_TRI6 : GMSH_TRI3;
      const triWidth = elementType === "tet10" ? 6 : 3;
      const nodesPerSurfaceTri: 3 | 6 = elementType === "tet10" ? 6 : 3;

      const flatTets: number[] = [];
      for (const [, vTag] of volumes) {
        const volConn = readStrictConnectivity(gmsh, 3, vTag, tetCode, tetWidth, tagToIndex);
        for (let i = 0; i < volConn.length; i += 1) flatTets.push(volConn[i]);
      }
      const elementConn = Int32Array.from(flatTets);
      const selective=elementType==="tet10"&&settings.selectiveTet10Healing===true;
      const exteriorMidsides=elementType==="tet10"?new Set<number>():undefined;
      const exteriorFaces=new Map<number,number[]>();
      if(exteriorMidsides)for(const tag of boundaryFaceTags){
        const conn=readStrictConnectivity(gmsh,2,tag,GMSH_TRI6,6,tagToIndex);
        exteriorFaces.set(tag,conn);
        for(let i=0;i<conn.length;i+=6)for(let k=3;k<6;k++)exteriorMidsides.add(conn[i+k]);
      }
      const before=exteriorMidsides?new Map(Array.from(exteriorMidsides,i=>[i,nodeCoordsF64.slice(i*3,i*3+3)])):undefined;
      const healedElementPasses = elementType === "tet10" ? healCurvedTet10Elements(nodeCoordsF64, elementConn, settings.retainTet10Curvature===true||selective,selective?exteriorMidsides:undefined) : 0;

      report(88, "audit", "Extracting boundary skin, Tri6 surface groups & element quality");
      const { boundaryTriIndices, boundaryTriToElement, triKeyToBoundaryIdx } = extractBoundarySkin(elementConn, elementType);
      const { elementQuality, qualityStats } = auditTetrahedralQuality(nodeCoordsF64, elementConn, elementType);
      if(before)qualityStats.boundaryGeometryMotionAudit=auditBoundaryMotion(nodeCoordsF64,before,exteriorFaces,settings.cylindricalNozzleProfile,settings.bearingProfile);
      if(qualityStats.tet10JacobianAudit) {
        const a=qualityStats.tet10JacobianAudit;a.healedElementPasses=healedElementPasses;a.healingMode=selective?"selective":settings.retainTet10Curvature===true?"relax":"straighten";
        if(before){let moved=0,max=0;for(const [i,old] of before){const d=Math.hypot(...Array.from(old,(v,k)=>nodeCoordsF64[3*i+k]-v));if(d>1e-10)moved++;max=Math.max(max,d);}a.boundaryMovedNodes=moved;a.boundaryMaxMoveM=max;}
      }

      const physicalGroups: PhysicalGroupSet[] = resolvedFaceGroups.map((grp) => {
        const nodeSet = new Set<number>();
        const bTriSet = new Set<number>();
        const surfaceTrisFlat: number[] = [];
        let nxSum = 0, nySum = 0, nzSum = 0;

        for (const sTag of grp.surfaceTags) {
          const triNodes = readStrictConnectivity(gmsh, 2, sTag, triCode, triWidth, tagToIndex);
          for (let i = 0; i < triNodes.length; i += triWidth) {
            const n0 = triNodes[i], n1 = triNodes[i + 1], n2 = triNodes[i + 2];
            for (let k = 0; k < triWidth; k += 1) {
              nodeSet.add(triNodes[i + k]);
              surfaceTrisFlat.push(triNodes[i + k]);
            }
            const p0 = n0 * 3, p1 = n1 * 3, p2 = n2 * 3;
            const ux = nodeCoordsF64[p1] - nodeCoordsF64[p0], uy = nodeCoordsF64[p1 + 1] - nodeCoordsF64[p0 + 1], uz = nodeCoordsF64[p1 + 2] - nodeCoordsF64[p0 + 2];
            const vx = nodeCoordsF64[p2] - nodeCoordsF64[p0], vy = nodeCoordsF64[p2 + 1] - nodeCoordsF64[p0 + 1], vz = nodeCoordsF64[p2 + 2] - nodeCoordsF64[p0 + 2];
            nxSum += uy * vz - uz * vy;
            nySum += uz * vx - ux * vz;
            nzSum += ux * vy - uy * vx;

            const bIdx = triKeyToBoundaryIdx.get(canonicalTriKey(n0, n1, n2));
            if (bIdx !== undefined) bTriSet.add(bIdx);
          }
        }
        const nMag = Math.hypot(nxSum, nySum, nzSum);
        return {
          tag: grp.tag, name: grp.name, dim: 2,
          nodeIndices: Uint32Array.from([...nodeSet].sort((a, b) => a - b)),
          boundaryTriIds: Uint32Array.from([...bTriSet].sort((a, b) => a - b)),
          surfaceTris: Uint32Array.from(surfaceTrisFlat),
          nodesPerSurfaceTri,
          ...(grp.name==="face_950003"&&shoeFaces?{qualifiedShoeFootprint:shoeFaces.footprint}:{}),
          averageNormal: nMag > 1e-18 ? [nxSum / nMag, nySum / nMag, nzSum / nMag] : undefined,
        };
      });

      if(elementType==="tet10"){const cap=auditBranchCapGeometry(settings.cylindricalNozzleProfile,parsedEntries.map(x=>x.hint),physicalGroups,nodeCoordsF64,before);if(cap)qualityStats.branchCapGeometryAudit=cap;}
      report(100, "done", `${qualityStats.elementCount.toLocaleString()} ${elementType.toUpperCase()} elements`);
      return withZoneAudit({nodeCoordsF64,elementConn,elementType,boundaryTriIndices,boundaryTriToElement,elementQuality,physicalGroups,qualityStats},zones);
    } catch (err) {
      if (err instanceof IncompleteSolidMesh || isWasmFault(err)) disposeGmshWasm();
      throw err;
    } finally {
      try { gmsh.FS.unlink(virtualPath); } catch { /* ignore */ }
    }
  }

  dispose(): void { disposeGmshWasm(); }
}
