import {shoePhysicalGussetStation} from "@g3d/core-contracts";
import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {shoeMeshProfile} from "../src/app/shoeMeshProfile";
import {shoeSetup} from "../src/ui/ShoeStudyPanel";
import {shoeShellMesh,shoePlateLevels} from "../../../packages/mesher-gmsh/src/shoeShellMesh";
describe("Source type E shoe authored geometry and conforming shell",()=>{
 it("constructs joined CAD carrier pad and three plates",()=>{
  const s=makeDefaultPvSpec("pipe_shoe"),b=buildPvSolidNodes(s,"shoe"),node=b.nodes.find(n=>n.id==="shoe")!;
  expect(b.nodes.some(n=>n.name==="Conformal arc-length pad")).toBe(true);expect(b.nodes.filter(n=>n.name.startsWith("Shoe end gusset"))).toHaveLength(2);
  const a=shoeSetup(node,"toward",1000);expect(a.constraints.map(x=>x.kind)).toEqual(["fixed","rigid_ring"]);expect(a.loads[0].kind==="force"&&a.loads[0].vectorN).toEqual([0,-1000,0]);
  const profile=shoeMeshProfile(node)!;expect(profile.innerRadiusM).toBeCloseTo(.127255);
  const mesh=shoeShellMesh(profile,{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.025,localJunctionElementSizeM:.01});
  expect(mesh.qualityStats.invertedElementCount).toBe(0);expect(mesh.physicalGroups).toHaveLength(3);expect(new Set(mesh.shellMeta?.elementThicknessesM)).toEqual(new Set([.00927,.01854,.01]));
 });
});

it("uses the physical pad outer radius and source gusset toe, not the centred shell stations",()=>{
 const s=makeDefaultPvSpec("pipe_shoe"),b=buildPvSolidNodes(s,"shoe"),p=shoeMeshProfile(b.nodes.find(n=>n.id==="shoe")!)!;
 const a=shoePhysicalGussetStation(p,.4)!,c=shoePhysicalGussetStation(p,1)!;
 expect(a.radius).toBeCloseTo(.145795,12);expect(a.distanceM).toBeCloseTo(.007416,12);expect(c.distanceM).toBeCloseTo(.01854,12);
 expect(a.point[0]).toBeCloseTo(.625,10);expect(a.point[1]).toBeCloseTo(.1268010018423444,10);expect(a.point[2]).toBeCloseTo(.07195615301541465,10);
 expect(c.point[1]).toBeCloseTo(.12094724238446916,10);expect(c.point[2]).toBeCloseTo(.0814122016935574,10);
 expect(shoePhysicalGussetStation({...p,dimensions:{...p.dimensions,padArcWidthM:.10}},1)).toBeNull();
});
it("grades plate roots independently of the coarse free-end height spacing",()=>{
 const H=.215,local=.003,coarse=.020,q=shoePlateLevels(H,local,coarse);
 const dz=q.slice(1).map((v,i)=>(v-q[i])*H);
 expect(q[0]).toBe(0);expect(q.at(-1)).toBe(1);expect(dz[0]).toBeLessThan(.0036);
 expect(Math.max(...dz)).toBeLessThanOrEqual(coarse+1e-10);expect(Math.min(...dz)).toBeGreaterThan(.001);
 expect(dz.every((v,i)=>i===0||v/dz[i-1]<=1.43)).toBe(true);
 expect(dz.at(-1)).toBeGreaterThan(4*dz[0]);
});
it("resolves both host-wall pad toe read stations outside the pad thickness step",()=>{
 const b=buildPvSolidNodes(makeDefaultPvSpec("pipe_shoe"),"shoe"),p=shoeMeshProfile(b.nodes.find(n=>n.id==="shoe")!)!;
 const mesh=shoeShellMesh(p,{preset:"custom",elementOrder:1,curvatureRefinement:true,formulation:"shell_5dof",maxElementSizeM:.020,localJunctionElementSizeM:.003});
 const t=p.hostThicknessM,R=p.innerRadiusM+t/2,Ro=R+t/2,d=p.dimensions,xc=p.lengthM/2,arc=d.padArcWidthM*R/(2*Ro),xyz=mesh.nodeCoordsF64;
 const found=(a:number,b:number,c:number)=>{for(let i=0;i<xyz.length;i+=3)if(Math.hypot(xyz[i]-a,xyz[i+1]-b,xyz[i+2]-c)<1e-8)return true;return false;};
 for(const f of [.4,1]){const off=d.weldLegM+f*t,q=(arc+off)/R;
  expect(found(xc+d.padLengthM/2+off,R,0)).toBe(true);
  expect(found(xc,R*Math.cos(q),R*Math.sin(q))).toBe(true);
 }
 expect(mesh.qualityStats.invertedElementCount).toBe(0);
});