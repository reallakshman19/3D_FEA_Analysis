import {inspectShellTopology} from "../../../packages/mesher-gmsh/src/shellTopology";
import {bearingShellMesh} from "../../../packages/mesher-gmsh/src/bearingShellMesh";
import {describe,it,expect} from "vitest";
import {meshZoneGeometryKey,zoneDistance,zoneTarget,type MeshRefinementZone,type VolumeMeshPayload} from "@g3d/core-contracts";
import {addZoneFields,activateMeshFields,auditMeshZones} from "../../../packages/mesher-gmsh/src/localMeshZones";
const z:MeshRefinementZone={id:"a",name:"Toe",enabled:true,shape:"sphere",centerM:[0,0,0],radiusM:.1,halfSizeM:[.1,.1,.1],targetSizeM:.02,transitionM:.05,targetNodeId:"n",geometryKey:"x"};
describe("named mesh zones",()=>{
 it("combines user zones and automatic field with minimum precedence",()=>{
 const actions:any[]=[];let count=8;const g={model:{mesh:{field:{add:(t:string)=>{actions.push(["add",t]);return ++count},setNumber:(...v:any[])=>actions.push(v),setNumbers:(...v:any[])=>actions.push(v),setAsBackgroundMesh:(n:number)=>actions.push(["background",n])}}}} as any;
 const tags=[3];expect(addZoneFields(g,[z,{...z,id:"b",shape:"box",targetSizeM:.01}],.1,tags)).toBe(.01);activateMeshFields(g,tags);
 expect(actions).toContainEqual(["add","Ball"]);expect(actions).toContainEqual(["add","Box"]);expect(actions).toContainEqual([11,"FieldsList",[3,9,10]]);expect(actions).toContainEqual(["background",11]);
 expect(zoneTarget(z,[.125,0,0],.1)).toBeCloseTo(.06);expect(zoneTarget(z,[1,0,0],.1)).toBe(.1);
 });
 it("audits actual element edges, and labels empty or coarse zones instead of claiming refinement",()=>{
 const mesh={nodeCoordsF64:new Float64Array([0,0,0,.02,0,0,0,.02,0,0,0,.02]),elementConn:Int32Array.from([0,1,2,3]),elementType:"tet4",elementQuality:Float32Array.from([.8])} as VolumeMeshPayload;
 expect(auditMeshZones(mesh,[z])[0].status).toBe("resolved");expect(auditMeshZones(mesh,[{...z,targetSizeM:.005}])[0].status).toBe("coarse");expect(auditMeshZones(mesh,[{...z,centerM:[1,0,0]}])[0].status).toBe("empty");
 });
 it("uses actual per-triangle shell shape measures, not uniform quality placeholders",()=>{
 const coords=new Float64Array([0,0,0,1,0,0,.5,Math.sqrt(3)/2,0,2,0,0,3,0,0,2,.1,0]);
 const tris=Uint32Array.from([0,1,2,3,4,5]),q=inspectShellTopology(coords,tris);
 expect(q.elementShapes[0]).toBeCloseTo(1);expect(q.elementShapes[1]).toBeLessThan(.2);expect(q.minShape).toBeCloseTo(q.elementShapes[1]);
 });
 it("projects zones conservatively on the conforming bearing shell grid",()=>{
 const p={geometryKey:"x",mode:"prescribed" as const,origin:[0,0,0] as [number,number,number],axis:[0,1,0] as [number,number,number],normal:[0,0,1] as [number,number,number],transverse:[1,0,0] as [number,number,number],innerM:.05,outerM:.06,lengthM:1,footprintLengthM:.1,footprintWidthM:.01,forceN:1000,stiffnessNm3:1e10,gapM:0};
 const zone={...z,centerM:[0,.3,.055] as [number,number,number],radiusM:.04,targetSizeM:.003,transitionM:.012};
 const s={preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.02,localJunctionElementSizeM:.006} as const;
 const a=bearingShellMesh(p,s),b=bearingShellMesh(p,{...s,refinementZones:[zone]});
 expect(b.qualityStats.elementCount).toBeGreaterThan(a.qualityStats.elementCount);
 expect(auditMeshZones(b,[zone])[0].edgeP90M!).toBeLessThan(auditMeshZones(a,[zone])[0].edgeP90M!);
 });
 it("keys zones to CAD geometry not just the visible name",()=>{
 const a={nodes:{n:{type:"primitive",transform:{position:[0,0,0]},op:{kind:"box",size:[1,1,1]}}}},b={nodes:{n:{...a.nodes.n,op:{kind:"box",size:[2,1,1]}}}};
 expect(meshZoneGeometryKey(a,"n")).not.toBe(meshZoneGeometryKey(b,"n"));expect(zoneDistance(z,[.2,0,0])).toBeCloseTo(.1);
 });
});
