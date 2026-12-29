import {describe,it,expect} from "vitest";
import {buildPvScenarioPreset} from "../src/ui/pvPipingBuilder";
import {evaluateWrcRoundAttachment} from "../../../packages/solver-fea/src/wrc537Cylindrical";
import {makeWrcSignedWitness} from "../../../packages/solver-fea/src/wrcSignedWitness";

describe("W14 signed polar receipt",()=>{
 it("keeps the typed pressure/SCF analytical rows distinct from external FE and exact solved settings",()=>{
  const sh=buildPvScenarioPreset("pv_wrc537_ex1").study.shellNozzleSettings!;
  const input={shellOdM:2.161,shellThicknessM:.025,corrosionAllowanceM:0,attachmentOdM:.9144,padOdM:1.0644,padThicknessM:.025,designPressurePa:523700,Kn:1.2,Kb:1.2,loads:{P:-25926.99,Vc:22115.01,Vl:69592.96,Mc:-45209.96,Ml:78037.98,Mt:101000.95}};
  Object.assign(sh,input,{wrcLoads:input.loads});
  const locations=evaluateWrcRoundAttachment(input);
  const point={location:"Cu",circumferentialMpa:40,longitudinalMpa:-5,shearMpa:3,stressIntensityMpa:45};
  const w=makeWrcSignedWitness(sh,{elasticModulusPa:200e9,poissonsRatio:.3},locations,[point,{...point,location:"bad"},{...point,shearMpa:NaN}]);
  expect(w.externalLocation).toBe("PAD_EDGE");expect(w.pressureSuperpositionPoints).toEqual([point]);
  expect(w.analyticalLocations.map(x=>[x.locationId,x.rows.length])).toEqual([["JUNCTION",8],["PAD_EDGE",8]]);
  const edge=w.analyticalLocations[1].rows.find(x=>x.location==="Cu")!;
  expect(edge.circumferentialMpa).toBeCloseTo(108.77175121066009,6);expect(edge.longitudinalMpa).toBeCloseTo(61.85485600412453,6);expect(edge.shearMpa).toBeCloseTo(.6052091763187415,6);
  sh.designPressurePa=0;sh.wrcLoads.P=0;point.circumferentialMpa=0;
  expect(w.settings.designPressurePa).toBe(523700);expect(w.settings.wrcLoads.P).toBe(-25926.99);expect(w.pressureSuperpositionPoints[0].circumferentialMpa).toBe(40);
 });
 it("preserves a held analytical family and never fabricates zero-point stress",()=>{
  const sh=buildPvScenarioPreset("pv_wrc537_ex1").study.shellNozzleSettings!;
  const invalid=evaluateWrcRoundAttachment({shellOdM:.1,shellThicknessM:.1,corrosionAllowanceM:0,attachmentOdM:.02,loads:sh.wrcLoads});
  const w=makeWrcSignedWitness(sh,{elasticModulusPa:200e9,poissonsRatio:.3},invalid,[]);
  expect(w.analyticalLocations[0].ok).toBe(false);expect(w.analyticalLocations[0].rows).toEqual([]);expect(w.pressureSuperpositionPoints).toEqual([]);
 });
});
