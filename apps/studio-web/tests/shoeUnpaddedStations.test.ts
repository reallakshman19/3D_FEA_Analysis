import {it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";
import {sampleUnpaddedShoeStress} from "../src/app/unpaddedShoeStress";
import {parseShoeWeldStationPlan,type FeaResultPayload,type ShoeArrangement,type ShoeStudySettings} from "@g3d/core-contracts";
for(const arrangement of ["A","B","E","I","J"] as ShoeArrangement[]){
 it(arrangement+" recovers carrier-only signed toe fields, rejects a nonphysical source datum",()=>{
  const s=makeDefaultPvSpec("pipe_shoe");s.shoe={...s.shoe!,arrangement};const body=buildPvSolidNodes(s,"shoe"),p=shoeMeshProfile(body.nodes.find(n=>n.id==="shoe")!)!;
  const m=unpaddedShoeShellMesh(p,{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.010});
  const a=new Float32Array(m.boundaryTriIndices.length*2),b=new Float32Array(a.length);
  for(let i=0;i<a.length;i+=6){a.set([12e6,5e6,5e6,0,0,0],i);b.set([-12e6,-5e6,-5e6,0,0,0],i);}
  const r={shellElementSurfaceTensors:{top:a,bottom:b}} as FeaResultPayload,study={geometryKey:"test",direction:"across",forceN:1000,unitDirection:[0,0,1]} as ShoeStudySettings;
  const rows=sampleUnpaddedShoeStress(p,study,m,r);expect(rows.length).toBeGreaterThan(2);
  for(const row of rows){expect(row.hotSpotMpa).toBeCloseTo((row.station!.component==="axial"?12:5)*(row.face==="top"?1:-1),5);expect(row.localHotSpotMpa).toBeCloseTo(row.hotSpotMpa!,5);}
  const selected=rows.filter(row=>row.face==="top").slice(0,2).map(row=>row.station!);
  const explicit=sampleUnpaddedShoeStress(p,{...study,stationPlan:parseShoeWeldStationPlan({stations:selected})},m,r);expect(explicit).toHaveLength(4);
  expect(()=>sampleUnpaddedShoeStress(p,{...study,stationPlan:[{...selected[0],toeXM:.001}]},m,r)).toThrow(/toe domain/);
 });
}
