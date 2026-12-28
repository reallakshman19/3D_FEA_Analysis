import {describe,it,expect} from "vitest";
import {evaluateWrc537Spherical,type SphereWrcInput} from "../../../packages/solver-fea/src/wrc537Spherical";
const sphere:SphereWrcInput={shellType:"SPHERE",shellOdM:2.04,shellThicknessM:.02,corrosionAllowanceM:0,attachmentKind:"HOLLOW",attachmentOdM:.31,attachmentWallM:.01,loads:{P:-15000,Vc:3000,Vl:-2000,Mc:4000,Ml:-6000,Mt:2000}};
const head:SphereWrcInput={shellType:"ELLIPSOIDAL_HEAD",shellOdM:2.032,shellThicknessM:.016,corrosionAllowanceM:0,headInsideRadiusM:1.8,attachmentKind:"RIGID",attachmentOdM:.1683,loads:{P:8000,Vc:-1500,Vl:1000,Mc:-2500,Ml:3500,Mt:800}};
const sourceRows=[[["Au",35.13806286519278,47.67195164129622,0.9704973637029206,47.746651921300824],["Al",-26.241614270202188,-5.7717689200731215,0.9704973637029206,26.287523628465717],["Bu",-21.98475759904263,-29.687210072826,0.3544137130246161,29.70348336504906],["Bl",17.00905104773296,7.041074640914019,0.3544137130246161,17.021636419455216],["Cu",-12.46428752167006,-16.794016453805632,0.8678167552565366,16.96147788202169],["Cl",9.800606828077099,4.905600714082825,0.8678167552565366,9.949905098620118],["Du",25.617592787820215,34.778758022275845,0.45709432147100015,34.8015081468744],["Dl",-19.033170050546328,-3.6362949932419273,0.45709432147100015,19.046728087328646]],[["Au",-151.73342042639294,-45.79455130151208,0.7691582305347637,151.73900452603755],["Al",119.39424077195068,35.96335357605631,0.7691582305347637,119.40133112098604],["Bu",111.5573417937297,33.4606277671759,1.4784048575039943,111.58531862024671],["Bl",-96.41748633074664,-28.783914968898628,1.4784048575039943,96.44978741316439],["Cu",73.94437576228361,22.138459328791907,0.8873660016963021,73.95957069732401],["Cl",-65.58723960178989,-19.53430517676221,0.8873660016963021,65.60433137459647],["Du",-114.12045439494685,-34.47238286312808,1.360197086342456,114.14367651208538],["Dl",88.56399404299393,26.713743783919895,1.360197086342456,88.59389274467398]]] as const;
describe("Wave 2 local WRC 537 spherical source, 9969499",()=>{
 it("reproduces every signed surface component and intensity in both exact source cases",()=>{
  for(const [i,input] of [sphere,head].entries())for(const [j,row] of evaluateWrc537Spherical(input).rows.entries()){
   const [location,radial,tangential,shear,si]=sourceRows[i][j];expect(row.location).toBe(location);expect(row.radialMpa).toBeCloseTo(radial,7);expect(row.tangentialMpa).toBeCloseTo(tangential,7);expect(row.shearMpa).toBeCloseTo(shear,7);expect(row.stressIntensityMpa).toBeCloseTo(si,7);
  }
 });
 it("matches exact sphere nozzle SP-6/SM-6, gamma 15, tau 2",()=>{
  const r=evaluateWrc537Spherical(sphere);expect(r.tier).toBe("EXACT");expect(r.terms).toEqual([{number:6,weight:1}]);expect(r.gamma).toBeCloseTo(15);expect(r.tau).toBeCloseTo(2);expect(r.governing.location).toBe("Au");expect(r.governing.stressIntensityMpa).toBeCloseTo(47.746651921300824,7);
 });
 it("matches rigid head spherical-equivalent calculation without replacing physical radius",()=>{
  const r=evaluateWrc537Spherical(head);expect(r.tier).toBe("RIGID");expect(r.RmM).toBeCloseTo(1.808);expect(r.governing.location).toBe("Au");expect(r.governing.stressIntensityMpa).toBeCloseTo(151.73900452603755,7);expect(r.notes[0]).toMatch(/equivalent radius/);
 });
 it("refuses missing head radius, hollow thickness, out-of-domain and square torsion",()=>{
  expect(()=>evaluateWrc537Spherical({...head,headInsideRadiusM:undefined})).toThrow();
  expect(()=>evaluateWrc537Spherical({...sphere,attachmentWallM:undefined})).toThrow();
  expect(()=>evaluateWrc537Spherical({...sphere,attachmentOdM:1.2})).toThrow();
  expect(()=>evaluateWrc537Spherical({...head,squareLengthM:.1,squareWidthM:.1})).toThrow();
 });
 it("applies explicit pressure-only membrane at the sphere, separate from external stresses",()=>{
  const zero={P:0,Vc:0,Vl:0,Mc:0,Ml:0,Mt:0};
  const r=evaluateWrc537Spherical({...sphere,loads:zero,designPressurePa:1e6});
  expect(r.membranePressureMpa).toBeCloseTo(25.25,9);
  expect(r.rows.every(x=>Math.abs(x.stressIntensityMpa-25.25)<1e-9)).toBe(true);
 });
});

