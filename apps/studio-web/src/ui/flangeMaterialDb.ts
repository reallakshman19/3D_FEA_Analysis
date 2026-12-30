import type { Annex3dPlasticitySpec, CitedAllowableRecord } from "@g3d/core-contracts";
import type {
  BoltMaterialEntry,
  FlangeMaterialEntry,
  ResolvedBoltMaterial,
  ResolvedFlangeMaterial,
} from "../state/flangeTypes";

/**
 * Flange and bolting materials against temperature.
 *
 * Allowables: ASME II-D Tables 1A (flanges) and 3 (bolting), moduli: Table TM-1, 2013 edition, copied from
 * `flange-material-table-data.js` in reallakshman19/Advanced_Analysis. They have not been checked against a
 * controlled ASME copy. For austenitic steels these are the lower values without note G5, as ASME asks for
 * flanges. VIII-2 has its own tables, whose values for these materials are the same or higher.
 */
const KSI = 6.894757e6;
const MSI = 6.894757e9;
const STRESS_TEMPS_F = [100, 200, 300, 400, 500, 600, 650, 700, 750, 800];
const MODULUS_TEMPS_F = [70, 200, 300, 400, 500, 600, 700, 800];
const LOWEST_F = -20;
const AMBIENT_C = 20;
const SOURCE = "ed. 2013, Advanced_Analysis material table";

const MODULUS_MSI = {
  carbonOver030: [29.2, 28.6, 28.1, 27.7, 27.1, 26.4, 25.3, 24],
  carbonUpTo030: [29.4, 28.8, 28.3, 27.9, 27.3, 26.5, 25.5, 24.2],
  austenitic: [28.3, 27.5, 27, 26.4, 25.9, 25.3, 24.8, 24.1],
};

const CARBON_KSI = [20, 20, 20, 20, 19.6, 18.4, 17.8, 17.2, 14.8, 12];

/** The rating of an API 6A flange holds up to 250 F, temperature class U. */
export const API_6A_RATING_MAX_C = 121;

/** API 6A strength levels: design stress is two thirds of the smallest yield strength. */
const api6a = (level: number, tensileMpa: number): FlangeMaterialEntry => ({
  id: `api_${level}k`, spec: "API 6A", grade: `${level}K`, ptGroup: "API", modulus: "carbonOver030", tensileMpa, yieldKsi: level,
  allowableKsi: [100, 200, 300].map(() => (2 / 3) * level),
  other: { citation: "API 6A design stress, 2/3 of the specified minimum yield strength", maxC: API_6A_RATING_MAX_C },
});

export const FLANGE_MATERIALS: FlangeMaterialEntry[] = [
  { id: "sa105", spec: "SA-105", grade: "", ptGroup: "1.1", modulus: "carbonOver030", tensileMpa: 485, yieldKsi: 36, allowableKsi: CARBON_KSI },
  { id: "sa350_lf2", spec: "SA-350", grade: "LF2 Cl.1", ptGroup: "1.1", modulus: "carbonUpTo030", tensileMpa: 485, yieldKsi: 36, allowableKsi: CARBON_KSI },
  { id: "sa182_f304", spec: "SA-182", grade: "F304", ptGroup: "2.1", modulus: "austenitic", tensileMpa: 515, yieldKsi: 30, allowableKsi: [20, 16.7, 15, 13.8, 12.9, 12.3, 12, 11.7, 11.5, 11.2] },
  { id: "sa182_f304l", spec: "SA-182", grade: "F304L", ptGroup: "2.3", modulus: "austenitic", tensileMpa: 485, yieldKsi: 25, allowableKsi: [16.7, 14.3, 12.8, 11.7, 10.9, 10.4, 10.2, 10, 9.8, 9.7] },
  { id: "sa182_f316", spec: "SA-182", grade: "F316", ptGroup: "2.2", modulus: "austenitic", tensileMpa: 515, yieldKsi: 30, allowableKsi: [20, 17.3, 15.6, 14.3, 13.3, 12.6, 12.3, 12.1, 11.9, 11.8] },
  { id: "sa182_f316l", spec: "SA-182", grade: "F316L", ptGroup: "2.3", modulus: "austenitic", tensileMpa: 485, yieldKsi: 25, allowableKsi: [16.7, 14.2, 12.7, 11.7, 10.9, 10.4, 10.2, 10, 9.8, 9.6] },
  api6a(45, 483), api6a(60, 586), api6a(75, 655),
];

