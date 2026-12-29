import {useState} from "react";
import {physicalSectorGeometry,sectorMirrorSupports,validatePhysicalSectorMesh,type FeaStudySpec,type SolidNode,type VolumeMeshPayload} from "@g3d/core-contracts";
export function AxisymmetricSectorPanel({node,study,mesh,onChange}:{node:SolidNode;study:FeaStudySpec;mesh?:VolumeMeshPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const [err,E]=useState("");let angle=0;try{angle=physicalSectorGeometry(node)?.degrees??0}catch(e){return <p role="alert">{String(e)}</p>}
 let audit;try{audit=mesh?validatePhysicalSectorMesh(node,study,mesh):undefined;}catch(e){return <p role="alert">{String(e)}</p>}
 return <details className="rounded border border-cyan-800 p-2 text-[11px]" open><summary className="font-semibold text-cyan-300">Physical axisymmetric sector · {angle}°</summary>
 <p>CAD is a real solid sector. Both radial faces are mirror planes (free radial/axial displacement); add an independent axial datum. Thermal mirror faces are adiabatic. Only axisymmetric loading is represented, not a general full-cylinder load.</p>
 {audit&&<p data-testid="sector-mesh-receipt">Verified physical sector: {audit.degrees}°; measured half-angle {audit.maxAngleDeg.toFixed(5)}°; mesh corner volume {audit.meshCornerVolumeM3.toPrecision(8)} m³ | CAD exact {audit.expectedVolumeM3.toPrecision(8)} m³.</p>}
 <button type="button" className="w-full rounded bg-cyan-800 p-1" onClick={()=>{try{onChange({...study,constraints:[...study.constraints.filter(c=>!c.id.startsWith("sector_mirror_")),...sectorMirrorSupports(node)]});E("")}catch(e){E(String(e))}}}>Apply sector mirror supports</button>{err&&<p role="alert">{err}</p>}
 </details>;
}