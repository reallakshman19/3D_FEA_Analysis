import type {CylindricalNozzleMeshProfile,Vec3} from "@g3d/core-contracts";
import {isHostBore,inRigidFootprint} from "./rigidFootprint";
import {padBoreFace} from "./padShellSurface";
/** Shared, continuous wetted side. Solid lugs use a host-only footprint,
 * nozzles retain their physical neck. Different neck thicknesses are kept. */
export function multiBoreFace(profiles:CylindricalNozzleMeshProfile[],points:readonly Vec3[]):{host:boolean;thickness:number}|undefined{
 if(isHostBore(profiles[0],points))return {host:true,thickness:profiles[0].hostThicknessM};
 const match=profiles.filter(p=>!p.rigidFootprint&&padBoreFace(p,points)==="neck");
 if(match.length>1)throw Error("Ambiguous multi-attachment neck skin.");
 if(match.length===1)return {host:false,thickness:match[0].attachmentThicknessM};
}
export function multiPlugAt(profiles:CylindricalNozzleMeshProfile[],x:Vec3){
 const matches=profiles.filter(p=>p.rigidFootprint&&inRigidFootprint(p,x));
 if(matches.length>1)throw Error("Overlapping equivalent stiff footprints.");
 return matches[0];
}
