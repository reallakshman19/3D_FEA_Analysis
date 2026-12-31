import {
  IDENTITY_TRANSFORM,
  type MetadataMap,
  type PrimitiveNode,
  type SolidNode,
  type Transform3D,
} from "@g3d/core-contracts";

export type HeadKind = "open" | "2to1" | "hemispherical" | "flat";

export interface VesselHead {
  kind: HeadKind;
  wallM: number;
}

export interface ClosedVessel {
  insideDiameterM: number;
  shellWallM: number;
  shellLengthM: number;
  top: VesselHead;
  bottom: VesselHead;
}

export type ClosedVesselSpecLike = {
  kind?: string;
  name?: string;
  materialId?: string;
  vessel?: ClosedVessel;
  innerDiameterM: number;
  wallThicknessM: number;
  lengthM: number;
};

const round12 = (x: number) => Math.round(x * 1e12) / 1e12;
export const HEAD_KINDS: readonly HeadKind[] = ["open", "2to1", "hemispherical", "flat"];

export function defaultClosedVessel(): ClosedVessel {
  return {
    insideDiameterM: 0.5,
    shellWallM: 0.016,
    shellLengthM: 0.3,
    top: { kind: "2to1", wallM: 0.016 },
    bottom: { kind: "open", wallM: 0.016 },
  };
}

export function headInsideDepthM(kind: HeadKind, insideRadiusM: number): number {
  if (kind === "2to1") return insideRadiusM * 0.5;
  if (kind === "hemispherical") return insideRadiusM;
  return 0;
}

export function vesselFromSpec(spec: ClosedVesselSpecLike): ClosedVessel {
  if (spec.vessel) return spec.vessel;
  const wallM = spec.wallThicknessM;
  return {
    insideDiameterM: spec.innerDiameterM,
    shellWallM: wallM,
    shellLengthM: spec.lengthM,
    top: { kind: "2to1", wallM },
    bottom: { kind: "open", wallM },
  };
}

function parseHead(raw: unknown, label: string): VesselHead {
  if (!raw || typeof raw !== "object") throw Error(`Invalid ${label}`);
  const h = raw as VesselHead;
  if (!HEAD_KINDS.includes(h.kind)) throw Error(`Unknown ${label} kind`);
  if (!Number.isFinite(h.wallM) || (h.kind === "open" ? h.wallM < 0 : h.wallM <= 0)) {
    throw Error(`Invalid ${label} wall`);
  }
  return { kind: h.kind, wallM: h.wallM };
}

export function parseClosedVessel(value: unknown): ClosedVessel {
  if (typeof value !== "string") throw Error("Vessel dimensions absent");
  const raw = JSON.parse(value) as ClosedVessel;
  if (!raw || typeof raw !== "object") throw Error("Invalid vessel dimensions");
  for (const k of ["insideDiameterM", "shellWallM", "shellLengthM"] as const) {
    if (!Number.isFinite(raw[k]) || raw[k] <= 0) throw Error(`Invalid vessel ${k}`);
  }
  return {
    insideDiameterM: raw.insideDiameterM,
    shellWallM: raw.shellWallM,
    shellLengthM: raw.shellLengthM,
    top: parseHead(raw.top, "top head"),
    bottom: parseHead(raw.bottom, "bottom head"),
  };
}

export function closedVesselError(input: ClosedVessel | ClosedVesselSpecLike): string | null {
  if ("kind" in input && input.kind !== undefined && input.kind !== "closed_vessel") return null;
  const v = "shellWallM" in input ? input : vesselFromSpec(input);
  if (![v.insideDiameterM, v.shellWallM, v.shellLengthM].every((x) => Number.isFinite(x) && x > 0)) {
    return "All vessel sizes must be finite positive numbers.";
  }
  for (const [label, h] of [["Top head", v.top], ["Bottom head", v.bottom]] as const) {
    if (!HEAD_KINDS.includes(h.kind)) return `${label} kind is unknown.`;
    if (!Number.isFinite(h.wallM) || (h.kind === "open" ? h.wallM < 0 : h.wallM <= 0)) {
      return `${label} thickness must be a positive number.`;
    }
  }
  if (v.insideDiameterM < 0.04 - 1e-12 || v.insideDiameterM > 10 + 1e-12) {
    return "Inside diameter must be between 40 mm and 10 m.";
  }
  const a = v.insideDiameterM * 0.5;
  const maxWall = a * 0.5;
  if (v.shellWallM < 0.002 - 1e-12 || v.shellWallM > maxWall + 1e-12) {
    return "Shell wall must be at least 2 mm and at most half the inside radius.";
  }
  for (const [label, h] of [["Top head", v.top], ["Bottom head", v.bottom]] as const) {
    if (h.kind === "open") continue;
    if (h.wallM < 0.002 - 1e-12 || h.wallM > maxWall + 1e-12) {
      return `${label} wall must be at least 2 mm and at most half the inside radius.`;
    }
  }
  if (v.shellLengthM < 2 * v.shellWallM - 1e-12 || v.shellLengthM > 100 + 1e-12) {
    return "Shell length must be at least twice the shell wall and at most 100 m.";
  }
  const ro = a + v.shellWallM;
  if (v.top.kind === "open" && v.bottom.kind === "open" && v.shellLengthM < 2.2 * ro - 1e-12) {
    return "With both ends open, the shell must be at least 2.2 outside radii long.";
  }
  return null;
}

