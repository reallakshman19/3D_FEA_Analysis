import {describe,it,expect} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {PAD_WELD,checkShoeWelds,defaultShoe,evenShoePlates,filletThroat,matchShoeBenchmark,parseShoe,shoeBeadError,shoeJointThroat,shoeJoints,shoeLegForThroat,shoeWeldNotes,weldLineStress,type ShoeCarrier,type ShoeDimensions,type ShoeLoads,type ShoeWeldProfile,type Vec3} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {chooseShoeLayout,copyShoeWeldProfile,setShoeBeads,setShoeCounts,setShoePad,setShoeWeld,setShoeWeldLimit} from "../src/ui/shoePartsEdit";
import {parseShoeTemplate,toShoeTemplate} from "../src/ui/shoeTemplates";
import {ShoeWeldSketch} from "../src/ui/ShoeWeldSketch";
import ShoeWeldCheck from "../src/ui/ShoeWeldCheck";
const carrier:ShoeCarrier={outerRadiusM:.136525,wallM:.00927,lengthM:.95};
const two=(pad=false)=>setShoePad(chooseShoeLayout(defaultShoe(),"two-webs"),pad);
const one=():ShoeDimensions=>({...defaultShoe(),arrangement:"PARTS",pad:false,plates:[{id:"web-1",kind:"web",xM:0,zM:0,lengthM:.3,thicknessM:.01}],welds:{}});
const joint=(d:ShoeDimensions,id:string)=>shoeJoints(d,carrier).find(j=>j.id===id)!;
const throat=(d:ShoeDimensions,id:string)=>1000*shoeJointThroat(d,joint(d,id));
const profile=(d:ShoeDimensions,id:string,p:ShoeWeldProfile)=>setShoeWeld(d,id,{profile:p});
const loads=(l:Partial<ShoeLoads>):ShoeLoads=>({W:0,WL:0,WC:0,ML:0,MC:0,MT:0,heightM:.2,...l});
const size=(v:Vec3)=>Math.hypot(...v);

describe("Weld throat",()=>{
 it("follows both legs and the angle between the plates",()=>{
  expect(filletThroat(6,6,90)).toBeCloseTo(6/Math.SQRT2,9);expect(filletThroat(6,8,90)).toBeCloseTo(4.8,9);
  expect(filletThroat(10,10,120)).toBeCloseTo(5,9);expect(filletThroat(10,10,60)).toBeCloseTo(10*Math.cos(Math.PI/6),9);expect(filletThroat(-1,6,90)).toBe(0);
 });
 it("takes off a gap and a hollow face, adds proven penetration, and ignores a bulge",()=>{
  const at=(p:ShoeWeldProfile)=>throat(profile(one(),"web-1-base",p),"web-1-base"),flat=at({});
  // Web faces 5 mm off the top of a 136.525 mm radius open the outside angle by asin(5/136.525).
  expect(flat).toBeCloseTo(6*Math.cos((Math.PI/2+Math.asin(5/136.525))/2),6);
  expect(at({face:"concave",faceM:.0008})).toBeCloseTo(flat-.8,6);expect(at({face:"convex",faceM:.002})).toBeCloseTo(flat,9);expect(at({penetrationM:.001})).toBeCloseTo(flat+1,6);
  expect(at({gapM:.002})).toBeCloseTo(flat*4/6,6);expect(at({gapM:.006})).toBe(0);expect(at({plateLegM:.008})).toBeGreaterThan(flat);
 });
 it("is smaller on the outside of a web that stands away from the top of the pipe",()=>{
  const wide:ShoeDimensions={...two(),plates:evenShoePlates({...defaultShoe(),gussetSpanM:.17},2,1)},out=Math.asin(90/136.525);
  expect(throat(wide,"web-1-base")).toBeCloseTo(6*Math.cos(Math.PI/4+out/2),4);expect(throat(wide,"web-1-base")).toBeLessThan(.65*6/Math.SQRT2*1.01);
  expect(shoeWeldNotes(wide,joint(wide,"web-1-base"),carrier).join()).toMatch(/only 5\d° on one side/);
 });
 it("counts groove welds by bevel depth, less 3 mm below 60 degrees, and never above the plate",()=>{
  const p=(q:ShoeWeldProfile,type:"partial"|"groove"="partial")=>throat(setShoeWeld(one(),"web-1-base",{type,profile:q}),"web-1-base");
  expect(p({},"groove")).toBeCloseTo(10,9);expect(p({depthM:.004})).toBeCloseTo(8,9);expect(p({depthM:.004,sides:1})).toBeCloseTo(4,9);expect(p({depthM:.004,bevelDeg:45})).toBeCloseTo(2,9);expect(p({depthM:.009})).toBeCloseTo(10,9);
 });
 it("counts no pad-weld leg above the pad edge",()=>{
  const d=profile(setShoeWeld(two(true),PAD_WELD,{legM:.012}),PAD_WELD,{plateLegM:.02});expect(throat(d,PAD_WELD)).toBeCloseTo(filletThroat(9.27,12,90),6);
  expect(shoeWeldNotes(d,joint(d,PAD_WELD),carrier).join()).toContain("Only 9.3 mm");
 });
 it("finds the legs for a wanted throat everywhere along the weld",()=>{
  const d=two(),j=joint(d,"web-1-base"),leg=shoeLegForThroat(d,j,.005)!,with_=setShoeWeld(d,j.id,{legM:leg});
  expect(throat(with_,j.id)).toBeGreaterThanOrEqual(5-1e-6);expect(throat(setShoeWeld(d,j.id,{legM:leg-.0001}),j.id)).toBeLessThan(5);
  expect(shoeLegForThroat(two(true),joint(two(true),PAD_WELD),.02)).toBeNull();
 });
});

