import {crossVec3,dotVec3,type SkirtBenchmarkSettings,type VolumeMeshPayload,type FeaResultPayload,type ThermalResultPayload,type Vec3} from "@g3d/core-contracts";
import {tet10LineSampler} from "./skirtTetSampler";
import {constitutiveThermalTensor} from "./skirtBenchmarkResult";
const pct=(a:number,b:number)=>100*Math.abs(a-b)/Math.abs(b);
const source={top:78.20837027038125,F:.17225892706971474,growth:.3531634743472354,heat:10707.314542226497,sections:[
 {x:.000018,bend:20.81317457179107,mb:14.360191783041397},
 {x:9,bend:17.55436818921178,mb:17.74869862867228},{x:18,bend:15.603060069214607,mb:15.732009444098919},
 {x:36,bend:12.016628096918717,mb:12.094040888916794},{x:72,bend:5.849465634142611,mb:8.208312244648738}
]};
function projection(s:number[],a:Vec3,b:Vec3){return s[0]*a[0]*b[0]+s[1]*a[1]*b[1]+s[2]*a[2]*b[2]+s[3]*(a[0]*b[1]+a[1]*b[0])+s[4]*(a[1]*b[2]+a[2]*b[1])+s[5]*(a[2]*b[0]+a[0]*b[2]);}
function intensity(s:number[]){
 const q=(s[0]+s[1]+s[2])/3,p=Math.sqrt(((s[0]-q)**2+(s[1]-q)**2+(s[2]-q)**2+2*(s[3]**2+s[4]**2+s[5]**2))/6);if(p<1e-12)return 0;
 const [a,b,c,d,e,f]=[(s[0]-q)/p,(s[1]-q)/p,(s[2]-q)/p,s[3]/p,s[4]/p,s[5]/p],det=a*b*c+2*d*e*f-a*e*e-b*f*f-c*d*d;
 const phi=Math.acos(Math.max(-1,Math.min(1,det/2)))/3,hi=q+2*p*Math.cos(phi),lo=q+2*p*Math.cos(phi+2*Math.PI/3);
 return hi-lo;
}
export function skirtJunctionResult(s:SkirtBenchmarkSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,thermal:ThermalResultPayload,degrees:number){
 if(s.caseId!=="J1"||thermal.formulation!=="solid"||!Number.isFinite(degrees)||degrees<=0||thermal.nodeCount*3!==mesh.nodeCoordsF64.length)throw Error("J1 exact physical thermal-mechanical sector result required.");
 const a=s.innerM,b=s.outerM,t=b-a,H=s.lengthM,mid=(a+b)/2,axis=s.axis,ray=s.ray,hoop=crossVec3(axis,ray),eps=1e-6;
 const point=(x:number,r:number)=>s.origin.map((v,i)=>v+x*axis[i]+r*ray[i]) as Vec3;
 const center=tet10LineSampler(mesh,point(eps,mid),point(H-eps,mid));
 const T=thermal.nodalTempF64,top=center(point(eps,mid),T,1)[0],growth=-1000*dotVec3(center(point(eps,mid),result.nodalDisplacementF32,3) as Vec3,axis);
 let mean=0,prev=0;
 for(let i=0;i<=200;i++){const x=Math.max(eps,Math.min(H-eps,H*i/200)),temp=center(point(x,mid),T,1)[0];if(i)mean+=(prev+temp)/400;prev=temp;}
 const F=(mean-25)/55,heat=thermal.totalHeatInW*360/degrees;
 const section=source.sections.map(ref=>{
  const x=Math.max(eps,ref.x/1000),sample=tet10LineSampler(mesh,point(x,a+eps),point(x,b-eps)),mem=[0,0,0,0,0,0],bend=[0,0,0,0,0,0];
  for(let i=0;i<=40;i++){
   const r=a+t*i/40,p=point(x,Math.max(a+eps,Math.min(b-eps,r))),temp=sample(p,T,1)[0],grad=sample.gradient(p,result.nodalDisplacementF32,3),v=constitutiveThermalTensor(grad,temp-25,200e9,.3,11.5e-6);
   const local=[projection(v,ray,ray),projection(v,axis,axis),projection(v,hoop,hoop),projection(v,ray,axis),projection(v,axis,hoop),projection(v,hoop,ray)].map(n=>n/1e6);
   const w=(i===0||i===40?1:i%2?4:2)/120;
   for(let j=0;j<6;j++){mem[j]+=w*local[j];bend[j]+=6*w*local[j]*(r-mid)/t;}
  }
  const mb=Math.max(intensity(mem.map((v,j)=>v+bend[j])),intensity(mem.map((v,j)=>v-bend[j])));
  return {xMm:ref.x,actualXMm:x*1000,bending:bend[1],sourceBending:ref.bend,bendingErrorPct:pct(bend[1],ref.bend),mb,sourceMb:ref.mb,mbErrorPct:pct(mb,ref.mb)};
 });
 return {top,sourceTop:source.top,topErrorPct:pct(top-25,source.top-25),F,sourceF:source.F,FerrorPct:pct(F,source.F),growth,sourceGrowth:source.growth,growthErrorPct:pct(growth,source.growth),heat,sourceHeat:source.heat,heatErrorPct:pct(heat,source.heat),energyErrorPct:100*thermal.energyBalanceRelError,axialNetN:dotVec3(result.reactionForceN,axis),section};
}