import type { FlangeTet10Mesh } from "@g3d/core-contracts";
import { useFlangeStore } from "../state/useFlangeStore";
import { meshQualityRows, sclLabel } from "./flangeCodeComparison";
import { describeMesh, meshConfigOf, meshKey } from "./flangeDesign";
import { showLength, showNumber, unitName } from "./flangeUnits";
import { EmptyNotice, PanelSection, QualityTable, StaleNotice, ValueList } from "./flangePanelParts";

const SECTOR_LABELS: Record<FlangeTet10Mesh["resolvedSector"], string> = {
  singleBoltHalfSector: "half a bolt pitch",
  halfModel180: "half flange (180°)",
  fullModel360: "full flange (360°)",
};
const mib = (bytes: number) => `${(bytes / 1048576).toFixed(0)} MiB`;
const regionLabel = (name: string) => name.replaceAll("_", " ").toLowerCase();

export function FlangeMeshPanel() {
  const s = useFlangeStore();
  const { mesh, memoryEstimate: est } = s;
  if (!mesh) {
    return (
      <div className="space-y-3">
        <EmptyNotice>No mesh yet. Press Generate mesh on the left to see it in the 3D view.</EmptyNotice>
        {est && (
          <PanelSection title="Expected mesh">
            <ValueList rows={[
              ["Model", SECTOR_LABELS[est.resolvedSector]],
              ["Elements (Tet10)", est.estimatedTet10Count.toLocaleString()],
              ["Equations", est.estimatedDofCount.toLocaleString()],
              ["Memory", `${mib(est.estimatedPeakRamBytes)} of ${mib(est.budgetBytes)}`],
            ]} />
          </PanelSection>
        )}
      </div>
    );
  }
  const q = mesh.qualityAudit;
  const cfg = s.meshKey ? meshConfigOf(s.meshKey) : null;
  const local = cfg?.localRefinement;
  return (
    <div className="space-y-3">
      {s.design && s.meshKey !== meshKey(s.design) && <StaleNotice what="mesh" />}
      <PanelSection title="Mesh">
        <ValueList rows={[
          ["Model", SECTOR_LABELS[mesh.resolvedSector]],
          ["Elements (Tet10)", q.tet10Count.toLocaleString()],
          ["Nodes", q.nodeCount.toLocaleString()],
          ["Equations", q.dofCount.toLocaleString()],
          ["Layers through the hub wall", q.radialWallLayers],
          ["Layers through the ring", q.ringAxialLayers],
          ["Memory", mib(mesh.memoryEstimate.estimatedPeakRamBytes)],
        ]} />
      </PanelSection>
      <PanelSection title="Mesh quality">
        <QualityTable rows={meshQualityRows(mesh, !!local)} />
        {!s.contactReport && (
          <p className="text-[10px] text-slate-400">The 3D view is coloured by element shape: 1 is a regular tetrahedron, 0 is flat.</p>
        )}
        {local && (
          <p className="text-[10px] text-slate-400">
            Small elements at the refined places are long around the flange, which lowers the scaled Jacobian. Judge them with Check the mesh.
          </p>
        )}
        {cfg && <p className="text-[10px] text-slate-400">{describeMesh(cfg, s.units)}</p>}
      </PanelSection>
      <PanelSection title="Load and support faces">
        <table className="w-full text-left text-[11px]">
          <thead className="text-[10px] text-slate-400">
            <tr><th className="font-normal">Face</th><th className="text-right font-normal">Triangles</th><th className="text-right font-normal">Area, {unitName("mm²", s.units)}</th></tr>
          </thead>
          <tbody>
            {mesh.namedRegions.filter((r) => r.faceCount > 0).map((r) => (
              <tr key={r.name} className="border-t border-slate-900">
                <td className="py-0.5">{regionLabel(r.name)}</td>
                <td className="py-0.5 text-right font-mono">{r.faceCount}</td>
                <td className="py-0.5 text-right font-mono">{showNumber(r.areaM2 * 1e6, "mm²", s.units, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PanelSection>
      <PanelSection title="Stress lines">
        <ul className="space-y-0.5 text-[11px]">
          {mesh.part5Scls.map((scl) => (
            <li key={scl.id} className="flex justify-between gap-2" title={scl.description}>
              <span>{sclLabel(scl.id)}</span>
              <span className="font-mono text-slate-400">{showLength(scl.thicknessM, s.units)}</span>
            </li>
          ))}
        </ul>
      </PanelSection>
    </div>
  );
}
