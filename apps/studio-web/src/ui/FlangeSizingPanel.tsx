import type { FlangeSizingCandidate } from "@g3d/core-contracts";
import { useState } from "react";
import type { FlangeUnits, SizingOutcome } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { ruleLabel } from "./flangeCodeComparison";
import { EmptyNotice, PanelSection, ValueList } from "./flangePanelParts";
import { openSizedFlange, openStandardFlange } from "./flangeSizing";
import { show, showLength, showNumber, unitName } from "./flangeUnits";

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const kg = (v: number, units: FlangeUnits) => showNumber(v, "kg", units, v < 10 ? 1 : 0);
const boltsOf = (c: FlangeSizingCandidate) => `${c.geometry.boltCount} × ${c.boltSizeIn}`;

const PRIMARY = "w-full rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500";
const SECONDARY = "w-full rounded border border-slate-700 bg-slate-800 py-1 text-[11px] hover:bg-slate-700";

function StandardFlange({ sizing, lightest }: { sizing: SizingOutcome; lightest: FlangeSizingCandidate | undefined }) {
  const units = useFlangeStore((s) => s.units);
  const { standard } = sizing;
  if (sizing.form.npsInch === null) return null;
  if (!standard) {
    return (
      <PanelSection title="Standard flange">
        <p className="text-[11px] text-slate-300">No standard flange of this pipe size is rated for the pressure and carries these loads.</p>
      </PanelSection>
    );
  }
  const { entry, weightKg, utilization, tighteningUtilization, withinRating } = standard;
  return (
    <PanelSection title="Standard flange">
      <p className="text-[11px] text-slate-300">
        NPS {entry.npsInch} Class {entry.pressureClass} also carries these loads: {kg(weightKg, units)} {unitName("kg", units)}
        {lightest ? `, against ${kg(lightest.weightKg, units)} ${unitName("kg", units)} for the lightest design` : ""}.{" "}
        {withinRating
          ? "The pressure, with the piping loads added as pressure, is within its rating, so ASME asks for no further calculation."
          : `The piping loads go beyond its rating, but it passes Para. 4.16 at ${pct(utilization)}.`}
      </p>
      {tighteningUtilization !== null && tighteningUtilization > 1 && (
        <p className="text-[11px] text-slate-400">
          With its bolts at {sizing.form.tighteningPctSy}% of yield it reaches {pct(tighteningUtilization)} of the tightening limit used here for
          designed flanges. The code sets no such limit; tighten it to the values of ASME PCC-1.
        </p>
      )}
      <p className="text-[11px] text-emerald-300">
        Suggested when it fits: it bolts to standard valves and fittings and needs no special forging.
      </p>
      <button type="button" onClick={() => openStandardFlange(sizing, standard)} className={SECONDARY}>Check the standard flange</button>
    </PanelSection>
  );
}

function Details({ sizing, c }: { sizing: SizingOutcome; c: FlangeSizingCandidate }) {
  const units = useFlangeStore((s) => s.units);
  const mm = (m: number, digits = 0) => showLength(m, units, digits);
  const g = c.geometry;
  const corrosion = sizing.form.corrosionMm * 1e-3;
  return (
    <PanelSection title={`${boltsOf(c)} in.`}>
      <ValueList rows={[
        ["Outside diameter A", mm(g.outsideDiameterAM)],
        ["Bolt circle C", mm(g.boltCircleCM)],
        ["Bolts", `${boltsOf(c)} in., holes ${mm(g.boltHoleDiaM, 1)}`],
        ["Ring thickness t, without raised face", mm(g.ringThicknessTM)],
        ["Raised face", `${mm(g.raisedFaceOdM, 1)} × ${mm(g.raisedFaceHeightM, 1)}`],
        ["Bore B", mm(g.boreDiameterBM - 2 * corrosion, 1)],
        ["Hub at the ring g1", mm(g.hubLargeG1M + corrosion, 1)],
        ["Hub at the pipe g0", mm(g.hubSmallG0M + corrosion, 1)],
        ["Hub length h", mm(g.hubLengthHM)],
        ["Hub fillet radius", `≥ ${mm(g.hubFilletRadiusM, 1)}`],
        ["Gasket", `${showNumber(sizing.gasketIdMm, "mm", units, 0)} / ${show(sizing.gasketOdMm, "mm", units, 0)}`],
        ["Governed by", `${ruleLabel(c.governingRuleId)}${c.governingRuleId.startsWith("BOLT_UP_") ? ", tightening" : c.governingRuleId.includes("_GS_") ? ", seating" : ""}`],
      ]} />
      {corrosion > 0 && (
        <p className="text-[10px] text-slate-400">Sizes are for the new flange. The check and the weight are for the corroded one.</p>
      )}
      <button type="button" onClick={() => openSizedFlange(sizing, c)} className={PRIMARY}>Check and analyse this flange</button>
    </PanelSection>
  );
}

