import {describe,it,expect} from "vitest";
import {checkLanlExample,lanlPressureExample,evaluatePressureClause,pressureClauseKey,compareTypedLimit,typedLimitKey,codeClauseRegister,psiMpa,type PressureClauseInput,type TypedLimitInput} from "@g3d/core-contracts";
const owner=():PressureClauseInput=>({...lanlPressureExample(),provenance:"owner_entered",edition:"2022 owner-entered (not independently verified)",temperatureC:150,allowableCitation:"Owner source Table A-1 row X",factorCitation:"Owner input 304.1.1/302.3.5",pressureMpa:5,allowanceMm:1,millTolerancePct:12.5,weldW:.85});
const confirm=(i:PressureClauseInput)=>evaluatePressureClause({...i,attestedKey:pressureClauseKey(i)});
describe("NX07 independently bounded code arithmetic",()=>{
 it("replays published historical nominal pressure example without code approval",()=>{
  const r=checkLanlExample();expect(r.referenceMatch).toBe(true);expect(r.actualPsi).toBeCloseTo(2199.3318485523387,8);
  expect(r.result.codeStatus).toBe("UNVERIFIED");expect(r.result.sourceStatus).toBe("PUBLIC_REFERENCE_ONLY");
 });
 it("checks explicit W, mill tolerance and losses against independent hand computation",()=>{
  const i=owner(),r=confirm(i),v=r.values!;
  const expectedWall=5*(4.5*25.4)/(2*(20000*psiMpa*.85+5*.4));
  const expectedNominal=(expectedWall+1)/.875;
  expect(v.pressureWallMm).toBeCloseTo(expectedWall,11);expect(v.requiredNominalMm).toBeCloseTo(expectedNominal,11);
  expect(v.effectiveWallMm).toBeCloseTo(.237*25.4*.875-1,11);
  expect(r.codeStatus).toBe("UNVERIFIED");
  const fail=confirm({...i,nominalWallMm:1.5});expect(fail.status).toBe("EXCEEDS_ENTERED_LIMIT");
 });
 it("holds stale, missing, nonfinite, overloaded, thick, and unsuitable geometries",()=>{
  const i=owner();for(const edit of [{scope:"other" as const},{weldW:NaN},{allowableMpa:0},{millTolerancePct:100},{coefficientY:1.1},{allowanceMm:20},{pressureMpa:100},{nominalWallMm:50},{allowableCitation:"yield-derived fallback"},{temperatureC:-300}]){
   expect(confirm({...i,...edit}).status).toBe("HOLD");
  }
  expect(evaluatePressureClause({...i,attestedKey:pressureClauseKey(i),pressureMpa:6}).status).toBe("HOLD");
  const staleHistorical={...lanlPressureExample(),weldW:.8};expect(confirm(staleHistorical).status).toBe("HOLD");
 });
 it("preserves exact arithmetic boundary without converting to global code PASS",()=>{
  const i=owner(),r=confirm(i),nominal=r.values!.requiredNominalMm;
  expect(confirm({...i,nominalWallMm:nominal*(1+1e-10)}).status).toBe("WITHIN_ENTERED_LIMIT");
  expect(confirm({...i,nominalWallMm:nominal*(1-1e-10)}).status).toBe("EXCEEDS_ENTERED_LIMIT");
 });
 it("typed comparison never accepts missing source, stale material, negative or zero limit, or unclassified values",()=>{
  const i:TypedLimitInput={ruleId:"VIII2-5.2.2.4",edition:"2023 owner cited",caseLabel:"Station A, independently classified Pm",materialSpec:"Synthetic",grade:"X",productForm:"Plate",temperatureC:100,demandMpa:100,limitMpa:100,demandCitation:"Typed classified record",limitCitation:"Typed externally verified clause"};
  const bind=(x:TypedLimitInput)=>compareTypedLimit({...x,attestedKey:typedLimitKey(x)});
  expect(bind(i)).toMatchObject({status:"WITHIN_ENTERED_LIMIT",codeStatus:"UNVERIFIED",utilization:1});
  expect(bind({...i,demandMpa:100.00001}).status).toBe("EXCEEDS_ENTERED_LIMIT");
  expect(bind({...i,limitMpa:0}).status).toBe("HOLD");expect(bind({...i,demandMpa:-1}).status).toBe("HOLD");
  expect(compareTypedLimit({...i,attestedKey:typedLimitKey(i),grade:"Y"}).status).toBe("HOLD");
  expect(bind({...i,limitCitation:"default"}).status).toBe("HOLD");
 });
 it("every current-edition or non-equivalent hold remains explicit",()=>{
  expect(codeClauseRegister.filter(x=>x.state==="REFERENCE_ARITHMETIC_VERIFIED").map(x=>x.id)).toEqual(["B313-304.1.2-3a"]);
  expect(codeClauseRegister.find(x=>x.id==="EPRI-M33")?.state).toBe("PHYSICAL_REFERENCE_REQUIRED");
  expect(codeClauseRegister.find(x=>x.id==="B31J-2023")?.missing).toContain("stiffness k is never a stress multiplier");
 });
});
