import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {nozzleGeometryError} from "../src/ui/pvNozzleGeometry";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
import {closedTrunnionProjection} from "../src/app/trunnionShellRoute";
import {branchSetup} from "../src/ui/BranchFlexPanel";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
describe("source EX unrolled trunnion pad",()=>{
 const s={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion" as const,trunnionConstruction:"HOLLOW" as const,innerDiameterM:.2287-2*.0278,wallThicknessM:.0278,lengthM:1.46,attachmentStationM:.73,nozzleOdM:.168275,nozzleWallM:.01097,nozzleHeightM:.3,padOdM:0,padUnrolledWidthM:.088,repadThicknessM:.013,padSections:32,designPressurePa:0,corrosionAllowanceM:0};
 it("stores independent developed width and refuses ambiguous pad bases",()=>{
  expect(nozzleGeometryError(s)).toBeNull();
  expect(nozzleGeometryError({...s,padOdM:.344275})).toMatch(/Wrapped pad/);
  const b=buildPvSolidNodes(s,"EX"),node=b.nodes.find(n=>n.id==="EX")!;
  expect(b.nodes.some(n=>n.type==="primitive"&&n.op.kind==="wrapped_pad")).toBe(true);
  expect(readPvSpecFromNode(node)?.padUnrolledWidthM).toBe(.088);
  const setup=branchSetup(node,"inPlane",1000,200e9,.3);
  const study={...setup,analysisType:"linear_static"} as import("@g3d/core-contracts").FeaStudySpec;
  expect(closedTrunnionProjection(node,study)).toBe(.3);
  expect(closedTrunnionProjection(node,{...study,analysisType:"modal"})).toBeUndefined();
  const p=nozzleMeshProfile(node)!;
  expect(p.padUnrolledWidthM).toBe(.088);expect(p.padThicknessM).toBe(.013);
  const mesh=trunnionShellMesh({...p,trunnionProjectionM:.3},{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.02,localJunctionElementSizeM:.006});
  expect(mesh.qualityStats.invertedElementCount).toBe(0);
  expect([...new Set(mesh.shellMeta?.elementThicknessesM)].sort()).toEqual([.01097,.0278,.0278+.013].sort());
  expect(mesh.physicalGroups.map(g=>g.name)).toEqual(["face_900001","face_900002","face_900003"]);
 });
});
