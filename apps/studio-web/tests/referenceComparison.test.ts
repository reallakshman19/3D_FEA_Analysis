import {describe,it,expect} from "vitest";
import {CALCULIX_REFERENCE_PIN,readNativeReference,compareNativeReference,referenceBasisKey,convertReferenceUnit} from "@g3d/core-contracts";
import summary from "./fixtures/calculix-2.21-pinned-summary.json";
const sha="f150e0e683f430a41389e3628425e7f691ebaca5";
type M={caseId:string;rowId:string;value:number|null;unit:string;basisKey:string;method:string};
const receipt=(measurements:M[])=>({schema:"g3d-reference-candidate/1",candidateSha:sha,sourceCommit:CALCULIX_REFERENCE_PIN,route:"comparison arithmetic control, not a solved FEA result",measurements});
const measurement=(c:string,r:string,value:number|null,unit:string):M=>({caseId:c,rowId:r,value,unit,basisKey:referenceBasisKey(c,r),method:"explicit comparison arithmetic control"});
const compare=(m:M[])=>compareNativeReference(summary,receipt(m),{tolerancePct:5,expectedCandidateSha:sha});
describe("pinned source comparison (native values, not historical app)",()=>{
 it("enumerates all 62 native rows; no candidate is silently credited",()=>{
  expect(readNativeReference(summary)).toHaveLength(62);
  expect(compare([]).counts).toEqual({WITHIN:0,DIFFERENCE:0,NON_COMPARABLE:0,NOT_RUN:62});
 });
 it("compares the native signed value rather than the source app column",()=>{
  const r=readNativeReference(summary).find(r=>r.caseId==="nozzle"&&r.rowId==="P:move")!;
  const res=compare([measurement(r.caseId,r.rowId,-r.value!,r.unit)]);
  expect(res.counts.DIFFERENCE).toBe(1);expect(res.rows.find(x=>x.rowId==="P:move")?.errorPct).toBeCloseTo(200);
 });
 it("reconciles SI, micro and rotational dimensions, rejects wrong dimensions",()=>{
  expect(convertReferenceUnit(.001,"m","mm")).toBe(1);
  expect(convertReferenceUnit(.001,"mm","µm")).toBeCloseTo(1);
  expect(convertReferenceUnit(1e6,"Pa","MPa")).toBe(1);
  expect(convertReferenceUnit(1,"rad","mrad")).toBe(1000);
  expect(compare([measurement("cylinder","n2",.852,"MPa")]).counts.NON_COMPARABLE).toBe(1);
 });
 it("does not compare mismatched geometry/load/recovery identity",()=>{
  const m=measurement("cylinder","n2",.852,"mm");m.basisKey="different";
  expect(compare([m]).counts.NON_COMPARABLE).toBe(1);
 });
 it("requires integral exact lobe counts, irrespective of tolerance",()=>{
  expect(compare([measurement("buckling-b2","lobes",8,"")]).counts.WITHIN).toBe(1);
  expect(compare([measurement("buckling-b2","lobes",7,"")]).counts.DIFFERENCE).toBe(1);
  expect(compare([measurement("buckling-b2","lobes",8.1,"")]).counts.NON_COMPARABLE).toBe(1);
 });
 it("explicit null remains NOT_RUN; unknown rows are disclosed",()=>{
  const v=compare([measurement("cylinder","n4",null,"mm"),measurement("unknown","x",1,"")]);
  expect(v.counts.NOT_RUN).toBe(62);expect(v.unexpectedCandidateRows).toEqual(["unknown/x"]);
 });
 it("rejects duplicates, wrong revisions and invalid tolerance",()=>{
  const m=measurement("cylinder","n2",.852,"mm");
  expect(()=>compare([m,m])).toThrow(/Duplicate/);
  expect(()=>compareNativeReference(summary,receipt([m]),{tolerancePct:5,expectedCandidateSha:"other"})).toThrow(/revision/);
  expect(()=>compareNativeReference(summary,receipt([m]),{tolerancePct:-1})).toThrow(/tolerance/);
 });
});

describe("full source inventory numerical target (arithmetic controls only)",()=>{
 const all=()=>readNativeReference(summary).map(r=>measurement(r.caseId,r.rowId,r.value,r.unit));
 it("distinguishes full coverage from full-inventory agreement",()=>{
  const r=compare(all());expect(r.numericalCoveragePct).toBe(100);expect(r.withinInventoryPct).toBe(100);expect(r.allInventoryWithinTolerance).toBe(true);
 });
 it("does not claim full achievement with a single numerical miss",()=>{
  const m=all();m[0].value=m[0].value!*1.06;const r=compare(m);expect(r.numericalCoveragePct).toBe(100);expect(r.withinInventoryPct).toBeCloseTo(100*61/62);expect(r.allInventoryWithinTolerance).toBe(false);
 });
 it("does not treat 100% of comparable rows as 100% of the inventory",()=>{
  const r=compare(all().slice(1));expect(r.withinComparablePct).toBe(100);expect(r.numericalCoveragePct).toBeCloseTo(100*61/62);expect(r.allInventoryWithinTolerance).toBe(false);
 });
 it("keeps an explicit unknown result out of coverage",()=>{
  const m=all();m[0].value=null;const r=compare(m);expect(r.counts.NOT_RUN).toBe(1);expect(r.allInventoryWithinTolerance).toBe(false);
 });
 it("wrong physical basis and unit remain not comparable despite numerical coincidence",()=>{
  const m=all();m[0].basisKey="unrelated";m[1].unit="MPa";const r=compare(m);expect(r.counts.NON_COMPARABLE).toBe(2);expect(r.numericalCoveragePct).toBeCloseTo(100*60/62);expect(r.allInventoryWithinTolerance).toBe(false);
 });
 it("does not treat a broader tolerance as the owner’s 5% target",()=>{
  const m=all();m[0].value=m[0].value!*1.06;
  expect(compareNativeReference(summary,receipt(m),{tolerancePct:10}).allInventoryWithinTolerance).toBe(true);
  expect(compare(m).allInventoryWithinTolerance).toBe(false);
 });
 it("keeps an extra row visible without changing the exact 62-row denominator",()=>{
  const r=compare([...all(),measurement("unrelated","item",1,"")]);expect(r.rows).toHaveLength(62);expect(r.unexpectedCandidateRows).toEqual(["unrelated/item"]);expect(r.numericalCoveragePct).toBe(100);
 });
});
