import type {Vec3} from "./math3d";
import {dotVec3,crossVec3,subVec3} from "./math3d";
export interface HarmonicCylinderSettings{
 origin:Vec3;axis:Vec3;radialReference:Vec3;lengthM:number;meanRadiusM:number;surfaceRadiusM:number;waves:number;amplitudePa:number;geometryKey:string;
}
export interface BucklingCylinderOptions{
 pressureDirection?:"fixed"|"follower";
 closedEndThrust?:boolean;
 /** Undefined preserves the historical mean-radius reference-pressure convention. */
 pressureBasis?:"midsurface_equivalent"|"outer_surface";
}
/** External pressure resultant per unit axial length is p_ref*R_ref.
 * The closed cap's separate dead thrust is p_ref*pi*R_ref^2. This does
 * not supply a cap follower tangent or model a cap shell. */
export function cylinderBucklingPressure(b:Pick<HarmonicCylinderSettings,"meanRadiusM"|"surfaceRadiusM"|"amplitudePa">&BucklingCylinderOptions){
 const rm=b.meanRadiusM,ri=b.surfaceRadiusM,ro=2*rm-ri,p=b.amplitudePa;
 if(![rm,ri,ro,p].every(Number.isFinite)||!(rm>ri&&ri>0&&p>0))throw Error("Invalid external pressure cylinder radii or pressure.");
 const pressureBasis=b.pressureBasis??"midsurface_equivalent";
 const referenceRadiusM=pressureBasis==="outer_surface"?ro:rm;
 return {pressureBasis,referenceRadiusM,shellPressurePa:p*referenceRadiusM/rm,solidPressurePa:p*referenceRadiusM/ro,endThrustN:b.closedEndThrust?p*Math.PI*referenceRadiusM**2:0};
}
/** Result-only provenance. An old receipt predates follower support, so its
 * method was fixed-direction; do not invent an end thrust if not recorded. */
export function bucklingMethodLabel(result:{pressureDirection?:"fixed"|"follower";closedEndThrustN?:number;pressureBasis?:BucklingCylinderOptions["pressureBasis"];barrelPressureMpa?:number}):string{
 const direction=result.pressureDirection==="follower"?"follower pressure (symmetric load tangent)":"fixed-direction geometric stiffness";
 const thrust=result.closedEndThrustN;
 return direction+(thrust===undefined?" · legacy end thrust not recorded":thrust===0?" · open ends, no axial thrust":` · closed ends, ${(thrust/1000).toFixed(3)} kN per end`)+(result.pressureBasis===undefined?" · legacy pressure basis not recorded":result.pressureBasis==="outer_surface"?" · outer-surface reference pressure":" · midsurface-equivalent reference pressure")+(result.barrelPressureMpa===undefined?"":` · barrel traction ${result.barrelPressureMpa.toPrecision(5)} MPa`);
}
export function harmonicRadial(p:Vec3,s:HarmonicCylinderSettings){
 const v=subVec3(p,s.origin),x=dotVec3(v,s.axis),rad=v.map((a,i)=>a-x*s.axis[i]) as Vec3,r=Math.hypot(...rad),unit=rad.map(a=>a/r) as Vec3;
 const tangent=crossVec3(s.axis,s.radialReference),theta=Math.atan2(dotVec3(unit,tangent),dotVec3(unit,s.radialReference));
 return {unit,x,r,shape:Math.cos(s.waves*theta)*Math.sin(Math.PI*x/s.lengthM)};
}
export function projectHarmonicAmplitude(s:HarmonicCylinderSettings,mesh:{nodeCoordsF64:Float64Array;physicalGroups:readonly {name:string;nodeIndices:Uint32Array}[]},result:{nodalDisplacementF32:Float32Array}):number{
 const group=mesh.physicalGroups.find(g=>g.name==="face_930003");if(!group)throw Error("Harmonic cylinder pressure skin missing.");
 let top=0,bottom=0;
 for(const i of group.nodeIndices){const p=Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3,d=Array.from(result.nodalDisplacementF32.slice(3*i,3*i+3)) as Vec3;const f=harmonicRadial(p,s);top+=f.shape*dotVec3(d,f.unit);bottom+=f.shape*f.shape;}
 if(!(bottom>0))throw Error("Invalid harmonic displacement projection.");return top/bottom;
}
