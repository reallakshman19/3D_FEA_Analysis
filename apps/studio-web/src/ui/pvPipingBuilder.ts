import {vesselSkirtDimensions,vesselSkirtError} from "./vesselSkirtSpec";
import {buildClosedVesselNodes,defaultClosedVessel,parseClosedVessel} from "./closedVessel";
import {buildPipeShoeNodes} from "./pvShoeBuilder";
import {buildMultiShellNodes} from "./pvMultiShellBuilder";
import {buildCurvedShellNodes} from "./pvCurvedShellBuilder";
import {
  createDefaultDocument,decodePvAttachments,defaultShoe,parseShoe,J1_DIMENSIONS,
  DEFAULT_MATERIAL_ID,
  DEFAULT_WORKPLANE_XY_ID,
  IDENTITY_TRANSFORM,
  type FeaStudySpec,
  type MetadataMap,
  type PrimitiveNode,
  type SolidNode,
  type Vec2,
} from "@g3d/core-contracts";
import { MATERIAL_PRESETS } from "./materialLibrary";
import { buildNozzleOnShellNodes, buildWrcEx1ScenarioBundle } from "./pvNozzleBuilder";
import { eulerDegToQuat, lookupPipeDimensionsM, type PipeScheduleName } from "./pvPipingLibrary";
import type { PvComponentKind, PvComponentSpec, PvScenarioBundle, PvScenarioId } from "./pvPipingTypes";

export type { PvComponentKind, PvComponentSpec, PvScenarioBundle, PvScenarioId };

export const PV_SCENARIO_META: ReadonlyArray<{ id: PvScenarioId; title: string; subtitle: string }> = [
  { id: "pv_wrc537_ex1", title: "WRC 537 Ex. 1: Nozzle on Cylinder (Ø1000×12, L=3000)", subtitle: "Blank nozzle-on-cylinder (Ø219.1 mm, γ=41.2, β=0.194) — 5-DOF Shell FE + WRC 537" },
  { id: "pv_vessel_hydrotest", title: "PV: Vertical Vessel + 2:1 Head (SA-516 Gr 70)", subtitle: "500 mm ID shell + ellipsoidal bottom head + top nozzle under 2.5 MPa" },
  { id: "pv_pipe_thermal_expansion", title: "Piping: High-Temp Pipe Spool (SA-106 Gr B, 260°C)", subtitle: "NPS 6\" Sch 40 steam line coupled thermal-stress analysis" },
  { id: "pv_nozzle_branch_pressure", title: "PV: Reinforced Nozzle Tee (SA-312 TP316L)", subtitle: "8\" header + 4\" radial branch with reinforcing pad under pressure" },
];

