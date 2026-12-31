import { lazy, Suspense } from "react";
import {nominalYieldPa} from "./materialLibrary";
import { IDENTITY_TRANSFORM, type DisplayUnit, type Generic3dDocument, type ModifierOp, type PrimitiveNode, type SolidNode, type Vec3 } from "@g3d/core-contracts";
import { findMaterialPreset, MATERIAL_PRESETS } from "./materialLibrary";
import type { PvComponentSpec } from "./pvPipingTypes";
import { eulerDegToQuat, quatToEulerDeg } from "./pvPipingLibrary";
import { displayToMeters, metersToDisplay } from "./units";

const PvPipingInspectorSection = lazy(() =>
  import("./PvPipingInspectorSection").then((m) => ({ default: m.PvPipingInspectorSection }))
);

export interface PropertiesInspectorProps {
  doc: Generic3dDocument;
  selectedNodeId: string | null;
  selectedFaceId: number;
  selectedEdgeId: number;
  onUpdateNode: (nextNode: SolidNode, label: string) => void;
  onRebuildPvSpec: (node: SolidNode, nextSpec: PvComponentSpec) => void;
  onAssignMaterialToNode: (nodeId: string, materialId: string) => void;
  onOpenEquipmentBuilder?: () => void;
}

function NumField({
  label, value, step = 1, onCommit,
}: { label: string; value: number; step?: number; onCommit: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-0.5 text-[10px]">
      <span className="text-slate-400">{label}</span>
      <input
        type="number"
        step={step}
        value={Number(value.toFixed(3))}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
        }}
        className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-right font-mono text-[11px] text-slate-100"
      />
    </label>
  );
}

