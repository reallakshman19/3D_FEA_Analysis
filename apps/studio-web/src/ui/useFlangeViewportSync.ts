import type {
  FeaResultPayload,
  FeaStudySpec,
  FlangeViewportArtifacts,
  Generic3dDocument,
  VolumeMeshPayload,
} from "@g3d/core-contracts";
import { useEffect, type RefObject } from "react";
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
  const flangeViewport = useFlangeStore((s) => s.viewport);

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
      feaDisplay,
      flangeViewport.result as FeaResultPayload,
      flangeViewport.mesh as VolumeMeshPayload,
      study,
    );
    handle.setFeaResult(flangeViewport.mesh, flangeViewport.result, style);
  }, [workspace, flangeViewport, doc, feaDisplay, study, viewportRef]);

  return flangeViewport;
}
