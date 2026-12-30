import {describe,it,expect,vi} from "vitest";
import {createElement,isValidElement,type ReactNode} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {createDefaultDocument,type FeaStudySpec,type Generic3dDocument} from "@g3d/core-contracts";
import {SimulateInspector,type SimulateInspectorProps} from "../src/ui/SimulateInspector";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import type {PvComponentSpec} from "../src/ui/pvPipingTypes";

/** Element tree as authored, before React reconciles it. Panels that share a key
 * among siblings are duplicated by React on the next update. */
function inspectorTree(props:SimulateInspectorProps):ReactNode{
 let tree:ReactNode=null;
 const Capture=()=>{tree=SimulateInspector(props);return null;};
 renderToStaticMarkup(createElement(Capture));
 return tree;
}
function siblingKeys(node:ReactNode,groups:string[][]=[]):string[][]{
 if(Array.isArray(node)){
  groups.push(node.filter(isValidElement).flatMap(e=>e.key===null?[]:[String(e.key)]));
  node.forEach(n=>siblingKeys(n,groups));
 }else if(isValidElement<{children?:ReactNode}>(node))siblingKeys(node.props.children,groups);
 return groups;
}
function propsFor(doc:Generic3dDocument,nodeId:string):SimulateInspectorProps{
 const study:FeaStudySpec={id:"s",name:"Static",analysisType:"linear_static",targetNodeIds:[nodeId],constraints:[],loads:[],meshSettings:{preset:"draft",elementOrder:2,curvatureRefinement:true}} as FeaStudySpec;
 return {doc,study,selectedHit:null,progress:null,errorText:null,activeResult:null,onStudyChange:vi.fn(),onAssignMaterial:vi.fn(),
  exportBonded:vi.fn(),solveQuadratic:vi.fn(),exportQuadraticSpool:vi.fn(),inspectQuadraticCad:vi.fn(),exportQuadraticShoe:vi.fn(),exportQuadraticTrunnion:vi.fn()} as unknown as SimulateInspectorProps;
}
function documentWith(kind:PvComponentSpec["kind"],metadata:Record<string,string>={}){
 const doc=createDefaultDocument("keys","keys");
 for(const n of buildPvSolidNodes(makeDefaultPvSpec(kind),"body").nodes)doc.nodes[n.id]=n;
 doc.nodes.body={...doc.nodes.body,metadata:{...doc.nodes.body.metadata,...metadata}};
 doc.rootNodeIds=["body"];return doc;
}

describe("Simulate benchmark panels",()=>{
 it.each([
  ["pipe shoe",documentWith("pipe_shoe")],
  ["pipe spool",documentWith("pipe_spool")],
  ["trunnion",documentWith("nozzle_on_shell",{pvAttachmentKind:"trunnion"})],
 ] as const)("gives every sibling panel its own key for a %s",(_name,doc)=>{
  const groups=siblingKeys(inspectorTree(propsFor(doc,"body")));
  expect(groups.flat().filter(k=>k.includes("body")).length).toBeGreaterThanOrEqual(2);
  for(const keys of groups)expect(new Set(keys).size,keys.join(", ")).toBe(keys.length);
 });
});
