import {describe,it,expect} from "vitest";
import {writeFileSync} from "node:fs";
import {createDefaultDocument,DEFAULT_MATERIAL_ID,IDENTITY_TRANSFORM,type FeaStudySpec,type VolumeMeshPayload} from "@g3d/core-contracts";
import {createCalculixDeck} from "@g3d/exporter-fea";
import {integrateSurfacePressure,integrateSurfaceWrench,nodalWrench,integrateEdgeWrench} from "../../../packages/exporter-fea/src/ccxSurfaceLoads";
import {gravityWrench} from "../../../packages/exporter-fea/src/ccxGravity";
import {buildRustSolveConfig} from "@g3d/solver-fea";
const close=(a:number[],b:number[])=>a.forEach((x,i)=>expect(x).toBeCloseTo(b[i],7));
const coords=new Float64Array([0,0,0,1,0,0,0,1,0,.5,0,0,.5,.5,0,0,.5,0]);
function fixture(){
 const doc=createDefaultDocument("Loaded Tet4");doc.nodes.b={id:"b",type:"primitive",name:"Box",visible:true,materialId:DEFAULT_MATERIAL_ID,transform:IDENTITY_TRANSFORM,op:{kind:"box",size:[1,1,1]},modifiers:[]};doc.rootNodeIds=["b"];doc.materials[DEFAULT_MATERIAL_ID].engineering={youngsModulusPa:200e9,poissonsRatio:.3,densityKgM3:7850,yieldStrengthPa:250e6};
 const t={nodeId:"b",kind:"face" as const,entityId:1},p={...t,entityId:2};
 const study:FeaStudySpec={id:"s",name:"Static",analysisType:"linear_static",targetNodeIds:["b"],meshSettings:{preset:"standard",elementOrder:1,curvatureRefinement:true},constraints:[{id:"anchor",kind:"fixed",targets:[t]}],loads:[{id:"p",kind:"pressure",targets:[p],pressurePa:12}]};
 const mesh:VolumeMeshPayload={nodeCoordsF64:new Float64Array([0,0,0,1,0,0,0,1,0,0,0,1]),elementConn:new Int32Array([0,1,2,3]),elementType:"tet4",boundaryTriIndices:new Uint32Array([0,2,1,1,2,3]),boundaryTriToElement:new Uint32Array([0,0]),elementQuality:new Float32Array([.9]),physicalGroups:[{tag:1,name:"face_1",dim:2,nodeIndices:new Uint32Array([0,1,2])},{tag:2,name:"face_2",dim:2,nodeIndices:new Uint32Array([1,2,3]),surfaceTris:new Uint32Array([1,2,3]),nodesPerSurfaceTri:3}],qualityStats:{elementCount:1,nodeCount:4,minScaledJacobian:.9,maxAspectRatio:1,invertedElementCount:0}};
 mesh.engineeringReceipt={schema:"g3d-engineering-receipt/1",inputSha256:"a".repeat(64),meshSha256:"b".repeat(64),wasmSha256:null,analysisType:"linear_static",targetNodeIds:["b"],formulation:"tet4"};
 const config=buildRustSolveConfig(doc,study,mesh);
 return {doc,study,mesh,resolved:{config,loads:config.loads.map(value=>({id:"p",value})),supportIds:["anchor"],freshness:"input_mesh_match_wasm_unverified" as const}};
}
describe("NX02 physical signed loading and export",()=>{
 it("tri6 consistent pressure: exact signed total and moment, no corner load on straight triangle",()=>{
  const nodal=integrateSurfacePressure(coords,[0,1,2,3,4,5],6,12);
  close(nodalWrench(coords,nodal).forceN,[0,0,-6]);close(nodalWrench(coords,nodal).momentNm,[-2,2,0]);expect(nodal.get(0)?.force[2]).toBeCloseTo(0,10);expect(nodal.get(3)?.force[2]).toBeCloseTo(-2,10);
 });
 it("wrench preserves all six components about centroid and origin transport",()=>{
  const a=integrateSurfaceWrench(coords,[0,1,2,3,4,5],6,[2,3,4],[5,6,7]);
  close(nodalWrench(coords,a,[1/3,1/3,0]).forceN,[2,3,4]);close(nodalWrench(coords,a,[1/3,1/3,0]).momentNm,[5,6,7]);
  close(nodalWrench(coords,a).momentNm,[5+4/3,6-4/3,7+1/3]);
 });
 it("shell source pressure offset retains equivalent nodal moment",()=>{
  const m=coords.slice(0,9),ref=m.slice();for(let i=0;i<ref.length;i+=3)ref[i]+=1;
  const f=integrateSurfacePressure(m,[0,1,2],3,12,true,ref);
  close(nodalWrench(m,f).forceN,[0,0,6]);close(nodalWrench(m,f).momentNm,[2,-8,0]);
 });
 it("edge pure couple around collinear axis refuses rather than inventing stiffness",()=>{expect(()=>integrateEdgeWrench(coords,[0,1],[0,0,0],[1,0,0])).toThrow(/Singular/);});
 it("mapped pressure/fix produces runnable deck and signed load receipt",()=>{const {doc,study,mesh,resolved}=fixture();const a=createCalculixDeck(doc,study,mesh,resolved);expect(a.status).toBe("mapped_static");expect(a.text).toContain("*BOUNDARY");expect(a.text).toContain("*CLOAD");expect(a.audit.loads[0].id).toBe("p");close(a.audit.loads[0].forceN!,[-6,-6,-6]);expect(a.audit.supports[0].id).toBe("anchor");if(process.env.NX_CONTROL_DECK)writeFileSync(process.env.NX_CONTROL_DECK,a.text);});
 it("explicit geometry-only on missing/stale/unsupported/deck config override",()=>{const {doc,study,mesh,resolved}=fixture();for(const r of [undefined,{...resolved,freshness:"stale" as const},{...resolved,loads:[{id:"p",value:{kind:"gravity",acceleration_m_s2:[0,1,0]}}]}]){const a=createCalculixDeck(doc,study,mesh,r);expect(a.status).toBe("geometry_only");expect(a.text).not.toContain("*STEP");expect(a.text).not.toContain("*CLOAD");}});
 it("integrates straight Tet4 gravity with exact signed force and moment",()=>{const {mesh}=fixture();const g=gravityWrench(mesh,6,[0,-10,0]);close(g.forceN,[0,-10,0]);close(g.momentNm,[2.5,0,-2.5]);});
 it("keeps negative pressure and no silent omitted source load",()=>{const {doc,study,mesh}=fixture();if(study.loads[0].kind!=="pressure")throw Error();study.loads[0].pressurePa=-12;const config=buildRustSolveConfig(doc,study,mesh);const a=createCalculixDeck(doc,study,mesh,{config,loads:config.loads.map(value=>({id:"p",value})),supportIds:["anchor"],freshness:"input_mesh_match_wasm_unverified"});close(a.audit.loads[0].forceN!,[6,6,6]);});
});