export function makeDefaultPvSpec(kind: PvComponentKind): PvComponentSpec {
  const nps6 = lookupPipeDimensionsM('6"', "Sch 40");
  const nps4 = lookupPipeDimensionsM('4"', "Sch 40");
  const isNozShell = kind === "nozzle_on_shell";
  return {
    kind,
    name:
      kind === "vessel_skirt"?"Vessel skirt junction":kind === "pipe_shoe"?"Pipe shoe on carrier":kind === "pipe_spool" ? 'Pipe Spool NPS 6" Sch 40'
      : kind === "weld_flange" ? 'WN Flange NPS 6" 300#'
      : kind === "concentric_reducer" ? 'Reducer 6" × 4"'
      : kind === "closed_vessel" ? "Closed vessel, 2:1 head"
      : kind === "pressure_vessel" ? "Vertical Vessel 500 ID"
      : kind === "pipe_elbow_90" ? '90° LR Elbow NPS 6"'
      : isNozShell ? "Nozzle on Shell Ø1000×12"
      : 'Nozzle Tee 8" × 4"',
    shoe:kind==="pipe_shoe"?defaultShoe():undefined,
    vessel: kind === "closed_vessel" ? defaultClosedVessel() : undefined,
    ...(kind==="vessel_skirt"?{sectorAngleDeg:2,headWallM:J1_DIMENSIONS.headWallM,skirtInsideRadiusM:J1_DIMENSIONS.skirtInsideRadiusM,skirtWallM:J1_DIMENSIONS.skirtWallM,skirtHeightM:J1_DIMENSIONS.skirtHeightM,junctionDepthM:J1_DIMENSIONS.junctionDepthM}:{}),
    materialId: kind === "vessel_skirt"?"mat_skirt_j1_ref":kind === "pressure_vessel" || kind === "closed_vessel" || isNozShell ? "mat_sa516_70" : kind === "nozzle_tee" ? "mat_sa312_316l" : "mat_sa106_b",
    nps: kind === "nozzle_tee" ? '8"' : '6"',
    schedule: "Sch 40",
    smallNps: '4"',
    smallSchedule: "Sch 40",
    innerDiameterM:kind==="vessel_skirt"?2*J1_DIMENSIONS.insideRadiusM:kind==="pipe_shoe"?.25451:isNozShell ? 0.976 : kind === "pressure_vessel" || kind === "closed_vessel" ? 0.50 : kind === "nozzle_tee" ? lookupPipeDimensionsM('8"', "Sch 40").idM : nps6.idM,
    wallThicknessM:kind==="vessel_skirt"?J1_DIMENSIONS.shellWallM:kind==="pipe_shoe"?.00927:isNozShell ? 0.012 : kind === "pressure_vessel" || kind === "closed_vessel" ? 0.016 : kind === "nozzle_tee" ? lookupPipeDimensionsM('8"', "Sch 40").wtM : nps6.wtM,
    lengthM:kind==="vessel_skirt"?J1_DIMENSIONS.shellLengthM:kind==="pipe_shoe"?.95:isNozShell ? 3.0 : kind === "closed_vessel" ? 0.30 : kind === "pressure_vessel" ? 0.55 : kind === "concentric_reducer" ? 0.24 : 0.60,
    headType: "ellipsoidal_2_1",
    nozzleOdM: isNozShell ? 0.2191 : nps4.odM,
    nozzleWallM: isNozShell ? 0.010 : nps4.wtM,
    nozzleHeightM: isNozShell ? 0.18 : 0.14,
    attachmentKind: "nozzle",
    trunnionConstruction:"SOLID",
    attachmentStationM: isNozShell ? 1.5 : 0.3,
    attachmentAngleDeg: 0,
    lugWidthAroundM: 0.1,
    lugLengthAlongM: 0.2,
    padOdM: 0,
    flangeClass: "300#",
    repadThicknessM: isNozShell ? 0 : 0.010,
    designPressurePa: isNozShell||kind==="vessel_skirt"||kind==="closed_vessel" ? 0 : 2.5e6,
    corrosionAllowanceM: isNozShell||kind==="vessel_skirt"||kind==="closed_vessel" ? 0 : 0.0015,
    jointEfficiency: 0.85,
  };
}

