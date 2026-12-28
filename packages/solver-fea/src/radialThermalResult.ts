import {radialThermalReference,subVec3,dotVec3,type RadialThermalSettings,type ThermalResultPayload,type VolumeMeshPayload,type Vec3} from "@g3d/core-contracts";
import {solve_radial_thermal_wasm} from "./wasmSolverWorker";
function rvec(s:RadialThermalSettings,p:Vec3){const d=subVec3(p,s.origin),a=dotVec3(d,s.axis);return d.map((x,i)=>x-a*s.axis[i]) as Vec3;}
function checkAxialExtent(s:RadialThermalSettings,mesh:VolumeMeshPayload){
 let lo=Infinity,hi=-Infinity;for(let i=0;i<mesh.nodeCoordsF64.length;i+=3){const q=Array.from(mesh.nodeCoordsF64.subarray(i,i+3)) as Vec3,x=dotVec3(subVec3(q,s.origin),s.axis);lo=Math.min(lo,x);hi=Math.max(hi,x);}
 const tol=Math.max(1e-7,s.lengthM*1e-5);if(Math.abs(lo)>tol||Math.abs(hi-s.lengthM)>tol)throw Error("Radial thermal CAD axial extent differs from declared physical length.");
}
const explanation="Source mm deck k=1 W/mm·K is 1000 W/m·K. For k=1 W/m·K, source heat W divided by 1000; temperature unchanged.";
export function radialShellResult(s:RadialThermalSettings,mesh:VolumeMeshPayload):ThermalResultPayload{
 checkAxialExtent(s,mesh);
 if(!mesh.shellMeta?.isShellMesh||!mesh.physicalGroups.some(g=>g.name==="face_940001"))throw Error("Radial thermal shell requires the qualified cylindrical CAD skin.");
 const r=solve_radial_thermal_wasm({inner_m:s.innerM,outer_m:s.outerM,length_m:s.lengthM,k_w_mk:s.conductivityWmK,inside_c:s.insideC,outside_c:s.outsideC,layers:s.layers}) as {mid_c:number;heat_in_w:number;heat_out_w:number;flux_mid_w_m2:number};
 const n=mesh.nodeCoordsF64.length/3,T=new Float64Array(n).fill(r.mid_c),flux=new Float32Array(n*3),mag=new Float32Array(n).fill(Math.abs(r.flux_mid_w_m2));
 for(let i=0;i<n;i++){const v=rvec(s,Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3),len=Math.hypot(...v);if(!(len>0)||Math.abs(len-(s.innerM+s.outerM)/2)>Math.max(.001,(s.outerM-s.innerM)*.2))throw Error("Non-cylindrical mesh node in radial layer solve.");for(let j=0;j<3;j++)flux[3*i+j]=v[j]*r.flux_mid_w_m2/len;}
 return {nodeCount:n,nodalTempF64:T,nodalTempF32:Float32Array.from(T),nodalFluxVecF32:flux,nodalFluxMagF32:mag,minTemp:r.mid_c,maxTemp:r.mid_c,maxFluxWm2:Math.abs(r.flux_mid_w_m2),totalHeatInW:Math.abs(r.heat_in_w),totalHeatOutW:Math.abs(r.heat_out_w),energyBalanceRelError:0,radialSummary:{method:"RADIAL_LAYER_FE",midC:r.mid_c,heatW:Math.abs(r.heat_in_w),...radialThermalReference(s),sourceUnitExplanation:explanation,key:JSON.stringify(s)}};
}
export function annotateRadialSolid(s:RadialThermalSettings,mesh:VolumeMeshPayload,out:ThermalResultPayload){
 checkAxialExtent(s,mesh);
 const target=(s.innerM+s.outerM)/2,groups:{r:number;t:number}[]=[];
 for(let i=0;i<out.nodeCount;i++){const r=Math.hypot(...rvec(s,Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3));groups.push({r,t:out.nodalTempF64[i]});}
 const below=groups.filter(v=>v.r<=target).sort((a,b)=>b.r-a.r)[0],above=groups.filter(v=>v.r>=target).sort((a,b)=>a.r-b.r)[0];if(!below||!above)throw Error("No actual solid temperature nodes bracketing midwall.");
 const mid=above.r-below.r<1e-12?(above.t+below.t)/2:below.t+(above.t-below.t)*(target-below.r)/(above.r-below.r);
 out.radialSummary={method:"TET10",midC:mid,heatW:Math.abs(out.totalHeatInW),...radialThermalReference(s),sourceUnitExplanation:explanation,key:JSON.stringify(s)};
}
export function radialExpansionLoad(s:RadialThermalSettings,alpha:number,referenceC:number){
 if(!Number.isFinite(alpha)||alpha<=0||!Number.isFinite(referenceC))throw Error("Coupled thermal shell requires material thermal expansion and reference temperature.");
 const t=s.outerM-s.innerM;if((s.outerM+s.innerM)/(2*t)<15)throw Error("Thick radial wall: coupled Kirchhoff shell thermal not qualified; use Tet10.");
 const r=solve_radial_thermal_wasm({inner_m:s.innerM,outer_m:s.outerM,length_m:s.lengthM,k_w_mk:s.conductivityWmK,inside_c:s.insideC,outside_c:s.outsideC,layers:s.layers}) as {radii_m:number[];temps_c:number[]};
 const mid=(s.outerM+s.innerM)/2;let integral=0,moment=0;
 for(let i=0;i<r.radii_m.length-1;i++){
  const a=r.radii_m[i]-mid,b=r.radii_m[i+1]-mid,h=b-a,T0=r.temps_c[i]-referenceC,T1=r.temps_c[i+1]-referenceC;
  integral+=h*(T0+T1)/2;moment+=h*(a*(2*T0+T1)+b*(T0+2*T1))/6;
 }
 return {kind:"thermal_expansion",alpha,mean_delta_c:integral/t,gradient_c_m:12*moment/t**3,top_delta_c:s.outsideC-referenceC,bottom_delta_c:s.insideC-referenceC};
}