export function PropertiesInspector({
  doc, selectedNodeId, selectedFaceId, selectedEdgeId, onUpdateNode, onRebuildPvSpec, onAssignMaterialToNode, onOpenEquipmentBuilder,
}: PropertiesInspectorProps) {
  const unit: DisplayUnit = doc.displayUnit;
  const node = selectedNodeId ? doc.nodes[selectedNodeId] : undefined;

  if (!node) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-3.5 text-xs text-slate-400">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
          <div className="font-semibold text-slate-200">Input Inspector</div>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Select a piping run, pressure vessel, nozzle, or solid body in the viewport or Feature Tree to edit dimensions, orientation, material, and ASME code margins.
          </p>
          {onOpenEquipmentBuilder && (
            <button
              type="button"
              onClick={onOpenEquipmentBuilder}
              className="w-full rounded bg-sky-600 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              + Add PV / Piping Equipment
            </button>
          )}
        </div>
      </div>
    );
  }

  const toDisp = (m: number) => metersToDisplay(m, unit);
  const fromDisp = (d: number) => displayToMeters(d, unit);
  const step = unit === "m" ? 0.01 : unit === "cm" ? 0.5 : unit === "in" ? 0.1 : 1;
  const rotDeg = quatToEulerDeg(node.transform.rotation);
  const mat = "materialId" in node ? doc.materials[node.materialId] : undefined;
  const isPvNode = Boolean(node.metadata?.pvKind);

  const updatePrimitiveOp = (pNode: PrimitiveNode, nextOp: PrimitiveNode["op"]) => {
    onUpdateNode({ ...pNode, op: nextOp }, `Edit ${pNode.name}`);
  };

  const updateModifier = (idx: number, nextMod: ModifierOp) => {
    if (node.type !== "primitive" && node.type !== "boolean") return;
    const modifiers = node.modifiers.map((m, i) => (i === idx ? nextMod : m));
    onUpdateNode({ ...node, modifiers }, `Update modifier on ${node.name}`);
  };

  const removeModifier = (idx: number) => {
    if (node.type !== "primitive" && node.type !== "boolean") return;
    const modifiers = node.modifiers.filter((_, i) => i !== idx);
    onUpdateNode({ ...node, modifiers }, `Remove modifier on ${node.name}`);
  };

  const commitEuler = (idx: 0 | 1 | 2, deg: number) => {
    const nextRot: Vec3 = [rotDeg[0], rotDeg[1], rotDeg[2]];
    nextRot[idx] = deg;
    onUpdateNode(
      { ...node, transform: { ...node.transform, rotation: eulerDegToQuat(nextRot[0], nextRot[1], nextRot[2]) } },
      `Rotate ${node.name}`
    );
  };

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
      <div className="border-b border-slate-800 pb-2">
        <input
          type="text"
          value={node.name}
          onChange={(e) => onUpdateNode({ ...node, name: e.target.value }, `Rename ${node.name}`)}
          className="w-full rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-sm font-semibold text-white focus:border-sky-500 focus:outline-none"
        />
        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
          <span>ID: {node.id}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
            {selectedFaceId > 0 ? `Face #${selectedFaceId}` : selectedEdgeId > 0 ? `Edge #${selectedEdgeId}` : "Whole Body"}
          </span>
        </div>
      </div>

      {/* Domain-Friendly PV & Piping Input Section */}
      {isPvNode && (
        <Suspense fallback={<p className="text-[11px] text-slate-400">Loading PV &amp; Piping inputs...</p>}>
          <PvPipingInspectorSection
            doc={doc}
            node={node}
            material={mat ?? findMaterialPreset("materialId" in node ? node.materialId : "")}
            displayUnit={unit}
            onRebuildPvSpec={onRebuildPvSpec}
          />
        </Suspense>
      )}

      {/* Raw Parametric Dimensions (shown for non-PV primitives) */}
      {!isPvNode && node.type === "primitive" && (
        <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Dimensions ({unit})
          </div>
          {node.op.kind === "box" && (() => {
            const op = node.op;
            return (
              <div className="grid grid-cols-3 gap-1.5">
                <NumField label="Size X" value={toDisp(op.size[0])} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, size: [fromDisp(v), op.size[1], op.size[2]] })} />
                <NumField label="Size Y" value={toDisp(op.size[1])} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, size: [op.size[0], fromDisp(v), op.size[2]] })} />
                <NumField label="Size Z" value={toDisp(op.size[2])} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, size: [op.size[0], op.size[1], fromDisp(v)] })} />
              </div>
            );
          })()}
          {node.op.kind === "cylinder" && (() => {
            const op = node.op;
            return (
              <div className="grid grid-cols-2 gap-1.5">
                <NumField label="Diameter" value={toDisp(op.radiusBottom * 2)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, radiusTop: fromDisp(v) * 0.5, radiusBottom: fromDisp(v) * 0.5 })} />
                <NumField label="Length / H" value={toDisp(op.height)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, height: fromDisp(v) })} />
              </div>
            );
          })()}
          {node.op.kind === "sphere" && (() => {
            const op = node.op;
            return (
              <NumField label="Diameter" value={toDisp(op.radius * 2)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, radius: fromDisp(v) * 0.5 })} />
            );
          })()}
          {node.op.kind === "cone" && (() => {
            const op = node.op;
            return (
              <div className="grid grid-cols-2 gap-1.5">
                <NumField label="Base Dia" value={toDisp(op.radius * 2)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, radius: fromDisp(v) * 0.5 })} />
                <NumField label="Height" value={toDisp(op.height)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, height: fromDisp(v) })} />
              </div>
            );
          })()}
          {node.op.kind === "torus" && (() => {
            const op = node.op;
            return (
              <div className="grid grid-cols-2 gap-1.5">
                <NumField label="Bend R" value={toDisp(op.majorRadius)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, majorRadius: fromDisp(v) })} />
                <NumField label="Tube r" value={toDisp(op.minorRadius)} step={step} onCommit={(v) => v > 0 && updatePrimitiveOp(node, { ...op, minorRadius: fromDisp(v) })} />
              </div>
            );
          })()}
        </section>
      )}

      {/* Position & Euler Orientation */}
      <section className="space-y-2 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">Placement</span>
          <button
            type="button"
            onClick={() => onUpdateNode({ ...node, transform: IDENTITY_TRANSFORM }, `Reset transform on ${node.name}`)}
            className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:bg-slate-700"
          >
            Reset Origin
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(["X", "Y", "Z"] as const).map((axis, idx) => (
            <NumField
              key={axis}
              label={`Pos ${axis} (${unit})`}
              value={toDisp(node.transform.position[idx])}
              step={step}
              onCommit={(v) => {
                const pos: Vec3 = [...node.transform.position];
                pos[idx] = fromDisp(v);
                onUpdateNode({ ...node, transform: { ...node.transform, position: pos } }, `Move ${node.name}`);
              }}
            />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <NumField label="Rot X (°)" value={rotDeg[0]} step={15} onCommit={(v) => commitEuler(0, v)} />
          <NumField label="Rot Y (°)" value={rotDeg[1]} step={15} onCommit={(v) => commitEuler(1, v)} />
          <NumField label="Rot Z (°)" value={rotDeg[2]} step={15} onCommit={(v) => commitEuler(2, v)} />
        </div>
      </section>

      {/* Material & Engineering Property Readout */}
      {"materialId" in node && (
        <section className="space-y-1.5 rounded-md border border-slate-800 bg-slate-950/45 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">Material &amp; Code Spec</div>
          <select aria-label="Body engineering material"
            value={node.materialId}
            onChange={(e) => onAssignMaterialToNode(node.id, e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            {Object.values(doc.materials).map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
            {MATERIAL_PRESETS.filter((p) => !(p.id in doc.materials)).map((p) => (
              <option key={p.id} value={p.id}>+ {p.name}</option>
            ))}
          </select>
          {mat?.engineering && (
            <div className="grid grid-cols-3 gap-1 rounded bg-slate-900/80 px-2 py-1 font-mono text-[9px] text-slate-400">
              <span>E: {(mat.engineering.youngsModulusPa / 1e9).toFixed(0)} GPa</span>
              <span>Nominal Sy: {nominalYieldPa(mat)===null?"HELD":(nominalYieldPa(mat)!/1e6).toFixed(0)+" MPa"}</span>
              <span>S: unverified</span>
            </div>
          )}
        </section>
      )}

      {/* Modifier Stack */}
      {(node.type === "primitive" || node.type === "boolean") && (
        <section className="space-y-2 border-t border-slate-800 pt-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Modifiers ({node.modifiers.length})
          </div>
          {node.modifiers.length === 0 && <div className="text-[10px] text-slate-500">Use Fillet, Chamfer, Shell, Mirror, or Pattern from the top bar.</div>}
          {node.modifiers.map((mod, idx) => (
            <div key={`${mod.kind}_${idx}`} className="space-y-1.5 rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold capitalize text-sky-300">{mod.kind}</span>
                <button type="button" onClick={() => removeModifier(idx)} className="text-slate-500 hover:text-rose-400">×</button>
              </div>
              {mod.kind === "fillet" && (
                <NumField label={`Radius (${unit})`} value={toDisp(mod.radius)} step={step * 0.2} onCommit={(v) => v > 0 && updateModifier(idx, { ...mod, radius: fromDisp(v) })} />
              )}
              {mod.kind === "chamfer" && (
                <NumField label={`Dist (${unit})`} value={toDisp(mod.distance)} step={step * 0.2} onCommit={(v) => v > 0 && updateModifier(idx, { ...mod, distance: fromDisp(v) })} />
              )}
              {mod.kind === "shell" && (
                <NumField label={`Thick (${unit})`} value={toDisp(mod.thickness)} step={step * 0.2} onCommit={(v) => v > 0 && updateModifier(idx, { ...mod, thickness: fromDisp(v) })} />
              )}
              {mod.kind === "linearPattern" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <NumField label="Count" value={mod.count} step={1} onCommit={(v) => v >= 1 && updateModifier(idx, { ...mod, count: Math.round(v) })} />
                  <NumField label={`Step X (${unit})`} value={toDisp(mod.step[0])} step={step} onCommit={(v) => updateModifier(idx, { ...mod, step: [fromDisp(v), mod.step[1], mod.step[2]] })} />
                </div>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
