import {radialThermalMesh} from "../../../packages/mesher-gmsh/src/radialThermalMesh";
import {describe,it,expect} from "vitest";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {spoolClamp} from "../src/ui/SpoolRestraintPanel";
describe("Wave 3 explicit shell controls",()=>{
 it("closed trunnion retains the carrier at the exact shared saddle, including all end rings",()=>{
 const p={origin:[0,0,0] as [number,number,number],hostAxis:[1,0,0] as [number,number,number],attachmentAxis:[0,1,0] as [number,number,number],stationM:.4953,hostOuterRadiusM:.127,hostThicknessM:.00635,attachmentOuterRadiusM:.05715,attachmentThicknessM:.0060198,trunnionProjectionM:.3556};
 const mesh=trunnionShellMesh(p,{preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.03,localJunctionElementSizeM:.006});
 expect(mesh.qualityStats.invertedElementCount).toBe(0);expect(mesh.physicalGroups.every(g=>g.nodeIndices.length>20)).toBe(true);
 const xyz=mesh.nodeCoordsF64;let centre=false;for(let i=0;i<xyz.length;i+=3)if(Math.abs(xyz[i]-p.stationM)<1e-8&&Math.abs(xyz[i+1]-(p.hostOuterRadiusM-p.hostThicknessM/2))<1e-8&&Math.abs(xyz[i+2])<1e-8)centre=true;
 expect(centre).toBe(true);
 const t=[...new Set(mesh.shellMeta?.elementThicknessesM)];expect(t).toContain(p.hostThicknessM);expect(t).toContain(p.attachmentThicknessM);
 });
 it("large dummy trunnion extends to the curved carrier saddle without perforation",()=>{
 const spec={...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.2286,wallThicknessM:.0127,lengthM:.9906,attachmentStationM:.4953,attachmentKind:"trunnion" as const,trunnionConstruction:"HOLLOW" as const,nozzleOdM:.2032,nozzleWallM:.0081788,nozzleHeightM:.3556,padOdM:0,repadThicknessM:0};
 const built=buildPvSolidNodes(spec,"tr");
 const att=built.nodes.find(n=>n.id==="tr_att");
 expect(att?.type).toBe("primitive");
 if(att?.type!=="primitive"||att.op.kind!=="cylinder")throw Error("Expected cylindrical attachment");
 expect(att.transform.position[1]-att.op.height/2).toBeCloseTo(0,10);
 const sub=built.nodes.find(n=>n.id==="tr");expect(sub?.type).toBe("boolean");
 if(sub?.type==="boolean")expect(sub.operandIds.some(x=>x.endsWith("_n_bore"))).toBe(false);
 });
 it("thick radial thermal visualization verifies actual CAD volume and envelope",()=>{
 const p={geometryKey:"w",origin:[0,-.025,0] as [number,number,number],axis:[0,1,0] as [number,number,number],innerM:.1,outerM:.2,lengthM:.05,conductivityWmK:1000,insideC:100,outsideC:0,layers:64};
 const vol=Math.PI*(.2**2-.1**2)*.05,g={model:{occ:{getMass:()=>({mass:vol}),getCenterOfMass:()=>({x:0,y:0,z:0})},getBoundingBox:()=>({xmin:-.2,ymin:-.025,zmin:-.2,xmax:.2,ymax:.025,zmax:.2})}} as any;
 const s={preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.02} as const;
 const mesh=radialThermalMesh(g,1,p,s);expect(mesh.qualityStats.invertedElementCount).toBe(0);
 for(let i=0;i<mesh.nodeCoordsF64.length;i+=3)expect(Math.hypot(mesh.nodeCoordsF64[i],mesh.nodeCoordsF64[i+2])).toBeCloseTo(.15,10);
 g.model.occ.getMass=()=>({mass:vol*2});expect(()=>radialThermalMesh(g,1,p,s)).toThrow(/volume or envelope/);
 });
 it("short radial thermal spool preserves entered 50 mm CAD length",()=>{
 const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:1,wallThicknessM:.02,lengthM:.05},"thermal").nodes[0];
 expect(node.type).toBe("primitive");
 if(node.type!=="primitive"||node.op.kind!=="revolve")throw Error("Expected actual revolved spool");
 const ys=node.op.profile2d.map(p=>p[1]);expect(Math.max(...ys)-Math.min(...ys)).toBeCloseTo(.05,12);
 });
 it("spool clamp uses a physical annular end face, with both ends as explicit option",()=>{
 const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.1082,wallThicknessM:.00305,lengthM:2},"p").nodes[0];
 expect(spoolClamp(node,"start").targets.map(t=>t.entityId)).toEqual([970001]);
 expect(spoolClamp(node,"both").targets.map(t=>t.entityId)).toEqual([970001,970002]);
 });
});
