import type { FeaStudySpec, Generic3dDocument, ShellNozzleAttachmentKind, PvAttachment, ShoeDimensions } from "@g3d/core-contracts";
import type { ClosedVessel } from "./closedVessel";
import type { PipeScheduleName } from "./pvPipingLibrary";

export type { ClosedVessel, HeadKind, VesselHead } from "./closedVessel";

export type PvComponentKind =
  | "vessel_skirt"
  | "pipe_shoe"
  | "pipe_spool"
  | "weld_flange"
  | "concentric_reducer"
  | "pressure_vessel"
  | "closed_vessel"
  | "pipe_elbow_90"
  | "nozzle_tee"
  | "nozzle_on_shell";

export interface PvComponentSpec {
  kind: PvComponentKind;
  name: string;
  materialId: string;
  nps: string;
  schedule: PipeScheduleName;
  smallNps: string;
  smallSchedule: PipeScheduleName;
  innerDiameterM: number;
  sectorAngleDeg?:number;
  headWallM?:number;
  skirtInsideRadiusM?:number;
  skirtWallM?:number;
  skirtHeightM?:number;
  junctionDepthM?:number;
  wallThicknessM: number;
  lengthM: number;
  headType: "ellipsoidal_2_1" | "hemispherical" | "flat";
  nozzleOdM: number;
  nozzleWallM: number;
  /** Explicit thin-wall open branch benchmark geometry; never a design approval. */
  thinWallBranch?:boolean;
  nozzleHeightM: number;
  shoe?:ShoeDimensions;
  vessel?: ClosedVessel;
  additionalAttachments?:PvAttachment[];
  attachmentKind?: ShellNozzleAttachmentKind;
  hostShape?:"CYLINDER"|"SPHERE"|"HEMISPHERE"|"ELLIPSOIDAL_HEAD";
  headInsideDepthM?:number;
  headEquivalentRadiusM?:number;
  polarAngleDeg?:number;
  sphereSupportCutDepthM?:number;
  trunnionConstruction?:"HOLLOW"|"SOLID";
  attachmentStationM?: number;
  attachmentAngleDeg?: number;
  lugWidthAroundM?: number;
  lugLengthAlongM?: number;
  padOdM?: number;
  padUnrolledWidthM?:number;
  padSections?:number;
  flangeClass: "150#" | "300#" | "600#";
  repadThicknessM: number;
  designPressurePa: number;
  corrosionAllowanceM: number;
  /** Pipe wall under-tolerance in percent. Absent = not entered, which is not the same as zero. */
  millTolerancePct?: number;
  sourceBasis?:string;
  jointEfficiency: number;
}

export type PvScenarioId =
  | "pv_wrc537_ex1"
  | "pv_vessel_hydrotest"
  | "pv_pipe_thermal_expansion"
  | "pv_nozzle_branch_pressure";

export interface PvScenarioBundle {
  id: PvScenarioId;
  title: string;
  subtitle: string;
  document: Generic3dDocument;
  study: FeaStudySpec;
}
