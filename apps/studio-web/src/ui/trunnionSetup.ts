import {TRUNNION_BORE_FACE,TRUNNION_LOADS_ID,ZERO_WRC,attachmentGeometryKey,composeTransformMat4,crossVec3,normalizeVec3,parseShoeLoads,shoeBaseLoads,shoeDesign,shoeLoadVectors,subVec3,transformPointMat4,type FeaStudySpec,type ShoeLoads,type SolidNode,type TrunnionSourceLoad,type Vec3} from "@g3d/core-contracts";
import {readPvSpecFromNode} from "./pvPipingBuilder";
import type {PvComponentSpec} from "./pvPipingTypes";
import {buildWrcBenchmarkFaceActions} from "./pvWrcFaceActions";
import {pressedPipe,type ServiceChoice} from "./pipeEnds";
export type TrunnionSetup=Pick<FeaStudySpec,"trunnionHotspot"|"constraints"|"loads">;
/** The dimensions, when this is a trunnion whose toe stresses the app can work out. */
function trunnionSpec(node:SolidNode,E:number,nu:number):PvComponentSpec{
 const s=readPvSpecFromNode(node);
 if(!s||s.kind!=="nozzle_on_shell"||s.hostShape&&s.hostShape!=="CYLINDER"||s.attachmentKind!=="trunnion"||s.trunnionConstruction!=="HOLLOW"||s.additionalAttachments?.length||(s.repadThicknessM>0&&(!s.padUnrolledWidthM||s.padUnrolledWidthM<=s.wallThicknessM+s.repadThicknessM))||Math.abs((s.attachmentStationM??s.lengthM/2)-s.lengthM/2)>1e-8||!(E>0)||!(nu>-1&&nu<.5))throw Error("Use a centred hollow dummy trunnion, unpadded or with adequate developed pad width, and engineering material.");
 return s;
}
const actionKey=(a:Pick<FeaStudySpec,"constraints"|"loads">)=>JSON.stringify([a.constraints,a.loads]);
/** One source force or moment at the pipe, for comparison with published source values. */
export function hotspotSetup(node:SolidNode,load:TrunnionSourceLoad,magnitude:number,E:number,nu:number):TrunnionSetup{
 const s=trunnionSpec(node,E,nu);
 if(!Number.isFinite(magnitude)||magnitude<=0)throw Error("Enter a source load above zero.");
 if(s.designPressurePa>0)throw Error("A single source load takes no pressure. Choose the combined loads to add the design pressure.");
 const w={...ZERO_WRC,[load==="FA"?"P":load==="ML"?"Ml":"Mc"]:load==="ML"?magnitude:-magnitude};const a=buildWrcBenchmarkFaceActions(node.id,s,w,node.transform),wrench=a.loads[0];if(wrench.kind!=="wrench")throw Error("Source cap wrench missing.");
 const actions={constraints:[...a.constraints,{id:"hotspot_rigid_cap",kind:"rigid_ring" as const,targets:wrench.targets}],loads:[{...wrench,id:"hotspot_source_wrench"}]};
 return {...actions,trunnionHotspot:{geometryKey:attachmentGeometryKey(node),actionKey:actionKey(actions),load,magnitude,elasticModulusPa:E,poissonsRatio:nu}};
}
/** Real loads on the rigid trunnion end, all acting together, with the pressure and the reduced wall on request.
 * Signs are those of the shoe: W pushes toward the pipe, ML and MC tilt the same way as WL and WC. */
export function trunnionLoadSetup(node:SolidNode,given:Partial<ShoeLoads>,service:ServiceChoice,E:number,nu:number):TrunnionSetup{
 const s=trunnionSpec(node,E,nu),design=shoeDesign(node.metadata),t=service.reducedWall?design.wallM:design.nominalM,ro=s.innerDiameterM/2+s.wallThicknessM,ri=ro-t;
 if(!(t>0))throw Error("Corrosion allowance and mill tolerance use up the whole pipe wall.");
 if(service.pressure&&!(design.pressurePa>0))throw Error("Enter the design pressure in Model first.");
 const loads=parseShoeLoads(given,s.nozzleHeightM,Boolean(service.pressure),"trunnion"),onEnd=shoeBaseLoads(loads,s.nozzleHeightM);
 const a=buildWrcBenchmarkFaceActions(node.id,{...s,innerDiameterM:2*ri,wallThicknessM:t},ZERO_WRC,node.transform),wrench=a.loads[0],clamps=a.constraints[0];
 if(wrench.kind!=="wrench"||clamps.kind!=="fixed")throw Error("Trunnion end or pipe ends missing.");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),q=(s.attachmentAngleDeg??0)*Math.PI/180;
 const axis=dir([1,0,0]),up=dir([0,Math.cos(q),Math.sin(q)]),{force,moment}=shoeLoadVectors(onEnd,axis,up,crossVec3(axis,up)),[left,right]=clamps.targets;
 const pressed=service.pressure?pressedPipe("trunnion",{left,right,origin:p([0,0,0]),axis,innerRadiusM:ri,wallM:t,lengthM:s.lengthM,
  bore:x=>({nodeId:node.id,kind:"face",entityId:TRUNNION_BORE_FACE,signature:`pt:${p([s.lengthM/2,-ri*Math.cos(q),-ri*Math.sin(q)]).join(",")}|n:${up.join(",")}|tol:${.9*t}${x}`})},design.pressurePa,service.pressure):undefined;
 const actions:Pick<FeaStudySpec,"constraints"|"loads">={constraints:[...(pressed?pressed.constraints:[{...clamps,id:"trunnion_end_clamps"}]),{id:"trunnion_rigid_end",kind:"rigid_ring",targets:wrench.targets}],
  loads:[...([...force,...moment].some(v=>v!==0)?[{...wrench,id:TRUNNION_LOADS_ID,forceN:force,momentNm:moment}]:[]),...(pressed?[pressed.load]:[])]};
 return {...actions,trunnionHotspot:{geometryKey:attachmentGeometryKey(node),actionKey:actionKey(actions),load:"COMBINED",magnitude:Math.hypot(...force),elasticModulusPa:E,poissonsRatio:nu,loads,...(t===design.nominalM?{}:{wallM:t}),...(pressed?{pressure:pressed.pressure}:{})}};
}