describe("Weld group stress",()=>{
 const b=.12,h=.3,t=.004,box:Array<{id:string;points:Vec3[];throatM:number}>=[[[-h/2,0,-b/2],[h/2,0,-b/2]],[[-h/2,0,b/2],[h/2,0,b/2]],[[-h/2,0,-b/2],[-h/2,0,b/2]],[[h/2,0,-b/2],[h/2,0,b/2]]].map((points,i)=>({id:String(i),points:points as Vec3[],throatM:t}));
 const corner:Vec3=[h/2,0,b/2],at=(F:Vec3,M:Vec3)=>weldLineStress(box,F,M,[0,0,0])!(corner);
 it("matches the textbook line formulas for a rectangle",()=>{
  // Blodgett: length 2(b+h), bending b·h + h²/3, polar (b+h)³/6 per unit throat.
  expect(at([0,-1000,0],[0,0,0])[1]).toBeCloseTo(-1000/(2*(b+h)*t),3);
  expect(Math.abs(at([0,0,0],[0,0,50])[1])).toBeCloseTo(50/((b*h+h*h/3)*t),3);expect(Math.abs(at([0,0,0],[50,0,0])[1])).toBeCloseTo(50/((b*h+b*b/3)*t),3);
  expect(size(at([0,0,0],[0,50,0]))).toBeCloseTo(50*Math.hypot(b/2,h/2)/((b+h)**3/6*t),3);
 });
 it("balances every load on the curved welds of a real shoe",()=>{
  const lines=shoeJoints(two(),carrier).filter(j=>j.id.endsWith("-base")).flatMap(j=>j.lines.map(points=>({id:j.id,points,throatM:.004}))),F:Vec3=[300,-2000,450],M:Vec3=[40,-25,70],p0:Vec3=[.5,.33,.02],s=weldLineStress(lines,F,M,p0)!;
  const f=[0,0,0],m=[0,0,0];
  for(const l of lines)for(let i=1;i<l.points.length;i++)for(let k=0;k<200;k++){const a=l.points[i-1],q=l.points[i],w=(k+.5)/200,p=a.map((v,c)=>v+(q[c]-v)*w) as Vec3,dA=l.throatM*size(q.map((v,c)=>v-a[c]) as Vec3)/200,g=s(p).map(v=>v*dA),r=p.map((v,c)=>v-p0[c]);
   g.forEach((v,c)=>{f[c]+=v;});m[0]+=r[1]*g[2]-r[2]*g[1];m[1]+=r[2]*g[0]-r[0]*g[2];m[2]+=r[0]*g[1]-r[1]*g[0];}
  // The sum over 200 midpoints per piece is itself good to about 1 part in 100,000.
  F.forEach((v,c)=>expect(f[c]).toBeCloseTo(v,4));M.forEach((v,c)=>expect(m[c]).toBeCloseTo(v,2));
 });
 it("refuses to turn about a single straight line but still carries a straight push",()=>{
  const line=[box[0]];expect(weldLineStress(line,[0,0,0],[10,0,0],[0,0,-b/2])).toBeNull();expect(size(weldLineStress(line,[0,-1200,0],[0,0,0],[0,0,-b/2])!([0,0,-b/2]))).toBeCloseTo(1200/(h*t),3);
 });
});

