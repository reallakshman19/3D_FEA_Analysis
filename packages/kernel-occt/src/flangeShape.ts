import { flangeBoltAngles, flangeProfile, type FlangeGeometrySpec } from "@g3d/core-contracts";
import { draw, makeCylinder, Plane, type Shape3D } from "replicad";
import { measureSolidProperties } from "./tessellation";

const MM = 1e3;

/** Volume of the half section turned round the axis, with the arcs taken as in the solid. */
function turnedVolume(spec: FlangeGeometrySpec): number {
  const points: [number, number][] = [];
  const profile = flangeProfile(spec);
  profile.forEach((p, i) => {
    if (p.via) {
      const from = profile[i - 1];
      const [a, b, c] = [[from.r, from.z], p.via, [p.r, p.z]];
      const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      const sq = [a, b, c].map(([r, z]) => r * r + z * z);
      const x = (sq[0] * (b[1] - c[1]) + sq[1] * (c[1] - a[1]) + sq[2] * (a[1] - b[1])) / d;
      const y = (sq[0] * (c[0] - b[0]) + sq[1] * (a[0] - c[0]) + sq[2] * (b[0] - a[0])) / d;
      const radius = Math.hypot(a[0] - x, a[1] - y);
      const start = Math.atan2(a[1] - y, a[0] - x);
      let turn = Math.atan2(c[1] - y, c[0] - x) - start;
      if (turn > Math.PI) turn -= 2 * Math.PI;
      if (turn < -Math.PI) turn += 2 * Math.PI;
      for (let k = 1; k < 32; k++) points.push([x + radius * Math.cos(start + (turn * k) / 32), y + radius * Math.sin(start + (turn * k) / 32)]);
    }
    points.push([p.r, p.z]);
  });
  let volume = 0;
  points.forEach(([r0, z0], i) => {
    const [r1, z1] = points[(i + 1) % points.length];
    volume += (Math.PI / 3) * (r0 * r0 + r0 * r1 + r1 * r1) * (z1 - z0);
  });
  return Math.abs(volume);
}

/** One flange as a solid with its bolt holes, in millimetres, which is the unit STEP files are written in. */
export function buildFlangeSolid(spec: FlangeGeometrySpec): Shape3D {
  const plane = new Plane([0, 0, 0], [1, 0, 0], [0, -1, 0]);
  let solid: Shape3D;
  try {
    const [first, ...rest] = flangeProfile(spec);
    let pen = draw([first.r * MM, first.z * MM]);
    for (const p of rest) {
      const to: [number, number] = [p.r * MM, p.z * MM];
      pen = p.via ? pen.threePointsArcTo(to, [p.via[0] * MM, p.via[1] * MM]) : pen.lineTo(to);
    }
    solid = pen.close().sketchOnPlane(plane).revolve([0, 0, 1]) as Shape3D;
  } finally {
    plane.delete();
  }
  const depth = (spec.raisedFaceHeightM + spec.ringThicknessTM) * MM;
  const [hole, circle] = [0.5 * spec.boltHoleDiaM * MM, 0.5 * spec.boltCircleCM * MM];
  try {
    for (const angle of flangeBoltAngles(spec.boltCount)) {
      const drill = makeCylinder(hole, depth + 2, [circle * Math.cos(angle), circle * Math.sin(angle), -1], [0, 0, 1]);
      try {
        const next = solid.cut(drill) as Shape3D;
        solid.delete();
        solid = next;
      } finally {
        drill.delete();
      }
    }
    // Compared with the drawing, so that a failed cut cannot pass as a finished flange.
    const holes = spec.boltCount * Math.PI * (0.5 * spec.boltHoleDiaM) ** 2 * spec.ringThicknessTM;
    const wanted = (turnedVolume(spec) - holes) * MM ** 3;
    const { volumeM3: made } = measureSolidProperties(solid);
    if (!(Math.abs(made / wanted - 1) < 0.02)) {
      throw new Error(`The flange solid has ${(made / wanted * 100).toFixed(1)} % of the volume of its drawing.`);
    }
    return solid;
  } catch (err) {
    solid.delete();
    throw err;
  }
}
