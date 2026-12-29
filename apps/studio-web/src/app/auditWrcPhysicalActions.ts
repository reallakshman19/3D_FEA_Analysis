import {crossVec3,dotVec3,subVec3,type Vec3,type FeaLoad,type ShellWrcLoadSet} from "@g3d/core-contracts";
import type {WrcPhysicalActionReceipt} from "@g3d/core-contracts";
const wrenchId="wrc_benchmark_nozzle_tip_wrench",pressureId="wrc_benchmark_wetted_pressure";

/** Reconstruct the declared applied action from the physical face signature.
 * The solver's action is at the tip; source comparison is at the midsurface.
 * This is a study-action audit, not a claim of solved nodal equilibrium. */
export function auditWrcPhysicalActions(loads:FeaLoad[],nodeId:string,referencePointM:Vec3,X:Vec3,Y:Vec3,Z:Vec3,requested:ShellWrcLoadSet):WrcPhysicalActionReceipt{
 const candidates=loads.filter(l=>l.id===wrenchId),load=candidates.length===1?candidates[0]:undefined;
 const pressures=loads.filter(l=>l.kind==="pressure");
 const canonicalPressure=pressures.filter(l=>l.id===pressureId&&Number.isFinite(l.pressurePa)&&l.pressurePa>=0&&
  l.targets.length>=1&&l.targets.length<=2&&l.targets.some(t=>t.entityId===900004)&&
  new Set(l.targets.map(t=>t.entityId)).size===l.targets.length&&
  l.targets.every(t=>t.nodeId===nodeId&&t.kind==="face"&&(t.entityId===900004||t.entityId===900005)&&t.signature?.includes("|cylinder:")));
 const receipt:WrcPhysicalActionReceipt={
  requested:{...requested},wrenchStatus:"unverified",referencePointM,
  pressureMode:pressures.length===0?"external-only":pressures.length===1&&canonicalPressure.length===1?"open-ended wetted pressure":"other or mixed pressure",
  additionalLoadIds:loads.filter(l=>l!==load&&!canonicalPressure.includes(l as typeof canonicalPressure[number])).map(l=>l.id),
  pressureLoads:pressures.map(l=>({id:l.id,pressurePa:l.pressurePa,targetEntityIds:l.targets.map(t=>t.entityId)}))
 };
 if(load?.kind!=="wrench"||load.targets.length!==1||!load.forceN.every(Number.isFinite)||!load.momentNm.every(Number.isFinite))return receipt;
 const target=load.targets[0];
 if(target.nodeId!==nodeId||target.kind!=="face"||target.entityId!==900003)return receipt;
 const signature=target.signature?.split("|").filter(s=>s.startsWith("attachmentTip:"));
 if(signature?.length!==1)return receipt;
 const coords=signature[0].slice("attachmentTip:".length).split(",");
 if(coords.length!==3||coords.some(c=>!c.trim()))return receipt;
 const tip=coords.map(Number) as Vec3;if(!tip.every(Number.isFinite))return receipt;
 const F=load.forceN,leverMoment=crossVec3(subVec3(tip,referencePointM),F),M=load.momentNm.map((x,i)=>x+leverMoment[i]) as Vec3;
 const signedAtReference={P:-dotVec3(F,Y),Vc:dotVec3(F,Z),Vl:-dotVec3(F,X),Mc:-dotVec3(M,X),Ml:-dotVec3(M,Z),Mt:-dotVec3(M,Y)};
 const matches=(Object.keys(signedAtReference) as (keyof ShellWrcLoadSet)[]).every(k=>Number.isFinite(requested[k])&&Math.abs(signedAtReference[k]-requested[k])<=1e-8*Math.max(1,Math.abs(requested[k]),Math.abs(signedAtReference[k])));
 return {...receipt,tipPointM:tip,tipForceN:F,tipMomentNm:load.momentNm,signedAtReference,wrenchStatus:matches?"matched":"mismatch"};
}
