import {describe,it,expect} from "vitest";
import {defaultShoe,type FeaMeshSettings,type FeaStudySpec,type Generic3dDocument,type SolidNode} from "@g3d/core-contracts";
import {convergenceStudySha} from "../../../packages/core-contracts/src/meshQualification";
import {applyFormulationChange,applyPvCreateToStudy} from "../src/ui/studioHelpers";
import {shoeMeshFor,withShoeMesh} from "../src/ui/shoeStressMesh";
const shoeNode=(o:object={},wallM=.00927)=>({id:"shoe",type:"primitive",metadata:{pvKind:"pipe_shoe",pvIdM:.27305-2*wallM,pvWtM:wallM,pvLengthM:.95,pvShoe:JSON.stringify({...defaultShoe(),...o})}} as unknown as SolidNode);
const docOf=(node:SolidNode)=>({id:"d",nodes:{shoe:node},rootNodeIds:["shoe"],materials:{},workplanes:{},parameters:{}} as unknown as Generic3dDocument);
const study=(mesh:Partial<FeaMeshSettings>={},shoeStudy:object={forceN:1000}):FeaStudySpec=>({id:"s",targetNodeIds:["shoe"],loads:[],constraints:[],analysisType:"linear_static",shoeStudy,meshSettings:{preset:"standard",elementOrder:2,curvatureRefinement:true,formulation:"tet10",...mesh}} as unknown as FeaStudySpec);
const size=(s:FeaStudySpec)=>s.meshSettings.localJunctionElementSizeM,pick=(s:FeaStudySpec,mesh:Partial<FeaMeshSettings>)=>({...s,meshSettings:{...s.meshSettings,...mesh}});
const draft={preset:"draft" as const,minElementSizeM:undefined,maxElementSizeM:undefined,localJunctionElementSizeM:undefined};
describe("Stress mesh as the default for shoes",()=>{
 const node=shoeNode(),doc=docOf(node),auto=withShoeMesh(node,study());
 it("replaces the untouched starting mesh, in both forms",()=>{
  expect(auto.meshSettings).toMatchObject({preset:"custom",localJunctionElementSizeM:.012});expect(size(auto)).toBe(shoeMeshFor(node,study())!.localJunctionElementSizeM);
  expect(size(withShoeMesh(node,study({formulation:"shell_5dof"})))).toBeLessThan(.0035);
 });
 it("follows a new wall, a new shoe and a change of form",()=>{
  expect(size(withShoeMesh(node,{...auto,shoeStudy:{...auto.shoeStudy!,wallM:.00611}}))).toBeLessThan(.012);
  expect(size(withShoeMesh(shoeNode({},.0151),auto))).toBeGreaterThan(.018);
  const shell=applyFormulationChange(doc,auto,"shell_5dof");expect(size(shell)).toBeLessThan(.0035);expect(size(applyFormulationChange(doc,shell,"tet10"))).toBe(.012);
  const quick=applyFormulationChange(doc,auto,"tet4");expect(quick.meshSettings.preset).toBe("standard");expect(size(quick)).toBeUndefined();expect(size(applyFormulationChange(doc,quick,"tet10"))).toBe(.012);
 });
 it("never overrides the user's own mesh",()=>{
  for(const mesh of [{preset:"draft"},{preset:"fine"},{preset:"custom",localJunctionElementSizeM:.02}] as const){const s=study(mesh);expect(withShoeMesh(node,s)).toBe(s);}
  // Also after the app has set one: Draft, Standard or a single changed size.
  for(const mesh of [draft,{...draft,preset:"standard" as const},{localJunctionElementSizeM:.0144}]){const s=pick(auto,mesh);expect(withShoeMesh(node,s)).toBe(s);expect(size(applyFormulationChange(doc,s,"shell_5dof"))).toBe(size(s));}
 });
 it("leaves other components, and a shoe without its load, on their usual mesh",()=>{
  const other={...node,metadata:{...node.metadata,pvKind:"pipe_spool"}} as SolidNode,s=study();expect(withShoeMesh(other,s)).toBe(s);
  expect(size(applyFormulationChange(doc,{...s,shoeStudy:undefined},"shell_5dof"))).toBeUndefined();
  const spec={kind:"pipe_spool",innerDiameterM:.25,wallThicknessM:.009} as never,next=applyPvCreateToStudy(docOf(other),auto,spec,"shoe").meshSettings;
  expect(next.preset).toBe("standard");expect(next.localJunctionElementSizeM).toBeUndefined();expect("autoMesh" in next).toBe(false);
  expect(applyPvCreateToStudy(docOf(other),pick(auto,{localJunctionElementSizeM:.02}),spec,"shoe").meshSettings.localJunctionElementSizeM).toBe(.02);
 });
 it("still compares meshes with each other after a size change",async()=>{
  const sha=await convergenceStudySha(doc,auto);expect(sha).toBe(await convergenceStudySha(doc,pick(auto,{localJunctionElementSizeM:.0096})));
  expect(sha).toBe(await convergenceStudySha(doc,study()));expect(sha).not.toBe(await convergenceStudySha(doc,study({formulation:"shell_5dof"})));
 });
});
