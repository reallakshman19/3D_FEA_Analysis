import {
  createDefaultDocument,
  DEFAULT_MATERIAL_ID,
  IDENTITY_TRANSFORM,
  type FeaStudySpec,
  type MetadataMap,
  type ShellNozzleStudySettings,
  type ShellWrcLoadSet,
  type SolidNode,
  type Transform3D,
} from "@g3d/core-contracts";
import { MATERIAL_PRESETS } from "./materialLibrary";
import { eulerDegToQuat } from "./pvPipingLibrary";
import type { PvComponentSpec, PvScenarioBundle } from "./pvPipingTypes";
import {nozzleGeometryError} from "./pvNozzleGeometry";
import { buildWrcBenchmarkFaceActions } from "./pvWrcFaceActions";
export { wrcLoadsToWorldWrench } from "./pvWrcFaceActions";

function composeAxialXQuat(angleDeg: number): [number, number, number, number] {
  return eulerDegToQuat(angleDeg, 0, 0);
}

export function extractShellNozzleSettingsFromNode(
  node: SolidNode | undefined,
  prev?: ShellNozzleStudySettings
): ShellNozzleStudySettings {
  const m = node?.metadata;
  const defaultWrc: ShellWrcLoadSet = prev?.wrcLoads ?? {
    P: -2000,
    Vc: 500,
    Vl: -800,
    Mc: 1500,
    Ml: -2500,
    Mt: 1000,
  };
  if (!m || m.pvKind !== "nozzle_on_shell") {
    return (
      prev ?? {
        attachmentKind: "nozzle",
        shellOdM: 1.0,
        shellThicknessM: 0.012,
        corrosionAllowanceM: 0,
        cylinderLengthM: 3.0,
        attachmentStationM: 1.5,
        attachmentAngleDeg: 0,
        attachmentOdM: 0.2191,
        attachmentWallM: 0.01,
        lugLengthAlongM: 0.2,
        lugWidthAroundM: 0.1,
        padOdM: 0,
        padThicknessM: 0,
        wrcLoads: defaultWrc,
        coordinate: "LINEAR_GAMMA",
        runConvergence: true,
      }
    );
  }
  const idM = typeof m.pvIdM === "number" ? m.pvIdM : 0.976;
  const wtM = typeof m.pvWtM === "number" ? m.pvWtM : 0.012;
  const lenM = typeof m.pvLengthM === "number" ? m.pvLengthM : 3.0;
  return {
    hostShape:m.pvHostShape==="SPHERE"||m.pvHostShape==="HEMISPHERE"||m.pvHostShape==="ELLIPSOIDAL_HEAD"?m.pvHostShape:"CYLINDER",
    headEquivalentRadiusM:typeof m.pvHeadEquivalentRadiusM==="number"?m.pvHeadEquivalentRadiusM:undefined,trunnionConstruction:m.pvTrunnionConstruction==="HOLLOW"?"HOLLOW":"SOLID",
    attachmentKind: (m.pvAttachmentKind as ShellNozzleStudySettings["attachmentKind"]) ?? "nozzle",
    shellOdM: idM + 2 * wtM,
    shellThicknessM: wtM,
    corrosionAllowanceM: typeof m.pvCaM === "number" ? m.pvCaM : 0,
    cylinderLengthM: lenM,
    attachmentStationM: typeof m.pvStationM === "number" ? m.pvStationM : lenM * 0.5,
    attachmentAngleDeg: typeof m.pvAngleDeg === "number" ? m.pvAngleDeg : 0,
    attachmentOdM: typeof m.pvNozzleOdM === "number" ? m.pvNozzleOdM : 0.2191,
    attachmentWallM: typeof m.pvNozzleWtM === "number" ? m.pvNozzleWtM : 0.01,
    lugLengthAlongM: typeof m.pvLugLengthM === "number" ? m.pvLugLengthM : 0.2,
    lugWidthAroundM: typeof m.pvLugWidthM === "number" ? m.pvLugWidthM : 0.1,
    padOdM: typeof m.pvPadOdM === "number" ? m.pvPadOdM : 0,
    padThicknessM: typeof m.pvRepadThickM === "number" ? m.pvRepadThickM : 0,
    wrcLoads: defaultWrc,
    rectangularFactors:prev?.rectangularFactors,
    coordinate: prev?.coordinate ?? "LINEAR_GAMMA",
    runConvergence: prev?.runConvergence ?? true,
    designPressurePa:typeof m.pvDesignPressurePa==="number"?m.pvDesignPressurePa:prev?.designPressurePa,
    Kn:prev?.Kn,Kb:prev?.Kb,
  };
}

