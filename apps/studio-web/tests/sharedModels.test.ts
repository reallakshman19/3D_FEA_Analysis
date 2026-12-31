import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Generic3dDocument, ShoeDimensions } from "@g3d/core-contracts";
import { describe, expect, it } from "vitest";
import { buildPvSolidNodes, makeDefaultPvSpec, readPvSpecFromNode } from "../src/ui/pvPipingBuilder";
import type { PvComponentSpec } from "../src/ui/pvPipingTypes";
import { setShoePad } from "../src/ui/shoePartsEdit";
import { applyShoeTemplate, parseShoeTemplate } from "../src/ui/shoeTemplates";
import { applyTrunnionTemplate, parseTrunnionTemplate } from "../src/ui/trunnionTemplates";
import { applyVesselTemplate, parseVesselTemplate } from "../src/ui/vesselTemplates";

/**
 * The models that were checked, rebuilt from their own sizes, from their templates and by editing.
 *
 * Put this file in apps/studio-web/tests, and the folders shoe, pipe-and-trunnion, pressure-vessel
 * (only the .g3d.json files), templates and benchmark in apps/studio-web/tests/fixtures/shared-models.
 * It passes before you change anything. If it fails later, a shape that was compared with CalculiX has changed.
 *
 * A shoe template without design data leaves pressure and corrosion as they are, so they start at zero here.
 * As soon as your template reader exists, replace the body of the matching line in `read` with it.
 */
const read: { shoe: (t: unknown) => PvComponentSpec; trunnion: (t: unknown) => PvComponentSpec; vessel: (t: unknown) => PvComponentSpec } = {
  shoe: (t) => applyShoeTemplate({ ...makeDefaultPvSpec("pipe_shoe"), designPressurePa: 0, corrosionAllowanceM: 0 }, parseShoeTemplate(t)),
  trunnion: (t) => {
    const parsed = parseTrunnionTemplate(t);
    return applyTrunnionTemplate({ ...makeDefaultPvSpec(parsed.spec.kind!), designPressurePa: 0, corrosionAllowanceM: 0 }, parsed);
  },
  vessel: (t) => {
    const parsed = parseVesselTemplate(t);
    return applyVesselTemplate({ ...makeDefaultPvSpec(parsed.spec.kind!), designPressurePa: 0, corrosionAllowanceM: 0 }, parsed);
  },
};

const DIR = process.env.SHARED_MODELS ?? resolve(__dirname, "fixtures/shared-models");
const json = (path: string) => JSON.parse(readFileSync(resolve(DIR, path), "utf8"));
const files = ["shoe", "pipe-and-trunnion", "pressure-vessel"].flatMap((d) =>
  existsSync(resolve(DIR, d)) ? readdirSync(resolve(DIR, d)).filter((f) => f.endsWith(".g3d.json")).map((f) => `${d}/${f}`) : []);
const pathOf = (name: string) => files.find((f) => f.endsWith(`/${name}.g3d.json`))!;

type Nodes = Record<string, Record<string, unknown> & { operandIds?: string[] }>;
/** The body as nested shapes, without ids, names and dates. Sizes are rounded to 0.0000001 mm. */
function tree(nodes: Nodes, id: string): unknown {
  const { id: _i, name: _n, operandIds, visible: _v, revision: _r, metadata, ...rest } = nodes[id];
  const clean = (v: unknown): unknown => typeof v === "number" ? Number(v.toFixed(10)) + 0
    : Array.isArray(v) ? v.map(clean)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, clean(x)]))
    : typeof v === "string" && v.startsWith("{") ? clean(JSON.parse(v)) : v;
  // The pipe size name is a label. The diameters and walls beside it are what counts.
  const { pvNps: _s, pvSchedule: _c, ...kept } = (metadata ?? {}) as Record<string, unknown>;
  return { ...(clean({ ...rest, metadata: metadata && kept }) as object), parts: operandIds?.map((k) => tree(nodes, k)) };
}
const built = (s: PvComponentSpec) => {
  const b = buildPvSolidNodes(s, "body");
  return tree(Object.fromEntries(b.nodes.map((n) => [n.id, n])) as unknown as Nodes, b.rootNodeId);
};
function shared(path: string) {
  const file = json(path);
  const doc = (file.document ?? file) as Generic3dDocument;
  const id = Object.values(doc.studies ?? {})[0].targetNodeIds[0];
  return { shape: tree(doc.nodes as unknown as Nodes, id), node: doc.nodes[id] };
}
const specOf = (path: string) => readPvSpecFromNode(shared(path).node)!;

describe("shared models", () => {
  it("are there", () => expect(files.length).toBeGreaterThan(50));

  for (const path of files.filter((f) => !f.includes("/closed-vessel-"))) {
    it(`${path} is rebuilt from the sizes stored in it`, () => {
      const spec = specOf(path);
      expect(spec, "no sizes are stored on the body").toBeTruthy();
      expect(built({ ...spec, materialId: (shared(path).node as { materialId: string }).materialId })).toEqual(shared(path).shape);
    });
  }

  for (const t of json("templates/shoe.shoe-templates.json").templates) {
    it(`shoe template "${t.name}" makes its model`, () => expect(built(read.shoe(t))).toEqual(shared(pathOf(t.sharedModel ?? json("benchmark/shoe_template_models.json")[t.name])).shape));
  }
  for (const t of json("templates/trunnion-templates.json").templates.filter((q: { spec?: unknown }) => q.spec)) {
    it(`template "${t.name}" makes its model`, () => expect(built(read.trunnion(t))).toEqual(shared(pathOf(t.sharedModel)).shape));
  }
  for (const t of json("templates/vessel-templates.json").templates.filter((q: { spec?: unknown }) => q.spec)) {
    it(`template "${t.name}" makes its model`, () => expect(built(read.vessel(t))).toEqual(shared(pathOf(t.sharedModel)).shape));
  }

  for (const t of json("benchmark/edit_tasks.json").tasks.filter((q: { judge?: string }) => !q.judge)) {
    it(`task ${t.id}: ${t.start} becomes ${t.target}`, () => {
      let spec: PvComponentSpec = { ...specOf(pathOf(t.start)), ...t.spec, materialId: (shared(pathOf(t.start)).node as { materialId: string }).materialId };
      if (t.shoe) {
        const { pad, ...rest } = t.shoe as { pad?: boolean } & Partial<ShoeDimensions>;
        spec = { ...spec, shoe: { ...(pad === undefined ? spec.shoe! : setShoePad(spec.shoe!, pad)), ...rest } };
      }
      expect(built(spec)).not.toEqual(shared(pathOf(t.start)).shape);
      expect(built(spec)).toEqual(shared(pathOf(t.target)).shape);
    });
  }
});
