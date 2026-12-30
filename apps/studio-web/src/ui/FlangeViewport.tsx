import type { FeaResultPayload, FeaStudySpec, FlangeUiActions, FlangeViewportArtifacts, Generic3dDocument, VolumeMeshPayload } from "@g3d/core-contracts";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFlangeStore, type FlangeView } from "../state/useFlangeStore";
import type { ViewportCanvasHandle } from "../viewport/ViewportCanvas";
import type { FeaDisplayControls } from "./FeaLegendHud";
import { FlangeSection } from "./FlangeSection";
import { buildJointParts } from "./flangeJointView";
import { buildStaticViewportStyle } from "./studioHelpers";

interface FlangeViewportProps {
  loadActions: () => Promise<FlangeUiActions>;
  viewportRef: RefObject<ViewportCanvasHandle | null>;
  doc: Generic3dDocument;
  feaDisplay: FeaDisplayControls;
  study: FeaStudySpec;
  /** Called with the mesh or result on show, or null while the joint is shown. */
  onShow: (artifacts: FlangeViewportArtifacts | null) => void;
}

/** Puts the flange into the 3D view, and lets the user switch between the joint and the mesh or result. */
export function FlangeViewport({ loadActions, viewportRef, doc, feaDisplay, study, onShow }: FlangeViewportProps) {
  const { subMode, design, view, setView } = useFlangeStore();
  const result = useFlangeStore((s) => s.viewports[s.subMode]);
  // The database flange is shown as a whole joint until there is a mesh, and afterwards on request.
  const joint = subMode === "catalog" && design && (!result || view !== "model") ? design : null;

  // Only a change of the dimensions draws the joint again.
  const shape = joint && JSON.stringify([joint.spec, joint.gasket, joint.gasketLaw.thicknessM]);
  const parts = useMemo(() => shape && buildJointParts(...(JSON.parse(shape) as Parameters<typeof buildJointParts>)), [shape]);

  const framedRef = useRef("");

  useEffect(() => onShow(parts ? null : result), [parts, result, onShow]);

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
    const handle = viewportRef.current;
    if (!handle || parts) return;
    if (!result) {
      handle.clearFeaResult();
      return;
    }
    const style = buildStaticViewportStyle(
      doc,
      result.meshOnly ? { ...feaDisplay, field: "element_quality", deformScale: 0, showMeshWireframe: true } : feaDisplay,
      result.result as FeaResultPayload,
      result.mesh as VolumeMeshPayload,
      study,
    );
    handle.setFeaResult(result.mesh, result.result, style);
    // Frame a flange of another shape once, and keep the user's view for its other steps and fields.
    const framed = result.mesh.nodeCoordsF64.slice(0, 300).join();
    if (framed !== framedRef.current) {
      framedRef.current = framed;
      handle.fitToScene();
    }
  }, [parts, result, doc, feaDisplay, study, viewportRef]);

  if (subMode !== "catalog") return null;
  // Without a mesh there is no third view, and the joint stands in for it.
  const now = view === "model" && !result ? "joint" : view;
  return (
    <>
    {now === "section" && <FlangeSection loadActions={loadActions} />}
    <div role="group" aria-label="3D view" className="absolute left-1/2 top-3 z-40 flex -translate-x-1/2 overflow-hidden rounded border border-slate-700 bg-slate-950 text-[11px]">
      {([["joint", "Joint"], ["section", "Section"], ...(result ? [["model", result.meshOnly ? "Mesh" : "Result"]] : [])] as [FlangeView, string][]).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={now === id} onClick={() => setView(id)}
          className={`px-3 py-1 ${now === id ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
          {label}
        </button>
      ))}
    </div>
    </>
  );
}