function specToMetadata(spec: PvComponentSpec): MetadataMap {
  const idM = spec.kind === "closed_vessel" && spec.vessel ? spec.vessel.insideDiameterM : spec.innerDiameterM;
  const wtM = spec.kind === "closed_vessel" && spec.vessel ? spec.vessel.shellWallM : spec.wallThicknessM;
  const lenM = spec.kind === "closed_vessel" && spec.vessel ? spec.vessel.shellLengthM : spec.lengthM;
  return {
    pvKind: spec.kind,
    ...((spec.kind==="pipe_spool"||spec.kind==="vessel_skirt")&&spec.sectorAngleDeg!==undefined?{pvSectorAngleDeg:spec.sectorAngleDeg}:{}),
    ...(spec.kind==="vessel_skirt"?{pvHeadWallM:spec.headWallM!,pvSkirtInsideRadiusM:spec.skirtInsideRadiusM!,pvSkirtWallM:spec.skirtWallM!,pvSkirtHeightM:spec.skirtHeightM!,pvJunctionDepthM:spec.junctionDepthM!}:{}),
    ...(spec.shoe?{pvShoe:JSON.stringify(spec.shoe)}:{}),
    ...(spec.vessel?{pvVessel:JSON.stringify(spec.vessel)}:{}),
    ...(spec.additionalAttachments?.length?{pvAttachments:JSON.stringify(spec.additionalAttachments)}:{}),
    pvHostShape:spec.hostShape??"CYLINDER",
    pvHeadInsideDepthM:spec.headInsideDepthM??0,pvHeadEquivalentRadiusM:spec.headEquivalentRadiusM??0,pvPolarAngleDeg:spec.polarAngleDeg??0,pvSphereSupportCutDepthM:spec.sphereSupportCutDepthM??0,
    pvNps: spec.nps,
    pvSchedule: spec.schedule,
    pvSmallNps: spec.smallNps,
    pvSmallSchedule: spec.smallSchedule,
    pvIdM: idM,
    pvWtM: wtM,
    pvLengthM: lenM,
    pvHeadType: spec.headType,
    pvNozzleOdM: spec.nozzleOdM,
    pvNozzleWtM: spec.nozzleWallM,
    ...(spec.thinWallBranch?{pvThinWallBranch:true}:{}),
    pvNozzleHeightM: spec.nozzleHeightM,
    pvAttachmentKind: spec.attachmentKind ?? "nozzle",
    pvTrunnionConstruction:spec.trunnionConstruction??"SOLID",
    pvStationM: spec.attachmentStationM ?? spec.lengthM * 0.5,
    pvAngleDeg: spec.attachmentAngleDeg ?? 0,
    pvLugWidthM: spec.lugWidthAroundM ?? 0.1,
    pvLugLengthM: spec.lugLengthAlongM ?? 0.2,
    pvPadOdM: spec.padOdM ?? 0,
    ...(spec.padUnrolledWidthM?{pvPadUnrolledWidthM:spec.padUnrolledWidthM,pvPadSections:spec.padSections??32}:{}),
    pvFlangeClass: spec.flangeClass,
    pvRepadThickM: spec.repadThicknessM,
    pvDesignPressurePa: spec.designPressurePa,
    pvCaM: spec.corrosionAllowanceM,
    ...(spec.millTolerancePct!==undefined?{pvMillTolPct:spec.millTolerancePct}:{}),
    pvSourceBasis:spec.sourceBasis??"",
    pvJointEff: spec.jointEfficiency,
  };
}

