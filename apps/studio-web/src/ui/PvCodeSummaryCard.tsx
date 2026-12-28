import type { DisplayUnit, MaterialSpec } from "@g3d/core-contracts";
import { resolveAllowableStressPa } from "./materialLibrary";
import type { PvComponentSpec } from "./pvPipingBuilder";
import {
  computeAsmePvCheck,
  formatPressure,
  type AsmeCodeBasis,
  type PressureUnit,
} from "./pvPipingLibrary";
import { formatLength } from "./units";

export interface PvCodeSummaryCardProps {
  spec: PvComponentSpec;
  material: MaterialSpec | undefined;
  displayUnit: DisplayUnit;
  pressureUnit: PressureUnit;
}

export function resolveCodeBasis(spec: PvComponentSpec): AsmeCodeBasis {
  if (spec.kind === "pressure_vessel" && spec.headType === "ellipsoidal_2_1") {
    return "ug32_ellipsoidal";
  }
  if (spec.kind === "pipe_spool" || spec.kind === "pipe_elbow_90" || spec.kind === "concentric_reducer") {
    return "b31_3_pipe";
  }
  return "ug27_shell";
}

export function PvCodeSummaryCard({
  spec, material, displayUnit, pressureUnit,
}: PvCodeSummaryCardProps) {
  if(spec.hostShape&&spec.hostShape!=="CYLINDER")return <p className="rounded border border-amber-800 p-2 text-amber-200 text-[10px]">Curved-shell code margins are not qualified by the cylindrical UG-27 screen. WRC section 3 and physical FEA are separate.</p>;
  const basis = resolveCodeBasis(spec);
  const allowableStressPa = resolveAllowableStressPa(material);
  const check = computeAsmePvCheck({
    basis,
    innerDiameterM: spec.innerDiameterM,
    wallThicknessM: spec.wallThicknessM,
    designPressurePa: spec.designPressurePa,
    allowableStressPa,
    jointEfficiency: spec.jointEfficiency,
    corrosionAllowanceM: spec.corrosionAllowanceM,
  });

  return (
    <div className={`space-y-1.5 rounded-md border p-2.5 text-[11px] ${
      check.pass
        ? "border-emerald-800/70 bg-emerald-950/25 text-slate-200"
        : "border-rose-800/80 bg-rose-950/35 text-rose-100"
    }`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-white">{check.codeLabel}</span>
        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
          check.pass ? "bg-emerald-600/30 text-emerald-300" : "bg-rose-600/40 text-rose-200"
        }`}>
          {check.pass ? "PASS" : "UNDERSIZED"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10px]">
        <div className="text-slate-400">Req Wall (incl. CA)</div>
        <div className="text-right text-slate-100">{formatLength(check.requiredWallWithCaM, displayUnit, 2)}</div>

        <div className="text-slate-400">Provided Wall (Corroded)</div>
        <div className="text-right text-slate-100">
          {formatLength(spec.wallThicknessM, displayUnit, 2)} ({formatLength(check.corrodedWallM, displayUnit, 2)})
        </div>

        <div className="text-slate-400">Max Allowed (MAWP)</div>
        <div className="text-right text-sky-300">{formatPressure(check.mawpPa, pressureUnit, 2)}</div>

        <div className="text-slate-400">Barlow Hoop Stress</div>
        <div className="text-right text-amber-300">{(check.hoopStressPa / 1e6).toFixed(1)} MPa</div>

        <div className="text-slate-400">End-Cap Thrust Force</div>
        <div className="text-right text-slate-200">{(check.axialEndThrustN / 1000).toFixed(2)} kN</div>

        <div className="text-slate-400">Code Utilization</div>
        <div className={`text-right ${check.utilizationRatio <= 1 ? "text-emerald-300" : "text-rose-300"}`}>
          {(check.utilizationRatio * 100).toFixed(1)}% (S={(allowableStressPa / 1e6).toFixed(0)} MPa)
        </div>
      </div>
    </div>
  );
}
