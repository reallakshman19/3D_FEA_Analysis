import {shoePad,shoePlates,type ShoeCarrier} from "./shoeParts";
import type {ShoeBenchmarkRow,ShoeMeshProfile,ShoeStudyResult,ShoeWeldStation} from "./shoeSpec";
import {SHOE_PARTS_REFERENCE as DATA} from "./shoePartsReferenceData";
import type {ShoeDimensions} from "./shoeTypes";
import type {ShoeLoadCase,ShoeLoads} from "./shoeLoads";
export type ShoeBenchmarkModel="shell"|"solid";
const TILT={ML:"tiltAlongUrad",MC:"tiltAcrossUrad",MT:"twistUrad"} as const;
const near=(a:number,b:number)=>Math.abs(a-b)<=1e-7;
/** The independent CalculiX case that has exactly this geometry, or null. Beads,
 * weld overrides, other sizes or another elastic material mean there is none. */
export function matchShoeBenchmark(d:ShoeDimensions,c:ShoeCarrier,material?:{youngsModulusPa:number;poissonsRatio:number}):{id:string;plateMap:number[]}|null{
 const g=DATA.geometry;
 if(d.arrangement!=="PARTS"||d.welds?.beads||!material||!near(material.youngsModulusPa/DATA.E,1)||!near(material.poissonsRatio,DATA.nu))return null;
 if(!near(c.outerRadiusM,g.outerRadiusM)||!near(c.wallM,g.wallM)||!near(c.lengthM,g.lengthM)||!near(d.heightM,g.heightM)||!near(d.weldLegM,g.weldLegM))return null;
 if(d.welds?.legM&&Object.values(d.welds.legM).some(v=>!near(v,g.weldLegM))||d.welds?.type&&Object.values(d.welds.type).some(t=>t==="groove"||t==="partial"))return null;
 const pad=shoePad(d),plates=shoePlates(d);
 for(const [id,layout] of Object.entries(DATA.layouts)){
  if(Boolean(pad)!==layout.pad||pad&&!(near(pad.lengthM,g.padLengthM)&&near(pad.arcWidthM,g.padArcWidthM)&&near(pad.thicknessM,g.padThicknessM))||layout.plates.length!==plates.length)continue;
  const plateMap=plates.map(p=>layout.plates.findIndex(q=>q[0]===p.kind&&near(q[1],p.xM)&&near(q[2],p.zM)&&near(q[3],p.lengthM)&&near(q[4],p.thicknessM)));
  if(plateMap.every(i=>i>=0)&&new Set(plateMap).size===plates.length)return {id,plateMap};
 }
 return null;
}
/** Hot spot at a reference station. The reference reads a web side 75 mm from the
 * shoe centre; the app reads at mesh positions, so the two neighbours are interpolated. */
function hotSpotAt(rows:NonNullable<ShoeStudyResult["hotSpots"]>,face:string,pick:(s:ShoeWeldStation)=>boolean,at?:number):number|null{
 const found=rows.filter(r=>r.face===face&&r.station&&r.hotSpotMpa!==null&&pick(r.station)).map(r=>({x:r.station!.toeXM,v:r.hotSpotMpa!})).sort((a,b)=>a.x-b.x);
 if(at===undefined)return found[0]?.v??null;
 const hi=found.findIndex(r=>r.x>=at-1e-9);if(hi<0)return null;if(Math.abs(found[hi].x-at)<1e-6)return found[hi].v;if(hi===0)return null;
 const a=found[hi-1],b=found[hi];return a.v+(b.v-a.v)*(at-a.x)/(b.x-a.x);
}
/** Movement or rotation and hot spots next to the CalculiX values, for one force or
 * one moment. Linear elastic, so the 1 kN or 100 N·m reference scales with the load. Differences are reported, not judged. */
export function shoeBenchmarkRows(p:ShoeMeshProfile,study:{direction:ShoeLoadCase|"combined";forceN:number;loads?:Pick<ShoeLoads,"ML"|"MC"|"MT">},model:ShoeBenchmarkModel,result:Pick<ShoeStudyResult,"movementUm"|"hotSpots"|"base">,material?:{youngsModulusPa:number;poissonsRatio:number}):{id:string;rows:ShoeBenchmarkRow[]}|null{
 const match=matchShoeBenchmark(p.dimensions,{outerRadiusM:p.innerRadiusM+p.hostThicknessM,wallM:p.hostThicknessM,lengthM:p.lengthM},material);if(!match)return null;
 const ref=(DATA.results as Record<string,{movementUm?:readonly number[];rotationUrad?:readonly number[];hotSpotsMpa:Record<string,readonly number[]>}>)[`${match.id}/${model}/${study.direction}`];if(!ref)return null;
 const turn=study.direction==="ML"||study.direction==="MC"||study.direction==="MT"?study.direction:null;
 const scale=turn?(study.loads?.[turn]??0)/DATA.momentNm:study.forceN/DATA.forceN;if(!scale)return null;
 const plates=shoePlates(p.dimensions),xc=p.lengthM/2,rows:ShoeBenchmarkRow[]=[];
 const add=(label:string,unit:string,value:number|null,[r,change]:readonly number[])=>{if(value!==null)rows.push({label,unit,value,reference:r*scale,differencePct:100*(value/(r*scale)-1),meshChangePct:change});};
 if(ref.movementUm)add("Movement","µm",result.movementUm,ref.movementUm);
 if(turn&&ref.rotationUrad)add("Rotation","µrad",result.base?.[TILT[turn]]??null,ref.rotationUrad);
 for(const [key,value] of Object.entries(ref.hotSpotsMpa)){
  const m=/^(P(\d+)|PAD)-(end|side)-(axial|hoop)-(-?1)(@75)?:(top|bottom)$/.exec(key);if(!m)continue;
  const index=m[2]?match.plateMap.indexOf(Number(m[2])-1):plates.length,middle=!m[2],mark=Boolean(m[6]);
  const v=hotSpotAt(result.hotSpots??[],m[7],s=>s.plateIndex===index&&s.edge===m[3]&&s.component===m[4]&&s.sign===Number(m[5])&&(!middle||Math.abs(s.component==="axial"?s.toeArcM:s.toeXM-xc)<1e-6),mark?xc+plates[index].xM+.075:undefined);
  const where=m[2]?`${plates[index].id} ${mark?"side, 75 mm from centre":"end"}`:`pad ${m[3]}, middle`,side=m[4]==="axial"?(m[5]==="1"?"far end":"start end"):(m[5]==="1"?"+z":"-z");
  add(`${where}, ${side}, ${m[7]==="top"?"outside":"inside"}`,"MPa",v,value);
 }
 return {id:match.id,rows};
}