export function buildNozzleOnShellNodes(
  spec: PvComponentSpec,
  baseId: string,
  materialId: string,
  transform: Transform3D,
  meta: MetadataMap
): { rootNodeId: string; nodes: SolidNode[] } {
  const invalid=nozzleGeometryError(spec);if(invalid)throw Error(invalid);
  const ri = spec.innerDiameterM * 0.5;
  const t = spec.wallThicknessM;
  const ro = ri + t;
  const L = spec.lengthM;
  const station = spec.attachmentStationM ?? L * 0.5;
  const angleDeg = spec.attachmentAngleDeg ?? 0;
  const rad = (angleDeg * Math.PI) / 180;
  const dirY = Math.cos(rad);
  const dirZ = Math.sin(rad);
  const attKind = spec.attachmentKind ?? "nozzle";
  const hollowTrunnion=attKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW";
  const rotHdr = eulerDegToQuat(0, 0, -90);
  const rotAtt = composeAxialXQuat(angleDeg);

  const nHdrOut: SolidNode = {
    id: `${baseId}_h_out`,
    type: "primitive",
    name: "Vessel Shell Outer",
    visible: true,
    transform: { position: [L * 0.5, 0, 0], rotation: rotHdr, scale: [1, 1, 1] },
    materialId,
    op: { kind: "cylinder", radiusTop: ro, radiusBottom: ro, height: L, segments: 48 },
    modifiers: [],
  };

  const attH = ro + Math.max(0.04, spec.nozzleHeightM);
  // A cylindrical member must reach the entire curved saddle. A flat start at
  // host inner radius leaves circumferential portions detached for large d/D.
  const saddleReach=attKind==="nozzle"||attKind==="trunnion";
  const attCenterDist = saddleReach ? 0.5 * attH : ri + 0.5 * (t + Math.max(0.04, spec.nozzleHeightM));
  const attHeightActual = saddleReach ? attH : t + Math.max(0.04, spec.nozzleHeightM);

  const rNozO = attKind==="nozzle"&&Math.abs(spec.nozzleOdM*.5-ro)<=1e-9?spec.nozzleOdM*.5:Math.min(ro * 0.92, Math.max(0.015, spec.nozzleOdM * 0.5));
  const nAtt: SolidNode = {
    id: `${baseId}_att`,
    type: "primitive",
    name: attKind === "lug" ? "Rectangular Lug" : attKind === "trunnion" ? (hollowTrunnion?"Hollow Trunnion":"Solid Trunnion") : "Nozzle Neck",
    visible: true,
    transform: {
      position: [station, attCenterDist * dirY, attCenterDist * dirZ],
      rotation: rotAtt,
      scale: [1, 1, 1],
    },
    materialId,
    op:
      attKind === "lug"
        ? {
            kind: "box",
            size: [
              Math.max(0.02, spec.lugLengthAlongM ?? 0.2),
              attHeightActual,
              Math.max(0.02, spec.lugWidthAroundM ?? 0.1),
            ],
            centered: true,
          }
        : { kind: "cylinder", radiusTop: rNozO, radiusBottom: rNozO, height: attHeightActual, segments: 36 },
    modifiers: [],
  };

  const padOd = spec.padOdM ?? 0;
  const padT = spec.repadThicknessM ?? 0;
  const wrap=spec.padUnrolledWidthM??0;
  const hasPad = attKind !== "lug" && padOd > spec.nozzleOdM + 1e-4 && padT > 1e-4;
  const outerIds = [nHdrOut.id, nAtt.id];
  const createdNodes: SolidNode[] = [nHdrOut, nAtt];
  if(hollowTrunnion){
    // Cut only the trunnion member prior to union: a dummy trunnion does not
    // perforate the carrier's pressure boundary.
    const boreR=rNozO-Math.max(.002,spec.nozzleWallM);
    const bore:SolidNode={id:`${baseId}_tr_bore`,type:"primitive",name:"Trunnion Bore Cutter",visible:true,transform:{...nAtt.transform},materialId,op:{kind:"cylinder",radiusTop:boreR,radiusBottom:boreR,height:attHeightActual+.04,segments:36},modifiers:[]};
    const tube:SolidNode={id:`${baseId}_tr_tube`,type:"boolean",name:"Hollow Trunnion Tube",visible:true,transform:IDENTITY_TRANSFORM,materialId,booleanOp:"subtract",operandIds:[nAtt.id,bore.id],modifiers:[]};
    createdNodes.push(bore,tube);outerIds[1]=tube.id;
  }

  if(wrap>0){
    const pad:SolidNode={id:`${baseId}_repad`,type:"primitive",name:"Unrolled-width conformal pad (section approximation)",visible:true,transform:{position:[station,0,0],rotation:rotAtt,scale:[1,1,1]},materialId,op:{kind:"wrapped_pad",hostOuterRadiusM:ro,attachmentRadiusM:rNozO,widthM:wrap,thicknessM:padT,sections:spec.padSections??32},modifiers:[]};
    createdNodes.push(pad);outerIds.push(pad.id);
  }else if (hasPad) {
    const rPad = Math.min(ro * 0.98, 0.5 * padOd);
    const lPad = ro + padT;
    // A repad follows the host cylinder, not a flat radial cap. Intersect
    // an expanded host cylinder with the projected circular footprint.
    const nPadOuter:SolidNode={...nHdrOut,id:`${baseId}_pad_outer`,name:"Conformal Pad Outer Cylinder",op:{kind:"cylinder",radiusTop:ro+padT,radiusBottom:ro+padT,height:L,segments:48}};
    const nFoot:SolidNode={id:`${baseId}_pad_footprint`,type:"primitive",name:"Pad Footprint",visible:true,transform:{position:[station,.5*(lPad+.04)*dirY,.5*(lPad+.04)*dirZ],rotation:rotAtt,scale:[1,1,1]},materialId,op:{kind:"cylinder",radiusTop:rPad,radiusBottom:rPad,height:lPad+.04,segments:40},modifiers:[]};
    const nPad:SolidNode={id:`${baseId}_repad`,type:"boolean",name:"Conformal Reinforcing Pad",visible:true,transform:IDENTITY_TRANSFORM,materialId,booleanOp:"intersect",operandIds:[nPadOuter.id,nFoot.id],modifiers:[]};
    createdNodes.push(nPadOuter,nFoot,nPad);outerIds.push(nPad.id);
  }

  const nOuterAsm: SolidNode = {
    id: `${baseId}_u_out`,
    type: "boolean",
    name: "Outer Shell Assembly",
    visible: true,
    transform: IDENTITY_TRANSFORM,
    materialId,
    booleanOp: "union",
    operandIds: outerIds,
    modifiers: [],
  };
  const nHdrBore: SolidNode = {
    id: `${baseId}_h_bore`,
    type: "primitive",
    name: "Vessel Inner Bore",
    visible: true,
    transform: { position: [L * 0.5, 0, 0], rotation: rotHdr, scale: [1, 1, 1] },
    materialId,
    op: { kind: "cylinder", radiusTop: ri, radiusBottom: ri, height: L + 0.04, segments: 48 },
    modifiers: [],
  };
  createdNodes.push(nOuterAsm, nHdrBore);

  const subIds = [nOuterAsm.id, nHdrBore.id];
  if (attKind === "nozzle") {
    const rNozI = spec.thinWallBranch ? rNozO-spec.nozzleWallM : Math.max(0.005, rNozO - Math.max(0.002, spec.nozzleWallM));
    const nNozBore: SolidNode = {
      id: `${baseId}_n_bore`,
      type: "primitive",
      name: "Nozzle Bore Cutter",
      visible: true,
      transform: {
        position: [station, 0.5 * (attH + 0.04) * dirY, 0.5 * (attH + 0.04) * dirZ],
        rotation: rotAtt,
        scale: [1, 1, 1],
      },
      materialId,
      op: { kind: "cylinder", radiusTop: rNozI, radiusBottom: rNozI, height: attH + 0.04, segments: 32 },
      modifiers: [],
    };
    createdNodes.push(nNozBore);
    subIds.push(nNozBore.id);
  }

  const root: SolidNode = {
    id: baseId,
    type: "boolean",
    name: spec.name,
    visible: true,
    transform,
    materialId,
    booleanOp: "subtract",
    operandIds: subIds,
    modifiers: [],
    metadata: meta,
  };
  createdNodes.push(root);
  return { rootNodeId: baseId, nodes: createdNodes };
}

