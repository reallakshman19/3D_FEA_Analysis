import type { PvComponentSpec } from "./pvPipingTypes";

/** True for the trunnions whose toe stresses the app can work out: hollow, centred, alone on a cylinder, with no pad or a wide enough wrapped pad. */
export function hasTrunnionToeStress(s: PvComponentSpec): boolean {
  return (
    s.kind === "nozzle_on_shell" &&
    (!s.hostShape || s.hostShape === "CYLINDER") &&
    s.attachmentKind === "trunnion" &&
    s.trunnionConstruction === "HOLLOW" &&
    !s.additionalAttachments?.length &&
    !(s.repadThicknessM > 0 && (!s.padUnrolledWidthM || s.padUnrolledWidthM <= s.wallThicknessM + s.repadThicknessM)) &&
    Math.abs((s.attachmentStationM ?? s.lengthM / 2) - s.lengthM / 2) <= 1e-8
  );
}