export function readPvSpecFromNode(node: SolidNode): PvComponentSpec | null {
  const m = node.metadata;
  if (!m || typeof m.pvKind !== "string") return null;
  const base = makeDefaultPvSpec(m.pvKind as PvComponentKind);
  const vessel = m.pvVessel === undefined ? undefined : parseClosedVessel(m.pvVessel);
  return {
    ...base,
    name: node.name,
    additionalAttachments:decodePvAttachments(m.pvAttachments),
    shoe:m.pvShoe===undefined?undefined:parseShoe(m.pvShoe),
    vessel,
    hostShape:m.pvHostShape==="SPHERE"||m.pvHostShape==="HEMISPHERE"||m.pvHostShape==="ELLIPSOIDAL_HEAD"?m.pvHostShape:"CYLINDER",
    headInsideDepthM:typeof m.pvHeadInsideDepthM==="number"?m.pvHeadInsideDepthM:undefined,headEquivalentRadiusM:typeof m.pvHeadEquivalentRadiusM==="number"?m.pvHeadEquivalentRadiusM:undefined,polarAngleDeg:typeof m.pvPolarAngleDeg==="number"?m.pvPolarAngleDeg:undefined,sphereSupportCutDepthM:typeof m.pvSphereSupportCutDepthM==="number"?m.pvSphereSupportCutDepthM:undefined,
    materialId: "materialId" in node ? node.materialId : base.materialId,
    sectorAngleDeg:typeof m.pvSectorAngleDeg==="number"?m.pvSectorAngleDeg:undefined,
    headWallM:typeof m.pvHeadWallM==="number"?m.pvHeadWallM:base.headWallM,skirtInsideRadiusM:typeof m.pvSkirtInsideRadiusM==="number"?m.pvSkirtInsideRadiusM:base.skirtInsideRadiusM,skirtWallM:typeof m.pvSkirtWallM==="number"?m.pvSkirtWallM:base.skirtWallM,skirtHeightM:typeof m.pvSkirtHeightM==="number"?m.pvSkirtHeightM:base.skirtHeightM,junctionDepthM:typeof m.pvJunctionDepthM==="number"?m.pvJunctionDepthM:base.junctionDepthM,
    nps: typeof m.pvNps === "string" ? m.pvNps : base.nps,
    schedule: typeof m.pvSchedule === "string" ? (m.pvSchedule as PipeScheduleName) : base.schedule,
    smallNps: typeof m.pvSmallNps === "string" ? m.pvSmallNps : base.smallNps,
    smallSchedule: typeof m.pvSmallSchedule === "string" ? (m.pvSmallSchedule as PipeScheduleName) : base.smallSchedule,
    innerDiameterM: vessel ? vessel.insideDiameterM : typeof m.pvIdM === "number" ? m.pvIdM : base.innerDiameterM,
    wallThicknessM: vessel ? vessel.shellWallM : typeof m.pvWtM === "number" ? m.pvWtM : base.wallThicknessM,
    lengthM: vessel ? vessel.shellLengthM : typeof m.pvLengthM === "number" ? m.pvLengthM : base.lengthM,
    headType: typeof m.pvHeadType === "string" ? (m.pvHeadType as PvComponentSpec["headType"]) : base.headType,
    nozzleOdM: typeof m.pvNozzleOdM === "number" ? m.pvNozzleOdM : base.nozzleOdM,
    nozzleWallM: typeof m.pvNozzleWtM === "number" ? m.pvNozzleWtM : base.nozzleWallM,
    thinWallBranch:m.pvThinWallBranch===true||undefined,
    nozzleHeightM: typeof m.pvNozzleHeightM === "number" ? m.pvNozzleHeightM : base.nozzleHeightM,
    attachmentKind: typeof m.pvAttachmentKind === "string" ? (m.pvAttachmentKind as PvComponentSpec["attachmentKind"]) : base.attachmentKind,
    trunnionConstruction:m.pvTrunnionConstruction==="HOLLOW"?"HOLLOW":"SOLID",
    attachmentStationM: typeof m.pvStationM === "number" ? m.pvStationM : base.attachmentStationM,
    attachmentAngleDeg: typeof m.pvAngleDeg === "number" ? m.pvAngleDeg : base.attachmentAngleDeg,
    lugWidthAroundM: typeof m.pvLugWidthM === "number" ? m.pvLugWidthM : base.lugWidthAroundM,
    lugLengthAlongM: typeof m.pvLugLengthM === "number" ? m.pvLugLengthM : base.lugLengthAlongM,
    padOdM: typeof m.pvPadOdM === "number" ? m.pvPadOdM : base.padOdM,
    padUnrolledWidthM:typeof m.pvPadUnrolledWidthM==="number"?m.pvPadUnrolledWidthM:0,padSections:typeof m.pvPadSections==="number"?m.pvPadSections:32,
    flangeClass: typeof m.pvFlangeClass === "string" ? (m.pvFlangeClass as PvComponentSpec["flangeClass"]) : base.flangeClass,
    repadThicknessM: typeof m.pvRepadThickM === "number" ? m.pvRepadThickM : base.repadThicknessM,
    designPressurePa: typeof m.pvDesignPressurePa === "number" ? m.pvDesignPressurePa : base.designPressurePa,
    corrosionAllowanceM: typeof m.pvCaM === "number" ? m.pvCaM : base.corrosionAllowanceM,
    millTolerancePct:typeof m.pvMillTolPct==="number"?m.pvMillTolPct:undefined,
    sourceBasis:typeof m.pvSourceBasis==="string"?m.pvSourceBasis:undefined,
    jointEfficiency: typeof m.pvJointEff === "number" ? m.pvJointEff : base.jointEfficiency,
  };
}

