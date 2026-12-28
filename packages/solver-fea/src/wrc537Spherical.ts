import {WRC_SPHERE_CURVES,WRC_SPHERE_SOURCE_SHA256} from "./wrc537SphericalData";
import type {SphereWrcInput,SphereWrcPoint} from "@g3d/core-contracts";
export type {SphereWrcInput,SphereWrcPoint} from "@g3d/core-contracts";
const points=["Au","Al","Bu","Bl","Cu","Cl","Du","Dl"] as const;
const grid:Readonly<Record<number,readonly number[]>>={5:[.25,1,2,4],15:[1,2,4,10],50:[4,10]};
const chartNumbers=new Map<string,number>();let number=0;for(const g of [5,15,50])for(const t of grid[g])chartNumbers.set(g+"|"+t,++number);
const components=["Nx","Mx","Ny","My"] as const;
const sign={
  pMem:[-1,-1,-1,-1,-1,-1,-1,-1],pBend:[-1,1,-1,1,-1,1,-1,1],
  m1Mem:[0,0,0,0,-1,-1,1,1],m1Bend:[0,0,0,0,-1,1,1,-1],
  m2Mem:[-1,-1,1,1,0,0,0,0],m2Bend:[-1,1,1,-1,0,0,0,0],
  v1:[0,0,0,0,-1,-1,1,1],v2:[1,1,-1,-1,0,0,0,0],
};
function bracket(values:readonly number[],x:number,log:boolean):Array<[number,number]>{
 const near=values.find(v=>Math.abs(v-x)<=1e-9*Math.max(1,v));if(near!==undefined)return [[near,1]];
 if(!Number.isFinite(x)||x<values[0]||x>values[values.length-1])throw Error("Spherical WRC chart parameters outside tabulated domain.");
 const i=values.findIndex(v=>v>x),a=values[i-1],b=values[i],w=log?Math.log(x/a)/Math.log(b/a):(x-a)/(b-a);return [[a,1-w],[b,w]];
}
export function sphereWrcIntensity(sx:number,sy:number,tau:number):number{
 const d=Math.hypot(sx-sy,2*tau),p1=(sx+sy+d)/2,p2=(sx+sy-d)/2;return Math.max(d,Math.abs(p1),Math.abs(p2));
}
function curveValue(figure:string,component:string,U:number):number{
 const r=WRC_SPHERE_CURVES[figure]?.[component];
 if(!r||!Number.isFinite(U)||U<r.U[0]-1e-12||U>r.U[1]+1e-12)throw Error("Spherical WRC curve outside plotted U range: "+figure+" "+component);
 const [a,b,c,d,e,f,g,h,i,j]=r.coefficients,y=(a+c*U+e*U**2+g*U**3+i*U**4)/(1+b*U+d*U**2+f*U**3+h*U**4+j*U**5);
 if(!(Number.isFinite(y)&&y>0))throw Error("Invalid spherical WRC curve ordinate.");return y;
}
/** WRC 537 section 3, regular chart ordinates only. SI inputs; output MPa.
 * For a dished head, radius at attachment is a separate explicit equivalent
 * local curvature; it is not the physical head's actual ellipsoid geometry.
 * Inter-chart interpolation is engineering judgement, not code compliance.
 */
