/** Separate empirical/allowable-pressure screen; never consumes or changes elastic FE results. All lengths mm, P MPa, forces N. */
export type ExternalPressureMode="shell"|"head"|"cone"|"stays";
export interface ExternalPressureRecord {
 mode:ExternalPressureMode;
 values:Record<string,string>;
 source:string;
 factorKey?:string;
 calculatedKey?:string;
}
export type PressureVerdict="SCREEN PASS"|"FAIL"|"HOLD";
export interface PressureScreen {
 method:string;
 verdict:PressureVerdict;
 rows:Record<string,number|string|boolean|null>;
 notes:string[];
}
const methods:Record<ExternalPressureMode,string>={shell:"UG-28(c)(1) cylindrical shell",head:"UG-28(d) / UG-33(a) spherical or equivalent-radius head",cone:"VIII-1 Appendix 1-8 external-pressure junction screen",stays:"UG-47(a) / UG-50 stayed plate and stay"};
const factorFields=new Set(["A","B","E","delta","AL","AS"]);
function numeric(r:ExternalPressureRecord,k:string,optional=false):number{
 const v=r.values[k];if(v===undefined||v.trim()===""){if(optional)return NaN;throw Error("Enter "+k+" explicitly.")}const x=Number(v);if(!Number.isFinite(x))throw Error("Invalid "+k);return x
}
function positive(r:ExternalPressureRecord,k:string):number{const v=numeric(r,k);if(v<=0)throw Error(k+" must be positive.");return v;}
function nonnegative(r:ExternalPressureRecord,k:string):number{const v=numeric(r,k);if(v<0)throw Error(k+" must be nonnegative.");return v;}
function optionalNonnegative(r:ExternalPressureRecord,k:string):number|null{const x=numeric(r,k,true);if(Number.isNaN(x))return null;if(x<0)throw Error(k+" must be nonnegative.");return x;}
function eff(r:ExternalPressureRecord,k:string):number{const v=positive(r,k);if(v>1)throw Error(k+" must not exceed 1.");return v;}
export function pressureInputKey(r:ExternalPressureRecord):string{
 return JSON.stringify([r.mode,r.source.trim(),Object.entries(r.values).sort(([a],[b])=>a.localeCompare(b))]);
}
/** Explicit factor attestation is tied to every record input, not automatically re-used after edits. */
export function pressureFactorKey(r:ExternalPressureRecord):string{
 return JSON.stringify([r.mode,r.source.trim(),Object.entries(r.values).filter(([k])=>!factorFields.has(k)).sort(([a],[b])=>a.localeCompare(b)),Object.entries(r.values).filter(([k])=>factorFields.has(k)).sort(([a],[b])=>a.localeCompare(b))]);
}
function attested(r:ExternalPressureRecord){return Boolean(r.source.trim())&&r.factorKey===pressureFactorKey(r);}
const status=(p:boolean):PressureVerdict=>p?"SCREEN PASS":"FAIL";
export function evaluateExternalPressure(r:ExternalPressureRecord):PressureScreen {
 const method=methods[r.mode],notes=["Empirical design screening only. No equation consumes FE eigenvalue or adopts an FE result as allowable pressure."];
 const rows:PressureScreen["rows"]={};
 try{
  if(!method)throw Error("Unknown pressure check method.");
  if(!r.source.trim())throw Error("Identify code edition and factor/allowable source.");
  const P=positive(r,"P");
  if(r.mode==="stays"){
   const t=positive(r,"t"),S=positive(r,"S"),C=positive(r,"C"),p=positive(r,"p"),h=positive(r,"h"),v=positive(r,"v"),d=positive(r,"d"),Sstay=positive(r,"Sstay");
   if(p<Math.max(h,v))throw Error("Maximum pitch p is smaller than a stated stay spacing.");
   const tRequired=p*Math.sqrt(P/(S*C)),pMax=t*Math.sqrt(S*C/P),load=P*h*v,area=Math.PI*d*d/4,stress=load/area,plateOk=t>=tRequired,stayOk=stress<=Sstay;
   Object.assign(rows,{tRequired,pMax,load,area,stress,plateUtilization:tRequired/t,stayUtilization:stress/Sstay,plateOk,stayOk});
   notes.push("Full tributary pitch area, no pin deduction. Other UG-47 limits, stay weld, fatigue, dimple/proof qualification not included.");
   return {method,verdict:status(plateOk&&stayOk),rows,notes};
  }
  const T=numeric(r,"temperature");if(T< -273.15)throw Error("Design temperature below absolute zero.");
  if(r.mode==="shell"||r.mode==="head"){
   const t=positive(r,"t"),R=r.mode==="shell"?positive(r,"Do"):positive(r,"Ro"),ratio=R/t;
   if(r.mode==="shell"&&ratio<10)throw Error("Do/t < 10: thick-cylinder alternative not qualified.");
   if(r.mode==="head"&&ratio<=1)throw Error("Equivalent outside radius must exceed thickness.");
   const A=r.mode==="shell"?positive(r,"A"):.125/ratio;
   if(r.mode==="shell"){const L=positive(r,"L");Object.assign(rows,{doT:ratio,lOverDo:L/R,A});if(L/R<.05||L/R>50)notes.push("L/Do outside source chart range 0.05–50; verify entered factor A against prescribed limit.");}
   else Object.assign(rows,{roT:ratio,A});
   const elastic=r.values.factorBasis==="elastic";
   if(!elastic&&r.values.factorBasis!=="typedB")throw Error("Select typed chart B or explicit elastic branch.");
   const B=elastic?A*positive(r,"E")/2:positive(r,"B");
   const Pa=r.mode==="shell"?4*B/(3*ratio):B/ratio;
   Object.assign(rows,{B,Pa,utilization:P/Pa,factorBasis:elastic?"Explicit elastic chart branch":"Typed chart B"});
   if(!attested(r))throw Error("Confirm the factor applicability for this exact geometry, material and temperature.");
   notes.push("Typed A/B or explicit elastic branch only; no licensed chart interpolation, hidden default or collapse certification.");
   return {method,verdict:status(P<=Pa),rows,notes};
  }
  const DL=positive(r,"DL"),Ds=positive(r,"Ds"),a=positive(r,"alpha"),Lc=positive(r,"Lc"),tc=positive(r,"tc"),Ss=positive(r,"Ss"),k=positive(r,"k");
  if(Ds>=DL||a>60||k<1)throw Error("Require DL > Ds, half-apex angle ≤ 60°, k ≥ 1.");
  const ang=a*Math.PI/180,ta=Math.tan(ang),ca=Math.cos(ang),RL=DL/2,Rs=Ds/2;
  const geometricLc=(RL-Rs)/Math.sin(ang);if(Math.abs(Lc-geometricLc)>0.02*geometricLc)throw Error("Cone slant length differs from diameters and half-apex angle by >2%.");
  const delta=nonnegative(r,"delta");if(delta>60)throw Error("Typed source delta must be within 0–60°.");
  const eL=eff(r,"E1L"),eS=eff(r,"E1S");
  const f1=numeric(r,"f1"),f2=numeric(r,"f2"),tsL=positive(r,"tsL"),tsS=positive(r,"tsS"),LL=positive(r,"LL"),Ls=positive(r,"Ls"),AsL=nonnegative(r,"AsL"),AsS=nonnegative(r,"AsS");
  const QL=P*RL/2+f1,QS=P*Rs/2+f2,M=-RL*ta/2+LL/2+(RL*RL-Rs*Rs)/(3*RL*ta),N=Rs*ta/2+Ls/2+(RL*RL-Rs*Rs)/(6*Rs*ta);
  const FL=P*M+f1*ta,FS=P*N+f2*ta,ATL=LL*tsL/2+Lc*tc/2+AsL,ATS=Ls*tsS/2+Lc*tc/2+AsS;
  const BL=.75*FL*DL/ATL,BS=.75*FS*Ds/ATS;
  Object.assign(rows,{QL,QS,FL,FS,ATL,ATS,BL,BS,delta,deltaRatio:P/(Ss*eL)});
  if(Math.min(QL,QS,FL,FS)<=0)throw Error("Non-positive Q or F: source rule absent; do not pass area or inertia.");
  const needsLarge=delta<a,ArL=needsLarge?k*(QL-.25*(P*RL-QL)*delta/a)*RL*ta/(Ss*eL):0,ArS=k*QS*Rs*ta/(Ss*eS);
  const tsReqL=optionalNonnegative(r,"tL"),tcReqL=optionalNonnegative(r,"trL"),tsReqS=optionalNonnegative(r,"tS"),tcReqS=optionalNonnegative(r,"trS");
  const AeL=tsReqL===null||tcReqL===null?null:.55*(Math.sqrt(DL*tsL)*(tsL-tsReqL)+Math.sqrt(DL*tc/ca)*(tc-tcReqL));
  const AeS=tsReqS===null||tcReqS===null?null:.55*Math.sqrt(Ds*tsS)*(tsS-tsReqS+(tc-tcReqS)/ca);
  const areaL=!needsLarge?true:AeL===null?null:AeL+AsL>=ArL,areaS=AeS===null?null:AeS+AsS>=ArS;
  Object.assign(rows,{ArL,ArS,AeL,AeS,areaL,areaS});
  const AL=positive(r,"AL"),AS=positive(r,"AS");
  const IsL=AL*DL*DL*ATL/14,IpL=AL*DL*DL*ATL/10.9,IsS=AS*Ds*Ds*ATS/14,IpS=AS*Ds*Ds*ATS/10.9;
  const iL=optionalNonnegative(r,"IL"),ipL=optionalNonnegative(r,"IpL"),iS=optionalNonnegative(r,"IS"),ipS=optionalNonnegative(r,"IpS");
  const apply=(i:number|null,ip:number|null,rI:number,rIp:number):boolean|null=>i===null&&ip===null?null:(i!==null&&i>=rI)||(ip!==null&&ip>=rIp);
  const stiffnessL=apply(iL,ipL,IsL,IpL),stiffnessS=apply(iS,ipS,IsS,IpS);
  Object.assign(rows,{IsL,IpL,IsS,IpS,stiffnessL,stiffnessS});
  if(!attested(r))throw Error("Confirm typed delta and A_L/A_S at the calculated B_L/B_S for this exact source record.");
  notes.push("Small-end N and effective area are the source's symmetry interpretation; cone wall UG-33(f), minimum design lengths, section inertia derivation and internal pressure are not included.");
  const flags=[areaL,areaS,stiffnessL,stiffnessS];
  return {method,verdict:flags.includes(false)?"FAIL":flags.includes(null)?"HOLD":"SCREEN PASS",rows,notes};
 }catch(e){return {method:method??"Unknown",verdict:"HOLD",rows,notes:[...notes,String(e instanceof Error?e.message:e)]};}
}
