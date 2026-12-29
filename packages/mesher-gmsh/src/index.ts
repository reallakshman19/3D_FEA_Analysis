export { GmshMesherClient } from "./gmshMesherClient";
export { matchBoundaryFaceByGeometry, parseFaceHint } from "./faceGeoMatch";
export {
  descendantBoundaryTags,
  nativeFaceHistory,
  regionHistoryCandidates,
  requireHistorySelection,
  sameFaceSignature,
} from "./fragmentFaceHistory";
export type { DimTag, FaceSignature, RegionHistoryPlan } from "./fragmentFaceHistory";
export {
  auditTetrahedralQuality,
  canonicalTriKey,
  extractBoundarySkin,
  healCurvedTet10Elements,
} from "./meshQuality";
export type { BoundarySkinExtraction } from "./meshQuality";
export { resolveMeshSizesFromBounds } from "./mesherSession";
export { buildGeneralShellFromGmsh2D } from "./shellSkinExtractor";
export {meshBondedBlocks} from "./bondedBlocks";
