import {crossVec3,dotVec3,subVec3,normalizeVec3,type Vec3} from "./math3d";
export type BranchMode="inPlane"|"outOfPlane"|"torsion";
export type BranchRunEnds="one"|"both";
/** EPRI source uses the prescribed 1.3 factor; material uses G=E/[2(1+ν)]. */
export type BranchBeamConvention="epri"|"material";
export type BranchEffectiveBeamConvention=BranchBeamConvention|"trunnionThinWall";
export interface BranchFlexSettings{
 /** Missing runEnds preserves the historic one-clamped-end branch fixture. */
 runEnds?:BranchRunEnds;actionKey?:string;
 /** Missing beamConvention preserves the published EPRI 1.3 convention. */
 beamConvention?:BranchBeamConvention;
 geometryKey:string;connection:"branch"|"trunnion";mode:BranchMode;momentNm:number;runLengthM:number;projectionM:number;runOdM:number;runWallM:number;branchOdM:number;branchWallM:number;rotationAxis:Vec3;elasticModulusPa:number;poissonsRatio:number;
}
export interface BranchElementRecovery {candidateC:number|null;candidateSif:number|null;stationCounts:{run:number;branch:number};maxSupportDistanceM:number;qualified:false;reason:string;}
export interface BranchStressIndex{elementRecovery?:BranchElementRecovery;candidateC:number|null;candidateSif:number|null;stationCounts:{run:number;branch:number};maxSampleDistanceM:{run:number;branch:number};best:{intensity:number;side:"run"|"branch";surface:string;phi:number;distanceM:number};expectedStationsPerSide:number;qualified:boolean;reason:string}
export interface BranchBeamRotation {
 convention:BranchEffectiveBeamConvention;
 branchRotationRad:number;
 runRotationRad:number;
 totalRotationRad:number;
 torsionFactor:number;
}
export interface BranchBeamReference {
 runEnds:BranchRunEnds;
 /** M d/(E I_b), the angular scale converting junction residual to k. */
 normalizationRad:number;
 selected:BranchBeamRotation;
 /** The exact published 1.3 convention, for open branches only. */
 epri?:BranchBeamRotation;
 /** Uses actual shear modulus; trunnions retain the source thin-wall sections. */
 material:BranchBeamRotation;
}
export interface BranchFlexAudit extends BranchBeamReference {
 junctionRotationRad:number;
 orthogonalRotationRad?:number;
 epriK?:number;
 materialK:number;
}
export interface BranchFlexResult{stressIndex?:BranchStressIndex;mode:BranchMode;rotationRad:number;beamRotationRad:number;flexibilityK:number;rigidFitResidualM:number;capNodeCentroidM?:Vec3;key:string;beamAudit?:BranchFlexAudit}

/** Subtract the straight branch and carrier elastic beam rotations separately.
 * EPRI LC1–3: carrier one end fixed (opposite ring free).
 * LC7–9: both ends fixed (central moment: L/16EI bending or L/4GJ torsion).
 * A dummy hollow trunnion always uses both carrier clamps and the existing
 * EPRI thin-wall section convention. No alternate result is a new oracle. */
export function branchBeamReference(s:BranchFlexSettings):BranchBeamReference {
 const I=(D:number,t:number)=>Math.PI/64*(D**4-(D-2*t)**4);
 const Ip=I(s.runOdM,s.runWallM),Ib=I(s.branchOdM,s.branchWallM),E=s.elasticModulusPa,M=Math.abs(s.momentNm);
 const trunnion=s.connection==="trunnion",runEnds=trunnion||s.runEnds==="both"?"both":"one";
 const ip=trunnion?Math.PI*((s.runOdM-s.runWallM)/2)**3*s.runWallM:Ip;
 const ib=trunnion?Math.PI*((s.branchOdM-s.branchWallM)/2)**3*s.branchWallM:Ib;
 const rotation=(convention:BranchEffectiveBeamConvention,torsionFactor:number):BranchBeamRotation=>{
  const branchRotationRad=(M/E)*(s.mode==="torsion"?torsionFactor:1)*s.projectionM/ib;
  // For circular tubes, J=2I. GJ=EI/(1+ν).
  const runCoefficient=runEnds==="both"?(s.mode==="outOfPlane"?torsionFactor/4:1/16):(s.mode==="outOfPlane"?torsionFactor:1)/2;
  const runRotationRad=(M/E)*runCoefficient*s.runLengthM/ip;
  return {convention,torsionFactor,branchRotationRad,runRotationRad,totalRotationRad:branchRotationRad+runRotationRad};
 };
 const material=rotation(trunnion?"trunnionThinWall":"material",1+s.poissonsRatio);
 const epri=trunnion?undefined:rotation("epri",1.3);
 const selected=epri&&s.beamConvention!=="material"?epri:material;
 return {runEnds,normalizationRad:M*s.branchOdM/(E*Ib),selected,epri,material};
}
/** The observed cap rotation is retained as a measured quantity;
 * negative residual k is reported, never clamped or tuned to a benchmark. */
