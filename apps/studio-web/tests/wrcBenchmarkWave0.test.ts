import {describe,expect,it} from "vitest";
import {crossVec3,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {buildPvScenarioPreset} from "../src/ui/pvPipingBuilder";
import {applyFormulationChange} from "../src/ui/studioHelpers";
import {wrcLoadsToWorldWrench} from "../src/ui/pvWrcFaceActions";
import {buildRustGeneralShellConfig,buildRustSolveConfig} from "@g3d/solver-fea";
import {parseFaceHint} from "@g3d/mesher-gmsh";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
import {classifyNozzleOuterSkin,nozzleJunctionSize} from "../../../packages/mesher-gmsh/src/nozzleMeshProfile";
function setup(){
 const ex=buildPvScenarioPreset("pv_wrc537_ex1");
 const load=ex.study.loads[0];
 if(load.kind!=="wrench") throw Error("expected wrench");
 const refs=[...ex.study.constraints[0].targets,...load.targets];
 const coords:number[]=[];
 const groups=refs.map((ref,i)=>{
  const h=parseFaceHint(`face_${ref.entityId}|${ref.signature}`);
  const p=h.point!;
  // three non-collinear points on each declared plane
  const axis=Math.abs(h.normal![0])>.9?1:0;
  const u:Vec3=[...p];u[axis]+=.001;
  const v:Vec3=[...p];v[2]+=.001;
  coords.push(...p,...u,...v);
  const nodes=Uint32Array.of(i*3,i*3+1,i*3+2);
  return {tag:100+i,name:h.cleanName,dim:2 as const,nodeIndices:nodes,surfaceTris:nodes,nodesPerSurfaceTri:3 as const};
 });
 const mesh:VolumeMeshPayload={nodeCoordsF64:Float64Array.from(coords),elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:Uint32Array.from(coords.map((_,i)=>i).filter(i=>i<9)),boundaryTriToElement:Uint32Array.of(0,1,2),elementQuality:Float32Array.of(1,1,1),physicalGroups:groups,qualityStats:{nodeCount:9,elementCount:3,minScaledJacobian:1,maxAspectRatio:1,invertedElementCount:0},shellMeta:{isShellMesh:true,defaultThicknessM:.012}};
 return {ex,load,refs,mesh};
}
describe("Wave 0 physically mapped WRC Ex1",()=>{
 it("preserves two fixed end planes and one transported nozzle-tip wrench when formulations change",()=>{
  const {ex,load,refs}=setup();
  const points=refs.map(t=>parseFaceHint("face_"+t.entityId+"|"+t.signature).point!);
  const expected=[[0,.494,0],[3,.494,0],[1.60455,.68,0]];
  points.forEach((p,i)=>p.forEach((x,j)=>expect(x).toBeCloseTo(expected[i][j],12)));
  expect(load.forceN).toEqual([800,2000,500]);
  const world=wrcLoadsToWorldWrench(ex.study.shellNozzleSettings!.wrcLoads,0);
  const lever:Vec3=[0,.186,0];
  const cross=crossVec3(lever,load.forceN);
  for(let i=0;i<3;i++) expect(load.momentNm[i]+cross[i]).toBeCloseTo(world.momentNm[i],9);
  const tet=applyFormulationChange(ex.document,ex.study,"tet10");
  expect(tet.constraints).toEqual(ex.study.constraints);
  expect(tet.loads).toEqual(ex.study.loads);
 });
 it("requires each face to resolve uniquely on the correct plane",()=>{
  const {ex,mesh}=setup();
  const a=buildRustGeneralShellConfig(ex.document,ex.study,mesh);
  expect(a.loads).toHaveLength(1);expect(a.constraints).toHaveLength(1);
  expect(()=>buildRustSolveConfig(ex.document,ex.study,{...mesh,physicalGroups:mesh.physicalGroups.slice(0,2)})).toThrow(/benchmark face/);
  const wrong=mesh.nodeCoordsF64.slice();wrong[0]+=.02;
  expect(()=>buildRustGeneralShellConfig(ex.document,ex.study,{...mesh,nodeCoordsF64:wrong})).toThrow(/off its declared plane/);
 });
 it("uses separate declared host and nozzle thicknesses, with local sizing tied to wall thickness",()=>{
  const {ex}=setup();const node=ex.document.nodes[ex.study.targetNodeIds[0]];
  const p=nozzleMeshProfile(node)!;
  expect(p.hostThicknessM).toBe(.012);expect(p.attachmentThicknessM).toBe(.010);
  expect(classifyNozzleOuterSkin(p,[[0,.5,0],[1,.5,0],[2,0,.5]])).toBe(.012);
  expect(classifyNozzleOuterSkin(p,[[1.60955,.55,0],[1.5,.65,.10955],[1.39045,.68,0]])).toBe(.01);
  expect(()=>classifyNozzleOuterSkin(p,[[1,2,3],[2,3,4],[3,4,5]])).toThrow(/cannot identify/);
  expect(nozzleJunctionSize(p,"shell_5dof","standard").localSize).toBeCloseTo(.02,9);
  expect(nozzleJunctionSize(p,"solid","fine").localSize).toBeLessThan(.014);
 });

});
