import {dotVec3,subVec3,type Vec3} from "./math3d";
export interface BearingStudy{
 geometryKey:string;mode:"prescribed"|"compression"|"band"|"pinch"|"paired";origin:Vec3;axis:Vec3;normal:Vec3;transverse:Vec3;innerM:number;outerM:number;lengthM:number;footprintLengthM:number;footprintWidthM:number;forceN:number;stiffnessNm3:number;gapM:number;
}

export interface BearingSurfaceStress {axialMpa:number;hoopMpa:number;offsetMm:number}
export interface BearingResultantAudit {expectedN:Vec3;actualN:Vec3;errorRelativeToScalarForce:number}
export interface BearingSummary {pressureResultantAudit?:BearingResultantAudit;loadDirectionAudit?:string;geometryAudit?:string;refinementAdvice?:string;surfaceRadiusErrorMm?:number;bandNetForceN?:number;key:string;inwardMm:number;stationOffsetMm:number;outer?:BearingSurfaceStress;inner?:BearingSurfaceStress;axialBendingMpa?:number;hoopBendingMpa?:number;stressAuthority:string}
/** Applied pressure's continuum vector resultant, distinct from scalar
 * pressure times integrated surface area and from foundation reactions. */
export function bearingExpectedPressureResultant(b:BearingStudy):Vec3{
 if(b.mode==="band"||b.mode==="paired"||b.mode==="pinch")return [0,0,0];
 const theta=b.footprintWidthM/(b.innerM+b.outerM);
 const sinc=theta===0?1:Math.sin(theta)/theta;
 return b.normal.map(v=>v*b.forceN*sinc*(b.mode==="compression"?1:-1)) as Vec3;
}
function project(t:Float32Array,i:number,d:Vec3){const [x,y,z]=d;return (t[i]*x*x+t[i+1]*y*y+t[i+2]*z*z+2*t[i+3]*x*y+2*t[i+4]*y*z+2*t[i+5]*z*x)/1e6;}
export function measureBearing(b:BearingStudy,mesh:{nodeCoordsF64:Float64Array;boundaryTriIndices:Uint32Array;boundaryTriToElement?:Uint32Array;elementConn?:Int32Array;elementType?:"tet4"|"tet10";shellMeta?:{isShellMesh:boolean};qualityStats?:import("./simulationPort").ElementQualityStats},result:{equilibriumAudit?:{totalAppliedForceN:Vec3};nodalDisplacementF32:Float32Array;nodalStressTensorPaF32?:Float32Array;shellElementSurfaceTensors?:{top:Float32Array;bottom:Float32Array}}):BearingSummary{
 const isShell=Boolean(mesh.shellMeta?.isShellMesh),r=isShell?(b.innerM+b.outerM)/2:b.outerM;
 const exterior=new Set(mesh.boundaryTriIndices);
 if(!isShell&&mesh.elementType==="tet10"&&mesh.boundaryTriToElement&&mesh.elementConn){
  const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]] as const;
  for(let j=0;j<mesh.boundaryTriIndices.length;j+=3){const base=mesh.boundaryTriToElement[j/3]*10,tri=[mesh.boundaryTriIndices[j],mesh.boundaryTriIndices[j+1],mesh.boundaryTriIndices[j+2]];
   for(let k=0;k<6;k++)if(tri.includes(mesh.elementConn[base+edges[k][0]])&&tri.includes(mesh.elementConn[base+edges[k][1]]))exterior.add(mesh.elementConn[base+4+k]);
  }
 }
 const nearest=(radius:number)=>{const target=b.origin.map((o,k)=>o+b.lengthM/2*b.axis[k]+radius*b.normal[k]) as Vec3;
 let node=-1,distance=Infinity;
 for(const i of exterior){
  const p=Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3,d=Math.hypot(...subVec3(p,target));
  if(d<distance){distance=d;node=i;}
 }
 if(node<0)throw Error("Bearing centre is absent from solved mesh.");
 return {node,distance};};
 const {node,distance}=nearest(r),out:BearingSummary={key:JSON.stringify(b),inwardMm:-1000*dotVec3(Array.from(result.nodalDisplacementF32.slice(3*node,3*node+3)) as Vec3,b.normal),stationOffsetMm:distance*1000,stressAuthority:"Not evaluated"};
 if(result.equilibriumAudit&&b.forceN>0){
  const actualN=result.equilibriumAudit.totalAppliedForceN,expectedN=bearingExpectedPressureResultant(b);
  const errorRelativeToScalarForce=Math.hypot(...subVec3(actualN,expectedN))/b.forceN;
  out.pressureResultantAudit={expectedN,actualN,errorRelativeToScalarForce};
  if(b.mode==="band")out.bandNetForceN=Math.hypot(...actualN);
  out.loadDirectionAudit=!Number.isFinite(errorRelativeToScalarForce)||errorRelativeToScalarForce>.005?"HELD: applied load resultant deviates from the physical continuum vector by more than 0.5% of scalar force":"Applied load resultant within 0.5% of continuum reference";
 }
 if(!isShell){
  const wall=b.outerM-b.innerM;let max=0,count=0;
  for(const n of exterior){const p=subVec3(Array.from(mesh.nodeCoordsF64.slice(3*n,3*n+3)) as Vec3,b.origin),x=dotVec3(p,b.axis);if(x<1e-7||x>b.lengthM-1e-7)continue;
   const radial=Math.hypot(dotVec3(p,b.normal),dotVec3(p,b.transverse));max=Math.max(max,Math.min(Math.abs(radial-b.innerM),Math.abs(radial-b.outerM)));count++;}
  if(count)out.surfaceRadiusErrorMm=max*1000;
  const motion=mesh.qualityStats?.boundaryGeometryMotionAudit;
  out.geometryAudit=!count||mesh.elementType==="tet10"&&(!mesh.boundaryTriToElement||!mesh.elementConn)||motion?.status!=="within_motion_screen"?"HELD: solid surface motion not qualified":max>wall*.05?"HELD: cylinder radius deviation exceeds 5% wall":"Radius and boundary motion screen within 5% wall";
  if(max>wall*.05||mesh.qualityStats?.minScaledJacobian!==undefined&&mesh.qualityStats.minScaledJacobian<.1||out.loadDirectionAudit?.startsWith("HELD"))out.refinementAdvice=`Refine the physical loaded band/patch (not the whole model): start with local size ≤ ${(1000*Math.min(wall*.5,b.footprintLengthM/4,b.footprintWidthM/4)).toPrecision(3)} mm. ${b.mode!=="pinch"?"Select conformal bearing Tet10 and compare radial layers. ":"Retain curvature or minimize boundary motion explicitly. "}Verify loaded area, radial net resultant and local element quality before claiming stress accuracy.`;
 }
 if(b.mode==="pinch"){out.stressAuthority="Ideal point-load stress singular; displacement only";return out;}
 const t=result.shellElementSurfaceTensors;
 if(isShell&&t&&t.top.length===mesh.boundaryTriIndices.length*2&&t.bottom.length===t.top.length){
  const elements:number[]=[];
  for(let j=0;j<mesh.boundaryTriIndices.length;j+=3)if(mesh.boundaryTriIndices[j]===node||mesh.boundaryTriIndices[j+1]===node||mesh.boundaryTriIndices[j+2]===node)elements.push(j/3);
  const avg=(a:Float32Array,d:Vec3)=>elements.reduce((sum,e)=>sum+project(a,e*6,d),0)/elements.length;
  if(elements.length){out.outer={axialMpa:avg(t.top,b.axis),hoopMpa:avg(t.top,b.transverse),offsetMm:distance*1000};out.inner={axialMpa:avg(t.bottom,b.axis),hoopMpa:avg(t.bottom,b.transverse),offsetMm:distance*1000};out.stressAuthority="Shell signed incident-element surface stress; compare matching source station";}
 }else if(!isShell&&result.nodalStressTensorPaF32){
  const s=result.nodalStressTensorPaF32,inward=nearest(b.innerM),value=(n:number,d:number)=>({axialMpa:project(s,n*6,b.axis),hoopMpa:project(s,n*6,b.transverse),offsetMm:d*1000});
  out.outer=value(node,distance);out.inner=value(inward.node,inward.distance);
  out.stressAuthority=out.geometryAudit?.startsWith("HELD")?"Solid stress HELD: physical boundary geometry":Math.max(distance,inward.distance)>.05*(b.outerM-b.innerM)?"Solid stress HELD: nearest physical station offset exceeds 5% wall":"Solid recovered nodal stress diagnostic; physical mesh and convergence still required";
 }
 if(out.inner&&out.outer){out.axialBendingMpa=(out.inner.axialMpa-out.outer.axialMpa)/2;out.hoopBendingMpa=(out.inner.hoopMpa-out.outer.hoopMpa)/2;}
 return out;
}
