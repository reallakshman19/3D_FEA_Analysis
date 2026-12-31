import {describe,it,expect} from "vitest";
import {padEdgeAngle,type CylindricalNozzleMeshProfile,type FeaResultPayload,type FeaStudySpec,type SolidNode,type TrunnionHotspotSettings,type VolumeMeshPayload} from "@g3d/core-contracts";
import {trunnionToeBalls} from "../../../packages/mesher-gmsh/src/trunnionMeshField";
import {padEdgeStation,sampleTrunnionHotspots} from "../src/app/trunnionHotspotSampling";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {pipeEndPull} from "../src/app/shoeEndPull";
import {trunnionLoadReport} from "../src/ui/shoeLoadReport";
import {trunnionLoadSetup} from "../src/ui/trunnionSetup";
import {trunnionElements,coarserThanChecked,trunnionMeshFor,trunnionSize} from "../src/ui/trunnionStressMesh";
import {toePlaceLabel} from "../src/ui/TrunnionHotspotPanel";
const E=200e9,NU=.3,R=.136525,T=.00927,A=.08415,W=.06,q={pipeRadiusM:R,wallM:T,trunnionRadiusM:A,padM:T,padWidthM:W};
const node=(padUnrolledWidthM=W):SolidNode=>buildPvSolidNodes({...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion",trunnionConstruction:"HOLLOW",innerDiameterM:2*(R-T),wallThicknessM:T,lengthM:1.2,attachmentStationM:.6,nozzleOdM:2*A,nozzleWallM:.00711,nozzleHeightM:.2,padOdM:0,padUnrolledWidthM,repadThicknessM:padUnrolledWidthM?T:0,designPressurePa:0,corrosionAllowanceM:0},"T").nodes.find(n=>n.id==="T")!;
const setup=(n:SolidNode)=>trunnionLoadSetup(n,{W:1000},{reducedWall:false},E,NU).trunnionHotspot!;
const turn=padEdgeAngle(A,W,R+T);
/** Small Tet10 blocks of plain pipe wall just beyond the pad edge at the four places, moved evenly:
 * `along` strain on the pipe axis and `round` in every direction across it. */
function wall(along:number,round:number){
 const xyz:number[]=[],conn:number[]=[],tri:number[]=[],owner:number[]=[],ids=new Map<string,number>(),N=9;
 const block=(x0:number,x1:number,a0:number,a1:number)=>{
  const pos=(u:number[])=>{const x=x0+(x1-x0)*u[0]/N,a=a0+(a1-a0)*u[1]/N,r=R-T+T*u[2]/5;return [x,r*Math.cos(a),r*Math.sin(a)];};
  const at=(p:number[])=>{const k=p.map(v=>v.toFixed(8)).join();let i=ids.get(k);if(i===undefined){i=xyz.length/3;ids.set(k,i);xyz.push(...p);}return i;},mid=(a:number[],b:number[])=>a.map((v,k)=>(v+b[k])/2);
  for(let i=0;i<N;i++)for(let j=0;j<N;j++)for(let k=0;k<5;k++)for(const [a,b] of [[[1,0,0],[1,1,0]],[[1,1,0],[0,1,0]],[[0,1,0],[0,1,1]],[[0,1,1],[0,0,1]],[[0,0,1],[1,0,1]],[[1,0,1],[1,0,0]]]){
   let u=[[0,0,0],a,b,[1,1,1]].map(v=>[v[0]+i,v[1]+j,v[2]+k]);const p=u.map(pos),[e,f,g]=[1,2,3].map(n=>p[n].map((v,m)=>v-p[0][m])),det=e[0]*(f[1]*g[2]-f[2]*g[1])-e[1]*(f[0]*g[2]-f[2]*g[0])+e[2]*(f[0]*g[1]-f[1]*g[0]);if(det<0)u=[u[0],u[2],u[1],u[3]];
   const c=u.map(v=>at(pos(v)));conn.push(...c,...[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]].map(([m,n])=>at(pos(mid(u[m],u[n])))));
   for(const s of [0,5]){const on=u.flatMap((v,m)=>v[2]===s?[c[m]]:[]);if(on.length===3){tri.push(...on);owner.push(conn.length/10-1);}}
  }
 };
 const far=.6+A+W;block(far,far+.02,-.06,.06);block(1.2-far-.02,1.2-far,-.06,.06);block(.592,.608,turn,turn+.15);block(.592,.608,-turn-.15,-turn);
 const u=Float32Array.from(xyz.map((v,i)=>v*(i%3?round:along)));
 return {mesh:{elementType:"tet10",elementConn:Int32Array.from(conn),nodeCoordsF64:Float64Array.from(xyz),boundaryTriIndices:Uint32Array.from(tri),boundaryTriToElement:Uint32Array.from(owner),physicalGroups:[]} as unknown as VolumeMeshPayload,result:{nodalDisplacementF32:u} as unknown as FeaResultPayload};
}
describe("stress at the outer edge of a trunnion pad",()=>{
 it("reads in pipe walls beyond the edge, straight away from the pad",()=>{
  const [a,b,c,d]=(["A","B","C","D"] as const).map(p=>padEdgeStation(p,"u",.4,q));
  expect(a.local[0]).toBeCloseTo(-(A+W+.4*T),12);expect(b.local[0]).toBeCloseTo(A+W+.4*T,12);expect(a.direction).toEqual([1,0,0]);expect([a,b,c,d].map(s=>s.location)).toEqual(["EAu","EBu","ECu","EDu"]);
  expect(Math.atan2(c.local[2],c.local[1])).toBeCloseTo(turn+.4*T/R,12);expect(d.local[2]).toBeCloseTo(-c.local[2],12);expect(Math.hypot(...c.local)).toBeCloseTo(R,12);expect(padEdgeStation("C","l",1,q).radius).toBeCloseTo(R-T,12);
  expect(c.direction[1]*c.local[1]+c.direction[2]*c.local[2]).toBeCloseTo(0,12);
 });
 it("gives the exact stress of an evenly strained pipe wall",()=>{
  const n=node(),{mesh,result}=wall(1e-4,.4e-4),r=sampleTrunnionHotspots(n,setup(n),mesh,result,"linear_static"),lame=E*NU/((1+NU)*(1-2*NU)),mu=E/2/(1+NU),even=lame*1.8e-4;
  expect(r.rows).toHaveLength(16);const edge=r.rows.slice(8);expect(edge.map(v=>v.location)).toEqual(["EAu","EAl","EBu","EBl","ECu","ECl","EDu","EDl"]);
  for(const v of edge){expect(v.samples.map(s=>s?.recoveryMethod)).toEqual(["tet10-smooth-fit","tet10-smooth-fit"]);expect(v.samples[1]!.distanceM).toBeCloseTo(T,12);expect(v.hotSpotMpa!).toBeCloseTo((even+2*mu*(/[AB]/.test(v.location)?1e-4:.4e-4))/1e6,1);}
  expect(r.rows[0].hotSpotMpa).toBeNull();expect(trunnionLoadReport(setup(n),r)).toContain("beyond the outer edge of the pad");
 });
 it("reads the weld alone without a pad, for one source load and in a shell",()=>{
  const {mesh,result}=wall(1e-4,0),rows=(n:SolidNode,s:TrunnionHotspotSettings,m=mesh)=>sampleTrunnionHotspots(n,s,m,result,"linear_static").rows.length;
  expect(rows(node(0),setup(node(0)))).toBe(8);expect(rows(node(),{...setup(node()),load:"FA"})).toBe(2);expect(rows(node(),setup(node()),{...mesh,shellMeta:{isShellMesh:true}} as VolumeMeshPayload)).toBe(8);
 });
 it("refines the pipe wall beyond the edge and leaves room for it",()=>{
  const p={origin:[0,0,0],hostAxis:[1,0,0],attachmentAxis:[0,1,0],stationM:.6,hostOuterRadiusM:R,hostThicknessM:T,attachmentOuterRadiusM:A,padUnrolledWidthM:W,padThicknessM:T} as unknown as CylindricalNozzleMeshProfile;
  const plain=trunnionToeBalls(p,.015),more=trunnionToeBalls({...p,padEdgeRefinement:true},.015),added=more.filter(b=>!plain.some(o=>o.centre.every((v,k)=>v===b.centre[k])));
  const places=added.filter(b=>b.sizeM<T),band=added.filter(b=>b.sizeM>T);expect(places).toHaveLength(8);
  for(const b of places){const c=b.centre.map((v,k)=>k?v:v-.6),beyond=Math.max((Math.abs(c[0])-A-W)/T,(Math.abs(Math.atan2(c[2],c[1]))-turn)*R/T);expect(beyond).toBeGreaterThan(.3);expect(beyond).toBeLessThan(1);}
  // The band lies beside the trunnion, where the pipe bends along the pad edge.
  expect(band.length).toBeGreaterThan(8);for(const b of band){expect(Math.abs(b.centre[2])).toBeGreaterThan(.5*R*Math.sin(turn));expect(Math.hypot(b.centre[1],b.centre[2])).toBeCloseTo(R-T/2,12);}expect(trunnionToeBalls({...p,padUnrolledWidthM:0,padEdgeRefinement:true},.015)).toEqual(trunnionToeBalls({...p,padUnrolledWidthM:0},.015));
  const n=node(),one=trunnionSize(n)!,all=trunnionSize(n,undefined,true)!;expect(trunnionElements(all,.015,.04)).toBeGreaterThan(trunnionElements(one,.015,.04)+2000);expect(trunnionSize(node(0),undefined,true)!).not.toHaveProperty("padEdgeM");
  // Counts of real meshes that are read at the edge too: wall, toe size, plain size, elements.
  for(const [wallM,toe,far,count] of [[.00611,.02,.0295,27343],[.00927,.0155,.04,28128]])expect(trunnionElements({...all,wallM},toe,far)/count).toBeGreaterThan(.95);
  const mesh=(load:"FA"|"COMBINED")=>trunnionMeshFor(n,{trunnionHotspot:{...setup(n),load},meshSettings:{preset:"standard",elementOrder:2,formulation:"tet10"}} as unknown as FeaStudySpec)!;expect(mesh("COMBINED").maxElementSizeM!).toBeGreaterThanOrEqual(mesh("FA").maxElementSizeM!);
 });
 it("says when the pipe is too large for a mesh as fine as the checked ones",()=>{
  const of=(outerM:number,wallM:number,trunnionM:number,padM:number)=>{
   const n=buildPvSolidNodes({...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"trunnion",trunnionConstruction:"HOLLOW",innerDiameterM:outerM-2*wallM,wallThicknessM:wallM,lengthM:4*outerM,attachmentStationM:2*outerM,nozzleOdM:trunnionM,nozzleWallM:.00953,nozzleHeightM:.3,padOdM:0,padUnrolledWidthM:padM,repadThicknessM:wallM,designPressurePa:0,corrosionAllowanceM:0},"T").nodes.find(v=>v.id==="T")!;
   const s={trunnionHotspot:setup(n),meshSettings:{preset:"standard",elementOrder:2,formulation:"tet10"}} as unknown as FeaStudySpec;return coarserThanChecked(n,s,trunnionMeshFor(n,s)!);
  };
  expect(of(.61,.00634,.3239,.1)).toBe(true);expect(of(.508,.00953,.2191,.075)).toBe(false);expect(of(.2287,.0278,.168275,.088)).toBe(false);
 });
 it("adds up the end pull over curved faces, also where few elements span a thin wall",()=>{
  // One ring of six-node triangles at x = 0: 24 around the outside of the wall and 36 around the bore.
  const wallM=.006,xyz:number[]=[],tris:number[]=[],put=(r:number,a:number)=>xyz.push(0,r*Math.cos(a),r*Math.sin(a))/3-1,out=24,inn=36,turnBy=2*Math.PI;
  const edge=(i:[number,number],j:[number,number])=>i[0]===j[0]?put(i[0],(i[1]+j[1])/2):(()=>{const p=[i,j].map(([r,a])=>[r*Math.cos(a),r*Math.sin(a)]);return xyz.push(0,(p[0][0]+p[1][0])/2,(p[0][1]+p[1][1])/2)/3-1;})();
  const tri=(...c:[number,number][])=>tris.push(...c.map(([r,a])=>put(r,a)),edge(c[0],c[1]),edge(c[1],c[2]),edge(c[2],c[0]));
  let i=0,j=0;while(i<out||j<inn){const o=(k:number):[number,number]=>[R,k*turnBy/out],n=(k:number):[number,number]=>[R-wallM,k*turnBy/inn];if(i<out&&(j>=inn||(i+1)/out<=(j+1)/inn))tri(o(i),o(++i),n(j));else tri(n(j),o(i),n(++j));}
  const count=xyz.length/3,t=new Float32Array(6*count);for(let k=0;k<count;k++)t[6*k]=50e6;const ring=(name:string)=>({name,surfaceTris:Uint32Array.from(tris),nodesPerSurfaceTri:6});
  const pull=pipeEndPull({origin:[0,0,0],axis:[1,0,0],up:[0,1,0],transverse:[0,0,1],innerRadiusM:R-wallM,hostThicknessM:wallM,lengthM:1},{nodeCoordsF64:Float64Array.from(xyz),physicalGroups:[ring("a"),ring("b")]} as unknown as VolumeMeshPayload,{nodalStressTensorPaF32:t} as unknown as FeaResultPayload,["a","b"])!;
  expect(pull/(50e6*Math.PI*(R**2-(R-wallM)**2))).toBeCloseTo(1,2);
 });
 it("names the places alike at the weld and at the edge",()=>{expect(toePlaceLabel("Cu")).toBe("around pipe, +z side, outside");expect(toePlaceLabel("EAl")).toBe("along pipe, −x side, bore");});
});
