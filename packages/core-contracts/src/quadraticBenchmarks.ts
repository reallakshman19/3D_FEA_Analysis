import type {QuadraticExport,QuadraticRuntimeResult} from "./quadraticResults";
import {physicalTrunnionFlexibilityK} from "./quadraticRigidCap";
import type {Vec3} from "./math3d";
import {defaultShoe} from "./shoeSpec";
export interface QuadraticBenchmarkQuantity{label:string;value:number;unit:string;reference:number|null;errorPct:number|null}
export const QUADRATIC_SOURCE_PIN="9969499ef30a2cdacb72538f14665091cde3c36f";
const corners=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
const near=(x:number,y:number)=>Number.isFinite(x)&&Math.abs(x-y)<=1e-8*Math.max(1,Math.abs(y));
const row=(label:string,value:number,unit:string,reference:number|null):QuadraticBenchmarkQuantity=>({label,value,unit,reference,errorPct:reference===null||reference===0?null:Math.abs(value/reference-1)*100});
const src={FA:{outer:.10970981426358344,inner:-.04554609491172773,k:null},ML:{outer:2.0442348227911564,inner:-1.6602864897665623,k:.28541151039885027},MC:{outer:3.672112770345776,inner:-3.503514441373903,k:.4476867249907038},MT:{outer:null,inner:null,k:.14547307966765882}};
/** Only display a historical comparison when physical geometry/material match.
 * Raw outputs remain available for other supported geometries, not a fake PASS. */
export function quadraticBenchmarkQuantities(exported:QuadraticExport,result:QuadraticRuntimeResult){
 const {mesh,load}=exported.receipt,u=result.displacements,quantities:QuadraticBenchmarkQuantity[]=[];
 if(mesh.schema==="g3d-quadratic-spool/1"&&"torqueNm" in load){
  const {center,outerM:b,lengthM:L}=mesh.request,ids=mesh.coordinates.flatMap((p,i)=>near(p[1]-center[1],L/2)&&near(Math.hypot(p[0]-center[0],p[2]-center[2]),b)?[i]:[]);
  if(!ids.length)throw Error("Missing analytic torsion end witnesses.");
  const twist=ids.reduce((s,i)=>{const p=mesh.coordinates[i];return s+((p[2]-center[2])*u[3*i]-(p[0]-center[0])*u[3*i+2])/(b*b)},0)/ids.length;
  const fixed=[...new Set(mesh.faces.start.flatMap(f=>f.nodes))];
  const torque=fixed.reduce((s,i)=>s+(mesh.coordinates[i][2]-center[2])*result.internalForces[3*i]-(mesh.coordinates[i][0]-center[0])*result.internalForces[3*i+2],0);
  return {basis:"Analytic straight annulus torsion",quantities:[row("Signed end twist",twist,"rad",load.expectedTwistRad),row("Clamp reaction torque",torque,"N·m",-load.torqueNm)]};
 }
 if(mesh.schema==="g3d-quadratic-spool/1")throw Error("Invalid spool load contract");
 const material=load.material,mat=near(material.youngsModulusPa,200e9)&&near(material.poissonsRatio,.3);
 const shoe=mesh.schema==="g3d-quadratic-shoe-quarter/1",action="action" in load?load.action:"FA";
 let matched=false;
 if(shoe){const q=mesh.request,d=defaultShoe();matched=mat&&near(q.innerM,.127255)&&near(q.outerM,.136525)&&near(q.lengthM,.95)&&Object.entries(d).every(([k,v])=>typeof v==="number"&&near(q.dimensions[k as keyof typeof d] as number,v));}
 else {const q=mesh.request;matched=mat&&near(q.innerM,.08655)&&near(q.outerM,.11435)&&near(q.lengthM,1.46)&&near(q.attachmentOuterM,.0841375)&&near(q.attachmentWallM,.01097)&&near(q.projectionM,.3)&&near(q.padWidthM,.088)&&near(q.padThicknessM,.013);}
 if("action" in load&&mesh.schema==="g3d-quadratic-trunnion-half/1"){
  const i=3*load.rotationReference,rotation=Array.from(u.slice(i,i+3)).map(v=>v/load.kinematics.lengthScaleM) as Vec3;
  const k=physicalTrunnionFlexibilityK(mesh.request,material.youngsModulusPa,material.poissonsRatio,load.action,rotation).k;
  quantities.push(row("Source-definition flexibility k",k,"",matched?src[load.action].k:null));
 }
 const slots=new Map(Array.from(result.elementIds,(v,i)=>[v-1,i])),samples=new Map<string,number[]>();
 if(action!=="MT")for(const q of mesh.gauges){
  if("location" in q&&q.location!==(action==="ML"?"A":"D"))continue;
  const values=q.touchingCells.map(i=>{
   const p=corners[mesh.cells[i].nodes.indexOf(q.node)],slot=slots.get(i);if(!p||slot===undefined||result.gaussOffsets[slot+1]-result.gaussOffsets[slot]!==8)throw Error("Source station requires exact Hex20R corner/eight Gauss witnesses.");
   const t=Array(6).fill(0) as number[];for(let j=result.gaussOffsets[slot];j<result.gaussOffsets[slot+1];j++){const off=12*j,w=p.reduce((v,n,k)=>v*(1+3*n*result.gauss[off+k])/2,1);for(let k=0;k<6;k++)t[k]+=w*result.gauss[off+6+k];}
   const a=q.angleRad,hoop=Math.sin(a)**2*t[1]+Math.cos(a)**2*t[2]-2*Math.sin(a)*Math.cos(a)*t[4];return (action==="ML"?t[0]:hoop)*1e-6;
  });
  if(!values.length)throw Error("Source station has no local stress witnesses.");
  const side="surface" in q?q.surface:"outer",list=samples.get(side)??[];list.push(values.reduce((a,b)=>a+b,0)/values.length);samples.set(side,list);
 }
 for(const [side,s]of samples){if(s.length!==2)throw Error("Source requires two signed station readings.");
  quantities.push(row(side+" signed hot spot",1.67*s[0]-.67*s[1],"MPa",matched?(shoe?-.8507831762031859:src[action][side as "outer"|"inner"]):null));}
 return {basis:matched?"Pinned historical physical C3D20R reference · "+QUADRATIC_SOURCE_PIN.slice(0,7):"Geometry/material differs from pinned physical source; reference not verified",quantities};
}
