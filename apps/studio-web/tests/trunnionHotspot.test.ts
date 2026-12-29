import {it,expect} from "vitest";
import {hotspotStation} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {hotspotSetup} from "../src/ui/TrunnionHotspotPanel";
const s={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion" as const,trunnionConstruction:"HOLLOW" as const,innerDiameterM:.2287-2*.0278,wallThicknessM:.0278,lengthM:1.46,attachmentStationM:.73,nozzleOdM:.168275,nozzleWallM:.01097,nozzleHeightM:.3,padOdM:0,padUnrolledWidthM:.088,repadThicknessM:.013,padSections:32,designPressurePa:0,corrosionAllowanceM:0};
it("preserves the source signed force and moment axes",()=>{const node=buildPvSolidNodes(s,"EX").nodes.find(n=>n.id==="EX")!;for(const [load,force,moment] of [["FA",[0,1000,0],[0,0,0]],["ML",[0,0,0],[0,0,-1000]],["MC",[0,0,0],[1000,0,0]]] as const){const a=hotspotSetup(node,load,1000,200e9,.3);expect(a.constraints.map(x=>x.kind)).toEqual(["fixed","rigid_ring"]);const w=a.loads[0];expect(w.kind).toBe("wrench");if(w.kind==="wrench"){expect(w.forceN.map(v=>v||0)).toEqual(force);expect(w.momentNm.map(v=>v||0)).toEqual(moment);}}});
it("separates physical solid toe and centered shell stations, including signed C/D",()=>{const a=hotspotStation("ML","u",.4,.1,.028,.084,.078,.013,true),b=hotspotStation("ML","l",.4,.1,.028,.084,.078,.013,true);expect(a.local[0]).toBeCloseTo(-.084-.4*.041,12);expect(a.radius).toBeCloseTo(.127,12);expect(b.radius).toBeCloseTo(.086,12);expect(hotspotStation("FA","u",1,.1,.028,.084,.078,.013,false).local[2]).toBeGreaterThan(0);expect(hotspotStation("MC","u",1,.1,.028,.084,.078,.013,false).local[2]).toBeLessThan(0);});

it("accepts centred unpadded hollow trunnion and keeps the source pressure/station guards",()=>{
 const raw={...s,innerDiameterM:.254-2*.009271,wallThicknessM:.009271,lengthM:.9906,attachmentStationM:.4953,nozzleOdM:.168275,nozzleWallM:.007112,nozzleHeightM:.3556,padUnrolledWidthM:0,repadThicknessM:0};
 const node=buildPvSolidNodes(raw,"U").nodes.find(n=>n.id==="U")!;
 expect(hotspotSetup(node,"MC",1000,200e9,.3).constraints.map(x=>x.kind)).toEqual(["fixed","rigid_ring"]);
 const bad=buildPvSolidNodes({...raw,designPressurePa:1e6},"P").nodes.find(n=>n.id==="P")!;
 expect(()=>hotspotSetup(bad,"MC",1000,200e9,.3)).toThrow(/no pressure/);
});
