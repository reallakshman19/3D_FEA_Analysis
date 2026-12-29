export function canonicalEngineeringJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === "number" && !Number.isFinite(v)) throw Error("Nonfinite engineering input");
    if (v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v))
      return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]));
    return v;
  });
}
