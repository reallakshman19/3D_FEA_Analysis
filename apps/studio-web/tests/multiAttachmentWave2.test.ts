import {describe,it,expect} from "vitest";
import {createDefaultDocument,applyDeltaOp,ZERO_WRC,decodePvAttachments,attachmentGeometryKey,type PvAttachment} from "@g3d/core-contracts";
import {makeDefaultPvSpec,buildPvSolidNodes,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {ligamentPairs} from "../src/ui/pvMultiShellGeometry";
import {nozzleGeometryError} from "../src/ui/pvNozzleGeometry";
import {multiWrcActions} from "../src/ui/MultiAttachmentStudyPanel";
import {buildRebuildPvCommand} from "../src/ui/studioHelpers";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
const A2:PvAttachment={id:"A2",kind:"nozzle",stationM:1.5,angleDeg:90,odM:.16,wallM:.01,heightM:.15,lugLengthM:.2,lugWidthM:.1,construction:"SOLID",loads:ZERO_WRC};
const A3:PvAttachment={...A2,id:"A3",kind:"lug",stationM:2.35,angleDeg:180,heightM:.12};
const spec={...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.96,wallThicknessM:.02,lengthM:3,attachmentStationM:.65,nozzleOdM:.18,nozzleWallM:.012,nozzleHeightM:.15,corrosionAllowanceM:0,additionalAttachments:[A2,A3]};
describe("Wave 2 shared cylindrical pressure boundary",()=>{
 it("keeps a single host and all nozzle bore cutters, and round trips occurrences",()=>{
  const b=buildPvSolidNodes(spec,"v");const root=b.nodes.find(n=>n.id==="v")!;
  expect(root.type==="boolean"&&root.operandIds).toEqual(["v_multi_outer","v_a0_h_bore","v_a0_n_bore","v_a1_n_bore"]);
  expect(b.nodes.filter(n=>n.name==="Vessel Shell Outer")).toHaveLength(1);
  expect(b.nodes.filter(n=>n.name==="Vessel Inner Bore")).toHaveLength(1);
  expect(readPvSpecFromNode(root)?.additionalAttachments).toEqual([A2,A3]);
  expect(attachmentGeometryKey(root)).not.toEqual(attachmentGeometryKey({...root,transform:{...root.transform,position:[.1,0,0]}}));
 });
 it("matches the source spacing formula and refuses actual overlapping geometry",()=>{
  const p=ligamentPairs(spec);expect(p[0].gap).toBeCloseTo(Math.hypot(.85,.49*Math.PI/2)-.17,12);expect(p[0].limit).toBeCloseTo(2.5*Math.sqrt(.49*.02),12);
  expect(nozzleGeometryError(spec)).toBeNull();
  expect(nozzleGeometryError({...spec,additionalAttachments:[{...A2,stationM:.65,angleDeg:0}]})).toMatch(/overlap/);
  expect(()=>decodePvAttachments(JSON.stringify([A2,A2]))).toThrow();
 });
 it("removing an attachment leaves no orphan bodies, and undo restores every original node",()=>{
  const nodes=buildPvSolidNodes(spec,"v").nodes,d=createDefaultDocument("multi","multi");
  const before=nodes.reduce((doc,node)=>applyDeltaOp(doc,{type:"setNode",node,appendToRoot:true}),d);
  const cmd=buildRebuildPvCommand(before,before.nodes.v,{...spec,additionalAttachments:[]});
  const after=cmd.forwardOps.reduce((doc,op)=>applyDeltaOp(doc,op),before);
  expect(Object.keys(after.nodes).filter(x=>/^v_a[0-9]_/.test(x))).toHaveLength(0);
  const undo=cmd.inverseOps.reduce((doc,op)=>applyDeltaOp(doc,op),after);
  expect(undo.nodes).toEqual(before.nodes);
 });
 it("binds distinct signed transported loads to three physical target IDs",()=>{
  const b=buildPvSolidNodes(spec,"v"),root=b.nodes.find(n=>n.id==="v")!;
  const w=multiWrcActions(root,spec,{A1:{...ZERO_WRC,P:-2000},A2:{...ZERO_WRC,P:-1000},A3:{...ZERO_WRC,P:1000}});
  expect(w.constraints).toHaveLength(1);expect(w.loads.map(l=>l.targets[0].entityId)).toEqual([920000,920001,920002]);
  expect(w.loads[0].forceN).toEqual([0,2000,0]);expect(w.loads[1].forceN[2]).toBeCloseTo(1000);expect(w.loads[2].forceN[1]).toBeCloseTo(1000);
  expect(nozzleMeshProfile(root,false,false)).toBeUndefined();
  expect(nozzleMeshProfile(root,true,false)?.additionalProfiles?.[1].rigidFootprint?.plugFactor).toBe(4);
 });
});
