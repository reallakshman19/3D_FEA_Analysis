import {parseWrcRectangularFactors,type WrcRectangularFactorSet,type WrcTermKey} from "@g3d/core-contracts";
import { WRC537_COMMON_GAMMAS, WRC537_ORIGINAL_CURVES } from "./wrc537Data";

export type WrcLocation = "Au" | "Al" | "Bu" | "Bl" | "Cu" | "Cl" | "Du" | "Dl";

export const WRC_LOCATIONS: readonly WrcLocation[] = ["Au", "Al", "Bu", "Bl", "Cu", "Cl", "Du", "Dl"];

export interface WrcCylindricalInput {
  shellOdM: number;
  shellThicknessM: number;
  corrosionAllowanceM: number;
  attachmentOdM: number;
  padOdM?: number;
  padThicknessM?: number;
  loads: { P: number; Vc: number; Vl: number; Mc: number; Ml: number; Mt: number };
  coordinate?: "LINEAR_GAMMA" | "LOG_GAMMA";
  designPressurePa?:number;
  rectangular?: {alongM:number;aroundM:number;factors?:WrcRectangularFactorSet};
  Kn?: number;
  Kb?: number;
}

export interface WrcCylindricalPoint {
  location: WrcLocation;
  circumferentialMpa: number;
  longitudinalMpa: number;
  shearMpa: number;
  stressIntensityMpa: number;
  membraneIntensityMpa: number;
}

export interface WrcCylindricalEvaluation {
  ok: boolean;
  tier: string;
  rmM: number;
  tM: number;
  r0M: number;
  gamma: number;
  beta: number;
  rows: WrcCylindricalPoint[];
  governingLocation: WrcLocation | null;
  governingSiMpa: number | null;
  governingPlMpa: number | null;
  notes: string[];
}

const SIGN = {
  pMem: [-1, -1, -1, -1, -1, -1, -1, -1],
  pBend: [-1, 1, -1, 1, -1, 1, -1, 1],
  mcMem: [0, 0, 0, 0, -1, -1, 1, 1],
  mcBend: [0, 0, 0, 0, -1, 1, 1, -1],
  mlMem: [-1, -1, 1, 1, 0, 0, 0, 0],
  mlBend: [-1, 1, 1, -1, 0, 0, 0, 0],
  vc: [1, 1, -1, -1, 0, 0, 0, 0],
  vl: [0, 0, 0, 0, -1, -1, 1, 1],
  mt: [1, 1, 1, 1, 1, 1, 1, 1],
} as const;

const FIGURE_MAP = {
  circ: { Pmem_AB: "4C", Pmem_CD: "3C", Pbend_AB: "2C-1", Pbend_CD: "1C", Mcmem: "3A", Mcbend: "1A", Mlmem: "3B", Mlbend: "1B" },
  long: { Pmem_AB: "3C", Pmem_CD: "4C", Pbend_AB: "1C-1", Pbend_CD: "2C", Mcmem: "4A", Mcbend: "2A", Mlmem: "4B", Mlbend: "2B" },
} as const;

function evalRational(coef: readonly number[], beta: number): number {
  const [a, b, c, d, e, f, g, h, i, j] = coef;
  const num = a + c * beta + e * beta ** 2 + g * beta ** 3 + i * beta ** 4;
  const den = 1 + b * beta + d * beta ** 2 + f * beta ** 3 + h * beta ** 4 + j * beta ** 5;
  return num / den;
}

function tresca2d(sx: number, sy: number, tau: number): number {
  const avg = 0.5 * (sx + sy);
  const rad = Math.hypot(0.5 * (sx - sy), tau);
  const p1 = avg + rad;
  const p2 = avg - rad;
  return Math.max(Math.abs(p1 - p2), Math.abs(p1), Math.abs(p2));
}

function applySigns(signs: readonly number[], loadVal: number, mag: number | readonly number[]): number[] {
  const dir = Math.sign(loadVal);
  if (dir === 0) return signs.map(() => 0);
  if (typeof mag === "number") return signs.map((s) => dir * s * mag);
  return signs.map((s, i) => dir * s * mag[i]);
}

