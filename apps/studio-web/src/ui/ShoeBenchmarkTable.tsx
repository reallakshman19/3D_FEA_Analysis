import type {ShoeStudyResult} from "@g3d/core-contracts";
export function ShoeBenchmarkTable({benchmark}:{benchmark:NonNullable<ShoeStudyResult["benchmark"]>}){
 return <details open className="rounded border border-slate-700 p-1"><summary>Independent CalculiX reference · {benchmark.id}</summary>
  <p>Separately built geometry and mesh, solved in CalculiX 2.21. Differences are reported, not judged. "Mesh" is how much the reference itself changed on its last refinement.</p>
  <table className="w-full"><thead><tr><th>Quantity</th><th>Here</th><th>Reference</th><th>Diff.</th><th>Mesh</th></tr></thead><tbody>{benchmark.rows.map(r=><tr key={r.label}><td>{r.label}</td><td>{r.value.toFixed(3)}</td><td>{r.reference.toFixed(3)} {r.unit}</td><td>{r.differencePct.toFixed(1)}%</td><td>{r.meshChangePct.toFixed(1)}%</td></tr>)}</tbody></table></details>;
}
