import {describe,it,expect} from "vitest";
import createGmsh from "@loumalouomega/gmsh-wasm";
import {meshQuadraticCad} from "../../../packages/mesher-gmsh/src/quadraticCad";
import {disposeGmshWasm} from "../../../packages/mesher-gmsh/src/gmshRuntime";
describe("direct Gmsh CAD block route",()=>{
 it("reimports real box and prism BReps, binds every exterior quadratic face and refuses a periodic cylinder",async()=>{
  const g=await createGmsh();g.initialize();g.option.setNumber("General.Terminal",0);
  const read=(p:string)=>{const bytes=g.FS.readFile(p);if(typeof bytes==="string")throw Error("Expected binary BRep bytes");return bytes;};
  try{
   g.model.add("box");g.model.occ.addBox(0,0,0,.2,.3,.4);g.model.occ.synchronize();g.write("/box.brep");
   const box=await meshQuadraticCad(read("/box.brep"),2);expect(box.status,box.reason).toBe("mesh_only");expect(box.mesh?.cells).toHaveLength(8);
   expect(Object.keys(box.mesh!.boundaryByCadFace)).toHaveLength(6);expect(box.mesh!.topology.boundaryFaces).toBe(24);expect(box.blocks[0].volumeM3).toBeCloseTo(.024,10);
   g.clear();g.model.add("prism");const p=[[0,0,0],[.2,0,0],[.05,.3,0]].map(x=>g.model.occ.addPoint(x[0],x[1],x[2],.5));const c=p.map((a,i)=>g.model.occ.addLine(a,p[(i+1)%3]));const f=g.model.occ.addPlaneSurface([g.model.occ.addCurveLoop(c)]);g.model.occ.extrude([2,f],0,0,.4,[1],[],true);g.model.occ.synchronize();g.write("/prism.brep");
   const prism=await meshQuadraticCad(read("/prism.brep"),1);expect(prism.status,prism.reason).toBe("mesh_only");expect(prism.mesh?.cells).toHaveLength(1);expect(prism.mesh?.cells[0].kind).toBe("wedge15");expect(Object.keys(prism.mesh!.boundaryByCadFace)).toHaveLength(5);
   g.clear();g.model.add("cylinder");g.model.occ.addCylinder(0,0,0,0,0,.4,.1);g.model.occ.synchronize();g.write("/cylinder.brep");const cylinder=await meshQuadraticCad(read("/cylinder.brep"),2);expect(cylinder.status).toBe("partition_required");expect(cylinder.mesh).toBeUndefined();expect(cylinder.blocks[0].kind).toBeNull();
  }finally{g.finalize();disposeGmshWasm();}
 },30000);
});
