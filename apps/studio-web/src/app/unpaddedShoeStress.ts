import {isPadStation,shoeStationFrame,shoeStations,stationPoint} from "./shoeStations";
import {dotVec3,subVec3,shoePlates,shoePlateBounds,shoeLineCentroid,type FeaResultPayload,type ShoeMeshProfile,type ShoeStudyResult,type ShoeStudySettings,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";

type Row=NonNullable<ShoeStudyResult["hotSpots"]>[number];
type Face="top"|"bottom";
type Pair=[number,number];
type Values=[number,number,number,number];
type Node={count:number;sum:Values;fit:number[];x:Values;s:Values};
/** Value of one stress component at a node. A plain mean over the touching elements
 * is off-centre where the mesh diagonals mirror (the shoe's centre lines) or cell
 * sizes change, and refining does not remove that. `linear` instead fits a plane
 * through the element values around the node, which is exact for a linear field. */
function atNode(v:Node,k:number,linear:boolean):number{
 const mean=v.sum[k]/v.count;if(!linear)return mean;
 const [x,s,xx,xs,ss]=v.fit.map(q=>q/v.count),sx=xx-x*x,cc=xs-x*s,sy=ss-s*s,det=sx*sy-cc*cc;
 if(!(det>1e-4*(xx+ss)**2))return mean;
 const fx=v.x[k]/v.count-x*mean,fs=v.s[k]/v.count-s*mean;
 return mean-((fx*sy-fs*cc)/det)*x-((fs*sx-fx*cc)/det)*s;
}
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
/** Carrier-only signed recovery. Raw shell element tensors are averaged at their
 * actual carrier nodes, with local axial/hoop projections and bilinear interpolation.
 * Plate stresses never contaminate the carrier field. Far section resultants
 * provide a separately reported beam subtraction (axial only); around the pipe the
 * even hoop stress of the pressure is taken off instead. Under a pad the wall
 * is pipe plus pad; its elements are averaged apart from the bare pipe wall, so the
 * thickness step never blends the two, and no beam or section split is claimed there. */
export function sampleUnpaddedShoeStress(p:ShoeMeshProfile,s:ShoeStudySettings,mesh:VolumeMeshPayload,result:FeaResultPayload):Row[]{
 const raw=result.shellElementSurfaceTensors;if(!mesh.shellMeta?.isShellMesh||!raw||!p.dimensions.arrangement)return [];
 const t=p.hostThicknessM,R=p.innerRadiusM+t/2,seam=Math.PI*R,tri=mesh.boundaryTriIndices,xyz=mesh.nodeCoordsF64;
 if(raw.top.length!==tri.length*2||raw.bottom.length!==tri.length*2)return [];
 const nodes=Array.from({length:xyz.length/3},(_,i)=>{
  const d=subVec3([xyz[3*i],xyz[3*i+1],xyz[3*i+2]],p.origin),x=quant(dotVec3(d,p.axis)),y=dotVec3(d,p.up),z=dotVec3(d,p.transverse),r=Math.hypot(y,z);
  const angle=Math.atan2(z,y),arc=quant(Math.abs(Math.abs(angle*R)-seam)<1e-8?-seam:angle*R);
  return {x,arc,r};
 });
 const frame=shoeStationFrame(p,false),padded=Boolean(frame.pad),near=(a:number,b:number)=>Math.abs(a-b)<=1e-7;
 type Nodal=Map<string,Node>;const linear=p.dimensions.arrangement==="PARTS";
 const pipeField:Nodal=new Map(),padField:Nodal=new Map(),rings=new Map<number,Moment>(),xSet=new Set<number>(),sSet=new Set<number>();
 const tangent=(arc:number)=>p.up.map((u,k)=>-Math.sin(arc/R)*u+Math.cos(arc/R)*p.transverse[k]) as Vec3;
 for(let i=0;i<tri.length;i+=3){
  const q=Array.from(tri.slice(i,i+3),n=>nodes[n]),ei=i/3;
  const h=mesh.shellMeta.elementThicknessesM?.[ei]??t,under=padded&&near(h,frame.plateWall);
  if(q.some(n=>Math.abs(n.r-R)>Math.max(1e-6,t*.001))||!under&&!near(h,t))continue;
  const field=under?padField:pipeField;
  for(const a of q){
   const k=key(a.x,a.arc),v=field.get(k)??{count:0,sum:[0,0,0,0],fit:[0,0,0,0,0],x:[0,0,0,0],s:[0,0,0,0]} satisfies Node;
   const values=(["top","bottom"] as const).flatMap(face=>[project(raw[face],ei,p.axis),project(raw[face],ei,tangent(a.arc))]);
   const wrap=(z:number)=>z>seam?z-2*seam:z<-seam?z+2*seam:z,dx=q.reduce((m,n)=>m+n.x-a.x,0)/3,ds=q.reduce((m,n)=>m+wrap(n.arc-a.arc),0)/3;
   [dx,ds,dx*dx,dx*ds,ds*ds].forEach((z,i)=>{v.fit[i]+=z;});values.forEach((z,i)=>{v.sum[i]+=z;v.x[i]+=z*dx;v.s[i]+=z*ds;});
   v.count++;field.set(k,v);xSet.add(a.x);sSet.add(a.arc);
  }
  if(under)continue;
  const xx=(Math.min(...q.map(a=>a.x))+Math.max(...q.map(a=>a.x)))/2,arcs=q.map(a=>a.arc);
  if(Math.max(...arcs)-Math.min(...arcs)>seam)for(let k=0;k<arcs.length;k++)if(arcs[k]<0)arcs[k]+=2*seam;
  const lo=Math.min(...arcs),hi=Math.max(...arcs),ds=(hi-lo)/2,th=(hi+lo)/(2*R),stress=(project(raw.top,ei,p.axis)+project(raw.bottom,ei,p.axis))/2;
  const force=stress*t*ds*1e6,old=rings.get(quant(xx))??{n:0,up:0,side:0};
  old.n+=force;old.up+=force*R*Math.cos(th);old.side+=force*R*Math.sin(th);rings.set(quant(xx),old);
 }
 const xs=[...xSet].sort((a,b)=>a-b),ss=[...sSet].sort((a,b)=>a-b);if(xs.length<2||ss.length<2)return [];
 const sc=[...ss,seam],fieldAt=(field:Nodal,x:number,arc:number,face:Face,component:"axial"|"hoop")=>{
  const a=bracket(xs,x),b=bracket(sc,arc);if(!a||!b)return null;
  const n=(face==="top"?0:2)+(component==="axial"?0:1);let value=0,weight=0;
  for(let i=0;i<2;i++)for(let j=0;j<2;j++){
   const k=key(xs[a[i]],b[j]===ss.length?ss[0]:ss[b[j]]),v=field.get(k),w=(i?a[2]:1-a[2])*(j?b[2]:1-b[2]);
   if(w>1e-10){if(!v||v.count<=0)return null;value+=w*atNode(v,n,linear);weight+=w;}
  }return weight>0?value/weight:null;
 };
 const plates=shoePlates(p.dimensions),b=shoePlateBounds(plates),centroid=shoeLineCentroid(plates)[0]+p.lengthM/2,left=Math.min(b.xMin+p.lengthM/2,frame.pad?.x0??Infinity),right=Math.max(b.xMax+p.lengthM/2,frame.pad?.x1??-Infinity);
 const ringKeys=[...rings.keys()].sort((a,b)=>a-b),nearest=(x:number)=>ringKeys.reduce((a,v)=>Math.abs(v-x)<Math.abs(a-x)?v:a,ringKeys[0]);
 const spans=[[nearest(left/3),nearest(2*left/3)],[nearest(right+(p.lengthM-right)/3),nearest(right+2*(p.lengthM-right)/3)]];
 const beamAt=(x:number,s:number,face:Face):number|null=>{
  const [a,b]=spans[x<centroid?0:1],r=rings.get(a),q=rings.get(b);if(!r||!q||Math.abs(a-b)<1e-9)return null;
  const k=(x-a)/(b-a),v=(name:keyof Moment)=>r[name]+k*(q[name]-r[name]),rad=R+(face==="top"?t/2:-t/2),th=s/R;
  return (v("n")/(2*Math.PI*R*t)+rad*(Math.cos(th)*v("up")+Math.sin(th)*v("side"))/(Math.PI*R**3*t))/1e6;
 };
 const stations=shoeStations(p,xs,ss,s.stationPlan),out:Row[]=[],hoop=(s.pressure?.pressurePa??0)*p.innerRadiusM/t/1e6;
 for(const st of stations)for(const face of ["top","bottom"] as const){
  const bare=!padded||isPadStation(p,st),field=bare?pipeField:padField,wall=bare?t:frame.plateWall;
  const location=(f:number):Pair=>{const [x,angle]=stationPoint(p,frame,st,f);return [x,angle*R];};
  const samples=[.4,1].map(f=>{
   const [x,arc]=location(f),stress=fieldAt(field,x,arc,face,st.component),beam=!bare?null:st.component==="axial"?beamAt(x,arc,face):hoop;
   if(stress===null||!Number.isFinite(stress))return null;
   const th=arc/R,point=p.origin.map((o,k)=>o+x*p.axis[k]+R*(Math.cos(th)*p.up[k]+Math.sin(th)*p.transverse[k])) as Vec3;
   const bb=bracket(sc,arc);if(!bb)return null;const [j,l,w]=bb,cy=R*((1-w)*Math.cos(sc[j]/R)+w*Math.cos(sc[l]/R)),cz=R*((1-w)*Math.sin(sc[j]/R)+w*Math.sin(sc[l]/R)),gap=Math.hypot(cy-R*Math.cos(th),cz-R*Math.sin(th));
   return {distanceM:f*wall,pointM:point,surfaceGapM:gap,stressMpa:stress,beamStressMpa:beam??undefined,localStressMpa:beam===null?undefined:stress-beam};
  });
  const ext=(a:number|undefined,b:number|undefined)=>a===undefined||b===undefined?null:1.67*a-.67*b;
  const [x0,s0]=location(1e-6),toe=fieldAt(field,x0,s0,face,st.component),beam=!bare?null:st.component==="axial"?beamAt(x0,s0,face):hoop;
  out.push({id:st.id,face,station:st,samples,hotSpotMpa:ext(samples[0]?.stressMpa,samples[1]?.stressMpa),localHotSpotMpa:ext(samples[0]?.localStressMpa,samples[1]?.localStressMpa),sectionLocalMpa:toe===null||beam===null?null:toe-beam});
 }
 return out;
}