describe("Shoe weld check",()=>{
 const cjp=setShoeWeld(one(),"web-1-base",{type:"groove"}),mpa=(d:ShoeDimensions,l:Partial<ShoeLoads>,id="web-1-base")=>checkShoeWelds(d,carrier,loads(l)).find(r=>r.id===id)!.stressPa!/1e6;
 it("gives a full-penetration web the stress of the plate section itself",()=>{
  expect(mpa(cjp,{W:30000})).toBeCloseTo(30000/(300*10),4);
  // Force 200 mm above the pipe, shear and bending at right angles on the same edge.
  const across=mpa(cjp,{WC:500}),bend=500*200/(300*100/6);expect(across).toBeCloseTo(Math.hypot(bend,500/3000),1);
  expect(mpa(cjp,{WL:5000})).toBeCloseTo(Math.hypot(5000*200/(10*300**2/6),5000/3000),1);
 });
 it("scales with load, not with its sign, and adds the moment that a higher force makes",()=>{
  const d=two(true),base=mpa(d,{WL:800},"web-1-base");expect(mpa(d,{WL:-1600},"web-1-base")).toBeCloseTo(2*base,6);
  expect(mpa(d,{WL:800,heightM:.3})).toBeCloseTo(mpa(d,{WL:800,ML:80}),6);expect(mpa(d,{WL:800,ML:80})).toBeGreaterThan(base);
 });
 it("loads the pad weld as its own group and says what it cannot check",()=>{
  const rows=checkShoeWelds(two(true),carrier,loads({W:5000})),by=(id:string)=>rows.find(r=>r.id===id)!;
  expect(by(PAD_WELD).stressPa!/1e6).toBeCloseTo(5000/(1400*6/Math.SQRT2),2);expect(by("web-1-gusset-3").stressPa).toBeNull();expect(by("web-1-gusset-3").reason).toMatch(/not known/);
  const single=setShoeWeld(one(),"web-1-base",{type:"one-side"});expect(checkShoeWelds(single,carrier,loads({WC:100}))[0].reason).toMatch(/one straight line/);
  expect(checkShoeWelds(profile(one(),"web-1-base",{gapM:.007}),carrier,loads({W:100}))[0].reason).toMatch(/no throat/);
 });
 it("moves the load to the welds that are left when one is switched off",()=>{
  const worst=(d:ShoeDimensions)=>Math.max(...checkShoeWelds(d,carrier,loads({W:1000})).map(r=>r.stressPa??0));expect(worst(setShoeWeld(two(),"web-2-base",{on:false}))).toBeGreaterThan(1.5*worst(two()));
 });
 it("shows a verdict only against the user's own limit",()=>{
  const show=(shoe:ShoeDimensions,l:ShoeLoads|null)=>renderToStaticMarkup(createElement(ShoeWeldCheck,{shoe,carrier,loads:l}));
  expect(show(two(),loads({W:1000}))).toContain("Enter an allowable stress");expect(show(setShoeWeldLimit(two(),145e6),loads({W:1000}))).toMatch(/Within your limit.*web-to-gusset welds are not part/);expect(show(setShoeWeldLimit(two(),1e5),loads({W:1000}))).toContain("Too high");
  expect(show(setShoeWeldLimit(setShoeWeld(one(),"web-1-base",{type:"one-side"}),145e6),loads({WC:1000}))).toContain("Not every weld could be checked");expect(show(two(),null)).toContain("Fill in every shoe load");
 });
});

