import {describe,it,expect} from "vitest";
import {createDefaultDocument,J1_DIMENSIONS,vesselSkirtVolume,normalOffsetEllipseDistance,setupSkirtBenchmark,physicalSectorGeometry,sectorMirrorSupports,sectorPlaneContains,validatePhysicalSectorStudy,type FeaStudySpec} from "@g3d/core-contracts";
import {makeDefaultPvSpec,buildPvSolidNodes,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {MATERIAL_PRESETS} from "../src/ui/materialLibrary";
describe("J1 vessel-skirt exact source geometry and boundary contract",()=>{
 it("uses exact normal offset rather than enlarged semiaxes",()=>{
  const p=Math.PI/4,a=1,b=.5,t=.018,qr=Math.cos(p)/a,qz=Math.sin(p)/b,n=Math.hypot(qr,qz);
  const r=a*Math.cos(p)+t*qr/n,z=-t-b*Math.sin(p)-t*qz/n;
  expect(normalOffsetEllipseDistance(a,b,-t,t,r,z)).toBeLessThan(1e-8);
  expect(normalOffsetEllipseDistance(a,b,-t,t,(a+t)*Math.cos(p),-t-(b+t)*Math.sin(p))).toBeGreaterThan(.0005);
  expect(vesselSkirtVolume(J1_DIMENSIONS)).toBeGreaterThan(.4);
 });
 it("authored source geometry survives readback and maps shell/ring/head/skirt mirror regions",()=>{
  const spec=makeDefaultPvSpec("vessel_skirt"),node=buildPvSolidNodes(spec,"j1").nodes[0];
  expect(node).toMatchObject({type:"primitive",op:{kind:"vessel_skirt_junction",geometry:J1_DIMENSIONS,physicalSectorDeg:2},metadata:{pvKind:"vessel_skirt",pvSectorAngleDeg:2}});
  const reopened=readPvSpecFromNode(node)!;expect(reopened.sectorAngleDeg).toBe(2);expect(reopened.skirtHeightM).toBe(3.25);
  expect(physicalSectorGeometry(node)!.expectedVolumeM3).toBeCloseTo(vesselSkirtVolume(J1_DIMENSIONS)*2/360,12);
  expect(sectorMirrorSupports(node)).toHaveLength(8);
  const mat=MATERIAL_PRESETS.find(m=>m.id==="mat_skirt_j1_ref")!,doc=createDefaultDocument();doc.nodes[node.id]=node;doc.materials[mat.id]=mat;
  const study:FeaStudySpec={id:"s",name:"s",targetNodeIds:[node.id],analysisType:"linear_static",meshSettings:{preset:"custom",elementOrder:2,curvatureRefinement:true,formulation:"tet10"},constraints:[],loads:[]};
  const s=setupSkirtBenchmark(doc,node,study,"J1");validatePhysicalSectorStudy(node,s);
  expect(s.constraints).toHaveLength(9);expect(s.constraints.every(c=>c.kind==="sliding")).toBe(true);
  expect(s.thermalSettings?.referenceTempC).toBe(25);expect(s.thermalSettings?.boundaries.map(b=>b.kind)).toEqual(["fixed_temp","convection","convection","heat_flux"]);
  expect(s.thermalSettings?.boundaries[0]).toMatchObject({temperatureC:80});expect(s.thermalSettings?.boundaries[0].targets).toHaveLength(3);
  expect(s.thermalSettings?.boundaries[3]).toMatchObject({fluxWm2:0});
  expect(()=>validatePhysicalSectorStudy(node,{...s,constraints:[...s.constraints,{kind:"fixed",id:"bad",targets:[s.constraints[0].targets[0]]}]})).toThrow("axial sliding");
 });
 it("classifies actual mirror geometry without relying on entity id",()=>{
  expect(sectorPlaneContains([[0,0,0],[0,1,0],[0,0,1]],[0,0,0],[1,0,0])).toBe(true);
  expect(sectorPlaneContains([[0,0,0],[.1,1,0],[0,0,1]],[0,0,0],[1,0,0])).toBe(false);
 });
});