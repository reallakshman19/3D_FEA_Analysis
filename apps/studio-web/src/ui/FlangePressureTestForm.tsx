import type { FlangeUiActions } from "@g3d/core-contracts";
import type { PressureTestCode } from "../state/flangeTypes";
import { useFlangeStore } from "../state/useFlangeStore";
import { Field, Group, INPUT, NumberField, SECONDARY } from "./flangeFormParts";
import { hasPiping } from "./flangePiping";
import { TEST_RULES, testCoverMm, testFormula } from "./flangePressureTest";
import { runPressureTest3d } from "./flangeRunners";

const Check = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex items-center gap-2 text-[11px]"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);

export function FlangePressureTestForm({ actions, busy }: { actions: FlangeUiActions | null; busy: boolean }) {
  const { catalogForm: f, patchCatalogForm: patch, pressureTest: test, pressureTestError: problem } = useFlangeStore();
  const autoMpa = test && f.testPressureAuto ? Number((test.pressurePa / 1e6).toFixed(3)) : f.testPressureMpa;
  return (
    <Group title={`Pressure test${f.testOn ? "" : " (off)"}`} open={f.testOn}>
      <Check label="Check the joint in its pressure test" on={f.testOn} onChange={(testOn) => patch({ testOn })} />
      {f.testOn && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Test rules">
              <select aria-label="Test rules" value={f.testCode} className={INPUT} onChange={(e) => patch({ testCode: e.target.value as PressureTestCode })}>
                {(Object.keys(TEST_RULES) as PressureTestCode[]).map((c) => <option key={c} value={c}>{TEST_RULES[c].label}</option>)}
              </select>
            </Field>
            <Field label="Tested with">
              <select aria-label="Tested with" value={f.testGas ? "gas" : "water"} className={INPUT} onChange={(e) => patch({ testGas: e.target.value === "gas" })}>
                <option value="water">Water</option>
                <option value="gas">Gas</option>
              </select>
            </Field>
            <NumberField label="Test pressure" unit="MPa" min={0} step={0.25} disabled={f.testPressureAuto} value={autoMpa}
              onChange={(testPressureMpa) => patch({ testPressureMpa })} />
            <NumberField label="Test temperature" unit="°C" step={5} value={f.testTemperatureC} onChange={(testTemperatureC) => patch({ testTemperatureC })} />
          </div>
          <Check label="Smallest test pressure of the code" on={f.testPressureAuto}
            onChange={(testPressureAuto) => patch({ testPressureAuto, testPressureMpa: autoMpa })} />
          <p className="text-[10px] text-slate-400">
            Smallest: {testFormula({ code: f.testCode, gas: f.testGas })}, with P the pressure under Loads and ST/S the allowable stress in the test over that in service.
          </p>
          {!f.matingBlind && <Check label="Closed with a blind cover for the test" on={f.testCover} onChange={(testCover) => patch({ testCover })} />}
          {!f.matingBlind && f.testCover && (
            <NumberField label="Thickness of the test cover, without raised face" unit="mm" min={3} step={0.5} value={f.testCoverMm ?? testCoverMm(test) ?? 0}
              onChange={(testCoverMm) => patch({ testCoverMm })} />
          )}
          {!f.matingBlind && !f.testCover && hasPiping(f) && (
            <Check label="With the loads from the piping" on={f.testPiping} onChange={(testPiping) => patch({ testPiping })} />
          )}
          {problem && <p role="alert" className="rounded border border-rose-700/70 bg-rose-950/60 p-2 text-[11px] text-rose-200">{problem}</p>}
          {test && test.notes.length > 0 && <ul className="list-disc pl-4 text-[11px] text-amber-200">{test.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <p className="text-[10px] text-slate-400">Same bolt tightening as in service, sizes with the corrosion taken off. The results are under Code check. The steel must also be warm enough not to break in a brittle way, which is not checked.</p>
          <button type="button" disabled={busy || !test} onClick={() => actions && void runPressureTest3d(actions)} className={`${SECONDARY} w-full`}>
            Run the 3D analysis of the test
          </button>
        </>
      )}
    </Group>
  );
}
