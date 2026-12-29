/** Source-qualified arithmetic is not code certification. No automatic table
 * values or user-entered citations can upgrade an unverified code edition. */
export type ClauseState="REFERENCE_ARITHMETIC_VERIFIED"|"SOURCE_REQUIRED"|"PHYSICAL_REFERENCE_REQUIRED";
export interface CodeClauseRecord {id:string;label:string;edition:string;state:ClauseState;sourceUrl:string|null;missing:string}
export const pressureReferenceUrl="https://engstandards.lanl.gov/esm/pressure_safety/ADMIN-4-R1.pdf#page=16";
export const codeClauseRegister:readonly CodeClauseRecord[]=[
 {id:"B313-304.1.2-3a",label:"Straight pipe internal pressure arithmetic",edition:"Historical public LANL worked example (2015); B31.3-2006 equation independently documented",state:"REFERENCE_ARITHMETIC_VERIFIED",sourceUrl:pressureReferenceUrl,missing:"Licensed governing edition, service applicability, material table, E/W/Y and manufacturing allowances for actual designs."},
 {id:"B313-2022-2024-304.1.2",label:"Current straight-pipe pressure design",edition:"B31.3 2022 / 2024",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/codes-standards/find-codes-standards/b31-3-process-piping",missing:"Exact licensed equation, applicability limits, material and factor tables."},
 {id:"B313-304.2-304.3",label:"Bends, reducers, branch pressure design",edition:"B31.3 2022 / 2024",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/codes-standards/find-codes-standards/b31-3-process-piping",missing:"Component-specific equations and qualification; straight-pipe equation is not substituted."},
 {id:"B313-302.3.5-320.2",label:"Sustained stress and indices",edition:"B31.3 2022 / 2024",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/getmedia/2d6bec7b-1177-4ee1-82ea-e5d5a86abab7/b31-3_2022_toc.pdf",missing:"Licensed clauses, pressure thrust treatment, hot allowable, section loss, SSI and Appendix S example."},
 {id:"B313-302.3.6",label:"Occasional stress",edition:"B31.3 2022 / 2024",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/codes-standards/find-codes-standards/b31-3-process-piping",missing:"Applicable load combination, duration, permissible factor, governing source."},
 {id:"B313-319.4.4-302.3.5",label:"Displacement range",edition:"B31.3 2022 / 2024",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/getmedia/2d6bec7b-1177-4ee1-82ea-e5d5a86abab7/b31-3_2022_toc.pdf",missing:"Actual operating case difference, allowable range, cycle factor, SIF, Appendix S original."},
 {id:"B31J-2023",label:"Flexibility k, SIF i and SSI",edition:"B31J 2023",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/codes-standards/find-codes-standards/b31j-stress-intensification-factors-flexibility-factors-determination-metallic-piping-components",missing:"Component-specific licensed values and scope; stiffness k is never a stress multiplier."},
 {id:"VIII1-UG27",label:"Cylindrical shell pressure",edition:"VIII-1 2023 / 2025",state:"SOURCE_REQUIRED",sourceUrl:null,missing:"Both pressure stress directions, exact edition, material/temperature allowable, efficiencies and omitted conditions."},
 {id:"VIII1-UG32",label:"Formed head pressure",edition:"VIII-1 2023 / 2025",state:"SOURCE_REQUIRED",sourceUrl:null,missing:"Exact head geometry and applicable code rule; shell and head must be separately evaluated."},
 {id:"VIII2-5.2.2.4",label:"Elastic primary membrane and membrane+bending",edition:"VIII-2 2023 / 2025",state:"SOURCE_REQUIRED",sourceUrl:"https://www.asme.org/codes-standards/find-codes-standards/bpvc-viii-2-bpvc-section-viii-rules-construction-pressure-vessels-division-2-alternative-rules",missing:"Licensed clauses and factors, stress classification, qualified wall path/mesh, material S/Sy/Su and load basis."},
 {id:"VIII2-OTHER",label:"Local failure, buckling, fatigue, ratcheting and weld",edition:"VIII-2 / B31.3 as applicable",state:"SOURCE_REQUIRED",sourceUrl:null,missing:"Separate failure-mode rules, histories, and physical verification; no inference from elastic checks."},
 {id:"EPRI-M33",label:"EPRI Model 33 physical CAD / solid residual",edition:"EPRI TR-110996",state:"PHYSICAL_REFERENCE_REQUIRED",sourceUrl:null,missing:"Pinned public table includes model 33 LC7–9 k values; independent original full fixture/output and physical mesh convergence are not verified. Analytic normalization is not physical qualification."},
 {id:"PHYSICAL-20",label:"Remaining non-equivalent shoe/EX physical rows",edition:"Pinned native expanded source",state:"PHYSICAL_REFERENCE_REQUIRED",sourceUrl:null,missing:"Ten non-equivalent source-expanded rows remain outside qualified physical CAD results; equivalent gauge and fixture evidence required."}
];
export interface PressureClauseInput {
 // All dimensions mm; stresses and pressures MPa. CAD OD remains the original OD.
 scope:"straight_pipe"|"other";odMm:number;nominalWallMm:number;pressureMpa:number;allowanceMm:number;
 millTolerancePct:number;temperatureC:number|null;allowableMpa:number;qualityE:number;weldW:number;coefficientY:number;
 edition:string;materialSpec:string;grade:string;productForm:string;allowableCitation:string;factorCitation:string;
 provenance:"owner_entered"|"historical_example";attestedKey?:string;
}
export type ArithmeticStatus="HOLD"|"WITHIN_ENTERED_LIMIT"|"EXCEEDS_ENTERED_LIMIT";
export interface PressureClauseResult {ruleId:string;status:ArithmeticStatus;codeStatus:"UNVERIFIED";sourceStatus:"PUBLIC_REFERENCE_ONLY"|"OWNER_ENTERED_UNVERIFIED";blockers:string[];values?:{pressureWallMm:number;requiredNominalMm:number;effectiveWallMm:number;capacityMpa:number|null;utilization:number}}
const finite=(x:unknown):x is number=>typeof x==="number"&&Number.isFinite(x);
const textEvidence=(x:string)=>typeof x==="string"&&x.trim().length>0&&!/\b(default|fallback|estimated|placeholder|yield-derived)\b/i.test(x);
export function pressureClauseKey(i:PressureClauseInput){const {attestedKey:_,...fields}=i;return JSON.stringify(Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)));}
export function evaluatePressureClause(i:PressureClauseInput):PressureClauseResult{
 const base={ruleId:"B313-304.1.2-3a",codeStatus:"UNVERIFIED" as const,sourceStatus:i.provenance==="historical_example"?"PUBLIC_REFERENCE_ONLY" as const:"OWNER_ENTERED_UNVERIFIED" as const};
 const blockers:string[]=[];
 if(i.scope!=="straight_pipe")blockers.push("Straight-pipe equation is not applicable to this geometry.");
 for(const [name,v] of Object.entries({OD:i.odMm,wall:i.nominalWallMm,pressure:i.pressureMpa,S:i.allowableMpa,E:i.qualityE,W:i.weldW}))if(!finite(v)||v<=0)blockers.push(name+" must be finite and positive.");
 if(!finite(i.coefficientY)||i.coefficientY<0||i.coefficientY>1||i.qualityE>1||i.weldW>1)blockers.push("Explicit E/W/Y outside bounded arithmetic range.");
 if(!finite(i.allowanceMm)||i.allowanceMm<0||!finite(i.millTolerancePct)||i.millTolerancePct<0||i.millTolerancePct>=100)blockers.push("Explicit nonnegative loss and mill tolerance below 100% required.");
 if(i.provenance!=="historical_example"&&(!finite(i.temperatureC)||i.temperatureC<=-273.15))blockers.push("Explicit valid design temperature required.");
 for(const [name,x] of Object.entries({edition:i.edition,material:i.materialSpec,grade:i.grade,form:i.productForm,allowableSource:i.allowableCitation,factorSource:i.factorCitation}))if(!textEvidence(x))blockers.push("Source-qualified "+name+" required.");
 if(i.provenance==="historical_example"&&pressureClauseKey(i)!==pressureClauseKey(lanlPressureExample()))blockers.push("Historical example inputs changed; use an owner-entered record.");
 if(i.attestedKey!==pressureClauseKey(i))blockers.push("Confirm exact input identity and applicability; any edit invalidates the prior confirmation.");
 if(blockers.length)return {...base,status:"HOLD",blockers};
 const T=i.nominalWallMm*(1-i.millTolerancePct/100)-i.allowanceMm,S=i.allowableMpa,E=i.qualityE,W=i.weldW,Y=i.coefficientY,D=i.odMm,P=i.pressureMpa;
 const t=P*D/(2*(S*E*W+P*Y));
 if(T<=0||2*i.nominalWallMm>=D||t>=D/6||T>=D/6||P/(S*E)>.385||!finite(t))return {...base,status:"HOLD",blockers:["Corroded wall or pressure/thickness domain is outside the independently documented thin straight-pipe arithmetic."]};
 const capacity=2*T*S*E*W/(D-2*Y*T),required=(t+i.allowanceMm)/(1-i.millTolerancePct/100);
 const ur=required/i.nominalWallMm;
 if(![capacity,required,ur].every(finite))return {...base,status:"HOLD",blockers:["Nonfinite arithmetic."]};
 return {...base,status:ur<=1?"WITHIN_ENTERED_LIMIT":"EXCEEDS_ENTERED_LIMIT",blockers:["Actual project code compliance remains unverified; equation reference is historical, not a licensed current-edition material/factor review."],values:{pressureWallMm:t,requiredNominalMm:required,effectiveWallMm:T,capacityMpa:capacity/(S*E)<=.385?capacity:null,utilization:ur}};
}
export const psiMpa=0.006894757293168;
export function lanlPressureExample():PressureClauseInput{
 // Public worked example: nominal calculation intentionally excludes manufacturing tolerance.
 // Reference temperature was NOT stated; retain null, never infer a material allowable.
 return {scope:"straight_pipe",odMm:4.5*25.4,nominalWallMm:.237*25.4,pressureMpa:100*psiMpa,allowanceMm:0,millTolerancePct:0,temperatureC:null,allowableMpa:20000*psiMpa,qualityE:1,weldW:1,coefficientY:.4,edition:"LANL ADMIN-4 Rev 1 2015 historical example (code edition not stated)",materialSpec:"ASTM A312",grade:"TP304",productForm:"NPS 4 Sch 40 pipe",allowableCitation:"LANL ADMIN-4 Rev 1 page 15–16; temperature not stated; arithmetic only",factorCitation:"LANL ADMIN-4 Rev 1 page 15–16 (nominal thickness calculation)",provenance:"historical_example"};
}
export function checkLanlExample(){
 const i=lanlPressureExample();i.attestedKey=pressureClauseKey(i);
 const result=evaluatePressureClause(i),actual=result.values?.capacityMpa===null?null:(result.values?.capacityMpa??NaN)/psiMpa;
 const reference=2199.3;return {input:i,result,referencePsi:reference,actualPsi:actual,referenceMatch:typeof actual==="number"&&finite(actual)&&Math.abs(actual-reference)<=.05,source:pressureReferenceUrl};
}
export interface TypedLimitInput {ruleId:string;edition:string;caseLabel:string;materialSpec:string;grade:string;productForm:string;temperatureC:number;demandMpa:number;limitMpa:number;demandCitation:string;limitCitation:string;attestedKey?:string}
export function typedLimitKey(i:TypedLimitInput){const {attestedKey:_,...fields}=i;return JSON.stringify(Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)));}
export function compareTypedLimit(i:TypedLimitInput):{status:ArithmeticStatus;codeStatus:"UNVERIFIED";utilization:number|null;blockers:string[]}{
 const blockers:string[]=[];
 if(!["VIII2-5.2.2.4","B313-302.3.5-320.2","B313-302.3.6","B313-319.4.4-302.3.5"].includes(i.ruleId))blockers.push("Select a supported comparison category.");
 for(const [k,v] of Object.entries({edition:i.edition,case:i.caseLabel,material:i.materialSpec,grade:i.grade,form:i.productForm,demandSource:i.demandCitation,limitSource:i.limitCitation}))if(!textEvidence(v))blockers.push(k+" must be explicit.");
 if(!finite(i.temperatureC)||i.temperatureC<=-273.15||!finite(i.demandMpa)||i.demandMpa<0||!finite(i.limitMpa)||i.limitMpa<=0)blockers.push("Valid temperature, nonnegative classified demand and positive cited limit required.");
 if(i.attestedKey!==typedLimitKey(i))blockers.push("Confirm this exact demand, limit and classification; edits invalidate prior confirmation.");
 if(blockers.length)return {status:"HOLD",codeStatus:"UNVERIFIED",utilization:null,blockers};
 const u=i.demandMpa/i.limitMpa;if(!finite(u))return {status:"HOLD",codeStatus:"UNVERIFIED",utilization:null,blockers:["Nonfinite ratio."]};
 return {status:u<=1?"WITHIN_ENTERED_LIMIT":"EXCEEDS_ENTERED_LIMIT",codeStatus:"UNVERIFIED",utilization:u,blockers:["Arithmetic only: classification, load case, stress indices and edition limit were owner-entered, not independently code verified."]};
}
