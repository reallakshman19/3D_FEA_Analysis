import { flangeBoltAngles, flangeProfile, grooveProfile, ringProfile, type FlangeProfilePoint, type FlangeGeometrySpec, type GasketSpec416, type MeshBufferPayload } from "@g3d/core-contracts";

export interface JointPart {
  id: string;
  mesh: MeshBufferPayload;
  colorHex: string;
}

type P3 = [number, number, number];

const TURN = 2 * Math.PI;

/** Collects flat or turned faces and their outlines for display only. */
class Surface {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];
  private readonly edges: number[] = [];

  /** `mirror` turns the part over about the plane z = `mirror`. */
  constructor(private readonly mirror: number | null = null) {}

  private vertex([x, y, z]: P3, [nx, ny, nz]: P3): number {
    const m = this.mirror;
    this.positions.push(x, y, m === null ? z : 2 * m - z);
    this.normals.push(nx, ny, m === null ? nz : -nz);
    return this.positions.length / 3 - 1;
  }

  /** Quads between two rows of points with a normal at each. */
  strip(a: P3[], b: P3[], na: P3[], nb: P3[]): void {
    const ia = a.map((p, i) => this.vertex(p, na[i]));
    const ib = b.map((p, i) => this.vertex(p, nb[i]));
    for (let i = 0; i + 1 < a.length; i++) this.indices.push(ia[i], ia[i + 1], ib[i], ia[i + 1], ib[i + 1], ib[i]);
  }

  line(points: P3[]): void {
    for (let i = 0; i + 1 < points.length; i++) {
      for (const [x, y, z] of [points[i], points[i + 1]]) this.edges.push(x, y, this.mirror === null ? z : 2 * this.mirror - z);
    }
  }

  build(): MeshBufferPayload {
    return {
      positions: new Float32Array(this.positions), normals: new Float32Array(this.normals),
      indices: new Uint32Array(this.indices), edgePositions: new Float32Array(this.edges),
    };
  }
}

const circle = (r: number, z: number, n: number, x = 0, y = 0, phase = 0): P3[] =>
  Array.from({ length: n + 1 }, (_, i) => [x + r * Math.cos(phase + (TURN * i) / n), y + r * Math.sin(phase + (TURN * i) / n), z]);

/** Turns the line from `a` to `b` (radius, height) round the axis at (x, y). */
function turned(s: Surface, a: [number, number], b: [number, number], n: number, x = 0, y = 0): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1e-9) return;
  const [nr, nz] = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
  const normals = Array.from({ length: n + 1 }, (_, i): P3 => [nr * Math.cos((TURN * i) / n), nr * Math.sin((TURN * i) / n), nz]);
  s.strip(circle(a[0], a[1], n, x, y), circle(b[0], b[1], n, x, y), normals, normals);
}

/** The ring from `r0` to `r1` in the plane z, with its bolt holes. */
function drilledFace(s: Surface, r0: number, r1: number, z: number, up: 1 | -1, g: FlangeGeometrySpec): void {
  const [hole, c] = [0.5 * g.boltHoleDiaM, 0.5 * g.boltCircleCM];
  const half = Math.PI / g.boltCount;
  const steps = 10;
  for (const angle of flangeBoltAngles(g.boltCount)) {
    // Once round the sector of this bolt: outside, side, inside, side.
    const rim: P3[] = [];
    const at = (r: number, a: number) => rim.push([r * Math.cos(angle + a), r * Math.sin(angle + a), z]);
    for (let i = 0; i < steps; i++) at(r1, half * ((2 * i) / steps - 1));
    for (let i = 0; i < steps; i++) at(r1 + ((r0 - r1) * i) / steps, half);
    for (let i = 0; i < steps; i++) at(r0, half * (1 - (2 * i) / steps));
    for (let i = 0; i <= steps; i++) at(r0 + ((r1 - r0) * i) / steps, -half);
    const [x, y] = [c * Math.cos(angle), c * Math.sin(angle)];
    const edge = rim.map(([px, py]): P3 => {
      const d = Math.hypot(px - x, py - y);
      return [x + (hole * (px - x)) / d, y + (hole * (py - y)) / d, z];
    });
    const normals = rim.map((): P3 => [0, 0, up]);
    s.strip(edge, rim, normals, normals);
    s.line(circle(hole, z, 24, x, y));
  }
}

/** Half section of the blind cover in the place of the flange, from the axis outwards. */
function coverProfile(g: FlangeGeometrySpec, thickness: number): FlangeProfilePoint[] {
  const [face, rf, ra] = [Math.max(g.raisedFaceHeightM, 0), 0.5 * g.raisedFaceOdM, 0.5 * g.outsideDiameterAM];
  return [
    { r: 0, z: 0 }, ...grooveProfile(g), ...(face > 0 ? [{ r: rf, z: 0 }, { r: rf, z: face }] : []),
    { r: ra, z: face }, { r: ra, z: face + thickness }, { r: 0, z: face + thickness },
  ];
}

