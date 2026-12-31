import type {ShoeBaseMotion,ShoeLoads,ShoePressure,ShoeStudyResult,ShoeStudySettings,TrunnionHotspotResult,TrunnionHotspotSettings} from "@g3d/core-contracts";
const n=(v:number|null)=>v===null?"not shown by a single-line base":v.toFixed(3);
const loadLine=(name:string,l:ShoeLoads)=>`<p>${name} loads: W ${l.W} N, WL ${l.WL} N, WC ${l.WC} N, ML ${l.ML} N·m, MC ${l.MC} N·m, MT ${l.MT} N·m; forces act ${(1000*l.heightM).toFixed(1)} mm above the pipe.</p>`;
const motionLine=(name:string,b:ShoeBaseMotion,pressed:boolean)=>`<p>${name}${pressed?", with the pressure":""}: toward pipe ${n(b.towardUm)}, along ${n(b.alongUm)}, across ${n(b.acrossUm)} um; tilt along ${n(b.tiltAlongUrad)}, tilt across ${n(b.tiltAcrossUrad)}, twist ${n(b.twistUrad)} urad.</p>`;
const wallLine=(s:{wallM?:number;pressure?:ShoePressure}|undefined,endPullN:number|undefined)=>`<p>Pipe wall in the FE model: ${s?.wallM===undefined?"as drawn":`${(1000*s.wallM).toFixed(3)} mm, after corrosion and mill tolerance`}. ${s?.pressure?`Pressure in the bore ${(s.pressure.pressurePa/1e6).toFixed(3)} MPa, ${s.pressure.endThrust?"with closed-end thrust in the pipe wall":"end thrust taken by the anchors"}${endPullN===undefined?"":`; pull at the pipe ends ${(endPullN/1000).toFixed(1)} kN`}`:"No pressure"}.</p>`;
/** Report lines for real trunnion loads; a single source load is told by its table alone. */
export const trunnionLoadReport=(s:TrunnionHotspotSettings|undefined,r:TrunnionHotspotResult):string=>s?.load!=="COMBINED"||!s.loads?"":loadLine("Trunnion",s.loads)+(r.tip?motionLine("Trunnion end",r.tip,Boolean(s.pressure)):"")+wallLine(s,r.endPullN)
 +"<p>A and B lie along the pipe at -x and +x, C and D around it at +z and -z; u is the outside, l the bore. Stress is across the trunnion weld toe, and twist gives none there. "+(r.rows.some(q=>q.location.length===3)?"E marks readings beyond the outer edge of the pad, at 0.4 and 1.0 of the pipe wall alone; the pad is fully joined to the pipe, without its weld.":"A pad's outer edge is not read; only the solid reads it.")+"</p>";
/** Report lines: the shoe loads as entered, and how the base moved under them. */
export function shoeLoadReport(s:ShoeStudySettings|undefined,r:ShoeStudyResult):string{
 const l=s?.loads,b=r.base;
 const parts=[l?loadLine("Shoe",l):"",
  !l||[l.W,l.WL,l.WC].some(v=>v!==0)?`<p>Movement along the applied force ${r.movementUm.toFixed(6)} um.</p>`:"",
  b?motionLine("Shoe base",b,Boolean(s?.pressure)):"",
  wallLine(s,r.endPullN),
  r.setupChanged?"<p>Other loads or supports were added or removed; not compared with CalculiX.</p>":""];
 return parts.join("");
}