export function FlangeSizingPanel() {
  const sizing = useFlangeStore((s) => s.sizing);
  const units = useFlangeStore((s) => s.units);
  const mm = (m: number, digits = 0) => showLength(m, units, digits);
  const [picked, setPicked] = useState<string | null>(null);
  if (!sizing) return <EmptyNotice>The flanges appear here as soon as the inputs on the left are complete.</EmptyNotice>;
  const { candidates, pipeWallUtilization } = sizing.result;
  const chosen = candidates.find((c) => boltsOf(c) === picked) ?? candidates[0];
  const { form } = sizing;

  return (
    <div className="space-y-3">
      <PanelSection title={sizing.label}>
        <p className="text-[11px] text-slate-400">
          Pipe {mm(sizing.pipeOdM, 1)} × {mm(sizing.pipeWallM, 2)}, {show(form.pressureMpa, "MPa", units, 2)} at {show(form.temperatureC, "°C", units, 0)}
          {form.bendingMomentKnm ? `, ${show(form.bendingMomentKnm, "kN·m", units)}` : ""}{form.axialForceKn ? `, ${show(form.axialForceKn, "kN", units)}` : ""}
        </p>
        {pipeWallUtilization > 1 && (
          <p role="status" className="text-[11px] text-amber-300">
            The pipe wall itself is at {pct(pipeWallUtilization)} of its allowable stress under these loads. Choose a thicker wall; Para. 4.16 does not check this.
          </p>
        )}
        {candidates.length === 0 ? (
          <p role="status" className="text-[11px] text-amber-300">
            No flange passes with these limits. {form.maxOutsideMm > 0 ? "Allow a larger outside diameter, or" : "Try"} a stronger material, a thicker pipe wall or a smaller gasket.
          </p>
        ) : (
          <table className="w-full text-[11px]">
            <thead className="text-[10px] text-slate-400">
              <tr>
                <th className="text-left font-normal">Bolts, in.</th>
                <th className="text-right font-normal">A, {unitName("mm", units)}</th>
                <th className="text-right font-normal">t, {unitName("mm", units)}</th>
                <th className="text-right font-normal">Weight, {unitName("kg", units)}</th>
                <th className="text-right font-normal">Use</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c, i) => (
                <tr key={boltsOf(c)} onClick={() => setPicked(boltsOf(c))}
                  className={`cursor-pointer border-t border-slate-900 ${c === chosen ? "bg-violet-950/70" : "hover:bg-slate-900"}`}>
                  <td className="py-0.5">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="radio" name="sized-flange" checked={c === chosen} onChange={() => setPicked(boltsOf(c))} />
                      {boltsOf(c)}{i === 0 && <span className="text-[10px] text-emerald-300">lightest</span>}
                    </label>
                  </td>
                  <td className="py-0.5 text-right font-mono">{showNumber(c.geometry.outsideDiameterAM * 1e3, "mm", units, 0)}</td>
                  <td className="py-0.5 text-right font-mono">{showNumber(c.geometry.ringThicknessTM * 1e3, "mm", units, 0)}</td>
                  <td className="py-0.5 text-right font-mono">{kg(c.weightKg, units)}</td>
                  <td className="py-0.5 text-right font-mono">{pct(c.utilization)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PanelSection>
      {chosen && <Details sizing={sizing} c={chosen} />}
      <StandardFlange sizing={sizing} lightest={candidates[0]} />
      <p className="text-[10px] text-slate-400">
        Room for the wrench follows TEMA Table D-5, not checked against a controlled copy. The tightening
        check is not a code rule: it holds the 4.16 stresses below yield and the rotation within 0.3° at the tightening load. Not covered:
        pressure test, fatigue and thermal loads. Run the 3D analysis before you settle on a flange:
        it often shows more rotation than the formulas. The formulas leave out the bolt holes, which make a ring with many bolts softer. A responsible engineer must approve the design.
      </p>
    </div>
  );
}
