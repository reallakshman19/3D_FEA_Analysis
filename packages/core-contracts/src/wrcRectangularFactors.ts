/** Geometry-pinned Table 6–8 factors from an authorized external source. No licensed factor table embedded. */
export const WRC_TERM_KEYS=["Pmem_AB","Pmem_CD","Pbend_AB","Pbend_CD","Mcmem","Mcbend","Mlmem","Mlbend"] as const;
export type WrcTermKey=typeof WRC_TERM_KEYS[number];
export type WrcTerm={beta:number;factor:number};
export interface WrcRectangularFactorSet{
 schema:"wrc537-rectangular-factors/1";source:string;
 shellOdM:number;effectiveWallM:number;lugAlongM:number;lugAroundM:number;
 coordinate:"LINEAR_GAMMA"|"LOG_GAMMA";terms:Record<"circ"|"long",Record<WrcTermKey,WrcTerm>>;
}
export function parseWrcRectangularFactors(value:unknown):WrcRectangularFactorSet{
 if(!value||typeof value!=="object")throw Error("Factor file must be a JSON object.");
 const a=value as WrcRectangularFactorSet;
 if(a.schema!=="wrc537-rectangular-factors/1"||typeof a.source!=="string"||!a.source.trim()||a.source.length>500||!["LINEAR_GAMMA","LOG_GAMMA"].includes(a.coordinate))throw Error("Missing schema, source, or interpolation coordinate.");
 if(![a.shellOdM,a.effectiveWallM,a.lugAlongM,a.lugAroundM].every(n=>Number.isFinite(n)&&n>0))throw Error("Factor geometry must be positive finite metres.");
 const terms=Object.fromEntries((["circ","long"] as const).map(f=>[f,Object.fromEntries(WRC_TERM_KEYS.map(k=>{const t=a.terms?.[f]?.[k];if(!t||!Number.isFinite(t.beta)||!(t.beta>0)||!Number.isFinite(t.factor)||!(t.factor>0))throw Error("Missing or invalid "+f+"."+k);return [k,{beta:t.beta,factor:t.factor}]}))])) as WrcRectangularFactorSet["terms"];
 return {schema:a.schema,source:a.source.trim(),shellOdM:a.shellOdM,effectiveWallM:a.effectiveWallM,lugAlongM:a.lugAlongM,lugAroundM:a.lugAroundM,coordinate:a.coordinate,terms};
}