export function branchRotationResidual(s:BranchFlexSettings,rotationRad:number,orthogonalRotationRad?:number):BranchFlexAudit {
 const reference=branchBeamReference(s),measured=Math.abs(rotationRad);
 const junctionRotationRad=measured-reference.selected.totalRotationRad;
 const k=(r:BranchBeamRotation)=>(measured-r.totalRotationRad)/reference.normalizationRad;
 return {...reference,junctionRotationRad,orthogonalRotationRad,epriK:reference.epri?k(reference.epri):undefined,materialK:k(reference.material)};
}
/** Least-squares component of rigid rotation around the applied axis.
 * The full residual is measured after fitting all 3 rotation components. */
export function measureBranchFlex(s:BranchFlexSettings,mesh:{nodeCoordsF64:Float64Array;physicalGroups:readonly {name:string;nodeIndices:Uint32Array}[]},result:{nodalDisplacementF32:Float32Array}):BranchFlexResult{
 const g=mesh.physicalGroups.find(g=>g.name==="face_900003");if(!g||g.nodeIndices.length<3)throw Error("Branch cap missing.");
 const pts=Array.from(g.nodeIndices,i=>({p:Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)) as Vec3,u:Array.from(result.nodalDisplacementF32.slice(3*i,3*i+3)) as Vec3}));
 const avg=(k:"p"|"u")=>[0,1,2].map(i=>pts.reduce((sum,p)=>sum+p[k][i],0)/pts.length) as Vec3,c=avg("p"),u0=avg("u");
 const a=Array.from({length:3},()=>[0,0,0]),b=[0,0,0];
 for(const q of pts){const r=subVec3(q.p,c),u=subVec3(q.u,u0),v=crossVec3(r,u),rr=dotVec3(r,r);for(let i=0;i<3;i++){b[i]+=v[i];for(let j=0;j<3;j++)a[i][j]+=(i===j?rr:0)-r[i]*r[j];}}
 // symmetric 3x3 normal equation; partial pivot elimination
 for(let i=0;i<3;i++){let pivot=i;for(let j=i+1;j<3;j++)if(Math.abs(a[j][i])>Math.abs(a[pivot][i]))pivot=j;[a[i],a[pivot]]=[a[pivot],a[i]];[b[i],b[pivot]]=[b[pivot],b[i]];let d=a[i][i];if(Math.abs(d)<1e-18)throw Error("Degenerate branch cap fit.");for(let k=i;k<3;k++)a[i][k]/=d;b[i]/=d;for(let j=0;j<3;j++)if(j!==i){let f=a[j][i];for(let k=i;k<3;k++)a[j][k]-=f*a[i][k];b[j]-=f*b[i];}}
 const theta=b as Vec3,axis=normalizeVec3(s.rotationAxis),rotationRad=dotVec3(theta,axis);
 let rigidFitResidualM=0;
 for(const q of pts)rigidFitResidualM=Math.max(rigidFitResidualM,Math.hypot(...subVec3(subVec3(q.u,u0),crossVec3(theta,subVec3(q.p,c)))));
 const orthogonalRotationRad=Math.hypot(...subVec3(theta,axis.map(v=>v*rotationRad) as Vec3));
 const beamAudit=branchRotationResidual(s,rotationRad,orthogonalRotationRad),beamRotationRad=beamAudit.selected.totalRotationRad;
 const flexibilityK=beamAudit.junctionRotationRad/beamAudit.normalizationRad;
 return {mode:s.mode,rotationRad,beamRotationRad,flexibilityK,rigidFitResidualM,capNodeCentroidM:c,key:JSON.stringify(s),beamAudit};
}
/** EPRI TR-110162 §7 regression, source WRC_EMP 9969499. Separate from FEA. */
export function trunnionEmpiricalFlex(s:BranchFlexSettings){
 const D=s.runOdM-s.runWallM,d=s.branchOdM-s.branchWallM,DT=D/s.runWallM,dD=d/D,dt=d/s.branchWallM;
 const inRange=DT>=19&&DT<=49&&dD>=.34&&dD<=.85&&dt>=9&&dt<=49;
 return {inRange,DT,dD,dt,value:inRange?(s.mode==="inPlane"?.34*DT**1.351*dD**.058*dt**(-.76):s.mode==="outOfPlane"?.321*(1.47*dD-dD**2.45)*DT**1.86*dD**(-.14)*dt**(-.75):.56*DT**.75*dD**.998*dt**(-.61)):null};
}
