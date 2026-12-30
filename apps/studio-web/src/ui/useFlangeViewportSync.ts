import type {
  FeaResultPayload,
  FeaStudySpec,
  FlangeViewportArtifacts,
  Generic3dDocument,
  VolumeMeshPayload,
} from "@g3d/core-contracts";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFlangeStore } from "../state/useFlangeStore";
import type { FeaDisplayControls } from "./FeaLegendHud";
import { buildJointParts } from "./flangeJointView";
import { buildStaticViewportStyle } from "./studioHelpers";
import type { ViewportCanvasHandle } from "../viewport/ViewportCanvas";

export function useFlangeViewportSync(
  workspace: "model" | "simulate" | "flange",
  viewportRef: RefObject<ViewportCanvasHandle | null>,
  doc: Generic3dDocument,
  feaDisplay: FeaDisplayControls,
  study: FeaStudySpec,
): FlangeViewportArtifacts | null {
  const { subMode, design, view } = useFlangeStore();
  const flangeViewport = useFlangeStore((s) => s.viewports[s.subMode]);
  // The database flange is shown as a whole joint until there is a mesh, and afterwards on request.
  const joint = workspace === "flange" && subMode === "catalog" && design && (!flangeViewport || view === "joint") ? design : null;

  const shape = joint && JSON.stringify([joint.spec, joint.gasket, joint.gasketLaw.thicknessM]);
  // Only a change of the dimensions draws the joint again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => joint && buildJointParts(joint.spec, joint.gasket, joint.gasketLaw.thicknessM), [shape]);

  const framedRef = useRef("");

  useEffect(() => {
    const handle = viewportRef.current;
    if (!handle || !parts || !shape) return;
    handle.clearFeaResult();
    handle.showParts(parts);
    if (framedRef.current !== shape) {
      framedRef.current = shape;
      handle.fitToScene();
    }
    return () => handle.showParts(null);
  }, [parts, shape, viewportRef]);

  useEffect(() => {
    if (workspace !== "flange" || parts) return;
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
  }, [workspace, parts, flangeViewport, doc, feaDisplay, study, viewportRef]);

  return parts ? null : flangeViewport;
}
