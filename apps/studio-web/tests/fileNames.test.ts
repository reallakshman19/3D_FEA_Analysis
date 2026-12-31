import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

/** Windows does not see the difference between Part.tsx and part.ts in `import "./part"`, and loads the wrong one. */
it("has no source files whose names differ only by capital letters", () => {
  const root = resolve(__dirname, "../../.."), clash: string[] = [];
  const walk = (dir: string) => {
    const seen = new Map<string, string>();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!["node_modules", "dist", "wasm-pkg", "target"].includes(e.name)) walk(join(dir, e.name)); continue; }
      const name = e.name.match(/^(.*?)(\.test)?\.tsx?$/); if (!name) continue;
      const key = (name[1] + (name[2] ?? "")).toLowerCase(), other = seen.get(key);
      if (other) clash.push(`${other} and ${e.name}`);
      seen.set(key, e.name);
    }
  };
  for (const d of ["apps", "packages"]) walk(join(root, d));
  expect(clash).toEqual([]);
});
