import type {ShoeStudyResult,ShoeStudySettings} from "@g3d/core-contracts";
/** Report lines: the shoe loads as entered, and how the base moved under them. */
export function shoeLoadReport(s:ShoeStudySettings|undefined,r:ShoeStudyResult):string{
 const l=s?.loads,b=r.base,n=(v:number|null)=>v===null?"not shown by a single-line base":v.toFixed(3);
 const parts=[l?`<p>Shoe loads: W ${l.W} N, WL ${l.WL} N, WC ${l.WC} N, ML ${l.ML} N·m, MC ${l.MC} N·m, MT ${l.MT} N·m; forces act ${(1000*l.heightM).toFixed(1)} mm above the pipe.</p>`:"",
  !l||[l.W,l.WL,l.WC].some(v=>v!==0)?`<p>Movement along the applied force ${r.movementUm.toFixed(6)} um.</p>`:"",
  b?`<p>Shoe base${s?.pressure?", with the pressure":""}: toward pipe ${n(b.towardUm)}, along ${n(b.alongUm)}, across ${n(b.acrossUm)} um; tilt along ${n(b.tiltAlongUrad)}, tilt across ${n(b.tiltAcrossUrad)}, twist ${n(b.twistUrad)} urad.</p>`:"",
  `<p>Pipe wall in the FE model: ${s?.wallM===undefined?"as drawn":`${(1000*s.wallM).toFixed(3)} mm, after corrosion and mill tolerance`}. ${s?.pressure?`Pressure in the bore ${(s.pressure.pressurePa/1e6).toFixed(3)} MPa, ${s.pressure.endThrust?"with closed-end thrust in the pipe wall":"end thrust taken by the anchors"}${r.endPullN===undefined?"":`; pull at the pipe ends ${(r.endPullN/1000).toFixed(1)} kN`}`:"No pressure"}.</p>`,
  r.setupChanged?"<p>Other loads or supports were added or removed; not compared with CalculiX.</p>":""];
 return parts.join("");
}
