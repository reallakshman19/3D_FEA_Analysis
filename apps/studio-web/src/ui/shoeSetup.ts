import {SHOE_BORE_FACE,SHOE_FORCE_ID,SHOE_MOMENT_ID,SHOE_PRESSURE_ID,attachmentGeometryKey,composeTransformMat4,parseShoeLoads,shoeBaseLoads,shoeDesign,shoeEndStretch,shoeLoadVectors,shoeSingleCase,transformPointMat4,normalizeVec3,subVec3,parseShoe,shoePlates,type FeaConstraint,type FeaLoad,type ShoeLoads,type ShoePressure,type ShoeWeldStation,type SolidNode,type FeaStudySpec,type Vec3} from "@g3d/core-contracts";
/** What the FE model takes from the shoe's design data. Nothing here means the drawn wall and no pressure. */
export interface ShoeServiceChoice{reducedWall?:boolean;pressure?:{endThrust:boolean;material:{youngsModulusPa:number;poissonsRatio:number}}}
/** Both pipe ends held, the shoe base rigid, and the given forces, moments and pressure on it. */
export function shoeSetup(node:SolidNode,given:Partial<ShoeLoads>,stationPlan?:ShoeWeldStation[],service:ShoeServiceChoice={}):Pick<FeaStudySpec,"shoeStudy"|"loads"|"constraints">{
 const m=node.metadata;if(m?.pvKind!=="pipe_shoe")throw Error("Select a physical pipe shoe.");
 const d=parseShoe(m.pvShoe),design=shoeDesign(m),ro=Number(m.pvIdM)/2+design.nominalM,t=service.reducedWall?design.wallM:design.nominalM,ri=ro-t,L=Number(m.pvLengthM);
 if(!(t>0))throw Error("Corrosion allowance and mill tolerance use up the whole pipe wall.");
 if(service.pressure&&!(design.pressurePa>0))throw Error("Enter the design pressure in Model first.");
 const loads=parseShoeLoads(given,d.heightM,Boolean(service.pressure)),onBase=shoeBaseLoads(loads,d.heightM),single=service.pressure?null:shoeSingleCase(onBase);
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),tol=Math.min(t,...(d.arrangement==="PARTS"?shoePlates(d).map(p=>p.thicknessM):[d.webThicknessM,d.gussetThicknessM]))*.15;
 const face=(entityId:number,point:Vec3,n:Vec3,extra="",tolerance=tol)=>({nodeId:node.id,kind:"face" as const,entityId,signature:`pt:${p(point).join(",")}|n:${dir(n).join(",")}|tol:${tolerance}${extra}`});
 const left=face(950001,[0,0,ri+t/2],[-1,0,0]),right=face(950002,[L,0,ri+t/2],[1,0,0]),base=face(950003,[L/2,ro+d.heightM,0],[0,1,0]);
 const axis=dir([1,0,0]),up=dir([0,1,0]),across=dir([0,0,1]),{force,moment}=shoeLoadVectors(onBase,axis,up,across),size=Math.hypot(...force);
 // A single force keeps its own axis, so a reversed force reports a reversed movement.
 const unitDirection:Vec3=single?.direction==="toward"?dir([0,-1,0]):single?.direction==="along"?axis:single?.direction==="across"?across:size>0?force.map(x=>x/size) as Vec3:[0,0,0];
 const direction=single?.direction??"combined",forceN=size===0?0:single?single.value:size;
 const constraints:FeaConstraint[]=[],all:FeaLoad[]=[...(size>0?[{id:SHOE_FORCE_ID,kind:"force" as const,targets:[base],vectorN:force}]:[]),...(moment.some(x=>x!==0)?[{id:SHOE_MOMENT_ID,kind:"wrench" as const,targets:[base],forceN:[0,0,0] as Vec3,momentNm:moment}]:[])];
 let pressure:ShoePressure|undefined;
 if(service.pressure){
  const {endThrust,material:{youngsModulusPa,poissonsRatio}}=service.pressure,pressurePa=design.pressurePa;
  const stretchM=endThrust?shoeEndStretch(ri,t,L,pressurePa,youngsModulusPa,poissonsRatio):0,origin=p([0,0,0]);
  // The mesher proves the bore by its area. Straight edges of coarse elements cut inside the round
  // bore, so the later check only has to tell the bore from the outside surface.
  pressure={pressurePa,endThrust,stretchM,youngsModulusPa,poissonsRatio};
  all.push({id:SHOE_PRESSURE_ID,kind:"pressure",pressurePa,targets:[face(SHOE_BORE_FACE,[L/2,-ri,0],[0,1,0],`|cylinder:${ri},${ri+t/2}|axis:${axis.join(",")}|origin:${origin.join(",")}`,.9*t)]});
  // Half the stretch at each end leaves the shoe, in the middle, where it is.
  constraints.push({id:"shoe_end_guides",kind:"cylindrical",targets:[left,right],axisOrigin:origin,axisDir:axis,fixAxial:false,fixTangential:true,fixRadial:false},
   {id:"shoe_end_start",kind:"prescribed",targets:[left],direction:axis,valueM:-stretchM/2},{id:"shoe_end_far",kind:"prescribed",targets:[right],direction:axis,valueM:stretchM/2});
 }else constraints.push({id:"shoe_end_clamps",kind:"fixed",targets:[left,right]});
 constraints.push({id:"shoe_base_rigid",kind:"rigid_ring",targets:[base]});
 return {shoeStudy:{geometryKey:attachmentGeometryKey(node),direction,forceN,unitDirection,loads,...(stationPlan?.length?{stationPlan}:{}),...(t===design.nominalM?{}:{wallM:t}),...(pressure?{pressure}:{})},constraints,loads:all};
}
