import {describe,it,expect,vi} from "vitest";
import {createDefaultDocument,type FeaStudySpec,type Generic3dDocument,type PrimitiveNode,type SolidKernelPort} from "@g3d/core-contracts";
import {createSimulationBridge} from "../src/app/simulationBridge";
import {buildPvSolidNodes,makeDefaultPvSpec,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {buildRebuildPvCommand} from "../src/ui/studioHelpers";
import {shoeSetup} from "../src/ui/ShoeStudyPanel";
import {editedShoeParts} from "../src/ui/shoeGeometryMatch";

const LAYOUTS=["padded","A","B","E","I","J"] as const;
function shoeDoc(layout:(typeof LAYOUTS)[number]):Generic3dDocument{
 const s=makeDefaultPvSpec("pipe_shoe");if(layout!=="padded")s.shoe={...s.shoe!,arrangement:layout};
 const d=createDefaultDocument("shoe","shoe"),t={position:[.2,-.1,.3] as [number,number,number],rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2] as [number,number,number,number],scale:[1,1,1] as [number,number,number]};
 for(const n of buildPvSolidNodes(s,"shoe",undefined,t).nodes)d.nodes[n.id]=n;
 d.rootNodeIds=["shoe"];return d;
}
const part=(d:Generic3dDocument,id:string)=>d.nodes[id] as PrimitiveNode;
const move=(d:Generic3dDocument,id:string,z:number)=>{const n=part(d,id);d.nodes[id]={...n,transform:{...n.transform,position:[n.transform.position[0],n.transform.position[1],z]}};};
function study(d:Generic3dDocument,formulation:"shell_5dof"|"tet10",withShoeSetup=true):FeaStudySpec{
 return {id:"s",name:"Static",analysisType:"linear_static",targetNodeIds:["shoe"],constraints:[],loads:[],
  meshSettings:{preset:"draft",elementOrder:2,curvatureRefinement:true,formulation},...(withShoeSetup?shoeSetup(d.nodes.shoe,"toward",1000):{})} as unknown as FeaStudySpec;
}
/** The CAD export is the first step after the guards, so reaching it means "accepted". */
function run(d:Generic3dDocument,s:FeaStudySpec){
 const kernel={exportBRep:vi.fn(async()=>{throw Error("REACHED CAD EXPORT");})};
 return createSimulationBridge(kernel as unknown as SolidKernelPort).runStudy(d,s,()=>{});
}

describe("Shoe geometry must match its dimensions",()=>{
 it.each(LAYOUTS)("accepts an untouched, moved and re-opened %s shoe",layout=>{
  const d=JSON.parse(JSON.stringify(shoeDoc(layout))) as Generic3dDocument;
  expect(editedShoeParts(d,d.nodes.shoe)).toEqual([]);
 });
 it("ignores names, visibility and materials",()=>{
  const d=shoeDoc("J");d.nodes["shoe_web-2"]={...part(d,"shoe_web-2"),name:"Renamed",visible:false,materialId:"other"};
  expect(editedShoeParts(d,d.nodes.shoe)).toEqual([]);
 });
 it("names moved, resized, filleted, missing and detached parts",()=>{
  const moved=shoeDoc("J");move(moved,"shoe_web-2",-.06);move(moved,"shoe_web-3",.06);
  expect(editedShoeParts(moved,moved.nodes.shoe)).toEqual(["web-2","web-3"]);
  const sized=shoeDoc("padded"),w=part(sized,"shoe_web");sized.nodes.shoe_web={...w,op:{kind:"box",size:[.25,.3,.01],centered:true}};
  expect(editedShoeParts(sized,sized.nodes.shoe)).toEqual(["Shoe longitudinal web"]);
  const fillet=shoeDoc("A");fillet.nodes.shoe={...fillet.nodes.shoe,modifiers:[{kind:"fillet",radius:.002}]} as typeof fillet.nodes.shoe;
  expect(editedShoeParts(fillet,fillet.nodes.shoe)).toEqual([fillet.nodes.shoe.name]);
  const missing=shoeDoc("J");delete missing.nodes["shoe_web-2"];
  expect(editedShoeParts(missing,missing.nodes.shoe)).toEqual(["web-2 (missing)"]);
  const detached=shoeDoc("J"),u=detached.nodes.shoe_union;if(u.type!=="boolean")throw Error("union");
  detached.nodes.shoe_union={...u,operandIds:u.operandIds.filter(i=>i!=="shoe_web-2")};
  expect(editedShoeParts(detached,detached.nodes.shoe)).toEqual([u.name]);
  const plane=shoeDoc("padded"),id=Object.keys(plane.workplanes).find(k=>JSON.stringify(plane.nodes).includes(k))!;
  plane.workplanes={...plane.workplanes,[id]:{...plane.workplanes[id],origin:[0,0,.01]}};
  expect(editedShoeParts(plane,plane.nodes.shoe)).toHaveLength(1);
 });
 it.each(["shell_5dof","tet10"] as const)("refuses a hand-edited shoe before meshing on %s",async formulation=>{
  const d=shoeDoc("J"),s=study(d,formulation);await expect(run(d,s)).rejects.toThrow("REACHED CAD EXPORT");
  move(d,"shoe_web-2",-.06);
  await expect(run(d,s)).rejects.toThrow(/edited by hand.*web-2.*Rebuild from dimensions/);
 });
 it("refuses shell FE without the shoe load setup, but lets Tet10 solve the drawn solid",async()=>{
  const d=shoeDoc("J");move(d,"shoe_web-2",-.06);
  await expect(run(d,study(d,"shell_5dof",false))).rejects.toThrow(/edited by hand/);
  await expect(run(d,study(d,"tet10",false))).rejects.toThrow("REACHED CAD EXPORT");
 });
 it("refuses the quadratic shoe export for an edited pad or plate",async()=>{
  const d=shoeDoc("padded");move(d,"shoe_g1",.01);d.nodes.shoe={...d.nodes.shoe,transform:{position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}};
  const bridge=createSimulationBridge({exportBRep:vi.fn()} as unknown as SolidKernelPort);
  await expect(bridge.exportQuadraticShoe!(d,"shoe",{} as never)).rejects.toThrow(/edited by hand.*gusset A/);
 });
 it("solves again after the rebuild command",()=>{
  const d=shoeDoc("J");move(d,"shoe_web-2",-.06);
  for(const op of buildRebuildPvCommand(d,d.nodes.shoe,readPvSpecFromNode(d.nodes.shoe)!).forwardOps)if(op.type==="setNode")d.nodes[op.node.id]=op.node;
  expect(editedShoeParts(d,d.nodes.shoe)).toEqual([]);
 });
});