import {makeDefaultPvSpec,buildPvSolidNodes,readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {curvedAttachmentFrame,curvedShellError} from "../src/ui/pvCurvedShellBuilder";
import {buildCurvedFaceActions} from "../src/ui/pvCurvedFaceActions";
import {curvedMeshProfile} from "../src/app/curvedMeshProfile";
describe("Actual curved model builder and physical setup contract",()=>{
 it("creates a full sphere with explicit remote support cut and round bore",()=>{
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),hostShape:"SPHERE" as const,innerDiameterM:2,wallThicknessM:.02,nozzleOdM:.31,nozzleWallM:.01,sphereSupportCutDepthM:.2};
  expect(curvedShellError(spec)).toBeNull();const b=buildPvSolidNodes(spec,"sph"),root=b.nodes.find(n=>n.id==="sph")!;
  expect(b.nodes.some(n=>n.type==="primitive"&&n.op.kind==="sphere")).toBe(true);expect(b.nodes.some(n=>n.id==="sph_support_cap_cut")).toBe(true);
  expect(readPvSpecFromNode(root)?.hostShape).toBe("SPHERE");expect(curvedMeshProfile(root,false)?.outerRadiusM).toBeCloseTo(1.02);
  const f=curvedAttachmentFrame(spec);expect(f.tip).toEqual([0,1.2,0]);const a=buildCurvedFaceActions(root.id,spec,sphere.loads);expect(a.constraints[0].targets).toHaveLength(1);expect(a.loads).toHaveLength(1);
  expect(()=>buildCurvedFaceActions(root.id,{...spec,sphereSupportCutDepthM:0},sphere.loads)).toThrow(/support rim/);
 });
 it("builds exact conic cap primitives and keeps head equivalent radius distinct",()=>{
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),hostShape:"ELLIPSOIDAL_HEAD" as const,innerDiameterM:2,wallThicknessM:.016,headInsideDepthM:.5,headEquivalentRadiusM:1.8,attachmentKind:"trunnion" as const,trunnionConstruction:"SOLID" as const,nozzleOdM:.1683};
  const b=buildPvSolidNodes(spec,"head");const root=b.nodes.find(n=>n.id==="head")!;
  const out=b.nodes.find(n=>n.id==="head_curved_out")!;expect(out.type==="primitive"&&out.op).toEqual({kind:"axisymmetric_cap",equatorialRadiusM:1.016,depthM:.516});
  expect(readPvSpecFromNode(root)?.headEquivalentRadiusM).toBeCloseTo(1.8);expect(curvedMeshProfile(root,true)?.equivalentFootprint).toBe(true);
  expect(curvedMeshProfile(root,false)?.equivalentFootprint).toBe(false);
 });
});