describe("Weld profile storage and drawing",()=>{
 const rich=setShoeWeldLimit(setShoeWeld(profile(two(true),"web-1-base",{plateLegM:.008,face:"concave",faceM:.0005,gapM:0}),"web-2-base",{type:"partial",profile:{sides:1,depthM:.006,bevelDeg:50}}),145e6);
 it("travels with the shoe and its template, and rejects damaged values",()=>{
  expect(parseShoe(JSON.stringify(rich))).toEqual(rich);const s={...makeDefaultPvSpec("pipe_shoe"),shoe:rich};
  expect(parseShoeTemplate(JSON.parse(JSON.stringify(toShoeTemplate(s,"Rich")))).shoe.welds).toEqual(rich.welds);
  for(const p of [{face:"round"},{gapM:-1},{bevelDeg:90},{sides:3},{plateLegM:0},{depthM:"4"},{extra:1}])expect(()=>parseShoe(JSON.stringify({...two(),welds:{profile:{"web-1-base":p}}}))).toThrow(/weld/);
  expect(()=>parseShoe(JSON.stringify({...two(),welds:{allowablePa:0}}))).toThrow(/weld/);
 });
 it("drops details that do not fit another weld type, and copies a whole profile",()=>{
  expect(setShoeWeld(rich,"web-1-base",{type:"groove"}).welds!.profile!["web-1-base"]).toBeUndefined();expect(setShoeWeld(rich,"web-1-base",{type:"one-side"}).welds!.profile!["web-1-base"]).toEqual({plateLegM:.008,face:"concave",faceM:.0005,gapM:0});
  const c=copyShoeWeldProfile(rich,"web-2-base",["web-1-base","gusset-3-base"]);for(const id of ["web-1-base","gusset-3-base"]){expect(c.welds!.type![id]).toBe("partial");expect(c.welds!.profile![id]).toEqual({sides:1,depthM:.006,bevelDeg:50});}
  expect(copyShoeWeldProfile(two(true),"web-2-base",["web-1-base"]).welds).toEqual({});expect(setShoeCounts(rich,3,1).welds).toEqual({allowablePa:145e6});
 });
 it("builds solid beads with two different legs, and none for groove welds",()=>{
  const nodes=buildPvSolidNodes({...makeDefaultPvSpec("pipe_shoe"),shoe:setShoeBeads(rich,true)},"s").nodes,loop=(id:string)=>{const n=nodes.find(x=>x.id===id)!;return n.type==="primitive"&&n.op.kind==="extrude"?n.op.outerLoop2d:[];};
  const web=nodes.find(n=>n.id.startsWith("s_bead_web-1-base")&&!n.id.includes("_ring")&&n.type==="primitive"&&n.op.kind==="extrude"&&!n.id.includes("limit"))!,pts=loop(web.id),y=pts[2][0],z=pts[2][1],R=.136525+.00927;
  expect(y-R*Math.cos(Math.asin(z/R))).toBeCloseTo(.008,6);expect(Math.abs(Math.atan2(pts[3][1],pts[3][0])-Math.asin(z/R))*R).toBeCloseTo(.006,6);
  expect(nodes.some(n=>n.id.includes("bead_web-2-base"))).toBe(false);
  expect(shoeBeadError(setShoeBeads(profile(two(true),PAD_WELD,{plateLegM:.0095}),true),{...carrier})).toMatch(/smaller than the pad/);
 });
 it("is not compared with a reference that has fillet welds",()=>{const steel={youngsModulusPa:200e9,poissonsRatio:.3};expect(matchShoeBenchmark(two(true),carrier,steel)?.id).toBe("2W1G-pad");expect(matchShoeBenchmark(rich,carrier,steel)).toBeNull();});
 it("draws every joint without broken numbers",()=>{
  for(const d of [rich,setShoeWeld(rich,"gusset-3-base",{type:"groove"})])for(const j of shoeJoints(d,carrier)){const svg=renderToStaticMarkup(createElement(ShoeWeldSketch,{shoe:d,joint:j}));expect(svg).not.toMatch(/NaN|Infinity/);expect(svg).toContain(`throat ${(1000*shoeJointThroat(d,j)).toFixed(1)} mm`);}
 });
});
