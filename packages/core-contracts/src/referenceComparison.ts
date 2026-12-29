/** Compare candidate-solve receipts against the pinned native LAFEA replay.
 * The source app column is historical and is never a candidate result.
 * A matching basis is a declared correspondence, not independent qualification. */
export const CALCULIX_REFERENCE_PIN="9969499ef30a2cdacb72538f14665091cde3c36f";
const EXPECTED:Readonly<Record<string,readonly string[]>>={
 cylinder:["n2","n4","n8"],
 "skirt-t1":["T500","Q500","T100","Q100"],
 "buckling-b2":["pressure","lobes"],
 nozzle:["P:move","P:Cu:circumferential","P:Cu:longitudinal","P:Cl:circumferential","P:Cl:longitudinal","Mc:move","Mc:Cu:circumferential","Mc:Cu:longitudinal","Mc:Cl:circumferential","Mc:Cl:longitudinal","Ml:move","Ml:Au:circumferential","Ml:Au:longitudinal","Ml:Al:circumferential","Ml:Al:longitudinal"],
 shoe:["W:move","WL:move","WC:move","W:gussetEnd:out","W:webSide:in","W:padEnd:out","WL:padEnd:out","WC:gussetEnd:out","WC:gussetEnd:in","WC:webSide:out","WC:padSide:out"],
 trunnion:["E1","E3","E4","EX"].flatMap(id=>["inPlane","outOfPlane","torsion"].map(mode=>id+":"+mode)).concat(["EX:FA:Cu","EX:FA:Cl","EX:ML:Au","EX:ML:Al","EX:MC:Du","EX:MC:Dl"]),
 branch:["8","13","17"].flatMap(id=>["inPlane","outOfPlane","torsion"].map(mode=>id+":"+mode)),
};
const CASE_BASIS:Readonly<Record<string,string>>={
 cylinder:"Rm 500/1000 mm, t=10 mm, L=1000 mm, E=200 GPa, ν=.30, held-round rims + axial datum, harmonic 1 MPa fundamental displacement projection",
 "skirt-t1":"50 mm cylinder, radii 500/520 or 100/200 mm, 100/0 °C, insulated ends; source harness uses k=1 W/(mm·K) numerically (1000 W/(m·K)), full-ring heat flow",
 "buckling-b2":"Rm=1000 mm, t=10 mm, L=1000 mm, E=200 GPa, ν=.30, held-round rims + axial datum, open ends, fixed-direction midsurface pressure, first positive buckling mode",
 nozzle:"γ48 source near-rigid attachment, both ends fixed, source round patch stiffness (10t), individual signed 10 kN/10 kN·m actions, source polar finite recovery excluding first two rings; not 0.4t/1.0t physical hotspot",
 shoe:"Source 10-inch type E padded shoe, both ends fixed, 1 kN applied at source base in each separate direction; source weld-toe positions and signed surface gauge",
 trunnion:"Source hollow trunnion E1/E3/E4/EX, both ends fixed, source wall/pad/arm, source trunnion thin-wall beam subtraction or signed weld-toe station explicitly matching source row",
 branch:"Unreinforced EPRI model 8/13/17, one fixed run end and free rigid opposite ring, rigid branch cap, published 1.3 torsion beam subtraction",
};
export interface NativeReferenceRow {caseId:string;rowId:string;quantity:string;unit:string;value:number|null;historicalMark:string;known:number|null;whole:boolean;basis:string;basisKey:string}
export interface CandidateMeasurement {caseId:string;rowId:string;value:number|null;unit:string;basisKey:string;method:string;qualityNote?:string;meshChangePct?:number|null;reason?:string}
export interface CandidateReceipt {schema:"g3d-reference-candidate/1";candidateSha:string;sourceCommit:string;measurements:CandidateMeasurement[];route:string}
export type ComparisonStatus="WITHIN"|"DIFFERENCE"|"NON_COMPARABLE"|"NOT_RUN";
export interface ComparisonRow extends NativeReferenceRow {status:ComparisonStatus;candidateValue:number|null;candidateUnit:string|null;convertedValue:number|null;candidateMethod:string|null;errorPct:number|null;absoluteError:number|null;reason:string;meshChangePct:number|null;qualityNote:string|null}
export interface ReferenceComparison {schema:"g3d-reference-comparison/1";candidateSha:string;sourceCommit:string;referenceSha256:string|null;route:string;tolerancePct:number;rows:ComparisonRow[];counts:Record<ComparisonStatus,number>;unexpectedCandidateRows:string[];withinComparablePct:number|null;numericalCoveragePct:number;withinInventoryPct:number;allInventoryWithinTolerance:boolean}
const isObj=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const nonempty=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
const key=(c:string,r:string)=>c+"/"+r;
export function referenceBasisKey(caseId:string,rowId:string){return CALCULIX_REFERENCE_PIN+":"+caseId+":"+rowId;}
/** All 62 source rows are enumerated, not matched by fuzzy labels or row order. */
export function readNativeReference(raw:unknown):NativeReferenceRow[]{
 if(!isObj(raw)||raw.schema!=="app-vs-calculix/1"||raw.calculix!=="2.21"||!Array.isArray(raw.cases))throw Error("Expected native CalculiX 2.21 app-vs-calculix/1 summary.");
 const rows=new Map<string,NativeReferenceRow>();
 for(const c of raw.cases){
  if(!isObj(c)||typeof c.id!=="string"||!Array.isArray(c.rows))throw Error("Invalid source case.");
  if(c.id==="flange")continue; // outside the seven pinned in-scope cases
  const expected=EXPECTED[c.id];if(!expected)throw Error("Unexpected source case: "+c.id);
  for(const r of c.rows){
   if(!isObj(r)||typeof r.id!=="string"||!expected.includes(r.id)||!nonempty(r.quantity)||typeof r.unit!=="string")throw Error("Invalid or unrecognized native source row in "+c.id);
   const k=key(c.id,r.id);if(rows.has(k))throw Error("Duplicate native source quantity: "+k);
   const value=finite(r.calculix)?r.calculix:null;
   rows.set(k,{caseId:c.id,rowId:r.id,quantity:r.quantity,unit:r.unit,value,known:finite(r.known)?r.known:null,
    historicalMark:typeof r.mark==="string"?r.mark:"UNRECORDED",whole:c.id==="buckling-b2"&&r.id==="lobes",
    basis:CASE_BASIS[c.id],basisKey:referenceBasisKey(c.id,r.id)});
  }
 }
 return Object.entries(EXPECTED).flatMap(([c,ids])=>ids.map(id=>{
  const r=rows.get(key(c,id));if(!r)throw Error("Missing native source row: "+key(c,id));return r;
 }));
}
export function readCandidateReceipt(raw:unknown):CandidateReceipt{
 if(!isObj(raw)||raw.schema!=="g3d-reference-candidate/1"||typeof raw.candidateSha!=="string"||!/^([0-9a-f]{40})$/i.test(raw.candidateSha)||raw.sourceCommit!==CALCULIX_REFERENCE_PIN||!nonempty(raw.route)||!Array.isArray(raw.measurements))throw Error("Invalid candidate receipt, revision, route or source pin.");
 const seen=new Set<string>(),measurements:CandidateMeasurement[]=[];
 for(const m of raw.measurements){
  if(!isObj(m)||!nonempty(m.caseId)||!nonempty(m.rowId)||!nonempty(m.basisKey)||typeof m.unit!=="string"||!nonempty(m.method)||!(m.value===null||finite(m.value)))throw Error("Candidate measurement requires a finite number or explicit null, row ID, unit, method and basis.");
  const k=key(m.caseId,m.rowId);if(seen.has(k))throw Error("Duplicate candidate row: "+k);seen.add(k);
  measurements.push({caseId:m.caseId,rowId:m.rowId,basisKey:m.basisKey,unit:m.unit,method:m.method,value:m.value,
   qualityNote:typeof m.qualityNote==="string"?m.qualityNote:undefined,reason:typeof m.reason==="string"?m.reason:undefined,
   meshChangePct:finite(m.meshChangePct)&&m.meshChangePct>=0?m.meshChangePct:null});
 }
 return {schema:"g3d-reference-candidate/1",candidateSha:raw.candidateSha,sourceCommit:CALCULIX_REFERENCE_PIN,route:raw.route,measurements};
}
const UNITS:Readonly<Record<string,readonly [string,number,number]>>={
 "":["dimensionless",1,0],"1":["dimensionless",1,0],m:["length",1,0],mm:["length",1e-3,0],"µm":["length",1e-6,0],"um":["length",1e-6,0],
 Pa:["stress",1,0],kPa:["stress",1e3,0],MPa:["stress",1e6,0],rad:["rotation",1,0],mrad:["rotation",1e-3,0],"°":["rotation",Math.PI/180,0],
 W:["power",1,0],kW:["power",1e3,0],"°C":["temperature",1,273.15],K:["temperature",1,0],
};
export function convertReferenceUnit(value:number,from:string,to:string):number|null{
 if(!finite(value))return null;
 if(from===to)return value;
 if(!Object.hasOwn(UNITS,from)||!Object.hasOwn(UNITS,to))return null;
 const a=UNITS[from],b=UNITS[to];if(a[0]!==b[0])return null;
 const converted=(value*a[1]+a[2]-b[2])/b[1];
 return finite(converted)?converted:null;
}
/** Tolerance is explicitly supplied by the caller. Integral lobe counts are
 * exact; zero references are never divided by a fictitious epsilon. */
