import type { FlangeDesign } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { newCoverMm } from "./flangeDesign";
import { Field, INPUT, NumberField } from "./flangeFormParts";

/** What is on the other side of the gasket: the same flange again, or a solid cover. */
export function FlangeMatingFields({ design }: { design: FlangeDesign | null }) {
  const { catalogForm: f, patchCatalogForm } = useFlangeStore();
  return (
    <>
      <Field label="Bolted to">
        <select aria-label="Bolted to" value={f.matingBlind ? "blind" : "same"} className={INPUT}
          onChange={(e) => patchCatalogForm({ matingBlind: e.target.value === "blind" })}>
          <option value="same">The same flange</option>
          <option value="blind">A blind cover</option>
        </select>
      </Field>
      {f.matingBlind && (
        <NumberField label="Cover thickness" unit="mm" min={3} step={0.5} value={f.coverThicknessMm ?? (design && newCoverMm(design)) ?? 0}
          onChange={(coverThicknessMm) => patchCatalogForm({ coverThicknessMm })} />
      )}
      {f.matingBlind && (
        <p className="col-span-2 text-[10px] text-slate-400">
          Solid, of the flange material, without its raised face.{design?.entry ? f.coverThicknessMm === null ? " This is the thickness of the standard blind flange." : (
            <> <button type="button" className="underline" onClick={() => patchCatalogForm({ coverThicknessMm: null })}>Back to the standard blind flange</button></>
          ) : ""}
        </p>
      )}
    </>
  );
}
