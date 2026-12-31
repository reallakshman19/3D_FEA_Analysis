import {reducedWall,wrcSourceStationM} from "@g3d/core-contracts";
import {MultiAttachmentFields} from "./MultiAttachmentFields";
import type { DisplayUnit, ShellNozzleAttachmentKind } from "@g3d/core-contracts";
import type { PvComponentSpec } from "./pvPipingBuilder";
import { displayToMeters, formatLength, metersToDisplay } from "./units";
import {NumberField} from "./NumberField";

export interface NozzleOnShellFieldsProps {
  spec: PvComponentSpec;
  displayUnit: DisplayUnit;
  onChange: (next: PvComponentSpec) => void;
}

export function NozzleOnShellFields({ spec, displayUnit, onChange }: NozzleOnShellFieldsProps) {
  const toLen = (m: number) => Number(metersToDisplay(m, displayUnit).toFixed(8));
  const fromLen = (v: number) => Math.max(0.001, displayToMeters(v, displayUnit));
  const step = displayUnit === "m" ? 0.01 : displayUnit === "cm" ? 0.5 : displayUnit === "in" ? 0.1 : 1;
  const curved=spec.hostShape!==undefined&&spec.hostShape!=="CYLINDER";
  const attKind: ShellNozzleAttachmentKind = spec.attachmentKind ?? "nozzle";
  const odM = spec.innerDiameterM + 2 * spec.wallThicknessM;

  const setOdM = (nextOd: number) => {
    const inner = nextOd - 2 * spec.wallThicknessM;
    onChange({ ...spec, innerDiameterM: inner });
  };

  return (
    <div className="space-y-2 rounded-md border border-slate-800 bg-slate-950/60 p-2 text-[10px]">
      <label className="flex flex-col gap-1">Host shell shape<select aria-label="Host shell shape" value={spec.hostShape??"CYLINDER"} onChange={e=>{const shape=e.target.value as PvComponentSpec["hostShape"];onChange({...spec,hostShape:shape,additionalAttachments:shape==="CYLINDER"?spec.additionalAttachments:undefined,headInsideDepthM:shape==="ELLIPSOIDAL_HEAD"?spec.innerDiameterM/4:undefined,headEquivalentRadiusM:shape==="ELLIPSOIDAL_HEAD"?.9*spec.innerDiameterM:undefined,polarAngleDeg:0,sphereSupportCutDepthM:0});}} className="rounded bg-slate-900 p-1">
        <option value="CYLINDER">Cylinder</option><option value="SPHERE">Full sphere</option><option value="HEMISPHERE">Hemisphere (equatorial rim)</option><option value="ELLIPSOIDAL_HEAD">Ellipsoidal head</option></select></label>
      {curved&&<div className="space-y-1 rounded border border-sky-800 p-2 text-[10px]">
        <label>Polar angle from crown (°)<input type="number" value={spec.polarAngleDeg??0} onChange={e=>onChange({...spec,polarAngleDeg:Number(e.target.value)})} className="w-full rounded bg-slate-950 p-1"/></label>
        {spec.hostShape==="ELLIPSOIDAL_HEAD"&&<><label>Actual inside head depth ({displayUnit})<input type="number" value={toLen(spec.headInsideDepthM??0)} onChange={e=>onChange({...spec,headInsideDepthM:fromLen(Number(e.target.value))})} className="w-full rounded bg-slate-950 p-1"/></label><label>WRC equivalent inside radius ({displayUnit})<input type="number" value={toLen(spec.headEquivalentRadiusM??0)} onChange={e=>onChange({...spec,headEquivalentRadiusM:fromLen(Number(e.target.value))})} className="w-full rounded bg-slate-950 p-1"/></label><p className="text-amber-300">Equivalent radius is separate from actual CAD. Concentric ellipsoidal surfaces approximate normal thickness between crown and tangent.</p></>}
        {spec.hostShape==="SPHERE"&&<label>Remote support cut depth ({displayUnit}, 0=closed sphere)<input type="number" min={0} value={toLen(spec.sphereSupportCutDepthM??0)} onChange={e=>onChange({...spec,sphereSupportCutDepthM:Math.max(0,displayToMeters(Number(e.target.value),displayUnit))})} className="w-full rounded bg-slate-950 p-1"/></label>}
        <p className="text-amber-300">WRC 537 spherical charts; physical support and projection need explicit source assumptions.</p>
      </div>}
      <div className="grid grid-cols-3 gap-1.5">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Attachment Type</span>
          <select
            value={attKind}
            onChange={(e) => onChange({ ...spec, attachmentKind: e.target.value as ShellNozzleAttachmentKind })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-sky-200"
          >
            <option value="nozzle">Nozzle (Hollow)</option>
            <option value="trunnion">Trunnion (select construction)</option>
            <option value="lug">Lug (Rectangular)</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Shell OD ({displayUnit})</span>
          <input
            type="number"
            step={step * 5}
            value={toLen(odM)}
            onChange={(e) => Number(e.target.value) > 0 && setOdM(fromLen(Number(e.target.value)))}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>
        {!curved&&<label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Station x ({displayUnit})</span>
          <input
            type="number"
            step={step * 5}
            value={toLen(spec.attachmentStationM ?? spec.lengthM * 0.5)}
            onChange={(e) => Number(e.target.value) > 0 && onChange({ ...spec, attachmentStationM: fromLen(Number(e.target.value)) })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>}
      </div>

      {!curved&&<label className="block text-[10px] text-slate-400">WRC source station ({displayUnit})<input aria-label={`WRC source station (${displayUnit})`} type="number" value={toLen(wrcSourceStationM(spec.lengthM,spec.attachmentStationM??spec.lengthM/2))} onChange={e=>{const x=displayToMeters(Number(e.target.value),displayUnit);if(x>0&&x<spec.lengthM)onChange({...spec,attachmentStationM:wrcSourceStationM(spec.lengthM,x)});}} className="w-full rounded bg-slate-900 p-1"/><span>From CAD +X end; synchronizes the CAD station above. Polar frame is reversed.</span></label>}
      {attKind==="trunnion"&&<label>Trunnion construction <select aria-label="Trunnion construction" className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-sky-200" value={spec.trunnionConstruction??"SOLID"} onChange={e=>onChange({...spec,trunnionConstruction:e.target.value as "SOLID"|"HOLLOW"})}><option value="SOLID">Solid</option><option value="HOLLOW">Hollow, carrier wall intact</option></select></label>}
      <div className="grid grid-cols-3 gap-1.5">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">{curved?"Azimuth (° around crown axis)":"Angle (° around X)"}</span>
          <input
            type="number"
            step={15}
            value={spec.attachmentAngleDeg ?? 0}
            onChange={(e) => onChange({ ...spec, attachmentAngleDeg: Number(e.target.value) || 0 })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>

        {attKind === "lug" ? (
          <>
            <label className="flex flex-col gap-0.5">
              <span className="text-slate-400">Lug Along ({displayUnit})</span>
              <input
                type="number"
                step={step}
                value={toLen(spec.lugLengthAlongM ?? 0.2)}
                onChange={(e) => Number(e.target.value) > 0 && onChange({ ...spec, lugLengthAlongM: fromLen(Number(e.target.value)) })}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-slate-400">Lug Around ({displayUnit})</span>
              <input
                type="number"
                step={step}
                value={toLen(spec.lugWidthAroundM ?? 0.1)}
                onChange={(e) => Number(e.target.value) > 0 && onChange({ ...spec, lugWidthAroundM: fromLen(Number(e.target.value)) })}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
              />
            </label>
          </>
        ) : (
          <>
            <label className="flex flex-col gap-0.5">
              <span className="text-slate-400">Att. OD ({displayUnit})</span>
              <input
                type="number"
                step={step}
                value={toLen(spec.nozzleOdM)}
                onChange={(e) => Number(e.target.value) > 0 && onChange({ ...spec, nozzleOdM: fromLen(Number(e.target.value)) })}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-slate-400">{attKind === "trunnion" && spec.trunnionConstruction!=="HOLLOW" ? "Proj. H" : "Att. Wall"} ({displayUnit})</span>
              <input
                type="number"
                step={attKind === "trunnion" ? step : step * 0.2}
                value={toLen(attKind === "trunnion" && spec.trunnionConstruction!=="HOLLOW" ? spec.nozzleHeightM : spec.nozzleWallM)}
                onChange={(e) =>
                  Number(e.target.value) > 0 &&
                  onChange(
                    attKind === "trunnion" && spec.trunnionConstruction!=="HOLLOW"
                      ? { ...spec, nozzleHeightM: fromLen(Number(e.target.value)) }
                      : { ...spec, nozzleWallM: spec.thinWallBranch?displayToMeters(Number(e.target.value),displayUnit):fromLen(Number(e.target.value)) }
                  )
                }
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
              />
            </label>
          </>
        )}
      </div>

      {!curved&&attKind==="nozzle"&&<label className="block text-amber-300"><input type="checkbox" checked={Boolean(spec.thinWallBranch)} onChange={e=>onChange({...spec,thinWallBranch:e.target.checked||undefined})}/> Explicit thin-wall branch benchmark geometry (0.5–2 mm; no pressure/pad or design approval)</label>}
      {attKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW"&&<div className="grid grid-cols-2 gap-1.5 text-[11px]"><label>Unrolled pad extension ({displayUnit}, 0=off)<input type="number" min={0} className="w-full bg-slate-900" value={toLen(spec.padUnrolledWidthM??0)} onChange={e=>onChange({...spec,padUnrolledWidthM:Math.max(0,displayToMeters(Number(e.target.value),displayUnit)),padOdM:0})}/></label><label>Pad CAD sections<input type="number" min={16} max={96} className="w-full bg-slate-900" value={spec.padSections??32} onChange={e=>onChange({...spec,padSections:Number(e.target.value)})}/></label><p className="col-span-2 text-amber-300">Unrolled extension is measured along the pad outer surface; section approximation. Use zero projected Pad OD.</p></div>}
      <div className="grid grid-cols-3 gap-1.5">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Pad OD ({displayUnit}, 0=off)</span>
          <input
            type="number"
            step={step * 2}
            value={toLen(spec.padOdM ?? 0)}
            onChange={(e) => onChange({ ...spec, padOdM: Math.max(0, displayToMeters(Number(e.target.value), displayUnit)) })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Pad t ({displayUnit})</span>
          <input
            type="number"
            step={step * 0.2}
            value={toLen(spec.repadThicknessM)}
            onChange={(e) => onChange({ ...spec, repadThicknessM: Math.max(0, displayToMeters(Number(e.target.value), displayUnit)) })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">Attachment projection H ({displayUnit})</span>
          <input
            type="number"
            step={step}
            value={toLen(spec.nozzleHeightM)}
            onChange={(e) => Number(e.target.value) > 0 && onChange({ ...spec, nozzleHeightM: fromLen(Number(e.target.value)) })}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-[11px] text-slate-100"
          />
        </label>
      </div>
      {!curved&&attKind==="trunnion"&&spec.trunnionConstruction==="HOLLOW"&&(()=>{const mill=spec.millTolerancePct,left=reducedWall(spec.wallThicknessM,mill??0,spec.corrosionAllowanceM);return <div className="space-y-1">
        <NumberField label="Mill tolerance (%)" placeholder="Not entered" value={mill} onChange={v=>{if(v===undefined||v>=0&&v<100)onChange({...spec,millTolerancePct:v});}}/>
        <p role={left>0?undefined:"alert"} className={left>0?"text-slate-400":"text-red-300"}>{left>0?`Pipe wall left: ${formatLength(left,displayUnit)} of ${formatLength(spec.wallThicknessM,displayUnit)}. Under Simulate, tick the boxes to use this wall and the design pressure in the FE model.`:"Corrosion allowance and mill tolerance use up the whole pipe wall."}</p></div>;})()}
      {!curved&&<MultiAttachmentFields spec={spec} displayUnit={displayUnit} onChange={onChange}/>}
    </div>
  );
}
