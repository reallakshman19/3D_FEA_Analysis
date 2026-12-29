import {describe,it,expect} from "vitest";
import {buildPvScenarioPreset} from "../src/ui/pvPipingBuilder";
import {adviseMissingWrcStations} from "../src/ui/wrcPhysicalStationAdvice";
import {attachmentGeometryKey,type FeaResultPayload,type VolumeMeshPayload} from "@g3d/core-contracts";
describe("physical WRC missing-station advisor",()=>{
 it("proposes one geometry-bound local zone, but holds existing or too-small zones",()=>{
  const {document:doc,study}=buildPvScenarioPreset("pv_wrc537_ex1"),id=study.targetNodeIds[0];study.meshSettings.useWrcPolarBenchmark=false;study.meshSettings.minElementSizeM=.001;study.meshSettings.maxElementSizeM=.1;
  const key=()=>JSON.stringify([attachmentGeometryKey(doc.nodes[id]),study.constraints,study.loads,study.meshSettings]);
  const result={dofCount:10000,wrcPhysicalStations:{schema:"wrc-physical-stations/1",method:"general-shell",location:"ATTACHMENT",pressureMode:"external-only",key:key(),notes:[],rows:[{location:"Au",samples:[null,null],targetPointsM:[[1,.5,0],[1.02,.5,0]],point:null}]}} as unknown as FeaResultPayload;
  const mesh={qualityStats:{elementCount:1000}} as VolumeMeshPayload;
  const a=adviseMissingWrcStations(doc,study,id,mesh,result)!;expect(a.kind).toBe("zone");expect(a.zone?.targetSizeM).toBeCloseTo(.0048);expect(a.zone?.targetNodeId).toBe(id);
  study.meshSettings.refinementZones=[a.zone!];result.wrcPhysicalStations!.key=key();expect(adviseMissingWrcStations(doc,study,id,mesh,result)?.kind).toBe("inspect");
  study.meshSettings.refinementZones=[];study.meshSettings.minElementSizeM=.01;result.wrcPhysicalStations!.key=key();expect(adviseMissingWrcStations(doc,study,id,mesh,result)?.kind).toBe("inspect");
 });
});
