import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { grooveProfile } from "@g3d/core-contracts";
import type { CatalogPresetEntry, FlangeGeometrySpec, FlangeType } from "@g3d/core-contracts";
import { FlangeKernelDirectApi } from "@g3d/flange-analysis";
import { importSTEP, measureVolume, setOC, type Shape3D } from "replicad";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync } from "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs.js";
import { buildFlangeSolid } from "../../../packages/kernel-occt/src/flangeShape";

let presets: CatalogPresetEntry[];
let api: FlangeKernelDirectApi;

function spec(npsInch: string, pressureClass: number, flangeType: FlangeType): FlangeGeometrySpec {
  const { standard } = presets.find((p) => p.npsInch === npsInch && p.pressureClass === pressureClass && p.flangeType === flangeType)!;
  return api.resolveCatalogFlange({ standard, flangeType, npsInch, pressureClass, pipeSchedule: "sch40Std", overrides: null });
}

beforeAll(async () => {
  initSync({ module: readFileSync(resolve(__dirname, "../../../packages/flange-analysis/src/wasm-pkg/flange_kernel_rs_bg.wasm")) });
  api = new FlangeKernelDirectApi("test");
  presets = api.listCatalogFlanges();
  const { default: init } = await import("replicad-opencascadejs/src/replicad_single.js");
  const wasmBinary = readFileSync(createRequire(import.meta.url).resolve("replicad-opencascadejs/src/replicad_single.wasm"));
  setOC(await (init as unknown as (options: object) => Promise<never>)({ wasmBinary }));
}, 60_000);

describe("flange as a STEP file", () => {
  it.each([["8", 300, "weldNeck"], ["2", 600, "socketWeld"], ["20", 150, "slipOn"], ["24", 600, "weldNeck"]] as const)(
    "brings NPS %s Class %s %s back with its size in millimetres", async (nps, cls, type) => {
      const g = spec(nps, cls, type);
      const solid = buildFlangeSolid(g);
      const step = solid.blobSTEP();
      expect(await step.text()).toMatch(/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/);
      const back = (await importSTEP(step)) as Shape3D;
      const [[x0, y0, z0], [x1, y1, z1]] = back.boundingBox.bounds;
      for (const size of [x1 - x0, y1 - y0]) expect(size).toBeCloseTo(g.outsideDiameterAM * 1e3, 1);
      expect(z1 - z0).toBeCloseTo((g.raisedFaceHeightM + g.ringThicknessTM + g.hubLengthHM) * 1e3, 1);
      const holes = back.faces.filter((f) => f.geomType === "CYLINDRE" && Math.abs(f.boundingBox.width - g.boltHoleDiaM * 1e3) < 0.1);
      expect(holes).toHaveLength(g.boltCount);
      solid.delete();
    }, 60_000);

  it("has the ring groove of a ring joint", () => {
    const g = api.resolveCatalogFlange({
      standard: "api6aType6b", flangeType: "weldNeck", npsInch: "7-1/16", pressureClass: 5000, pipeSchedule: "sch160", overrides: null,
    });
    const [grooved, plain] = [g, { ...g, facing: "raisedFace" as const, rtjGroove: null }].map(buildFlangeSolid);
    const [a, , , b] = grooveProfile(g);
    const [, c, d] = grooveProfile(g);
    const { pitchDiameterPM: pitch, grooveDepthEM: depth } = g.rtjGroove!;
    const cut = Math.PI * pitch * 0.5 * (b.r - a.r + d.r - c.r) * depth;
    expect(cut).toBeGreaterThan(5e-5);
    expect((measureVolume(plain) - measureVolume(grooved)) * 1e-9 / cut).toBeCloseTo(1, 3);
    grooved.delete();
    plain.delete();
  }, 60_000);
});
