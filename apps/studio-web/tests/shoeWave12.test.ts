import {describe,it,expect} from "vitest";
import {shoeArrangementPlates,shoeLineCentroid,shoePlateBounds,type ShoeArrangement} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {unpaddedShoeShellMesh} from "../../../packages/mesher-gmsh/src/unpaddedShoeShellMesh";
describe("Unpadded shoe source geometry",()=>{
 for(const [type,count] of [["A",1],["B",2],["E",3],["I",2],["J",5]] as [ShoeArrangement,number][]){
  it(type+" connected plate plan and exact rigid cap line centroid",()=>{
   const s=makeDefaultPvSpec("pipe_shoe");s.shoe={...s.shoe!,arrangement:type};const plates=shoeArrangementPlates(s.shoe,type);
   expect(plates).toHaveLength(count);
   const b=shoePlateBounds(plates);expect(b.xMin+b.xMax).toBeCloseTo(0,12);expect(b.zMin+b.zMax).toBeCloseTo(0,12);
   const body=buildPvSolidNodes(s,"shoe"),node=body.nodes.find(n=>n.id==="shoe")!;expect(body.nodes.some(n=>n.name==="Conformal arc-length pad")).toBe(false);
   const p=shoeMeshProfile(node)!;const m=unpaddedShoeShellMesh(p,{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.035,localJunctionElementSizeM:.010});
   expect(m.qualityStats.invertedElementCount).toBe(0);expect(m.physicalGroups).toHaveLength(3);
   const e=m.physicalGroups[2].edgeSegments!,xyz=m.nodeCoordsF64;let L=0,x=0,z=0;
   for(let i=0;i<e.length;i+=2){const a=e[i]*3,b=e[i+1]*3,l=Math.hypot(xyz[a]-xyz[b],xyz[a+1]-xyz[b+1],xyz[a+2]-xyz[b+2]);L+=l;x+=l*(xyz[a]+xyz[b])/2;z+=l*(xyz[a+2]+xyz[b+2])/2;}
   const [cx,cz]=shoeLineCentroid(plates);expect(x/L-p.lengthM/2).toBeCloseTo(cx,10);expect(z/L).toBeCloseTo(cz,10);
   if(type==="B"){expect(cx).toBeCloseTo(.040357142857,10);expect(cz).toBeCloseTo(.040357142857,10);}
  });
 }
});
