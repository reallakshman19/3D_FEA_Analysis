import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {hotspotSetup} from "../src/ui/TrunnionHotspotPanel";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
import {stationAlignedRingOffsets} from "../../../packages/mesher-gmsh/src/stationAlignedRings";
import {proposeMeshRefinement,signedSourceError} from "../src/ui/meshRefinementAdvice";
import type {FeaStudySpec,FeaResultPayload,Generic3dDocument,VolumeMeshPayload} from "@g3d/core-contracts";
const s={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion" as const,trunnionConstruction:"HOLLOW" as const,innerDiameterM:.2287-2*.0278,wallThicknessM:.0278,lengthM:1.46,attachmentStationM:.73,nozzleOdM:.168275,nozzleWallM:.01097,nozzleHeightM:.3,padOdM:0,padUnrolledWidthM:.088,repadThicknessM:.013,padSections:64,designPressurePa:0,corrosionAllowanceM:0};
const node=buildPvSolidNodes(s,"EX").nodes.find(n=>n.id==="EX")!,doc={nodes:{EX:node}} as unknown as Generic3dDocument;
const settings={preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.02,localJunctionElementSizeM:.003} as const;
const study={id:"test",targetNodeIds:["EX"],analysisType:"linear_static",meshSettings:settings,...hotspotSetup(node,"FA",1000,200e9,.3)} as unknown as FeaStudySpec;
describe("local mesh advisor (source geometry, explicit opt-in)",()=>{
 it("anchors weld toe, both stress stations and pad edge exactly without tiny remainder intervals",()=>{
 const keys=stationAlignedRingOffsets(.005485,.088,.0278,.013,.003);
 for(const d of [.005485,.005485+.4*.0408,.005485+.0408,.093485,.093485+.4*.0278,.093485+.0278])expect(keys.some(x=>Math.abs(x-d)<1e-12)).toBe(true);
 expect(Math.max(...keys.slice(1).map((x,i)=>x-keys[i]))).toBeLessThanOrEqual(.003000001);expect(Math.min(...keys.slice(1).map((x,i)=>x-keys[i]))).toBeGreaterThan(.001);
 });
 it("preserves default geometry and improves measured shape on the EX geometry",()=>{
 const p={...nozzleMeshProfile(node)!,trunnionProjectionM:.3},legacy=trunnionShellMesh(p,settings),same=trunnionShellMesh(p,{...settings,alignTrunnionStressRings:false}),next=trunnionShellMesh(p,{...settings,alignTrunnionStressRings:true});
 expect(legacy.nodeCoordsF64).toEqual(same.nodeCoordsF64);expect(legacy.boundaryTriIndices).toEqual(same.boundaryTriIndices);
 expect(next.qualityStats.invertedElementCount).toBe(0);expect(next.qualityStats.minScaledJacobian).toBeGreaterThan(legacy.qualityStats.minScaledJacobian);
 expect(next.physicalGroups.map(g=>g.name)).toEqual(legacy.physicalGroups.map(g=>g.name));expect([...new Set(next.shellMeta?.elementThicknessesM)].sort()).toEqual([...new Set(legacy.shellMeta?.elementThicknessesM)].sort());
 console.log("EX mesh quality",legacy.qualityStats,next.qualityStats);
 });
 it("responds to a matched source discrepancy without automatically altering the study",()=>{
 const result={studyId:"test",trunnionHotspotResult:{key:JSON.stringify(study.trunnionHotspot),method:"centred-shell",load:"FA",rows:[{location:"Cu",hotSpotMpa:.02753,rawHotSpotMpa:.0279,samples:[]}]}} as unknown as FeaResultPayload;
 const a=proposeMeshRefinement(doc,study,"EX",undefined,result,undefined,{location:"Cu",mpa:.031946654674741476});
 expect(a[0].kind).toBe("ring");expect(a[0].reason).toContain("-13.83%");expect(a[0].reason).toContain("0.02790");expect(study.meshSettings.alignTrunnionStressRings).toBeUndefined();
 expect(signedSourceError(.01,0)).toBeNull();
 });
 it("does not propose refinement after memory refusal or invalid elements",()=>{
 expect(proposeMeshRefinement(doc,study,"EX",null,null,"MEMORY_LIMIT")[0].kind).toBe("inspect");
 const mesh={qualityStats:{elementCount:1,nodeCount:3,minScaledJacobian:0,maxAspectRatio:100,invertedElementCount:1}} as VolumeMeshPayload;
 expect(proposeMeshRefinement(doc,study,"EX",mesh)[0].title).toMatch(/Invalid/);
 });
 it("creates a bounded geometry-keyed zone from a measured stress discontinuity and prevents duplicates",()=>{
 const st={...study,trunnionHotspot:undefined,meshSettings:{...settings,formulation:"tet10"}} as FeaStudySpec;
 const mesh={nodeCoordsF64:new Float64Array([0,0,0,.01,0,0,0,.01,0,0,0,.01]),elementConn:new Int32Array([0,1,2,3]),elementType:"tet4",qualityStats:{elementCount:1,nodeCount:4,minScaledJacobian:.8,maxAspectRatio:2,invertedElementCount:0}} as VolumeMeshPayload;
 const result={studyId:"test",maxVonMisesPa:10e6,nodalStressErrorPaF32:Float32Array.from([0,2e6,0,0])} as FeaResultPayload;
 const a=proposeMeshRefinement(doc,st,"EX",mesh,result)[0];expect(a.kind).toBe("zone");expect(a.zone?.centerM).toEqual([.01,0,0]);expect(a.zone?.targetSizeM).toBeCloseTo(.75*Math.sqrt(2)*.01);expect(a.zone?.targetNodeId).toBe("EX");
 expect(proposeMeshRefinement(doc,{...st,meshSettings:{...st.meshSettings,refinementZones:[a.zone!]}}, "EX",mesh,result)[0].kind).toBe("inspect");
 const existing={...a.zone!,targetSizeM:a.zone!.targetSizeM*2};
 const audited={...mesh,meshZoneAudit:[{zoneId:existing.id,zoneKey:"x",name:existing.name,requestedSizeM:existing.targetSizeM,elements:1,edgeP90M:existing.targetSizeM*2,edgeMaxM:existing.targetSizeM*2,minShape:.8,status:"coarse" as const}]};
 expect(proposeMeshRefinement(doc,{...st,meshSettings:{...st.meshSettings,refinementZones:[existing]}}, "EX",audited,result)[0].title).toBe("Existing local zone is not resolved");
 });
});

it("proposes another local interval only with acceptable actual shape, a source miss and room above minimum",()=>{
 const st={...study,meshSettings:{...settings,alignTrunnionStressRings:true,minElementSizeM:.002}};
 const mesh={qualityStats:{elementCount:20160,nodeCount:10110,minScaledJacobian:.112,maxAspectRatio:15.47,invertedElementCount:0}} as VolumeMeshPayload;
 const makeResult=(raw:number)=>({studyId:"test",dofCount:60660,trunnionHotspotResult:{key:JSON.stringify(st.trunnionHotspot),method:"centred-shell",load:"FA",rows:[{location:"Cu",hotSpotMpa:.03383,rawHotSpotMpa:raw,samples:[]}]}} as unknown as FeaResultPayload);
 const ref={location:"Cu",mpa:.031946654674741476};
 expect(proposeMeshRefinement(doc,st,"EX",mesh,makeResult(.034),undefined,ref).find(a=>a.kind==="ring-size")?.localSizeM).toBeCloseTo(.0025);
 expect(proposeMeshRefinement(doc,st,"EX",mesh,makeResult(.032),undefined,ref).some(a=>a.kind==="ring-size")).toBe(false);
 expect(proposeMeshRefinement(doc,{...st,meshSettings:{...st.meshSettings,minElementSizeM:.003}},"EX",mesh,makeResult(.034),undefined,ref).some(a=>a.kind==="ring-size")).toBe(false);
});