function buildVesselMeridian(spec: PvComponentSpec): Vec2[] {
  const ri = Math.max(0.04, spec.innerDiameterM * 0.5);
  const t = Math.max(0.002, spec.wallThicknessM);
  const ro = ri + t;
  const rNozO = Math.min(ri * 0.85, Math.max(0.02, spec.nozzleOdM * 0.5));
  const rNozI = Math.max(0.01, rNozO - Math.max(0.002, spec.nozzleWallM));
  const rDrainI = Math.max(0.018, ri * 0.09);
  const rDrainO = rDrainI + Math.max(0.008, t * 0.75);
  const drainH = 0.03;
  const headAspect = spec.headType === "hemispherical" ? 1.0 : spec.headType === "flat" ? 0.0 : 0.5;
  const yShellTop = Math.max(0.08, spec.lengthM);
  const yShoulder = yShellTop + Math.max(0.04, (ri - rNozI) * 0.45);
  const yNozTop = yShoulder + Math.max(0.04, spec.nozzleHeightM);

  const pts: Vec2[] = [];
  if (headAspect <= 0) {
    pts.push([rDrainI, -t - drainH], [rDrainI, 0], [ri, 0]);
  } else {
    const N = 6;
    const bIn = headAspect * ri;
    pts.push([rDrainI, -bIn - drainH]);
    for (let i = 0; i <= N; i += 1) {
      const th = (i / N) * (Math.PI * 0.5);
      pts.push([rDrainI + (ri - rDrainI) * Math.sin(th), -bIn * Math.cos(th)]);
    }
  }
  pts.push([ri, yShellTop], [rNozI, yShoulder], [rNozI, yNozTop], [rNozO, yNozTop], [rNozO, yShoulder], [ro, yShellTop]);
  if (headAspect <= 0) {
    pts.push([ro, -t], [rDrainO, -t], [rDrainO, -t - drainH]);
  } else {
    const N = 6;
    const bIn = headAspect * ri;
    const bOut = bIn + t;
    for (let i = N; i >= 0; i -= 1) {
      const th = (i / N) * (Math.PI * 0.5);
      pts.push([rDrainO + (ro - rDrainO) * Math.sin(th), -bOut * Math.cos(th)]);
    }
    pts.push([rDrainO, -bIn - drainH]);
  }
  return pts;
}

