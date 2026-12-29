import type { MaterialSpec,Generic3dDocument,FeaStudySpec } from "@g3d/core-contracts";

export const MATERIAL_PRESETS: ReadonlyArray<MaterialSpec> = [
  {
    id: "mat_al_6061_t6", name: "6061-T6 Aluminum", baseColorHex: "#9aa5b1", metallic: 0.72, roughness: 0.34, opacity: 1,
    engineering: { youngsModulusPa: 68.9e9, poissonsRatio: 0.33, densityKgM3: 2700, yieldStrengthPa: 276e6, thermalConductivityWmK: 167, thermalExpansionCoeff: 23.1e-6 },
  },
  {
    id: "mat_steel_a36", name: "A36 Mild Steel", baseColorHex: "#6f7782", metallic: 0.8, roughness: 0.42, opacity: 1,
    engineering: { youngsModulusPa: 200e9, poissonsRatio: 0.26, densityKgM3: 7850, yieldStrengthPa: 250e6, thermalConductivityWmK: 50, thermalExpansionCoeff: 12.0e-6 },
  },
  {
    id: "mat_sa516_70", name: "SA-516 Gr 70 (PV Plate)", baseColorHex: "#64748b", metallic: 0.82, roughness: 0.38, opacity: 1,
    engineering: { youngsModulusPa: 200e9, poissonsRatio: 0.30, densityKgM3: 7850, yieldStrengthPa: 260e6, thermalConductivityWmK: 51, thermalExpansionCoeff: 11.7e-6 },
  },
  {
    id: "mat_sa106_b", name: "SA-106 Gr B (Seamless Pipe)", baseColorHex: "#71717a", metallic: 0.82, roughness: 0.4, opacity: 1,
    engineering: { youngsModulusPa: 200e9, poissonsRatio: 0.30, densityKgM3: 7850, yieldStrengthPa: 240e6, thermalConductivityWmK: 50, thermalExpansionCoeff: 11.9e-6 },
  },
  {id:"mat_skirt_j1_ref",name:"Skirt J1 elastic reference (E 200 GPa, nu 0.30, alpha 11.5e-6; no grade or strength claim)",baseColorHex:"#64748b",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:200e9,poissonsRatio:0.3,densityKgM3:7850,yieldStrengthPa:250e6,thermalConductivityWmK:1000,thermalExpansionCoeff:11.5e-6}},
  {id:"mat_skirt_t3_ref",name:"Skirt T3 elastic reference (E 200 GPa, nu 0.30, alpha 12e-6; no grade or strength claim)",baseColorHex:"#64748b",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:200e9,poissonsRatio:0.3,densityKgM3:7850,yieldStrengthPa:250e6,thermalConductivityWmK:1000,thermalExpansionCoeff:12e-6}},
  {id:"mat_ornl_ref",name:"ORNL-5021 elastic witness (E 206.843 GPa, nu 0.30; Sy placeholder, no strength claim)",baseColorHex:"#64748b",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:206842718795.04,poissonsRatio:0.3,densityKgM3:7850,yieldStrengthPa:250e6}},
  {id:"mat_barepipe_ref",name:"Bare-pipe B1/B4 mathematical reference (E 200 GPa, nu 0.30)",baseColorHex:"#64748b",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:200e9,poissonsRatio:0.3,densityKgM3:7850,yieldStrengthPa:250e6}},
 {id:"mat_pinched_ref",name:"Pinched-cylinder B2 mathematical reference (E 3e6 MPa, nu 0.30; not real material)",baseColorHex:"#526478",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:3e12,poissonsRatio:0.3,densityKgM3:7850,yieldStrengthPa:250e6}},
 {id:"mat_epri_ref",name:"EPRI reference elastic material (E 200 GPa, ν 0.28; no grade claim)",baseColorHex:"#64748b",metallic:0.8,roughness:0.4,opacity:1,engineering:{youngsModulusPa:200e9,poissonsRatio:0.28,densityKgM3:7850,yieldStrengthPa:250e6}},
  {
    id: "mat_sa312_316l", name: "SA-312 TP316L (Process SS)", baseColorHex: "#cbd5e1", metallic: 0.88, roughness: 0.26, opacity: 1,
    engineering: { youngsModulusPa: 193e9, poissonsRatio: 0.29, densityKgM3: 8000, yieldStrengthPa: 170e6, thermalConductivityWmK: 16.2, thermalExpansionCoeff: 16.5e-6 },
  },
  {
    id: "mat_sa240_2205", name: "SA-240 Duplex 2205", baseColorHex: "#94a3b8", metallic: 0.86, roughness: 0.3, opacity: 1,
    engineering: { youngsModulusPa: 200e9, poissonsRatio: 0.30, densityKgM3: 7800, yieldStrengthPa: 450e6, thermalConductivityWmK: 19.0, thermalExpansionCoeff: 13.7e-6 },
  },
  {
    id: "mat_ss_304", name: "304 Stainless Steel", baseColorHex: "#b7c0c8", metallic: 0.85, roughness: 0.28, opacity: 1,
    engineering: { youngsModulusPa: 193e9, poissonsRatio: 0.29, densityKgM3: 8000, yieldStrengthPa: 215e6, thermalConductivityWmK: 16.2, thermalExpansionCoeff: 17.3e-6 },
  },
  {
    id: "mat_pla_fdm", name: "PLA (FDM Printed)", baseColorHex: "#38bdf8", metallic: 0.05, roughness: 0.52, opacity: 1,
    engineering: { youngsModulusPa: 3.1e9, poissonsRatio: 0.36, densityKgM3: 1240, yieldStrengthPa: 50e6, thermalConductivityWmK: 0.13, thermalExpansionCoeff: 68e-6, isAnisotropicFdm: true, zAxisStrengthFactor: 0.6 },
  },
  {
    id: "mat_petg_fdm", name: "PETG (FDM Printed)", baseColorHex: "#f59e0b", metallic: 0.05, roughness: 0.4, opacity: 1,
    engineering: { youngsModulusPa: 2.1e9, poissonsRatio: 0.38, densityKgM3: 1270, yieldStrengthPa: 45e6, thermalConductivityWmK: 0.19, thermalExpansionCoeff: 60e-6, isAnisotropicFdm: true, zAxisStrengthFactor: 0.7 },
  },
  {
    id: "mat_abs_fdm", name: "ABS (FDM Printed)", baseColorHex: "#cbd5e1", metallic: 0.05, roughness: 0.48, opacity: 1,
    engineering: { youngsModulusPa: 2.2e9, poissonsRatio: 0.35, densityKgM3: 1040, yieldStrengthPa: 40e6, thermalConductivityWmK: 0.17, thermalExpansionCoeff: 74e-6, isAnisotropicFdm: true, zAxisStrengthFactor: 0.62 },
  },
  {
    id: "mat_pa12_sls", name: "Nylon PA12 (SLS)", baseColorHex: "#e2e8f0", metallic: 0.02, roughness: 0.65, opacity: 1,
    engineering: { youngsModulusPa: 1.7e9, poissonsRatio: 0.39, densityKgM3: 1010, yieldStrengthPa: 48e6, thermalConductivityWmK: 0.24, thermalExpansionCoeff: 95e-6 },
  },
];

