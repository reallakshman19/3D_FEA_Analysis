import {crossVec3,dotVec3,subVec3,finFraction,thickCylinderStress,T2_SOURCE_F,T3_SOURCE_FINE,type SkirtBenchmarkSettings,type ThermalResultPayload,type FeaResultPayload,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {tet10LineSampler} from "./skirtTetSampler";
const point=(s:SkirtBenchmarkSettings,x:number,r:number)=>s.origin.map((v,i)=>v+x*s.axis[i]+r*s.ray[i]) as Vec3;
const err=(a:number,b:number)=>100*Math.abs(a-b)/Math.abs(b);
export function skirtFinResult(s:SkirtBenchmarkSettings,mesh:VolumeMeshPayload,result:ThermalResultPayload){
 if(!s.finM||s.caseId==="T3"||s.decayM||mesh.nodeCoordsF64.length!==3*result.nodeCount)throw Error("No matching fin thermal field.");
 const T=result.nodalTempF64,L=s.lengthM,m=s.finM,mid=(s.innerM+s.outerM)/2;
 let F=0,maxDeviation=0,method:string,coverage=0;
 if(s.formulation==="shell_5dof"){
  if(!mesh.shellMeta?.isShellMesh||result.formulation!=="shell_in_plane")throw Error("Expected shell in-plane thermal FE.");
  const xyz=(i:number)=>Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3;
  let area=0;
  for(let i=0;i<T.length;i++){
   const x=dotVec3(subVec3(xyz(i),s.origin),s.axis);
   maxDeviation=Math.max(maxDeviation,Math.abs(T[i]/100-finFraction(m,L,x)));
  }
  const C=mesh.boundaryTriIndices;
  for(let i=0;i<C.length;i+=3){
   const a=xyz(C[i]),b=xyz(C[i+1]),c=xyz(C[i+2]),A=Math.hypot(...crossVec3(subVec3(b,a),subVec3(c,a)))/2;
   F+=A*(T[C[i]]+T[C[i+1]]+T[C[i+2]])/300;area+=A;
  }
  if(area<=0||Math.abs(area/(2*Math.PI*mid*L)-1)>.02)throw Error("Cylinder midsurface area does not match source.");
  F/=area;coverage=T.length;method="Actual shell nodal profile and area-integrated mean";
 }else{
  if(result.formulation!=="solid")throw Error("Expected physical solid thermal FE.");
  const eps=1e-7,a=point(s,eps,mid),b=point(s,L-eps,mid),sample=tet10LineSampler(mesh,a,b);
  let prev=0;
  for(let i=0;i<=400;i++){
   const x=Math.max(eps,Math.min(L-eps,L*i/400)),v=sample(point(s,x,mid),T,1)[0]/100;
   maxDeviation=Math.max(maxDeviation,Math.abs(v-finFraction(m,L,x)));if(i)F+=(prev+v)/800;prev=v;
  }
  coverage=401;method="Actual Tet10 quadratic midwall line, 401 stations";
 }
 const source=T2_SOURCE_F[s.caseId as keyof typeof T2_SOURCE_F],analytic=Math.tanh(m*L)/(m*L);
 return {method,coverage,F,source,analytic,sourceErrorPct:err(F,source),analyticErrorPct:err(F,analytic),maxDeviationPct:100*maxDeviation,energyErrorPct:100*result.energyBalanceRelError};
}
export function constitutiveThermalTensor(grad:number[][],deltaT:number,E:number,nu:number,alpha:number){
 const mu=E/(2*(1+nu)),lambda=E*nu/((1+nu)*(1-2*nu)),e=[0,1,2].map(k=>grad[k][k]-alpha*deltaT),tr=e[0]+e[1]+e[2];
 return [2*mu*e[0]+lambda*tr,2*mu*e[1]+lambda*tr,2*mu*e[2]+lambda*tr,mu*(grad[0][1]+grad[1][0]),mu*(grad[1][2]+grad[2][1]),mu*(grad[2][0]+grad[0][2])];
}
const component=(s:number[],u:Vec3)=>s[0]*u[0]**2+s[1]*u[1]**2+s[2]*u[2]**2+2*(s[3]*u[0]*u[1]+s[4]*u[1]*u[2]+s[5]*u[2]*u[0]);
export function skirtThickResult(s:SkirtBenchmarkSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,thermal:ThermalResultPayload){
 const tensor=result.nodalStressTensorPaF32;if(s.caseId!=="T3"||!tensor||tensor.length!==mesh.nodeCoordsF64.length*2)throw Error("Missing signed 6-component solid stress tensor.");
 const a=s.innerM,b=s.outerM,x=1e-6,eps=1e-6,ray=s.ray,axis=s.axis,hoop=crossVec3(axis,ray);
 if(thermal.formulation!=="solid"||3*thermal.nodeCount!==mesh.nodeCoordsF64.length)throw Error("T3 requires matching physical radial conduction field.");
 let temperatureErrorPct=0;
 for(let i=0;i<thermal.nodeCount;i++){
  const p=subVec3(Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3,s.origin),z=dotVec3(p,axis),r=Math.hypot(...p.map((v,k)=>v-z*axis[k]));
  if(!(r>0))throw Error("T3 thermal node lies on cylinder axis.");
  const T=100*Math.log(b/r)/Math.log(b/a);temperatureErrorPct=Math.max(temperatureErrorPct,Math.abs(thermal.nodalTempF64[i]-T));
 }
 const sample=tet10LineSampler(mesh,point(s,x,a+eps),point(s,x,b-eps));
 const at=(r:number)=>{
  const p=point(s,x,r),recovered=sample(p,tensor,6),grad=sample.gradient(p,result.nodalDisplacementF32,3),T=sample(p,thermal.nodalTempF64,1)[0];
  const raw=constitutiveThermalTensor(grad,T,200e9,.3,12e-6);
  const cyl=(v:number[])=>[component(v,ray),component(v,hoop),component(v,axis)].map(v=>v/1e6);
  return {raw:cyl(raw),recovered:cyl(recovered)};
 };
 const inner=at(a+eps),outer=at(b-eps);let peak=0,recoveredPeak=0,referencePeak=0;
 for(let i=1;i<100;i++){const r=a+(b-a)*i/100;const v=at(r);peak=Math.min(peak,v.raw[0]);recoveredPeak=Math.min(recoveredPeak,v.recovered[0]);referencePeak=Math.min(referencePeak,thickCylinderStress(a,b,r).radial);}
 const ai=thickCylinderStress(a,b,a),ao=thickCylinderStress(a,b,b);
 const values=[inner.raw[1],outer.raw[1],inner.raw[2],outer.raw[2],peak],recovered=[inner.recovered[1],outer.recovered[1],inner.recovered[2],outer.recovered[2],recoveredPeak],analytic=[ai.hoop,ao.hoop,ai.axial,ao.axial,referencePeak];
 const names=["Hoop inner","Hoop outer","Axial inner","Axial outer","Radial compressive peak"];
 return {method:"Actual Tet10 displacement-gradient constitutive stress at symmetry plane (1 micron inset); recovered nodal stress separately reported",temperatureErrorPct,energyErrorPct:100*thermal.energyBalanceRelError,rows:names.map((name,i)=>({name,value:values[i],recovered:recovered[i],source:T3_SOURCE_FINE[i],analytic:analytic[i],sourceErrorPct:err(values[i],T3_SOURCE_FINE[i]),recoveredErrorPct:err(recovered[i],T3_SOURCE_FINE[i]),analyticErrorPct:err(values[i],analytic[i])}))};
}
/** Thin shell closed-form reference from prescribed exponential temperature; no FE result fabricated. */
export function skirtEdgeReference(decayM:number,x:number){
 const beta=(3*(1-.3**2)/(.01**2))**.25,m=1/decayM,P=.0012*4*beta**4/(m**4+4*beta**4),A=.0012-P,B=A+m*P/beta;
 const w=P*Math.exp(-m*x)+Math.exp(-beta*x)*(A*Math.cos(beta*x)+B*Math.sin(beta*x));
 const w2=P*m*m*Math.exp(-m*x)+2*beta*beta*Math.exp(-beta*x)*(A*Math.sin(beta*x)-B*Math.cos(beta*x));
 return {beta,w,bending:-200000*.01*w2/(2*(1-.3**2)),hoop:200000*(w-12e-6*100*Math.exp(-m*x))};
}
export function skirtEdgeResult(s:SkirtBenchmarkSettings,mesh:VolumeMeshPayload,result:FeaResultPayload){
 if(!s.decayM||!mesh.shellMeta?.isShellMesh||!result.shellStressLayers)throw Error("No qualified T4 shell thermal-mechanical result.");
 const n=mesh.nodeCoordsF64.length/3,C=mesh.boundaryTriIndices,U=result.nodalDisplacementF32,axis=s.axis,hoop=crossVec3(axis,s.ray),P=mesh.nodeCoordsF64;
 const station=new Float64Array(n),angle=new Float64Array(n),radialU=new Float64Array(n);
 let maxDeviation=0,count=0;
 for(let i=0;i<n;i++){
  const v=subVec3(Array.from(P.subarray(3*i,3*i+3)) as Vec3,s.origin),x=dotVec3(v,axis),q=v.map((y,j)=>y-x*axis[j]) as Vec3,r=Math.hypot(...q);
  station[i]=x;angle[i]=Math.atan2(dotVec3(q,hoop),dotVec3(q,s.ray));
  radialU[i]=dotVec3(Array.from(U.subarray(3*i,3*i+3)) as Vec3,q)/r;
  const z=skirtEdgeReference(s.decayM,x);
  if(x>=-1e-7&&x<=4/z.beta){maxDeviation=Math.max(maxDeviation,Math.abs(radialU[i]-z.w));count++;}
 }
 // Exact source meridian stations in unwrapped shell triangle coordinates.
 const locate=(target:number)=>{
  for(let i=0;i<C.length;i+=3){
   const ids=Array.from(C.subarray(i,i+3)),a=ids.map(j=>angle[j]),x=ids.map(j=>station[j]);
   if(Math.max(...a)-Math.min(...a)>Math.PI||Math.min(...a)>1e-10||Math.max(...a)<-1e-10||Math.min(...x)>target+1e-9||Math.max(...x)<target-1e-9)continue;
   const den=(a[1]-a[2])*(x[0]-x[2])+(x[2]-x[1])*(a[0]-a[2]);if(Math.abs(den)<1e-14)continue;
   const w0=((a[1]-a[2])*(target-x[2])+(x[2]-x[1])*(-a[2]))/den,w1=((a[2]-a[0])*(target-x[2])+(x[0]-x[2])*(-a[2]))/den,w=[w0,w1,1-w0-w1];
   if(w.some(v=>v< -1e-6||v>1+1e-6))continue;
   const xyz=(j:number)=>Array.from(P.subarray(3*j,3*j+3)) as Vec3,normal=crossVec3(subVec3(xyz(ids[1]),xyz(ids[0])),subVec3(xyz(ids[2]),xyz(ids[0])));
   return {ids,w,orientation:Math.sign(dotVec3(normal,s.ray)),eid:i/3,cx:(x[0]+x[1]+x[2])/3};
  }
  throw Error("T4 physical shell does not cover the source meridional sampling location.");
 };
 const found=locate(.01),beta=skirtEdgeReference(s.decayM,0).beta;
 if(!count||!found.orientation)throw Error("T4 physical shell sampling invalid.");
 let lineError=0;
 for(let i=0;i<=200;i++){
  const x=Math.max(1e-8,4/beta*i/200),f=locate(x),u=f.ids.reduce((sum,j,k)=>sum+f.w[k]*radialU[j],0);
  lineError=Math.max(lineError,Math.abs(u-skirtEdgeReference(s.decayM,x).w));
 }
 const rim=mesh.physicalGroups.find(g=>g.name==="face_980001");
 if(!rim?.nodeIndices.length)throw Error("T4 actual hot rim missing.");
 const topU=Array.from(rim.nodeIndices,i=>1000*radialU[i]),topRadialMm=[Math.min(...topU),Math.max(...topU)];
 const sample=(field:Float32Array)=>Array.from({length:6},(_,k)=>found!.ids.reduce((v,j,i)=>v+found!.w[i]*field[6*j+k],0));
 const layers=result.shellStressLayers,top=sample(layers.top.tensor),bottom=sample(layers.bottom.tensor),mid=sample(layers.mid.tensor);
 const bending=found.orientation*(component(top,axis)-component(bottom,axis))/2e6,hoopValue=component(mid,hoop)/1e6,ref=skirtEdgeReference(s.decayM,.01);
 const src=s.decayM===.15?[144.2299708657794,13.746551085041776,.18363067677127736]:[53.532866565994865,4.119354079302798,.0582704265707316];
 const element=result.shellElementSurfaceTensors;
 const raw=element?{
  xMm:1000*found.cx,
  bending:found.orientation*(component(Array.from(element.top.subarray(6*found.eid,6*found.eid+6)),axis)-component(Array.from(element.bottom.subarray(6*found.eid,6*found.eid+6)),axis))/2e6,
  analyticBending:skirtEdgeReference(s.decayM,found.cx).bending
 }:undefined;
 return {count,topRadialMm,raw,nodeProfileErrorPct:100*maxDeviation/.0012,profileErrorPct:100*lineError/.0012,sourceProfileErrorPct:src[2],rows:[
  {name:"Axial bending at x=t",value:bending,source:src[0],analytic:ref.bending,sourceErrorPct:err(bending,src[0])},
  {name:"Hoop membrane at x=t",value:hoopValue,source:src[1],analytic:ref.hoop,sourceErrorPct:err(hoopValue,src[1])}
 ]};
}