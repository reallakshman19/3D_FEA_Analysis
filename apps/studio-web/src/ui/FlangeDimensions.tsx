import type { FlangeGeometrySpec } from "@g3d/core-contracts";
import { useState } from "react";
import type { FlangeDesign, FlangeDimensionKey } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { BOLT_SIZES_IN } from "./flangeDefaults";
import { INPUT, NumberInput, SECONDARY } from "./flangeFormParts";
import { showLength } from "./flangeUnits";

const DIMENSIONS: [key: FlangeDimensionKey, label: string, read: (s: FlangeGeometrySpec) => number][] = [
  ["outsideDiameter", "Outside diameter A", (s) => s.outsideDiameterAM],
  ["bore", "Bore B", (s) => s.boreDiameterBM],
  ["boltCircle", "Bolt circle C", (s) => s.boltCircleCM],
  ["ringThickness", "Thickness t, without raised face", (s) => s.ringThicknessTM],
  ["raisedFaceOd", "Raised face diameter", (s) => s.raisedFaceOdM],
  ["raisedFaceHeight", "Raised face height", (s) => s.raisedFaceHeightM],
  ["hubSmallG0", "Hub at the pipe g0", (s) => s.hubSmallG0M],
  ["hubLargeG1", "Hub at the ring g1", (s) => s.hubLargeG1M],
  ["hubLength", "Hub length h", (s) => s.hubLengthHM],
  ["hubFillet", "Hub fillet radius (assumed)", (s) => s.hubFilletRadiusM],
  ["boltHole", "Bolt hole", (s) => s.boltHoleDiaM],
];

/** The pipe of a slip-on flange is chosen by its wall, so it is not in this list. */
const SLIP_ON: typeof DIMENSIONS = [
  ...DIMENSIONS.filter(([key]) => !["bore", "hubSmallG0", "hubLargeG1", "hubFillet"].includes(key)),
  ["flangeBore", "Bore of the flange", (s) => s.socketBoreDiaM ?? 0],
  ["hubLargeG1", "Hub thickness", (s) => s.hubLargeG1M],
  ["pipeEnd", "Pipe end behind the gasket face (assumed)", (s) => s.socketAxialGapM ?? 0],
  ["backWeld", "Weld behind the hub, leg (assumed)", (s) => s.socketFilletLegM ?? 0],
];

/** Dimensions and bolts of the flange, to read or to type over. */
export function FlangeDimensions({ shown }: { shown: FlangeDesign }) {
  const s = useFlangeStore();
  const { catalogForm: f, units } = s;
  const [editDimensions, setEditDimensions] = useState(false);
  const rows = shown.spec.flangeType === "slipOn" ? SLIP_ON : DIMENSIONS;
  const groove = shown.spec.facing === "ringTypeJoint" ? shown.spec.rtjGroove : null;
  return (
    <>
      <table className="w-full text-[11px]">
        <tbody>
          {rows.map(([key, label, read]) => (
            <tr key={key} className="border-t border-slate-900">
              <td className={`py-0.5 ${f.dimensionOverridesMm[key] === undefined ? "text-slate-400" : "text-amber-200"}`}>{label}</td>
              <td className="w-24 py-0.5 text-right font-mono">
                {editDimensions ? (
                  <NumberInput unit="mm" step={0.1} label={label} className={`${INPUT} text-right`}
                    value={f.dimensionOverridesMm[key] ?? Number((read(shown.spec) * 1e3).toFixed(2))}
                    onChange={(mm) => s.patchCatalogForm({ dimensionOverridesMm: { ...f.dimensionOverridesMm, [key]: mm } })} />
                ) : showLength(read(shown.spec), units)}
              </td>
            </tr>
          ))}
          {groove && ([["Ring groove width", groove.grooveWidthFM], ["Ring groove depth", groove.grooveDepthEM]] as const).map(([label, m]) => (
            <tr key={label} className="border-t border-slate-900">
              <td className="py-0.5 text-slate-400">{label}</td>
              <td className="py-0.5 text-right font-mono">{showLength(m, units, 2)}</td>
            </tr>
          ))}
          <tr className="border-t border-slate-900">
            <td className={`py-0.5 ${f.boltCountTyped === null ? "text-slate-400" : "text-amber-200"}`}>Number of bolts</td>
            <td className="py-0.5 text-right font-mono">
              {editDimensions
                ? <NumberInput label="Number of bolts" min={4} max={120} step={4} className={`${INPUT} text-right`} value={f.boltCountTyped ?? shown.spec.boltCount}
                    onChange={(boltCountTyped) => s.patchCatalogForm({ boltCountTyped })} />
                : shown.spec.boltCount}
            </td>
          </tr>
          <tr className="border-t border-slate-900">
            <td className={`py-0.5 ${f.boltSizeTyped === null ? "text-slate-400" : "text-amber-200"}`}>Bolt size</td>
            <td className="py-0.5 text-right font-mono">
              {editDimensions ? (
                <select aria-label="Bolt size" value={f.boltSizeTyped ?? shown.boltSizeIn} onChange={(e) => s.patchCatalogForm({ boltSizeTyped: e.target.value })} className={INPUT}>
                  {BOLT_SIZES_IN.map((b) => <option key={b} value={b}>{b} in.</option>)}
                </select>
              ) : `${shown.boltSizeIn} in.`}
            </td>
          </tr>
        </tbody>
      </table>
      <button type="button" onClick={() => setEditDimensions((v) => !v)} className={`${SECONDARY} w-full`}>
        {editDimensions ? "Done" : "Change dimensions and bolts"}
      </button>
    </>
  );
}