/** A flange, or a cover with this section, and its bolt holes. */
function drilledMesh(g: FlangeGeometrySpec, profile: FlangeProfilePoint[], thickness: number, mirror: number | null): MeshBufferPayload {
  const s = new Surface(mirror);
  const n = Math.min(192, Math.max(96, 4 * g.boltCount));
  const c = 0.5 * g.boltCircleCM;
  const reach = 0.5 * g.boltHoleDiaM * 1.02;
  profile.forEach((from, i) => {
    const to = profile[(i + 1) % profile.length];
    if (to.via) {
      // A small fillet; three flat turns are enough to see it.
      const [m0, m1] = to.via;
      turned(s, [from.r, from.z], [m0, m1], n);
      turned(s, [m0, m1], [to.r, to.z], n);
      return;
    }
    const [lo, hi] = [Math.min(from.r, to.r), Math.max(from.r, to.r)];
    if (Math.abs(from.z - to.z) < 1e-9 && lo < c && hi > c) {
      const inner = Math.min(lo, c - reach);
      drilledFace(s, inner, hi, from.z, to.r > from.r ? -1 : 1, g);
    } else turned(s, [from.r, from.z], [to.r, to.z], n);
    s.line(circle(from.r, from.z, n));
  });
  const face = Math.max(g.raisedFaceHeightM, 0);
  for (const angle of flangeBoltAngles(g.boltCount)) {
    turned(s, [0.5 * g.boltHoleDiaM, face + thickness], [0.5 * g.boltHoleDiaM, face], 24, c * Math.cos(angle), c * Math.sin(angle));
  }
  return s.build();
}

function boltsMesh(g: FlangeGeometrySpec, middle: number): MeshBufferPayload {
  const s = new Surface();
  const [d, c] = [g.boltNominalDiaM, 0.5 * g.boltCircleCM];
  const back = Math.max(g.raisedFaceHeightM, 0) + g.ringThicknessTM;
  const low = 2 * middle - (g.blindCover ? Math.max(g.raisedFaceHeightM, 0) + g.blindCover.thicknessM : back);
  const high = back;
  // Heavy hex nuts, one bolt diameter high and 1.5 d + 1/8 in. across the flats.
  const corner = (1.5 * d + 0.003175) / Math.sqrt(3);
  for (const angle of flangeBoltAngles(g.boltCount)) {
    const [x, y] = [c * Math.cos(angle), c * Math.sin(angle)];
    const [bottom, top] = [low - 1.3 * d, high + 1.3 * d];
    turned(s, [0, bottom], [d / 2, bottom], 20, x, y);
    turned(s, [d / 2, bottom], [d / 2, top], 20, x, y);
    turned(s, [d / 2, top], [0, top], 20, x, y);
    s.line(circle(d / 2, top, 20, x, y));
    s.line(circle(d / 2, bottom, 20, x, y));
    for (const [z0, z1] of [[low - d, low], [high, high + d]]) {
      const [under, over] = [circle(corner, z0, 6, x, y, angle), circle(corner, z1, 6, x, y, angle)];
      for (let i = 0; i < 6; i++) {
        const a = angle + (TURN * (i + 0.5)) / 6;
        const normal: P3 = [Math.cos(a), Math.sin(a), 0];
        s.strip(under.slice(i, i + 2), over.slice(i, i + 2), [normal, normal], [normal, normal]);
        s.line([under[i], over[i]]);
      }
      for (const [rim, up] of [[under, -1], [over, 1]] as const) {
        const normals = rim.map((): P3 => [0, 0, up]);
        s.strip(rim.map((): P3 => [x, y, rim[0][2]]), rim, normals, normals);
        s.line(rim);
      }
    }
  }
  return s.build();
}

function gasketMesh(g: FlangeGeometrySpec, gasket: GasketSpec416, thickness: number): MeshBufferPayload {
  const s = new Surface();
  const ring = ringProfile(g);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    turned(s, [a.r, a.z], [b.r, b.z], 128);
    s.line(circle(a.r, a.z, 128));
  });
  if (ring.length > 0) return s.build();
  const [ri, ro] = [0.5 * gasket.gasketIdM, 0.5 * gasket.gasketOdM];
  const corners: [number, number][] = [[ri, -thickness], [ro, -thickness], [ro, 0], [ri, 0]];
  corners.forEach((a, i) => {
    turned(s, a, corners[(i + 1) % 4], 128);
    s.line(circle(a[0], a[1], 128));
  });
  return s.build();
}

/** The whole joint for the 3D view: the flange with its face at z = 0, gasket, equal mating flange or blind cover, studs and nuts. */
export function buildJointParts(g: FlangeGeometrySpec, gasket: GasketSpec416, gasketThicknessM: number): JointPart[] {
  const middle = -0.5 * (g.facing === "ringTypeJoint" && g.rtjGroove ? g.rtjGroove.flangeGapM : gasketThicknessM);
  const flange = flangeProfile(g);
  const cover = g.blindCover;
  return [
    { id: "__joint_flange", mesh: drilledMesh(g, flange, g.ringThicknessTM, null), colorHex: "#8fa3b8" },
    { id: "__joint_mating", mesh: cover ? drilledMesh(g, coverProfile(g, cover.thicknessM), cover.thicknessM, middle) : drilledMesh(g, flange, g.ringThicknessTM, middle), colorHex: "#6f7f92" },
    { id: "__joint_gasket", mesh: gasketMesh(g, gasket, gasketThicknessM), colorHex: "#d97706" },
    { id: "__joint_bolts", mesh: boltsMesh(g, middle), colorHex: "#b8a15a" },
  ];
}
