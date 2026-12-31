import { Suspense, lazy, useEffect, useState } from "react";
import {
  PAD_WELD,
  shoeJointThroat,
  shoeJoints,
  shoeWeldFillet,
  type DisplayUnit,
  type ShoeCarrier,
  type ShoeDimensions,
  type ShoeJoint,
  type ShoeWeldType,
} from "@g3d/core-contracts";
import { NumberField } from "./NumberField";
import { setShoeBeads, setShoeWeld, setShoeWeldLimit } from "./shoePartsEdit";
import { displayToMeters, formatLength, metersToDisplay } from "./units";

const ShoeWeldDetail = lazy(() => import("./ShoeWeldDetail"));
export const SHOE_WELD_TYPES: Record<ShoeWeldType, string> = {
  fillet: "Fillet, all round",
  "one-side": "Fillet, one side",
  partial: "Partial penetration",
  groove: "Full penetration",
};

export interface ShoeWeldListProps {
  shoe: ShoeDimensions;
  carrier: ShoeCarrier;
  displayUnit: DisplayUnit;
  onChange: (d: ShoeDimensions) => void;
  selectedJointId?: string | null;
  onSelectJoint?: (id: string | null) => void;
  defaultOpen?: boolean;
}

export function ShoeWeldList({
  shoe,
  carrier,
  displayUnit,
  onChange,
  selectedJointId,
  onSelectJoint,
  defaultOpen,
}: ShoeWeldListProps) {
  const [openLocal, setOpenLocal] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(Boolean(defaultOpen || selectedJointId));
  useEffect(() => {
    if (selectedJointId) setListOpen(true);
  }, [selectedJointId]);

  const controlled = onSelectJoint !== undefined;
  const open = controlled ? (selectedJointId ?? null) : openLocal;
  const setOpen = (id: string | null) => {
    if (controlled) onSelectJoint(id);
    else setOpenLocal(id);
  };

  const { welds: _w, ...bare } = shoe;
  let joints: ShoeJoint[] = [];
  if (shoe.welds) {
    try {
      joints = shoeJoints(shoe, carrier);
    } catch {
      /* Invalid sizes are reported above the list. */
    }
  }
  const total = joints.reduce((s, j) => s + (j.on ? j.lengthM : 0), 0);
  const show = (m: number) => Number(metersToDisplay(m, displayUnit).toFixed(4));
  // An empty box means "use the default", which is shown as the placeholder.
  const number = (j: ShoeJoint, label: string, key: "legM" | "lengthM", fallback: number) => {
    const own = shoe.welds?.[key]?.[j.id];
    return (
      <NumberField
        label={`${label} (${displayUnit})`}
        ariaLabel={`Weld ${j.id} ${label.toLowerCase()}`}
        value={own === undefined ? undefined : metersToDisplay(own, displayUnit)}
        placeholder={String(show(fallback))}
        onChange={(v) => {
          if (v === undefined) onChange(setShoeWeld(shoe, j.id, { [key]: null }));
          else if (v > 0) onChange(setShoeWeld(shoe, j.id, { [key]: displayToMeters(v, displayUnit) }));
        }}
      />
    );
  };

  return (
    <div className="space-y-1">
      <label className="flex gap-1">
        <input
          type="checkbox"
          checked={Boolean(shoe.welds)}
          onChange={(e) => onChange(e.target.checked ? { ...shoe, welds: {} } : bare)}
        />
        Weld lines
      </label>
      {shoe.welds && (
        <label className="flex gap-1">
          <input
            type="checkbox"
            checked={Boolean(shoe.welds.beads)}
            onChange={(e) => onChange(setShoeBeads(shoe, e.target.checked))}
          />
          Solid weld beads (Tet10 only)
        </label>
      )}
      {shoe.welds && (
        <details
          open={listOpen}
          onToggle={(e) => setListOpen(e.currentTarget.open)}
          className="rounded border border-slate-700 p-1"
        >
          <summary>
            Welds: {joints.filter((j) => j.on).length} of {joints.length} joints, {formatLength(total, displayUnit, 0)} total
          </summary>
          <p>
            {shoe.welds.beads
              ? "Fillet beads are part of the solid and its FE model. They stop two legs short of the shoe base. Their faces are flat. Penetration welds add no bead."
              : "Weld lines are for the drawing and length take-off."}{" "}
            A shorter length is centred on each run. It does not weaken the FE model, which joins every part over its whole contact.
          </p>
          {joints.map((j) => (
            <div key={j.id} className="border-t border-slate-700 py-1">
              <label className="flex gap-1">
                <input
                  type="checkbox"
                  aria-label={`Weld ${j.id}`}
                  checked={j.on}
                  onChange={(e) => onChange(setShoeWeld(shoe, j.id, { on: e.target.checked }))}
                />
                <span>
                  {j.parts[0]} to {j.parts[1]}: {formatLength(j.lengthM, displayUnit, 0)}
                </span>
              </label>
              <div className="grid grid-cols-3 items-end gap-1">
                {j.id === PAD_WELD ? (
                  <span>
                    Type
                    <br />
                    {SHOE_WELD_TYPES.fillet}
                  </span>
                ) : (
                  <label>
                    Type
                    <select
                      aria-label={`Weld ${j.id} type`}
                      className="w-full rounded bg-slate-950 p-1"
                      value={j.type}
                      onChange={(e) => onChange(setShoeWeld(shoe, j.id, { type: e.target.value as ShoeWeldType }))}
                    >
                      {Object.entries(SHOE_WELD_TYPES).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!shoeWeldFillet(j.type) ? <span>No leg</span> : number(j, "Leg", "legM", shoe.weldLegM)}
                {number(j, "Length", "lengthM", j.fullLengthM)}
              </div>
              <button
                type="button"
                aria-expanded={open === j.id}
                aria-label={`Weld ${j.id} profile`}
                className="w-full rounded bg-slate-800 px-1 text-left"
                onClick={() => setOpen(open === j.id ? null : j.id)}
              >
                {open === j.id
                  ? "Close profile"
                  : `Profile: throat ${formatLength(shoeJointThroat(shoe, j), displayUnit, 1)}`}
              </button>
              {open === j.id && (
                <Suspense fallback={<p>Loading profile…</p>}>
                  <ShoeWeldDetail
                    shoe={shoe}
                    joint={j}
                    joints={joints}
                    carrier={carrier}
                    displayUnit={displayUnit}
                    onChange={onChange}
                  />
                </Suspense>
              )}
            </div>
          ))}
          <NumberField
            label="Allowable stress on the weld throat (MPa)"
            value={shoe.welds.allowablePa === undefined ? undefined : shoe.welds.allowablePa / 1e6}
            placeholder="not set"
            onChange={(v) => {
              if (v === undefined || v > 0) onChange(setShoeWeldLimit(shoe, v === undefined ? undefined : v * 1e6));
            }}
          />
          <p>
            Used by the weld check under Simulate and saved with the shoe. For E70 filler, 0.30 × 483 MPa gives 145 MPa
            (AISC 360, allowable stress design). Lower it for a hot pipe.
          </p>
        </details>
      )}
    </div>
  );
}
