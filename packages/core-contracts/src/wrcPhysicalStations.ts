import type {Vec3} from "./math3d";
import type {ShellWrcLoadSet} from "./sceneModel";
import type {WrcPointRow} from "./simulationPort";
export interface WrcPhysicalSurfaceSample{pointM:Vec3;gapM:number;circumferentialMpa:number;longitudinalMpa:number;shearMpa:number;recoveryMethod?:"tet10-element-gradient"|"tet10-nodal-recovery"|"shell-nodal-recovery"|"shell-element-centroid";actualPointM?:Vec3;supportFaces?:number;supportM?:number}
export interface WrcPhysicalStationRow{location:WrcPointRow["location"];samples:(WrcPhysicalSurfaceSample|null)[];targetPointsM?: (Vec3|null)[];point:Omit<WrcPhysicalSurfaceSample,"pointM"|"gapM"|"recoveryMethod"|"actualPointM"|"supportFaces"|"supportM"> & {stressIntensityMpa:number}|null}
export interface WrcPhysicalActionReceipt{
 requested:ShellWrcLoadSet;
 wrenchStatus:"matched"|"mismatch"|"unverified";
 signedAtReference?:ShellWrcLoadSet;
 referencePointM:Vec3;
 tipPointM?:Vec3;
 tipForceN?:Vec3;
 tipMomentNm?:Vec3;
 additionalLoadIds:string[];
 pressureLoads:{id:string;pressurePa:number;targetEntityIds:number[]}[];
 pressureMode:"external-only"|"open-ended wetted pressure"|"other or mixed pressure";
}
export interface WrcPhysicalStationReceipt{schema:"wrc-physical-stations/1";method:"general-shell"|"physical-tet10";location:"ATTACHMENT"|"PAD_EDGE";key:string;pressureMode:WrcPhysicalActionReceipt["pressureMode"];loadReceipt?:WrcPhysicalActionReceipt;rows:WrcPhysicalStationRow[];notes:string[]}
export function wrcPhysicalStation(location:WrcPointRow["location"],f:number,rm:number,t:number,along:number,around:number,solid:boolean){
 const ro=rm+t/2,r=solid?(location[1]==="u"?ro:rm-t/2):rm;
 if(!(ro>around&&along>0&&t>0&&r>0&&f>=0))return null;
 const axial=location[0]==="A"||location[0]==="B",sgn=location[0]==="A"||location[0]==="D"?-1:1;
 // Toe projected on the actual outer cylinder; offsets measured along its developed surface.
 const theta=axial?0:sgn*(Math.asin(around/ro)+f*t/ro);
 const x=axial?sgn*(along+f*t):0;
 return {local:[x,r*Math.cos(theta),r*Math.sin(theta)] as Vec3,circ:[0,-Math.sin(theta),Math.cos(theta)] as Vec3,radius:r,shearSign:axial?1:-1};
}

/** WRC polar local longitudinal coordinate increases opposite CAD +X, both endpoints fixed. */
export function wrcSourceStationM(lengthM:number,cadStationM:number):number{return lengthM-cadStationM;}