function grouped(ab: number, cd: number): number[] {
  return [ab, ab, ab, ab, cd, cd, cd, cd];
}

export function evaluateWrc537Cylindrical(input: WrcCylindricalInput): WrcCylindricalEvaluation {
  const notes: string[] = [];
  const tM = input.shellThicknessM - Math.max(0, input.corrosionAllowanceM || 0);
  if (!(tM > 0) || !(input.shellOdM > 2 * tM)) {
    return { ok: false, tier: "BLOCKED", rmM: 0, tM: 0, r0M: 0, gamma: 0, beta: 0, rows: [], governingLocation: null, governingSiMpa: null, governingPlMpa: null, notes: ["Invalid vessel wall/OD dimensions."] };
  }
  const rmM = 0.5 * (input.shellOdM - tM);
  const padActive = Boolean(input.padOdM && input.padOdM > input.attachmentOdM + 1e-6 && (input.padThicknessM ?? 0) > 1e-6);
  const effOdM = padActive ? (input.padOdM as number) : input.attachmentOdM;
  if (padActive) {
    notes.push(`Reinforcing pad edge analytical check using Pad OD ${(effOdM * 1e3).toFixed(1)} mm on bare shell ${(tM * 1e3).toFixed(1)} mm.`);
  }
  const r0M = 0.5 * effOdM;
  const rawGamma=rmM/tM;
  const gamma=Math.abs(rawGamma-5)<1e-12?5:rawGamma;
  const rect=input.rectangular;
  const beta=rect?Math.sqrt(rect.alongM*rect.aroundM)/(2*rmM):(0.875*r0M)/rmM;
  let factors:WrcRectangularFactorSet|undefined;
  const held=(note:string):WrcCylindricalEvaluation=>({ok:false,tier:"BLOCKED",rmM,tM,r0M,gamma,beta,rows:[],governingLocation:null,governingSiMpa:null,governingPlMpa:null,notes:[note]});
  if(rect){
    if(!(rect.alongM>0&&rect.aroundM>0)||!Number.isFinite(rect.alongM+rect.aroundM))return held("Invalid rectangular dimensions.");
    const ratio=rect.aroundM/rect.alongM;
    if(padActive||ratio<.25||ratio>4||gamma<15||gamma>300||input.loads.Mt!==0)return held("Rectangular WRC: unpadded only, ratio 0.25–4, gamma 15–300, torsion unsupported.");
    try{factors=parseWrcRectangularFactors(rect.factors);}catch(e){return held(String(e));}
    const same=(a:number,b:number)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
    if(!same(factors.shellOdM,input.shellOdM)||!same(factors.effectiveWallM,tM)||!same(factors.lugAlongM,rect.alongM)||!same(factors.lugAroundM,rect.aroundM)||factors.coordinate!==(input.coordinate??"LINEAR_GAMMA"))return held("Rectangular factors are stale for this geometry or interpolation coordinate; load matched source factors.");
    notes.push("Rectangular WRC from explicitly supplied geometry-pinned Table 6–8 factors; source: "+factors.source+". No torsion qualification; ratio factors not derived from FE.");
  }

  if (gamma < 5 || gamma > 300) {
    return { ok: false, tier: "BLOCKED", rmM, tM, r0M, gamma, beta, rows: [], governingLocation: null, governingSiMpa: null, governingPlMpa: null, notes: [`WRC 537 analytical curves cover 5 <= gamma <= 300 (current gamma = ${gamma.toFixed(2)}). Shell FE stands alone.`] };
  }
  if (!rect&&(beta < 0.05 || beta > 0.5)) {
    return { ok: false, tier: "BLOCKED", rmM, tM, r0M, gamma, beta, rows: [], governingLocation: null, governingSiMpa: null, governingPlMpa: null, notes: [`WRC 537 analytical curves cover 0.05 <= beta <= 0.50 (current beta = ${beta.toFixed(3)}). Shell FE stands alone.`] };
  }

  const exactGamma = WRC537_COMMON_GAMMAS.find((g) => Math.abs(gamma - g) <= Math.max(1, g) * 1e-12);
  let gLo = 5;
  let gHi = 5;
  let wLo = 1;
  let wHi = 0;
  let tier = "SOURCE_QUALIFIED";
  if (exactGamma !== undefined) {
    gLo = exactGamma;
    gHi = exactGamma;
    tier = exactGamma === 5 ? "SOURCE_QUALIFIED" : "TABULATED_ROW";
  } else {
    const idx = WRC537_COMMON_GAMMAS.findIndex((g) => g > gamma);
    gLo = WRC537_COMMON_GAMMAS[idx - 1];
    gHi = WRC537_COMMON_GAMMAS[idx];
    const coord = input.coordinate ?? "LINEAR_GAMMA";
    const frac =
      coord === "LOG_GAMMA"
        ? (Math.log(gamma) - Math.log(gLo)) / (Math.log(gHi) - Math.log(gLo))
        : (gamma - gLo) / (gHi - gLo);
    wHi = frac;
    wLo = 1 - frac;
    tier = `INTERPOLATED (${coord === "LOG_GAMMA" ? "Log gamma" : "Linear gamma"}: ${gLo}..${gHi})`;
  }

  const ord = { circ: {} as Record<string, number>, long: {} as Record<string, number> };
  for (const fam of ["circ", "long"] as const) {
    for (const [k, fig] of Object.entries(FIGURE_MAP[fam])) {
      const term=factors?.terms[fam][k as WrcTermKey];
      const familyLoad=k.startsWith("P")?input.loads.P:k.startsWith("Mc")?input.loads.Mc:input.loads.Ml;
      if(term&&familyLoad===0){ord[fam][k]=0;continue;}
      const readBeta=term?.beta??beta;
      if(!(readBeta>=.05&&readBeta<=.5))return held("Active rectangular term "+fam+"."+k+" outside curve beta 0.05–0.5.");
      const yLo = evalRational(WRC537_ORIGINAL_CURVES[fig][gLo], readBeta);
      const yHi = evalRational(WRC537_ORIGINAL_CURVES[fig][gHi], readBeta);
      ord[fam][k] = Math.abs(wLo * yLo + wHi * yHi)*(term?.factor??1)*(term&&!k.startsWith("P")?beta/readBeta:1);
    }
  }

  const Kn = input.Kn ?? 1;
  const Kb = input.Kb ?? 1;
  const p=input.designPressurePa??0;
  if(!Number.isFinite(p)||p<0||!Number.isFinite(Kn)||Kn<1||!Number.isFinite(Kb)||Kb<1){
    return {ok:false,tier:"BLOCKED",rmM,tM,r0M,gamma,beta,rows:[],governingLocation:null,governingSiMpa:null,governingPlMpa:null,notes:["Invalid pressure or typed stress concentration factor."]};
  }
  const pHoop=p*rmM/tM*1e-6,pLong=pHoop/2;
  if(p>0)notes.push("Combined analytical WRC: signed external stress with typed Kn/Kb plus closed-end nominal thin-shell pressure membrane; not a coupled FE solve.");
  const l = input.loads;
  // Convert N, N*m, m -> MPa via 1e-6
  const sc = {
    pMem: (Math.abs(l.P) * Kn) / (rmM * tM) * 1e-6,
    pBend: (6 * Math.abs(l.P) * Kb) / (tM ** 2) * 1e-6,
    mcMem: (Math.abs(l.Mc) * Kn) / (rmM ** 2 * beta * tM) * 1e-6,
    mcBend: (6 * Math.abs(l.Mc) * Kb) / (rmM * beta * tM ** 2) * 1e-6,
    mlMem: (Math.abs(l.Ml) * Kn) / (rmM ** 2 * beta * tM) * 1e-6,
    mlBend: (6 * Math.abs(l.Ml) * Kb) / (rmM * beta * tM ** 2) * 1e-6,
    vcShear: Math.abs(l.Vc) / ((rect?2*rect.aroundM:Math.PI*r0M)*tM) * 1e-6,
    vlShear: Math.abs(l.Vl) / ((rect?2*rect.alongM:Math.PI*r0M)*tM) * 1e-6,
    mtShear: Math.abs(l.Mt) / (2 * Math.PI * r0M ** 2 * tM) * 1e-6,
  };

  const cPmem = applySigns(SIGN.pMem, l.P, grouped(ord.circ.Pmem_AB * sc.pMem, ord.circ.Pmem_CD * sc.pMem));
  const cPbnd = applySigns(SIGN.pBend, l.P, grouped(ord.circ.Pbend_AB * sc.pBend, ord.circ.Pbend_CD * sc.pBend));
  const cMcm = applySigns(SIGN.mcMem, l.Mc, ord.circ.Mcmem * sc.mcMem);
  const cMcb = applySigns(SIGN.mcBend, l.Mc, ord.circ.Mcbend * sc.mcBend);
  const cMlm = applySigns(SIGN.mlMem, l.Ml, ord.circ.Mlmem * sc.mlMem);
  const cMlb = applySigns(SIGN.mlBend, l.Ml, ord.circ.Mlbend * sc.mlBend);

  const lPmem = applySigns(SIGN.pMem, l.P, grouped(ord.long.Pmem_AB * sc.pMem, ord.long.Pmem_CD * sc.pMem));
  const lPbnd = applySigns(SIGN.pBend, l.P, grouped(ord.long.Pbend_AB * sc.pBend, ord.long.Pbend_CD * sc.pBend));
  const lMcm = applySigns(SIGN.mcMem, l.Mc, ord.long.Mcmem * sc.mcMem);
  const lMcb = applySigns(SIGN.mcBend, l.Mc, ord.long.Mcbend * sc.mcBend);
  const lMlm = applySigns(SIGN.mlMem, l.Ml, ord.long.Mlmem * sc.mlMem);
  const lMlb = applySigns(SIGN.mlBend, l.Ml, ord.long.Mlbend * sc.mlBend);

  const sVc = applySigns(SIGN.vc, l.Vc, sc.vcShear);
  const sVl = applySigns(SIGN.vl, l.Vl, sc.vlShear);
  const sMt = applySigns(SIGN.mt, l.Mt, sc.mtShear);

  const rows: WrcCylindricalPoint[] = WRC_LOCATIONS.map((location, i) => {
    const circMem = cPmem[i] + cMcm[i] + cMlm[i]+pHoop;
    const longMem = lPmem[i] + lMcm[i] + lMlm[i]+pLong;
    const circ = circMem + cPbnd[i] + cMcb[i] + cMlb[i];
    const long = longMem + lPbnd[i] + lMcb[i] + lMlb[i];
    const shear = sVc[i] + sVl[i] + sMt[i];
    return {
      location,
      circumferentialMpa: circ,
      longitudinalMpa: long,
      shearMpa: shear,
      stressIntensityMpa: tresca2d(circ, long, shear),
      membraneIntensityMpa: tresca2d(circMem, longMem, shear),
    };
  });

  const govSi = rows.reduce((a, b) => (b.stressIntensityMpa > a.stressIntensityMpa ? b : a));
  const maxPl = rows.reduce((m, r) => Math.max(m, r.membraneIntensityMpa), 0);

  return {
    ok: true,
    tier:rect?"RECTANGULAR_TYPED_SOURCE_FACTORS · "+tier:tier,
    rmM,
    tM,
    r0M,
    gamma,
    beta,
    rows,
    governingLocation: govSi.location,
    governingSiMpa: govSi.stressIntensityMpa,
    governingPlMpa: maxPl,
    notes,
  };
}

/** Both explicit engineering locations, retaining separate applicability. */
export function evaluateWrcRoundAttachment(input:WrcCylindricalInput){
 const edge=evaluateWrc537Cylindrical(input);
 const pad=input.padThicknessM??0;
 const hasPad=pad>0&&(input.padOdM??0)>input.attachmentOdM;
 if(!hasPad)return [{locationId:"ATTACHMENT",result:edge}];
 const junction=evaluateWrc537Cylindrical({...input,shellOdM:input.shellOdM+2*pad,shellThicknessM:input.shellThicknessM+pad,padOdM:0,padThicknessM:0});
 return [{locationId:"JUNCTION",result:junction},{locationId:"PAD_EDGE",result:edge}];
}