export function compareNativeReference(native:unknown,candidate:unknown,options:{tolerancePct:number;referenceSha256?:string;expectedCandidateSha?:string}):ReferenceComparison{
 if(!finite(options.tolerancePct)||options.tolerancePct<0||options.tolerancePct>100)throw Error("Enter a comparison tolerance between 0 and 100 percent.");
 if(options.referenceSha256!==undefined&&!/^[0-9a-f]{64}$/i.test(options.referenceSha256))throw Error("Invalid reference SHA-256.");
 const reference=readNativeReference(native),receipt=readCandidateReceipt(candidate);
 if(options.expectedCandidateSha!==undefined&&options.expectedCandidateSha!==receipt.candidateSha)throw Error("Candidate receipt revision differs from requested candidate.");
 const index=new Map(receipt.measurements.map(m=>[key(m.caseId,m.rowId),m])),counts:Record<ComparisonStatus,number>={WITHIN:0,DIFFERENCE:0,NON_COMPARABLE:0,NOT_RUN:0};
 const rows=reference.map((r):ComparisonRow=>{
  const m=index.get(key(r.caseId,r.rowId));index.delete(key(r.caseId,r.rowId));
  const b={...r,candidateValue:m?.value??null,candidateUnit:m?.unit??null,convertedValue:null,candidateMethod:m?.method??null,errorPct:null,absoluteError:null,meshChangePct:m?.meshChangePct??null,qualityNote:m?.qualityNote??null};
  const finish=(status:ComparisonStatus,reason:string,extra:Partial<ComparisonRow>={}):ComparisonRow=>{counts[status]++;return {...b,...extra,status,reason};};
  if(!m||m.value===null)return finish("NOT_RUN",m?.reason??"No candidate measurement for this exact row.");
  if(r.value===null)return finish("NON_COMPARABLE","Native reference did not return a finite value.");
  if(m.basisKey!==r.basisKey)return finish("NON_COMPARABLE","Geometry, fixture, load or recovery correspondence not declared as the pinned source row.");
  const cv=convertReferenceUnit(m.value,m.unit,r.unit);if(cv===null)return finish("NON_COMPARABLE","Units cannot be explicitly reconciled.");
  if(r.whole&&(!Number.isInteger(cv)||!Number.isInteger(r.value)))return finish("NON_COMPARABLE","Lobe count must be integral.");
  const abs=Math.abs(cv-r.value),pct=r.value===0?(cv===0?0:null):100*abs/Math.abs(r.value);
  if(!finite(abs)||(pct!==null&&!finite(pct)))return finish("NON_COMPARABLE","Numerical difference overflowed.");
  const within=r.whole?cv===r.value:r.value===0?cv===0:pct!==null&&pct<=options.tolerancePct;
  return finish(within?"WITHIN":"DIFFERENCE",r.whole?"Exact integral comparison.":r.value===0?"Zero reference: exact zero only; no invented relative denominator.":"Signed numerical comparison to native CalculiX, not the historical source app.",{convertedValue:cv,errorPct:pct,absoluteError:abs});
 });
 const evaluated=counts.WITHIN+counts.DIFFERENCE;
 return {schema:"g3d-reference-comparison/1",candidateSha:receipt.candidateSha,sourceCommit:receipt.sourceCommit,referenceSha256:options.referenceSha256??null,route:receipt.route,tolerancePct:options.tolerancePct,rows,counts,unexpectedCandidateRows:[...index.keys()].sort(),withinComparablePct:evaluated?100*counts.WITHIN/evaluated:null,numericalCoveragePct:100*evaluated/rows.length,withinInventoryPct:100*counts.WITHIN/rows.length,allInventoryWithinTolerance:counts.WITHIN===rows.length};
}