const B7_KSI = [25, 25, 25, 25, 25, 25, 25, 25, 23.6, 21];

export const BOLT_MATERIALS: BoltMaterialEntry[] = [
  {
    id: "sa193_b7", spec: "SA-193", grade: "B7",
    sizes: [
      { maxDiaIn: 2.5, yieldKsi: 105, allowableKsi: B7_KSI },
      // Not in the source table: Table 3 sets S to a fifth of the 115 ksi minimum tensile strength.
      { maxDiaIn: 4, yieldKsi: 95, allowableKsi: [23, 23, 23, 23, 23, 23, 23], basis: "tensile strength / 5 for bolts over 2-1/2 in." },
    ],
  },
  { id: "sa320_l7", spec: "SA-320", grade: "L7", sizes: [{ maxDiaIn: 2.5, yieldKsi: 105, allowableKsi: B7_KSI }] },
  {
    id: "sa193_b8m_cl2", spec: "SA-193", grade: "B8M Cl.2",
    sizes: [
      { maxDiaIn: 0.75, yieldKsi: 95, allowableKsi: Array(10).fill(22) },
      { maxDiaIn: 1, yieldKsi: 80, allowableKsi: Array(10).fill(20) },
      { maxDiaIn: 1.25, yieldKsi: 65, allowableKsi: [18.8, 17.7, 16.3, 16.3, 16.3, 16.3, 16.3, 16.3, 16.3, 16.3] },
      { maxDiaIn: 1.5, yieldKsi: 50, allowableKsi: [18.8, 17.7, 15.6, 14.3, 13.3, 12.6, 12.5, 12.5, 12.5, 12.5] },
    ],
  },
  {
    id: "sa193_b8m_cl1", spec: "SA-193", grade: "B8M Cl.1",
    sizes: [{ maxDiaIn: 4, yieldKsi: 30, allowableKsi: [18.8, 17.7, 15.6, 14.3, 13.3, 12.6, 12.3, 12.1, 11.9, 11.7] }],
  },
];

/** Linear between the tabulated temperatures; null outside [-20 F, last column]. */
function lookup(temps: number[], values: number[], tempC: number): number | null {
  const tempF = 1.8 * tempC + 32;
  const last = Math.min(temps.length, values.length) - 1;
  if (!Number.isFinite(tempF) || tempF < LOWEST_F - 1e-9 || tempF > temps[last] + 1e-9) return null;
  if (tempF <= temps[0]) return values[0];
  const i = temps.findIndex((t) => t >= tempF - 1e-9);
  return values[i - 1] + ((tempF - temps[i - 1]) / (temps[i] - temps[i - 1])) * (values[i] - values[i - 1]);
}

const scaled = (value: number | null, factor: number) => (value === null ? null : value * factor);

export const materialLabel = (m: { spec: string; grade: string }) => `${m.spec} ${m.grade}`.trim();

function cited(
  m: { spec: string; grade: string }, form: string, table: string, tempC: number, pa: number | null, basis?: string,
  citation?: string,
): CitedAllowableRecord {
  return {
    materialSpec: m.spec,
    grade: m.grade || "Forging",
    productForm: form,
    temperatureC: tempC,
    basicAllowablePa: pa,
    sourceCitation: citation ?? `ASME II-D ${table}, ${basis ?? SOURCE}`,
  };
}

