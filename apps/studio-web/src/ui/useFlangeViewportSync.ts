import type {
  FeaResultPayload,
  FeaStudySpec,
  FlangeViewportArtifacts,
  Generic3dDocument,
  VolumeMeshPayload,
} from "@g3d/core-contracts";
import { useEffect, useRef, type RefObject } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import type { FeaDisplayControls } from "./FeaLegendHud";
import { buildStaticViewportStyle } from "./studioHelpers";
import type { ViewportCanvasHandle } from "../viewport/ViewportCanvas";

export function useFlangeViewportSync(
  workspace: "model" | "simulate" | "flange",
  viewportRef: RefObject<ViewportCanvasHandle | null>,
  doc: Generic3dDocument,
  feaDisplay: FeaDisplayControls,
  study: FeaStudySpec,
): FlangeViewportArtifacts | null {
  const flangeViewport = useFlangeStore((s) => s.viewports[s.subMode]);

  const framedRef = useRef("");

  useEffect(() => {
    if (workspace !== "flange") return;
    const handle = viewportRef.current;
    if (!handle) return;
    if (!flangeViewport) {
      handle.clearFeaResult();
      return;
    }
    const style = buildStaticViewportStyle(
      doc,
      flangeViewport.meshOnly
        ? { ...feaDisplay, field: "element_quality", deformScale: 0, showMeshWireframe: true }
        : feaDisplay,
      flangeViewport.result as FeaResultPayload,
      flangeViewport.mesh as VolumeMeshPayload,
      study,
    );
    handle.setFeaResult(flangeViewport.mesh, flangeViewport.result, style);
    // Frame a flange of another shape once, and keep the user's view for its other steps and fields.
    const framed = flangeViewport.mesh.nodeCoordsF64.slice(0, 300).join();
    if (framed !== framedRef.current) {
      framedRef.current = framed;
      handle.fitToScene();
    }
  }, [workspace, flangeViewport, doc, feaDisplay, study, viewportRef]);

  return flangeViewport;
}