export function evaluateWrc537Spherical(x:SphereWrcInput){
 const t=x.shellThicknessM-x.corrosionAllowanceM,head=x.shellType!=="SPHERE",R=head?(x.headInsideRadiusM??NaN)+x.corrosionAllowanceM+t/2:(x.shellOdM-t)/2;
 const square=x.squareWidthM!==undefined||x.squareLengthM!==undefined;
 const a=square?(x.squareWidthM??NaN)/2:x.attachmentOdM/2,nt=x.attachmentWallM??NaN;
 const k=x.Kn??1,b=x.Kb??1,pressure=x.designPressurePa??0;
 if(![t,R,a,k,b,pressure,x.shellOdM,x.shellThicknessM,x.corrosionAllowanceM].every(Number.isFinite)||t<=0||R<=0||a<=0||k<=0||b<=0||pressure<0||x.shellOdM<=0||x.shellThicknessM<=0||x.corrosionAllowanceM<0||x.shellThicknessM*2>=x.shellOdM||head&&!(x.headInsideRadiusM!>0))throw Error("Invalid spherical WRC geometry/load basis.");
 if(square&&(!(x.squareLengthM!>0)||Math.abs(x.squareLengthM!-2*a)>.005*Math.max(x.squareLengthM!,2*a)||x.attachmentKind!=="RIGID"||x.loads.Mt!==0))throw Error("Spherical WRC requires a square rigid footprint without torsion.");
 if(x.attachmentKind==="HOLLOW"&&(!(nt>0)||nt>=a))throw Error("Hollow attachment requires explicit positive wall less than radius.");
 const U=(square ? .875 : 1)*a/Math.sqrt(R*t),ratio=(x.attachmentKind==="HOLLOW"?a-nt/2:a)/R;
 if(2*R/t<20||ratio>1/3)throw Error("Outside WRC spherical applicability: Dm/T ≥20 and attachment/shell diameter ≤1/3.");
 const gamma=x.attachmentKind==="HOLLOW"?(a-nt/2)/nt:null,tau=x.attachmentKind==="HOLLOW"?t/nt:null,log=x.coordinate==="LOG_GAMMA";
 const terms:Array<{number:number;weight:number}>=[];
 if(gamma===null||tau===null)terms.push({number:0,weight:1});
 else for(const [g,wg] of bracket([5,15,50],gamma,log))for(const [n,wt] of bracket(grid[g],tau,log))terms.push({number:chartNumbers.get(g+"|"+n)!,weight:wg*wt});
 const load=x.loads;if(!Object.values(load).every(Number.isFinite))throw Error("Loads must be finite.");
 const v=(loadType:"P"|"M",component:typeof components[number])=>{
  if(loadType==="P"?load.P===0:load.Mc===0&&load.Ml===0)return 0;
  return terms.reduce((s,q)=>s+q.weight*curveValue(q.number===0?(loadType==="P"?"SR-2":"SR-3"):(loadType==="P"?"SP-":"SM-")+q.number,component,U),0);
 };
 const wP=load.P/t**2/1e6,wm1=load.Mc/(t**2*Math.sqrt(R*t))/1e6,wm2=load.Ml/(t**2*Math.sqrt(R*t))/1e6;
 const shearDen=square?4*a*t:Math.PI*a*t;
 const V1=load.Vl/shearDen/1e6,V2=load.Vc/shearDen/1e6,MT=square?0:load.Mt/(2*Math.PI*a*a*t)/1e6;
 const membranePressureMpa=pressure*R/(2*t)/1e6;
 const ordinates={P:Object.fromEntries(components.map(c=>[c,v("P",c)])),M:Object.fromEntries(components.map(c=>[c,v("M",c)]))};
 const family=(N:"Nx"|"Ny",M:"Mx"|"My",i:number)=>
  k*ordinates.P[N]*wP*sign.pMem[i]+6*b*ordinates.P[M]*wP*sign.pBend[i]+
  k*ordinates.M[N]*(wm1*sign.m1Mem[i]+wm2*sign.m2Mem[i])+6*b*ordinates.M[M]*(wm1*sign.m1Bend[i]+wm2*sign.m2Bend[i]);
 const rows:SphereWrcPoint[]=points.map((location,i)=>{
  const radialMpa=family("Nx","Mx",i)+membranePressureMpa,tangentialMpa=family("Ny","My",i)+membranePressureMpa,shearMpa=V1*sign.v1[i]+V2*sign.v2[i]+MT;
  return {location,radialMpa,tangentialMpa,shearMpa,stressIntensityMpa:sphereWrcIntensity(radialMpa,tangentialMpa,shearMpa)};
 });
 return {method:"WRC 537 section 3 regular curves",tier:gamma===null?"RIGID":terms.length===1?"EXACT":"INTERPOLATED",sourceSha256:WRC_SPHERE_SOURCE_SHA256,RmM:R,thicknessM:t,U,gamma,tau,terms,ordinates,membranePressureMpa,rows,governing:rows.reduce((a,b)=>a.stressIntensityMpa>b.stressIntensityMpa?a:b),notes:[...(head?["Curvature input is an explicit spherical-equivalent radius, not the physical head."]:[]),...(terms.length>1?["Between charts: engineering interpolation, not a WRC rule."]:[]),...(pressure>0?["Pressure adds thin-spherical-wall membrane; opening and shell code checks separate."]:[])]};
}