export function buildPvSolidNodes(
  spec: PvComponentSpec,
  baseId = `pv_${Date.now().toString(36)}`,
  materialIdOverride?: string,
  transform = IDENTITY_TRANSFORM
): { rootNodeId: string; nodes: SolidNode[] } {
  const matId = materialIdOverride ?? spec.materialId ?? DEFAULT_MATERIAL_ID;
  if(spec.kind==="pipe_spool"&&spec.sectorAngleDeg!==undefined&&(!Number.isFinite(spec.sectorAngleDeg)||spec.sectorAngleDeg<2||spec.sectorAngleDeg>30))throw Error("Analysis sector must be 2–30 degrees.");
  const meta = specToMetadata(spec);
  const ri = Math.max(0.005, spec.innerDiameterM * 0.5);
  const t = Math.max(0.002, spec.wallThicknessM);
  const ro = ri + t;

  if(spec.kind==="vessel_skirt"){
   const err=vesselSkirtError(spec);if(err)throw Error(err);
   const node:PrimitiveNode={id:baseId,type:"primitive",name:spec.name,visible:true,transform,materialId:matId,metadata:meta,modifiers:[],op:{kind:"vessel_skirt_junction",geometry:vesselSkirtDimensions(spec),physicalSectorDeg:spec.sectorAngleDeg}};
   return {rootNodeId:baseId,nodes:[node]};
  }
  if(spec.kind==="pipe_shoe")return buildPipeShoeNodes(spec,baseId,matId,transform,meta);
  if (spec.kind === "closed_vessel") return buildClosedVesselNodes(spec, baseId, matId, transform, meta);
  if (spec.kind === "nozzle_on_shell") {
    if(spec.additionalAttachments?.length)return buildMultiShellNodes(spec,baseId,matId,transform,meta);
    if(spec.hostShape&&spec.hostShape!=="CYLINDER")return buildCurvedShellNodes(spec,baseId,matId,transform,meta);
    return buildNozzleOnShellNodes(spec, baseId, matId, transform, meta);
  }

  if (spec.kind === "pipe_spool" || spec.kind === "weld_flange" || spec.kind === "concentric_reducer" || spec.kind === "pressure_vessel") {
    let profile2d: Vec2[];
    if (spec.kind === "pipe_spool") {
      if(![spec.innerDiameterM,spec.wallThicknessM,spec.lengthM].every(v=>Number.isFinite(v)&&v>1e-6))throw Error("Pipe spool dimensions must be positive and at least 1 µm.");
      const h2=spec.lengthM*.5,r0=spec.innerDiameterM*.5,r1=r0+spec.wallThicknessM;
      profile2d = [[r0, -h2], [r1, -h2], [r1, h2], [r0, h2]];
    } else if (spec.kind === "weld_flange") {
      const classMult = spec.flangeClass === "600#" ? 1.95 : spec.flangeClass === "300#" ? 1.72 : 1.48;
      const rFlange = ro * classMult;
      const tFlange = Math.max(t * 2.2, spec.flangeClass === "600#" ? 0.036 : spec.flangeClass === "300#" ? 0.028 : 0.020);
      const rHub = ro * 1.24;
      const hHub = tFlange + Math.max(0.035, spec.lengthM * 0.25);
      const hTot = Math.max(hHub + 0.04, spec.lengthM * 0.35);
      profile2d = [[ri, 0], [rFlange, 0], [rFlange, tFlange], [rHub, tFlange], [ro, hHub], [ro, hTot], [ri, hTot]];
    } else if (spec.kind === "concentric_reducer") {
      const sm = lookupPipeDimensionsM(spec.smallNps, spec.smallSchedule);
      const r2i = Math.min(ri * 0.96, sm.idM * 0.5);
      const r2o = r2i + sm.wtM;
      const L = Math.max(0.08, spec.lengthM);
      const tan = Math.min(L * 0.22, 0.04);
      profile2d = [[ri, 0], [ro, 0], [ro, tan], [r2o, L - tan], [r2o, L], [r2i, L], [r2i, L - tan], [ri, tan]];
    } else {
      profile2d = buildVesselMeridian(spec);
    }

    const node: PrimitiveNode = {
      id: baseId, type: "primitive", name: spec.name, visible: true, transform, materialId: matId,
      op: { kind: "revolve", workplaneId: DEFAULT_WORKPLANE_XY_ID, profile2d, angleDeg: 360, segments: 48, ...(spec.kind==="pipe_spool"&&spec.sectorAngleDeg!==undefined?{physicalSectorDeg:spec.sectorAngleDeg}:{}) },
      modifiers: [], metadata: meta,
    };
    return { rootNodeId: baseId, nodes: [node] };
  }

  if (spec.kind === "pipe_elbow_90") {
    const rb = Math.max(ro * 1.35, (ro * 2) * 1.5);
    const s = rb + ro + 0.02;
    const h = ro * 2 + 0.04;
    const nOuter: SolidNode = {
      id: `${baseId}_t_out`, type: "primitive", name: "Elbow Outer Torus", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
      op: { kind: "torus", majorRadius: rb, minorRadius: ro, segments: 48 }, modifiers: [],
    };
    const nInner: SolidNode = {
      id: `${baseId}_t_in`, type: "primitive", name: "Elbow Inner Bore", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
      op: { kind: "torus", majorRadius: rb, minorRadius: ri, segments: 48 }, modifiers: [],
    };
    const nHollow: SolidNode = {
      id: `${baseId}_hollow`, type: "boolean", name: "Elbow Ring", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
      booleanOp: "subtract", operandIds: [nOuter.id, nInner.id], modifiers: [],
    };
    const nQuad: SolidNode = {
      id: `${baseId}_quad`, type: "primitive", name: "90° Quadrant", visible: true,
      transform: { ...IDENTITY_TRANSFORM, position: [s * 0.5, 0, s * 0.5] }, materialId: matId,
      op: { kind: "box", size: [s, h, s], centered: true }, modifiers: [],
    };
    const root: SolidNode = {
      id: baseId, type: "boolean", name: spec.name, visible: true, transform, materialId: matId,
      booleanOp: "intersect", operandIds: [nHollow.id, nQuad.id], modifiers: [], metadata: meta,
    };
    return { rootNodeId: baseId, nodes: [nOuter, nInner, nHollow, nQuad, root] };
  }

  // nozzle_tee
  const L = Math.max(ro * 3.2, spec.lengthM);
  const rNozO = Math.min(ro * 0.92, Math.max(0.02, spec.nozzleOdM * 0.5));
  const rNozI = Math.max(0.008, rNozO - Math.max(0.002, spec.nozzleWallM));
  const lNoz = ro + Math.max(0.05, spec.nozzleHeightM);
  const rotZ90 = eulerDegToQuat(0, 0, -90);
  const rRepad = Math.min(ro * 0.98, rNozO + Math.max(0.015, rNozO * 0.42));
  const lRepad = ro + Math.max(0.004, spec.repadThicknessM);

  const nHdrOut: SolidNode = {
    id: `${baseId}_h_out`, type: "primitive", name: "Header Outer", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
    op: { kind: "cylinder", radiusTop: ro, radiusBottom: ro, height: L, segments: 40 }, modifiers: [],
  };
  const nNozOut: SolidNode = {
    id: `${baseId}_n_out`, type: "primitive", name: "Nozzle Neck", visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [lNoz * 0.5, 0, 0], rotation: rotZ90 }, materialId: matId,
    op: { kind: "cylinder", radiusTop: rNozO, radiusBottom: rNozO, height: lNoz, segments: 32 }, modifiers: [],
  };
  const nRepad: SolidNode = {
    id: `${baseId}_repad`, type: "primitive", name: "Reinforcing Pad", visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [lRepad * 0.5, 0, 0], rotation: rotZ90 }, materialId: matId,
    op: { kind: "cylinder", radiusTop: rRepad, radiusBottom: rRepad, height: lRepad, segments: 36 }, modifiers: [],
  };
  const nOuterAsm: SolidNode = {
    id: `${baseId}_u_out`, type: "boolean", name: "Outer Assembly", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
    booleanOp: "union", operandIds: [nHdrOut.id, nRepad.id, nNozOut.id], modifiers: [],
  };
  const nHdrBore: SolidNode = {
    id: `${baseId}_h_bore`, type: "primitive", name: "Header Bore Cutter", visible: true, transform: IDENTITY_TRANSFORM, materialId: matId,
    op: { kind: "cylinder", radiusTop: ri, radiusBottom: ri, height: L + 0.04, segments: 40 }, modifiers: [],
  };
  const nNozBore: SolidNode = {
    id: `${baseId}_n_bore`, type: "primitive", name: "Nozzle Bore Cutter", visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [(lNoz + 0.02) * 0.5, 0, 0], rotation: rotZ90 }, materialId: matId,
    op: { kind: "cylinder", radiusTop: rNozI, radiusBottom: rNozI, height: lNoz + 0.04, segments: 32 }, modifiers: [],
  };
  const root: SolidNode = {
    id: baseId, type: "boolean", name: spec.name, visible: true, transform, materialId: matId,
    booleanOp: "subtract", operandIds: [nOuterAsm.id, nHdrBore.id, nNozBore.id], modifiers: [], metadata: meta,
  };
  return { rootNodeId: baseId, nodes: [nHdrOut, nNozOut, nRepad, nOuterAsm, nHdrBore, nNozBore, root] };
}

