import {describe,it,expect} from "vitest";
import {parseWrcRectangularFactors,WRC_TERM_KEYS,type WrcRectangularFactorSet} from "@g3d/core-contracts";
import {evaluateWrc537Cylindrical} from "../../../packages/solver-fea/src/wrc537Cylindrical";
const mk=()=>{const terms=Object.fromEntries(WRC_TERM_KEYS.map(k=>[k,{beta:.1,factor:1}])) as WrcRectangularFactorSet["terms"]["circ"];return {schema:"wrc537-rectangular-factors/1",source:"Test-only identity factors",shellOdM:1.02,effectiveWallM:.02,lugAlongM:.1,lugAroundM:.1,coordinate:"LINEAR_GAMMA",terms:{circ:terms,long:structuredClone(terms)}} as WrcRectangularFactorSet;};
const loads={P:1000,Vc:0,Vl:0,Mc:150,Ml:-200,Mt:0};
const i={shellOdM:1.02,shellThicknessM:.02,corrosionAllowanceM:0,attachmentOdM:2*.1*.5/.875,loads};
describe("rectangular WRC owner source factor contract",()=>{
 it("uses term-specific beta and magnitude, with identity normal loads reducing to the corresponding round-core result",()=>{
  const f=mk(),rect={alongM:.1,aroundM:.1,factors:f};
  const a=evaluateWrc537Cylindrical(i),b=evaluateWrc537Cylindrical({...i,rectangular:rect});
  expect(a.ok&&b.ok).toBe(true);for(let j=0;j<8;j++){expect(b.rows[j].circumferentialMpa).toBeCloseTo(a.rows[j].circumferentialMpa,10);expect(b.rows[j].longitudinalMpa).toBeCloseTo(a.rows[j].longitudinalMpa,10);}
  f.terms.circ.Mcmem.factor=1.2;const altered=evaluateWrc537Cylindrical({...i,rectangular:rect});expect(altered.rows[4].circumferentialMpa).not.toBeCloseTo(b.rows[4].circumferentialMpa,5);
 });
 it("applies rectangular shear separately and with correct signs",()=>{
  const a=evaluateWrc537Cylindrical({...i,loads:{P:0,Vc:1000,Vl:-600,Mc:0,Ml:0,Mt:0},rectangular:{alongM:.1,aroundM:.1,factors:mk()}});
  expect(a.ok).toBe(true);expect(a.rows.map(x=>x.shearMpa)).toEqual([.25,.25,-.25,-.25,.15,.15,-.15,-.15]);
 });
 it("holds missing/stale factors, unsupported torsion, inactive vs active beta, and invalid file",()=>{
  const f=mk();const rect={alongM:.1,aroundM:.1,factors:f};
  expect(evaluateWrc537Cylindrical({...i,rectangular:{...rect,factors:undefined}}).ok).toBe(false);
  expect(evaluateWrc537Cylindrical({...i,rectangular:{...rect,alongM:.11}}).notes[0]).toMatch(/stale/);
  expect(evaluateWrc537Cylindrical({...i,loads:{...loads,Mt:1},rectangular:rect}).ok).toBe(false);
  f.terms.circ.Mcmem.beta=.02;expect(evaluateWrc537Cylindrical({...i,rectangular:rect}).ok).toBe(false);
  expect(evaluateWrc537Cylindrical({...i,loads:{...loads,Mc:0},rectangular:rect}).ok).toBe(true);
  expect(()=>parseWrcRectangularFactors({...f,source:""})).toThrow();
 });
});