export function buildWrcEx1ScenarioBundle(
  baseSpec: PvComponentSpec,
  buildFn: (spec: PvComponentSpec, id: string, matId: string) => { rootNodeId: string; nodes: SolidNode[] }
): PvScenarioBundle {
  const doc = createDefaultDocument("WRC 537 Example 1 — Nozzle on Cylinder", "demo_wrc_ex1");
  doc.displayUnit = "mm";
  const sa516 = MATERIAL_PRESETS.find((m) => m.id === "mat_sa516_70") ?? MATERIAL_PRESETS[0];
  doc.materials[DEFAULT_MATERIAL_ID] = { ...sa516, id: DEFAULT_MATERIAL_ID };

  const spec: PvComponentSpec = {
    ...baseSpec,
    kind: "nozzle_on_shell",
    name: "WRC 537 Ex.1 Vessel Ø1000×12",
    materialId: DEFAULT_MATERIAL_ID,
    innerDiameterM: 0.976,
    wallThicknessM: 0.012,
    lengthM: 3.0,
    nozzleOdM: 0.2191,
    nozzleWallM: 0.01,
    nozzleHeightM: 0.18,
    attachmentKind: "nozzle",
    attachmentStationM: 1.5,
    attachmentAngleDeg: 0,
    padOdM: 0,
    repadThicknessM: 0,
    designPressurePa: 0,
    corrosionAllowanceM: 0,
  };
  const built = buildFn(spec, "wrc_ex1", DEFAULT_MATERIAL_ID);
  for (const n of built.nodes) doc.nodes[n.id] = n;
  doc.rootNodeIds = built.nodes.map((n) => n.id);
  doc.activeCamera = { position: [1.5, 1.35, 2.55], target: [1.5, 0.2, 0], projection: "perspective" };

  const wrcLoads: ShellWrcLoadSet = { P: -2000, Vc: 500, Vl: -800, Mc: 1500, Ml: -2500, Mt: 1000 };
  const shellSettings = extractShellNozzleSettingsFromNode(doc.nodes[built.rootNodeId], {
    attachmentKind: "nozzle",
    shellOdM: 1.0,
    shellThicknessM: 0.012,
    corrosionAllowanceM: 0,
    cylinderLengthM: 3.0,
    attachmentStationM: 1.5,
    attachmentAngleDeg: 0,
    attachmentOdM: 0.2191,
    attachmentWallM: 0.01,
    padOdM: 0,
    padThicknessM: 0,
    wrcLoads,
    coordinate: "LINEAR_GAMMA",
    runConvergence: true,
  });

  const study: FeaStudySpec = {
    id: "study_wrc_ex1",
    name: "WRC 537 Ex. 1 (Shell FE + Cross-Check)",
    analysisType: "linear_static",
    targetNodeIds: [built.rootNodeId],
    meshSettings: {
      preset: "standard",
      elementOrder: 2,
      curvatureRefinement: true,
      formulation: "shell_5dof",
      shellThicknessM: 0.012,
      useWrcPolarBenchmark: true,
    },
    ...buildWrcBenchmarkFaceActions(built.rootNodeId, spec, wrcLoads),
    modalSettings: { numModes: 6, shiftOmegaSq: 0 },
    thermalSettings: { referenceTempC: 20, boundaries: [] },
    shellNozzleSettings: shellSettings,
  };

  return {
    id: "pv_wrc537_ex1",
    title: "WRC 537 Ex. 1: Nozzle on Cylinder (Ø1000×12, L=3000)",
    subtitle: "Blank nozzle-on-cylinder (Ø219.1 mm, γ=41.2, β=0.194) — 5-DOF Shell FE + WRC 537 Table 5",
    document: doc,
    study,
  };
}