export function buildPvScenarioPreset(id: PvScenarioId): PvScenarioBundle {
  if (id === "pv_wrc537_ex1") {
    return buildWrcEx1ScenarioBundle(makeDefaultPvSpec("nozzle_on_shell"), (spec, nodeId, matId) => buildPvSolidNodes(spec, nodeId, matId));
  }
  const matFor = (matId: string) => ({ ...(MATERIAL_PRESETS.find((m) => m.id === matId) ?? MATERIAL_PRESETS[0]), id: DEFAULT_MATERIAL_ID });

  if (id === "pv_vessel_hydrotest") {
    const doc = createDefaultDocument("Vertical Pressure Vessel + 2:1 Head", "demo_pv_vessel");
    doc.displayUnit = "mm";
    doc.materials[DEFAULT_MATERIAL_ID] = matFor("mat_sa516_70");
    const spec = makeDefaultPvSpec("pressure_vessel");
    const built = buildPvSolidNodes(spec, "vessel_1", DEFAULT_MATERIAL_ID);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = built.nodes.map((n) => n.id);
    doc.activeCamera = { position: [0.95, 0.72, 0.95], target: [0, 0.22, 0], projection: "perspective" };
    const study: FeaStudySpec = {
      id: "study_pv_vessel", name: "Vessel Design Pressure (2.5 MPa)", analysisType: "linear_static",
      targetNodeIds: [built.rootNodeId],
      meshSettings: { preset: "standard", elementOrder: 2, curvatureRefinement: true, formulation: "shell_5dof", shellThicknessM: 0.016 },
      constraints: [{ id: "c_drain_anchor", kind: "fixed", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 22 }] }],
      loads: [{
        id: "l_shell_p",
        kind: "pressure",
        targets: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((entityId) => ({ nodeId: built.rootNodeId, kind: "face" as const, entityId })),
        pressurePa: 2.5e6,
      }],
      modalSettings: { numModes: 6, shiftOmegaSq: 0 },
      thermalSettings: { referenceTempC: 20, boundaries: [] },
    };
    return { id, title: PV_SCENARIO_META[0].title, subtitle: PV_SCENARIO_META[0].subtitle, document: doc, study };
  }

  if (id === "pv_pipe_thermal_expansion") {
    const doc = createDefaultDocument("High-Temp Steam Pipe Spool", "demo_pv_pipe");
    doc.displayUnit = "mm";
    doc.materials[DEFAULT_MATERIAL_ID] = matFor("mat_sa106_b");
    const sch80 = lookupPipeDimensionsM('6"', "Sch 80");
    const spec: PvComponentSpec = {
      ...makeDefaultPvSpec("pipe_spool"),
      name: 'Pipe Spool NPS 6" Sch 80',
      schedule: "Sch 80",
      innerDiameterM: sch80.idM,
      wallThicknessM: sch80.wtM,
      designPressurePa: 4.0e6,
    };
    const built = buildPvSolidNodes(spec, "spool_1", DEFAULT_MATERIAL_ID);
    for (const n of built.nodes) doc.nodes[n.id] = n;
    doc.rootNodeIds = built.nodes.map((n) => n.id);
    doc.activeCamera = { position: [0.55, 0.35, 0.55], target: [0, 0, 0], projection: "perspective" };
    const endThrustN = Math.round(4.0e6 * Math.PI * Math.pow(spec.innerDiameterM * 0.5, 2));
    const study: FeaStudySpec = {
      id: "study_pv_pipe", name: "Steam Line Thermal-Stress (260°C)", analysisType: "coupled_thermal_static",
      targetNodeIds: [built.rootNodeId], meshSettings: { preset: "standard", elementOrder: 2, curvatureRefinement: true },
      constraints: [
        { id: "c_anchor", kind: "fixed", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 1 }] },
      ],
      loads: [
        { id: "l_steam_p", kind: "pressure", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 4 }], pressurePa: 4.0e6 },
        { id: "l_end_cap", kind: "force", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 3 }], vectorN: [0, endThrustN, 0] },
      ],
      modalSettings: { numModes: 6, shiftOmegaSq: 0 },
      thermalSettings: {
        referenceTempC: 20,
        boundaries: [
          { id: "tb_steam", kind: "fixed_temp", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 4 }], temperatureC: 260 },
          { id: "tb_amb", kind: "convection", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 2 }], hWm2K: 18, ambientTempC: 25 },
        ],
      },
    };
    return { id, title: PV_SCENARIO_META[1].title, subtitle: PV_SCENARIO_META[1].subtitle, document: doc, study };
  }

  const doc = createDefaultDocument("Reinforced Shell-Nozzle Tee", "demo_pv_tee");
  doc.displayUnit = "mm";
  doc.materials[DEFAULT_MATERIAL_ID] = matFor("mat_sa312_316l");
  const spec = makeDefaultPvSpec("nozzle_tee");
  const built = buildPvSolidNodes(spec, "tee_1", DEFAULT_MATERIAL_ID);
  for (const n of built.nodes) doc.nodes[n.id] = n;
  doc.rootNodeIds = built.nodes.map((n) => n.id);
  doc.activeCamera = { position: [0.58, 0.36, 0.58], target: [0.05, 0, 0], projection: "perspective" };
  const study: FeaStudySpec = {
    id: "study_pv_tee", name: "Nozzle Branch Pressure & Thrust", analysisType: "linear_static",
    targetNodeIds: [built.rootNodeId], meshSettings: { preset: "standard", elementOrder: 2, curvatureRefinement: true },
    constraints: [{ id: "c_hdr_bot", kind: "fixed", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 2 }] }],
    loads: [{ id: "l_noz_thrust", kind: "force", targets: [{ nodeId: built.rootNodeId, kind: "face", entityId: 4 }], vectorN: [0, 3500, 0] }],
    modalSettings: { numModes: 6, shiftOmegaSq: 0 },
    thermalSettings: { referenceTempC: 20, boundaries: [] },
  };
  return { id, title: PV_SCENARIO_META[2].title, subtitle: PV_SCENARIO_META[2].subtitle, document: doc, study };
}