export function closedVesselStepNote(v: ClosedVessel): string | null {
  const step =
    (v.top.kind !== "open" && Math.abs(v.top.wallM - v.shellWallM) > 1e-9) ||
    (v.bottom.kind !== "open" && Math.abs(v.bottom.wallM - v.shellWallM) > 1e-9);
  return step ? "The step between shell and head is drawn sharp. A real vessel has a taper." : null;
}

/** Builds cylinder + axisymmetric_cap CSG nodes for a closed pressure vessel (axis y, lower shell end y=0). */
export function buildClosedVesselNodes(
  spec: ClosedVesselSpecLike & { name: string },
  baseId: string,
  materialId: string,
  transform: Transform3D,
  meta: MetadataMap,
): { rootNodeId: string; nodes: SolidNode[] } {
  const v = vesselFromSpec(spec);
  const err = closedVesselError(v);
  if (err) throw Error(err);

  const a = v.insideDiameterM * 0.5;
  const ro = a + v.shellWallM;
  const L = v.shellLengthM;
  const y0Out = v.bottom.kind === "flat" ? -v.bottom.wallM : 0;
  const y1Out = v.top.kind === "flat" ? L + v.top.wallM : L;
  const y0In = v.bottom.kind === "open" ? -0.05 : 0;
  const y1In = v.top.kind === "open" ? L + 0.05 : L;

  const nodes: SolidNode[] = [];
  const shellOutId = `${baseId}_shell_out`;
  const shellOut: PrimitiveNode = {
    id: shellOutId,
    name: "Shell, outside",
    type: "primitive",
    visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [0, round12(0.5 * (y0Out + y1Out)), 0] },
    materialId,
    op: { kind: "cylinder", radiusTop: ro, radiusBottom: ro, height: round12(y1Out - y0Out), segments: 48 },
    modifiers: [],
  };
  nodes.push(shellOut);

  const shellInId = `${baseId}_shell_in`;
  const shellIn: PrimitiveNode = {
    id: shellInId,
    name: "Shell, inside",
    type: "primitive",
    visible: true,
    transform: { ...IDENTITY_TRANSFORM, position: [0, round12(0.5 * (y0In + y1In)), 0] },
    materialId,
    op: { kind: "cylinder", radiusTop: a, radiusBottom: a, height: round12(y1In - y0In), segments: 48 },
    modifiers: [],
  };
  nodes.push(shellIn);

  const outCaps: string[] = [];
  const inCaps: string[] = [];

  const addCap = (which: "top" | "bottom", head: VesselHead) => {
    if (head.kind !== "2to1" && head.kind !== "hemispherical") return;
    const dIn = headInsideDepthM(head.kind, a);
    const prefix = which === "top" ? "head" : "bot_head";
    const pose: Transform3D =
      which === "top"
        ? { ...IDENTITY_TRANSFORM, position: [0, L, 0] }
        : { ...IDENTITY_TRANSFORM, position: [0, 0, 0], rotation: [1, 0, 0, 0] };
    const outId = `${baseId}_${prefix}_out`;
    nodes.push({
      id: outId,
      name: which === "top" ? "Head, outside" : "Bottom head, outside",
      type: "primitive",
      visible: true,
      transform: pose,
      materialId,
      op: { kind: "axisymmetric_cap", equatorialRadiusM: a + head.wallM, depthM: dIn + head.wallM },
      modifiers: [],
    });
    outCaps.push(outId);

    const inId = `${baseId}_${prefix}_in`;
    nodes.push({
      id: inId,
      name: which === "top" ? "Head, inside" : "Bottom head, inside",
      type: "primitive",
      visible: true,
      transform: pose,
      materialId,
      op: { kind: "axisymmetric_cap", equatorialRadiusM: a, depthM: dIn },
      modifiers: [],
    });
    inCaps.push(inId);
  };

  addCap("top", v.top);
  addCap("bottom", v.bottom);

  let outerId = shellOutId;
  if (outCaps.length > 0) {
    outerId = `${baseId}_outer`;
    nodes.push({
      id: outerId,
      name: "Vessel, outside",
      type: "boolean",
      visible: true,
      transform: IDENTITY_TRANSFORM,
      materialId,
      booleanOp: "union",
      operandIds: [shellOutId, ...outCaps],
      modifiers: [],
    });
  }

  nodes.push({
    id: baseId,
    name: spec.name,
    type: "boolean",
    visible: true,
    transform,
    materialId,
    booleanOp: "subtract",
    operandIds: [outerId, shellInId, ...inCaps],
    modifiers: [],
    metadata: meta,
  });

  return { rootNodeId: baseId, nodes };
}