/** Every tabulated value, in ksi and Msi against °F, for comparison with ASME II-D. */
export function materialTableRows(): { item: string; quantity: string; at: string; value: number; unit: string }[] {
  const over = (item: string, quantity: string, unit: string, temps: number[], values: number[]) =>
    values.map((value, i) => ({ item, quantity, at: `${temps[i]} °F`, value, unit }));
  return [
    ...FLANGE_MATERIALS.flatMap((m) => [
      ...(m.other
        ? [{ item: materialLabel(m), quantity: "Design stress, API 6A", at: `up to ${m.other.maxC} °C`, value: m.allowableKsi[0], unit: "ksi" }]
        : over(materialLabel(m), "Allowable stress, II-D Table 1A", "ksi", STRESS_TEMPS_F, m.allowableKsi)),
      { item: materialLabel(m), quantity: "Yield strength", at: "room temperature", value: m.yieldKsi, unit: "ksi" },
      ...over(materialLabel(m), "Elastic modulus, II-D Table TM-1", "Msi", MODULUS_TEMPS_F, MODULUS_MSI[m.modulus]),
    ]),
    ...BOLT_MATERIALS.flatMap((m) => m.sizes.flatMap((size) => {
      const item = `${materialLabel(m)}, up to ${size.maxDiaIn} in.`;
      return [
        ...over(item, "Allowable stress, II-D Table 3", "ksi", STRESS_TEMPS_F, size.allowableKsi),
        { item, quantity: "Yield strength", at: "room temperature", value: size.yieldKsi, unit: "ksi" },
      ];
    })),
  ];
}

export function flangeMaterialAt(id: string, tempC: number): ResolvedFlangeMaterial {
  const entry = FLANGE_MATERIALS.find((m) => m.id === id) ?? FLANGE_MATERIALS[0];
  const s = (t: number) => (entry.other && t > entry.other.maxC ? null : scaled(lookup(STRESS_TEMPS_F, entry.allowableKsi, t), KSI));
  // The modulus table starts at 70 F; the first value is kept down to -20 F.
  const e = (t: number) => scaled(lookup(MODULUS_TEMPS_F, MODULUS_MSI[entry.modulus], t), MSI);
  const operating = s(tempC);
  return {
    entry,
    label: materialLabel(entry),
    operating: cited(entry, "Flange forging", "Table 1A", tempC, operating, undefined, entry.other?.citation),
    ambient: cited(entry, "Flange forging", "Table 1A", AMBIENT_C, s(AMBIENT_C), undefined, entry.other?.citation),
    modulusOperatingPa: e(tempC),
    modulusAmbientPa: e(AMBIENT_C)!,
    poissonsRatio: 0.3,
    yieldOperatingPa: scaled(operating, 1.5),
    yieldAmbientPa: entry.yieldKsi * KSI,
  };
}

export function plasticitySpec(m: ResolvedFlangeMaterial): Annex3dPlasticitySpec {
  if (m.operating.basicAllowablePa === null || m.modulusOperatingPa === null || m.yieldOperatingPa === null) {
    throw new Error(`${m.label} has no allowable stress at ${m.operating.temperatureC} C.`);
  }
  return {
    materialName: m.label,
    youngsModulusPa: m.modulusOperatingPa,
    poissonsRatio: m.poissonsRatio,
    basicAllowableSmPa: m.operating.basicAllowablePa,
    yieldStrengthSyPa: m.yieldOperatingPa,
    ultimateTensileSuPa: m.entry.tensileMpa * 1e6,
    sourceCitation: `${m.operating.sourceCitation}; yield taken as 1.5 S`,
  };
}

export function boltMaterialAt(id: string, boltDiaM: number, tempC: number): ResolvedBoltMaterial {
  const entry = BOLT_MATERIALS.find((m) => m.id === id) ?? BOLT_MATERIALS[0];
  const row = entry.sizes.find((s) => boltDiaM / 0.0254 <= s.maxDiaIn + 1e-3);
  const s = (t: number) => (row ? scaled(lookup(STRESS_TEMPS_F, row.allowableKsi, t), KSI) : null);
  return {
    entry,
    label: materialLabel(entry),
    operating: cited(entry, "Bolting", "Table 3", tempC, s(tempC), row?.basis),
    ambient: cited(entry, "Bolting", "Table 3", AMBIENT_C, s(AMBIENT_C), row?.basis),
    yieldPa: row ? row.yieldKsi * KSI : null,
  };
}
