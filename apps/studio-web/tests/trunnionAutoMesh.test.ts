import {describe,it,expect} from "vitest";
import type {FeaMeshSettings,FeaStudySpec,Generic3dDocument,SolidNode} from "@g3d/core-contracts";
import {applyFormulationChange,applyPvCreateToStudy} from "../src/ui/studioHelpers";
import {withoutAutoMesh} from "../src/ui/shoeStressMesh";
import {trunnionMeshFor,withTrunnionMesh} from "../src/ui/trunnionStressMesh";
const trunnion=(o:object={})=>({id:"t",type:"primitive",metadata:{pvKind:"nozzle_on_shell",pvAttachmentKind:"trunnion",pvTrunnionConstruction:"HOLLOW",pvIdM:.25451,pvWtM:.00927,pvLengthM:1.2,pvNozzleOdM:.1683,pvNozzleWtM:.00711,pvRepadThickM:0,...o}} as unknown as SolidNode);
const docOf=(node:SolidNode)=>({id:"d",nodes:{t:node},rootNodeIds:["t"],materials:{},workplanes:{},parameters:{}} as unknown as Generic3dDocument);
const study=(mesh:Partial<FeaMeshSettings>={},o:object={trunnionHotspot:{load:"FA"}})=>({id:"s",targetNodeIds:["t"],loads:[],constraints:[],analysisType:"linear_static",...o,meshSettings:{preset:"standard",elementOrder:2,curvatureRefinement:true,formulation:"tet10",...mesh}} as unknown as FeaStudySpec);
const toe=(s:FeaStudySpec)=>s.meshSettings.localJunctionElementSizeM,pick=(s:FeaStudySpec,mesh:Partial<FeaMeshSettings>)=>({...s,meshSettings:{...s.meshSettings,...mesh}});
describe("Stress mesh as the default for trunnion toe stresses",()=>{
 const node=trunnion(),doc=docOf(node),auto=withTrunnionMesh(node,study());
 it("replaces the untouched starting mesh and follows the element type and the pipe",()=>{
  expect(auto.meshSettings).toMatchObject({preset:"custom",localJunctionElementSizeM:.015});expect(toe(withTrunnionMesh(node,study({formulation:undefined})))).toBe(.015);
  const shell=applyFormulationChange(doc,auto,"shell_5dof");expect(toe(shell)).toBeCloseTo(.0028,4);expect(toe(applyFormulationChange(doc,shell,"tet10"))).toBe(.015);
  const quick=applyFormulationChange(doc,auto,"tet4");expect(quick.meshSettings.preset).toBe("standard");expect(toe(quick)).toBeUndefined();expect(toe(applyFormulationChange(doc,quick,"tet10"))).toBe(.015);
  expect(toe(withTrunnionMesh(trunnion({pvWtM:.0151}),auto))).toBeGreaterThan(.02);
 });
 it("never overrides the user's own mesh",()=>{
  for(const mesh of [{preset:"draft"},{preset:"fine"},{preset:"custom",localJunctionElementSizeM:.02}] as const){const s=study(mesh);expect(withTrunnionMesh(node,s)).toBe(s);}
  const draft=pick(auto,{preset:"draft",minElementSizeM:undefined,maxElementSizeM:undefined,localJunctionElementSizeM:undefined});expect(withTrunnionMesh(node,draft)).toBe(draft);
  const typed=pick(auto,{localJunctionElementSizeM:.012});expect(toe(applyFormulationChange(doc,typed,"shell_5dof"))).toBe(.012);
 });
 it("does not carry the sizes into another study or component",()=>{
  expect(withoutAutoMesh(auto.meshSettings)).toMatchObject({preset:"standard",localJunctionElementSizeM:undefined});expect(withoutAutoMesh(pick(auto,{localJunctionElementSizeM:.012}).meshSettings).localJunctionElementSizeM).toBe(.012);
  const next=applyPvCreateToStudy(docOf(trunnion({pvKind:"pipe_spool"})),auto,{kind:"pipe_spool",innerDiameterM:.25,wallThicknessM:.009} as never,"t").meshSettings;expect(next.preset).toBe("standard");expect(next.localJunctionElementSizeM).toBeUndefined();
 });
 it("leaves nozzles, solid trunnions and other studies alone",()=>{
  const plain=study({},{});expect(withTrunnionMesh(node,plain)).toBe(plain);expect(toe(applyFormulationChange(doc,plain,"shell_5dof"))).toBeUndefined();
  for(const o of [{pvAttachmentKind:"nozzle"},{pvTrunnionConstruction:"SOLID"}]){expect(trunnionMeshFor(trunnion(o),study())).toBeNull();const s=study();expect(withTrunnionMesh(trunnion(o),s)).toBe(s);}
 });
});
