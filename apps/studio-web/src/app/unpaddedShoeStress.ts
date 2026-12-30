import {dotVec3,subVec3,shoePlates,shoePad,shoePlateBounds,shoeLineCentroid,type FeaResultPayload,type ShoeMeshProfile,type ShoeStudyResult,type ShoeStudySettings,type ShoeWeldStation,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";

type Row=NonNullable<ShoeStudyResult["hotSpots"]>[number];
type Face="top"|"bottom";
type Pair=[number,number];
type Box={x0:number;x1:number;s0:number;s1:number};
type Moment={n:number;up:number;side:number};
const quant=(x:number)=>Math.round(x*1e10)/1e10;
const key=(x:number,s:number)=>quant(x)+":"+quant(s);
function bracket(a:number[],x:number):[number,number,number]|null{
 if(a.length<2||x<a[0]-1e-8||x>a.at(-1)!+1e-8)return null;
 let l=0,h=a.length-1;while(h-l>1){const m=(l+h)>>1;if(a[m]<=x)l=m;else h=m;}
 return [l,h,Math.max(0,Math.min(1,(x-a[l])/(a[h]-a[l])))];
}
function project(raw:Float32Array,i:number,v:Vec3){
 const [x,y,z]=v,k=6*i;return (raw[k]*x*x+raw[k+1]*y*y+raw[k+2]*z*z+2*(raw[k+3]*x*y+raw[k+4]*y*z+raw[k+5]*x*z))/1e6;
}
export function unpaddedShoeStations(p:ShoeMeshProfile,xs:number[],ss:number[],requested?:ShoeWeldStation[]):ShoeWeldStation[]{
 const d=p.dimensions,R=p.innerRadiusM+p.hostThicknessM/2,t=p.hostThicknessM,leg=d.weldLegM,xc=p.lengthM/2;
 if(!d.arrangement||shoePad(d))return []; // Stations assume plates welded straight to the pipe.
 const plates=shoePlates(d),arc=(z:number)=>R*Math.asin(z/R);
 const boxes:Box[]=plates.map(a=>a.kind==="web"?{x0:xc+a.xM-a.lengthM/2,x1:xc+a.xM+a.lengthM/2,s0:arc(a.zM)-a.thicknessM/2,s1:arc(a.zM)+a.thicknessM/2}:{x0:xc+a.xM-a.thicknessM/2,x1:xc+a.xM+a.thicknessM/2,s0:arc(a.zM-a.lengthM/2),s1:arc(a.zM+a.lengthM/2)});
 const margin=leg+t,eps=2e-6,mid=(a:number,b:number)=>(a+b)/2,between=(v:number,a:number,b:number)=>v>a+margin&&v<b-margin;
 const points=(r:ShoeWeldStation)=>[.4,1].map(f=>[r.toeXM+(r.component==="axial"?r.sign*f*t:0),r.toeArcM+(r.component==="hoop"?r.sign*f*t:0)] as Pair);
 const outside=(b:Box,x:number,s:number,gap:number)=>x<b.x0-leg-gap||x>b.x1+leg+gap||s<b.s0-leg-gap||s>b.s1+leg+gap;
 const valid=(r:ShoeWeldStation)=>{
  const b=boxes[r.plateIndex],a=plates[r.plateIndex];if(!b||!a||!Number.isFinite(r.toeXM)||!Number.isFinite(r.toeArcM)||![-1,1].includes(r.sign))return false;
  const axial=r.component==="axial",endX=a.kind==="web",expectedEdge=(axial===endX)?"end":"side";
  if(r.edge!==expectedEdge)return false;
  const toe=axial?(r.sign<0?b.x0-leg:b.x1+leg):(r.sign<0?b.s0-leg:b.s1+leg),actual=axial?r.toeXM:r.toeArcM;
  if(Math.abs(actual-toe)>eps)return false;
  const at=axial?r.toeArcM:r.toeXM,lo=axial?b.s0:b.x0,hi=axial?b.s1:b.x1;
  if(r.edge==="end"?Math.abs(at-mid(lo,hi))>eps:!between(at,lo,hi))return false;
  return points(r).every(([x,s])=>x>0&&x<p.lengthM&&Math.abs(s)<Math.PI*R&&boxes.every((b,i)=>outside(b,x,s,i===r.plateIndex?0:t)));
 };
 if(requested){if(requested.length>1000||requested.some(r=>!valid(r)))throw Error("Source shoe station is outside the verified weld-toe domain or crosses another toe.");return requested;}
 const rows:ShoeWeldStation[]=[];
 const add=(plateIndex:number,edge:"side"|"end",component:"axial"|"hoop",sign:-1|1,x:number,s:number)=>{
  const r={id:`P${plateIndex+1}-${edge}-${component}-${sign}-${(x*1000).toFixed(3)}-${(s*1000).toFixed(3)}`,plateIndex,edge,component,sign,toeXM:x,toeArcM:s};
  if(valid(r))rows.push(r);
 };
 boxes.forEach((b,i)=>{const a=plates[i];for(const sign of [-1,1] as const){
  const x=sign<0?b.x0-leg:b.x1+leg,s=sign<0?b.s0-leg:b.s1+leg;
  if(a.kind==="web"){add(i,"end","axial",sign,x,mid(b.s0,b.s1));for(const u of xs.filter(v=>between(v,b.x0,b.x1)))add(i,"side","hoop",sign,u,s);}
  else{add(i,"end","hoop",sign,mid(b.x0,b.x1),s);for(const v of ss.filter(v=>between(v,b.s0,b.s1)))add(i,"side","axial",sign,x,v);}
 }});
 return rows;
}

/** Carrier-only signed recovery. Raw shell element tensors are averaged at their
 * actual carrier nodes, with local axial/hoop projections and bilinear interpolation.
 * Plate stresses never contaminate the carrier field. Far section resultants
 * provide a separately reported beam subtraction (axial only). */
export function sampleUnpaddedShoeStress(p:ShoeMeshProfile,s:ShoeStudySettings,mesh:VolumeMeshPayload,result:FeaResultPayload):Row[]{
 const raw=result.shellElementSurfaceTensors;if(!mesh.shellMeta?.isShellMesh||!raw||!p.dimensions.arrangement)return [];
 const t=p.hostThicknessM,R=p.innerRadiusM+t/2,seam=Math.PI*R,tri=mesh.boundaryTriIndices,xyz=mesh.nodeCoordsF64;
 if(raw.top.length!==tri.length*2||raw.bottom.length!==tri.length*2)return [];
 const nodes=Array.from({length:xyz.length/3},(_,i)=>{
  const d=subVec3([xyz[3*i],xyz[3*i+1],xyz[3*i+2]],p.origin),x=quant(dotVec3(d,p.axis)),y=dotVec3(d,p.up),z=dotVec3(d,p.transverse),r=Math.hypot(y,z);
  const angle=Math.atan2(z,y),arc=quant(Math.abs(Math.abs(angle*R)-seam)<1e-8?-seam:angle*R);
  return {x,arc,r};
 });
 const field=new Map<string,{count:number;top:Pair;bottom:Pair}>(),rings=new Map<number,Moment>(),xSet=new Set<number>(),sSet=new Set<number>();
 const tangent=(arc:number)=>p.up.map((u,k)=>-Math.sin(arc/R)*u+Math.cos(arc/R)*p.transverse[k]) as Vec3;
 for(let i=0;i<tri.length;i+=3){
  const q=Array.from(tri.slice(i,i+3),n=>nodes[n]),ei=i/3;
  if(q.some(n=>Math.abs(n.r-R)>Math.max(1e-6,t*.001))||Math.abs((mesh.shellMeta.elementThicknessesM?.[ei]??t)-t)>1e-7)continue;
  for(const a of q){
   const k=key(a.x,a.arc),v=field.get(k)??{count:0,top:[0,0],bottom:[0,0]};
   for(const face of ["top","bottom"] as const){v[face][0]+=project(raw[face],ei,p.axis);v[face][1]+=project(raw[face],ei,tangent(a.arc));}
   v.count++;field.set(k,v);xSet.add(a.x);sSet.add(a.arc);
  }
  const xx=(Math.min(...q.map(a=>a.x))+Math.max(...q.map(a=>a.x)))/2,arcs=q.map(a=>a.arc);
  if(Math.max(...arcs)-Math.min(...arcs)>seam)for(let k=0;k<arcs.length;k++)if(arcs[k]<0)arcs[k]+=2*seam;
  const lo=Math.min(...arcs),hi=Math.max(...arcs),ds=(hi-lo)/2,th=(hi+lo)/(2*R),stress=(project(raw.top,ei,p.axis)+project(raw.bottom,ei,p.axis))/2;
  const force=stress*t*ds*1e6,old=rings.get(quant(xx))??{n:0,up:0,side:0};
  old.n+=force;old.up+=force*R*Math.cos(th);old.side+=force*R*Math.sin(th);rings.set(quant(xx),old);
 }
 const xs=[...xSet].sort((a,b)=>a-b),ss=[...sSet].sort((a,b)=>a-b);if(xs.length<2||ss.length<2)return [];
 const sc=[...ss,seam],fieldAt=(x:number,arc:number,face:Face,component:"axial"|"hoop")=>{
  const a=bracket(xs,x),b=bracket(sc,arc);if(!a||!b)return null;
  const n=component==="axial"?0:1;let value=0,weight=0;
  for(let i=0;i<2;i++)for(let j=0;j<2;j++){
   const k=key(xs[a[i]],b[j]===ss.length?ss[0]:ss[b[j]]),v=field.get(k),w=(i?a[2]:1-a[2])*(j?b[2]:1-b[2]);
   if(w>1e-10){if(!v||v.count<=0)return null;value+=w*v[face][n]/v.count;weight+=w;}
  }return weight>0?value/weight:null;
 };
 const plates=shoePlates(p.dimensions),b=shoePlateBounds(plates),centroid=shoeLineCentroid(plates)[0]+p.lengthM/2,left=b.xMin+p.lengthM/2,right=b.xMax+p.lengthM/2;
 const ringKeys=[...rings.keys()].sort((a,b)=>a-b),nearest=(x:number)=>ringKeys.reduce((a,v)=>Math.abs(v-x)<Math.abs(a-x)?v:a,ringKeys[0]);
 const spans=[[nearest(left/3),nearest(2*left/3)],[nearest(right+(p.lengthM-right)/3),nearest(right+2*(p.lengthM-right)/3)]];
 const beamAt=(x:number,s:number,face:Face):number|null=>{
  const [a,b]=spans[x<centroid?0:1],r=rings.get(a),q=rings.get(b);if(!r||!q||Math.abs(a-b)<1e-9)return null;
  const k=(x-a)/(b-a),v=(name:keyof Moment)=>r[name]+k*(q[name]-r[name]),rad=R+(face==="top"?t/2:-t/2),th=s/R;
  return (v("n")/(2*Math.PI*R*t)+rad*(Math.cos(th)*v("up")+Math.sin(th)*v("side"))/(Math.PI*R**3*t))/1e6;
 };
 const stations=unpaddedShoeStations(p,xs,ss,s.stationPlan),out:Row[]=[];
 for(const st of stations)for(const face of ["top","bottom"] as const){
  const location=(f:number):Pair=>[st.toeXM+(st.component==="axial"?st.sign*f*t:0),st.toeArcM+(st.component==="hoop"?st.sign*f*t:0)];
  const samples=[.4,1].map(f=>{
   const [x,arc]=location(f),stress=fieldAt(x,arc,face,st.component),beam=st.component==="axial"?beamAt(x,arc,face):0;
   if(stress===null||!Number.isFinite(stress))return null;
   const th=arc/R,point=p.origin.map((o,k)=>o+x*p.axis[k]+R*(Math.cos(th)*p.up[k]+Math.sin(th)*p.transverse[k])) as Vec3;
   const bb=bracket(sc,arc);if(!bb)return null;const [j,l,w]=bb,cy=R*((1-w)*Math.cos(sc[j]/R)+w*Math.cos(sc[l]/R)),cz=R*((1-w)*Math.sin(sc[j]/R)+w*Math.sin(sc[l]/R)),gap=Math.hypot(cy-R*Math.cos(th),cz-R*Math.sin(th));
   return {distanceM:f*t,pointM:point,surfaceGapM:gap,stressMpa:stress,beamStressMpa:beam??undefined,localStressMpa:beam===null?undefined:stress-beam};
  });
  const ext=(a:number|undefined,b:number|undefined)=>a===undefined||b===undefined?null:1.67*a-.67*b;
  const [x0,s0]=location(1e-6),toe=fieldAt(x0,s0,face,st.component),beam=st.component==="axial"?beamAt(x0,s0,face):0;
  out.push({id:st.id,face,station:st,samples,hotSpotMpa:ext(samples[0]?.stressMpa,samples[1]?.stressMpa),localHotSpotMpa:ext(samples[0]?.localStressMpa,samples[1]?.localStressMpa),sectionLocalMpa:toe===null||beam===null?null:toe-beam});
 }
 return out;
}