const ASME_ALLOWABLE_STRESS_PA: Record<string, number> = {
  mat_sa516_70: 138e6,
  mat_sa106_b: 138e6,
  mat_sa312_316l: 115e6,
  mat_sa240_2205: 207e6,
  mat_steel_a36: 128e6,
  mat_ss_304: 138e6,
  mat_al_6061_t6: 110e6,
};

export function findMaterialPreset(id: string): MaterialSpec | undefined {
  return MATERIAL_PRESETS.find((m) => m.id === id);
}

/**
 * Legacy illustrative arithmetic fixture only; NOT a code allowable. No production UI uses this fallback.
 */
export function resolveAllowableStressPa(mat: MaterialSpec | undefined): number {
  if (!mat) return 138e6;
  const named = ASME_ALLOWABLE_STRESS_PA[mat.id];
  if (named) return named;
  const sy = mat.engineering?.yieldStrengthPa ?? 250e6;
  const exact = MATERIAL_PRESETS.find((p) => p.name === mat.name && p.id in ASME_ALLOWABLE_STRESS_PA);
  if (exact) return ASME_ALLOWABLE_STRESS_PA[exact.id];
  return sy * (2 / 3);
}

/** Match the solver's primary target; never select an unrelated material. */
export function studyTargetMaterial(doc:Generic3dDocument|undefined,study:FeaStudySpec):MaterialSpec|undefined{
 if(!doc)return;
 const id=study.targetNodeIds[0]??doc.rootNodeIds.at(-1),node=id?doc.nodes[id]:undefined;
 return node&&"materialId" in node?doc.materials[node.materialId]:undefined;
}
/** Reference elastic constants do not establish a physical strength.
 * For other materials the entered value is nominal, not a qualified code allowable. */
export function nominalYieldPa(mat:MaterialSpec|undefined):number|null{
 if(!mat?.engineering||/^(mat_(skirt_.+|ornl|barepipe|pinched|epri)_ref)$/.test(mat.id)||/elastic (reference|witness)|mathematical reference|no grade|no strength claim|not real material|sy placeholder/i.test(mat.name))return null;
 const p=mat.engineering;
 return Number.isFinite(p.yieldStrengthPa)&&p.yieldStrengthPa>0?p.yieldStrengthPa*(p.isAnisotropicFdm?(p.zAxisStrengthFactor??0.65):1):null;
}
