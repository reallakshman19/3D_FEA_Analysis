import {describe,it,expect} from "vitest";
import {defaultShoe,type QuadraticShoeRequest} from "@g3d/core-contracts";
import {buildQuadraticShoe,shoePhysicalVolume} from "../../../packages/mesher-gmsh/src/quadraticShoeMesh";
import {quadraticShoeDeck} from "../../../packages/exporter-fea/src/quadraticShoeDeck";
const request:QuadraticShoeRequest={innerM:.25451/2,outerM:.27305/2,lengthM:.95,dimensions:defaultShoe(),fineM:.01,coarseM:.04,wallLayers:1,padLayers:1};
describe("source-matched outside pad W quarter",()=>{
 it("forms connected physical sectors and plate blocks, has both exact outer pad gauge nodes and rigid base equation",()=>{
  const volume=shoePhysicalVolume(request);const m=buildQuadraticShoe(request,{brepSha256:"test",fullVolumeM3:volume,analyticFullVolumeM3:volume,faceCount:0,gaugeFaceTags:[]});
  expect(m.gauges).toHaveLength(2);expect(m.gauges[0].pointM[0]).toBeCloseTo(.625,10);expect(m.gauges[0].pointM[1]).toBeCloseTo(.126801,7);expect(m.gauges[0].pointM[2]).toBeCloseTo(.07195615,7);
  expect(m.gauges[1].pointM[1]).toBeCloseTo(.12094724,7);expect(m.gauges[1].pointM[2]).toBeCloseTo(.08141220,7);
  expect(m.gauges.every(q=>q.touchingCells.length===4)).toBe(true);
  const d=quadraticShoeDeck(m,{youngsModulusPa:200e9,poissonsRatio:.3});expect(d.text).toContain("*EQUATION\n2");expect(d.text).toContain("*CLOAD\n"+(d.load.masterNode+1)+",2,-250");
  console.log("shoe quarter cells/nodes",m.cells.length,m.coordinates.length,"analytical full volume",volume);
 });
 it("checks the three actual planned partition sizes within node budget",()=>{
  for(const [fineM,coarseM,wallLayers,gaugeFineM]of [[.01,.04,1,undefined],[.006,.03,2,undefined],[.004,.025,2,undefined],[.004,.025,2,.002]] as const){
   const r={...request,fineM,coarseM,wallLayers,padLayers:wallLayers,gaugeFineM};const vol=shoePhysicalVolume(r);
   const mesh=buildQuadraticShoe(r,{brepSha256:"test",fullVolumeM3:vol,analyticFullVolumeM3:vol,faceCount:0,gaugeFaceTags:[]});
   console.log("planned physical W level",fineM,gaugeFineM,mesh.cells.length,mesh.coordinates.length);expect(mesh.coordinates.length).toBeLessThanOrEqual(30000);
  }
 });
 it("refuses a physically non-equivalent shoe: asymmetric plate layout or unmapped gauge",()=>{expect(()=>shoePhysicalVolume({...request,dimensions:{...request.dimensions,arrangement:"E"}})).toThrow();expect(()=>shoePhysicalVolume({...request,dimensions:{...request.dimensions,gussetThicknessM:.02}})).toThrow();});
});
