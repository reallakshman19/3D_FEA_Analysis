import {quadraticEdges,type QuadraticCell,type Vec3,type QuadraticShoeRequest,type QuadraticShoeMesh} from "@g3d/core-contracts";
import {quadraticBoundary} from "./quadraticSpoolTopology";
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
function axisGrid(keys:number[],fine:number,coarse:number,local?:(a:number,b:number)=>number){
 const out:number[]=[];
 for(let k=0;k<keys.length-1;k++){
  const a=keys[k],b=keys[k+1],L=b-a;
  if(!(L>1e-10))throw Error("Collapsed physical partition.");
  // Integrate a symmetric size field and invert its cumulative density:
  // physical endpoints are exact, adjoining intervals share their station.
  const sizeFine=local?.(a,b)??fine;const step=1000;const cumulative=[0];for(let j=0;j<step;j++){
   const s=(j+.5)*L/step,size=Math.min(coarse,sizeFine+.5*Math.min(s,L-s));
   cumulative.push(cumulative[j]+L/step/size);
  }
  const n=Math.max(1,Math.ceil(cumulative[step]-1e-9));let j=1;out.push(a);
  for(let i=1;i<n;i++){const t=i*cumulative[step]/n;while(cumulative[j]<t)j++;out.push(a+(j-1+(t-cumulative[j-1])/(cumulative[j]-cumulative[j-1]))*L/step);}
 }
 out.push(keys[keys.length-1]);return out;
}
function validated(r:QuadraticShoeRequest){
 const {innerM:ri,outerM:ro,lengthM:L,dimensions:d,fineM:f,coarseM:c,wallLayers:w,padLayers:p}=r;
 const rs=ro+d.padThicknessM,gx=d.webLengthM/2,gy=d.gussetSpanM/2,h=d.webThicknessM/2,top=ro+d.heightM,pa=d.padArcWidthM/(2*ro),px=d.padLengthM/2;
 if(d.arrangement!==undefined||![ri,ro,L,f,c,...Object.values(d)].every(Number.isFinite)||!(ri>0&&ro>ri&&d.padThicknessM>0&&gx>h&&gy>h&&top>rs&&px>gx+h&&L/2>px&&pa<Math.PI/2&&pa>Math.asin(gy/rs)&&gy<rs&&f>0&&c>=f)||Math.abs(d.gussetSpacingM-d.webLengthM)>1e-10||Math.abs(d.gussetThicknessM-d.webThicknessM)>1e-10||![w,p].every(n=>Number.isInteger(n)&&n>=1&&n<=4))throw Error("Bounded W-quarter route requires outside padded symmetric E, equal plate thicknesses, gusset centers at web ends, valid dimensions, and 1–4 layers.");
 const T=ro-ri+d.padThicknessM,a0=Math.asin(gy/rs)+d.weldLegM/rs,gaugeAngles=[.4,1].map(v=>a0+v*T/rs);
 if(gaugeAngles[1]>=pa)throw Error("Physical source hot-spot gauges must lie on outer pad.");
 return {ri,ro,L,d,f,c,w,p,rs,gx,gy,h,top,pa,px,T,gaugeAngles};
}
/** Analytic full physical volume independent of FE approximation. */
export function shoePhysicalVolume(r:QuadraticShoeRequest){
 const {ri,ro,L,rs,gx,gy,h,top,pa,px}=validated(r);
 const integral=(z:number)=>top*z-(z*Math.sqrt(rs*rs-z*z)+rs*rs*Math.asin(z/rs))/2;
 return Math.PI*(ro*ro-ri*ri)*L+pa*(rs*rs-ro*ro)*2*px+4*((gx-h)*integral(h)+2*h*integral(gy));
}
const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const points=[...corners,...quadraticEdges.hex20.map(([i,j])=>corners[i].map((x,k)=>(x+corners[j][k])/2))];
const reversed=[4,5,6,7,0,1,2,3,12,13,14,15,8,9,10,11,16,17,18,19];
/** Parameterized physical block sweep with angular/radial and plate-height maps.
 * Quarter only: x>=mid-carrier and z>=0; only symmetric action W supported.
 * Source-specific station geometry is explicit, not source-expanded shell DOFs.
 */
export function buildQuadraticShoe(r:QuadraticShoeRequest,cad:QuadraticShoeMesh["cad"]):QuadraticShoeMesh{
 const {ri,ro,L,rs,gx,gy,h,top,pa,px,T,gaugeAngles,f,c,w,p}=validated(r);
 const local=r.gaugeFineM;if(local!==undefined&&(!Number.isFinite(local)||local<=0||local>f))throw Error("Gauge local size must be positive and no larger than global fine size.");
 const xs=axisGrid([0,gx-h,gx,gx+h,px,L/2],f,c,(a,b)=>local!==undefined&&a>=gx-h-1e-12&&b<=gx+h+1e-12?local:f),
 as=axisGrid([0,Math.asin(h/rs),Math.asin(gy/rs),...gaugeAngles,pa,Math.PI],f/rs,c/rs,(a,b)=>local!==undefined&&a>=Math.asin(gy/rs)-1e-12&&b<=gaugeAngles[1]+1e-12?local/rs:f/rs),hs=axisGrid([0,1],f/(top-rs),Math.min(1,c/(top-rs)));
 let anticipated=0;
 const plated=(x:number,a:number)=>(x<gx+h&&a<Math.asin(h/rs))||(Math.abs(x-gx)<h&&a<Math.asin(gy/rs));
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<as.length-1;j++){
  const x=(xs[i]+xs[i+1])/2,a=(as[j]+as[j+1])/2;anticipated+=w+(x<px&&a<pa?p:0)+(plated(x,a)?hs.length-1:0);
 }
 if(anticipated>18000)throw Error("Quadratic shoe exceeds 18,000-cell work budget; use coarser explicit settings.");
 const coordinates:Vec3[]=[],cells:QuadraticCell[]=[],ids=new Map<string,number>();
 const add=(q:Vec3)=>{const k=q.map(x=>Math.round(x/1e-10)).join(":"),old=ids.get(k);if(old!==undefined){if(Math.hypot(...q.map((v,i)=>v-coordinates[old][i]))>1.5e-10)throw Error("Ambiguous shared parametric node.");return old;}const n=coordinates.length;coordinates.push(q);ids.set(k,n);return n;};
 const brick=(map:(u:number,v:number,w:number)=>Vec3)=>{
  let q=points.map(v=>map(v[0],v[1],v[2]));const [a,b,c]=[1,3,4].map(i=>q[i].map((x,k)=>x-q[0][k]));
  const J=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  if(Math.abs(J)<1e-18||!Number.isFinite(J))throw Error("Degenerate physical block");if(J<0)q=reversed.map(i=>q[i]);
  cells.push({kind:"hex20",nodes:q.map(add)});
 };
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<as.length-1;j++){
  const x=(xs[i]+xs[i+1])/2,a=(as[j]+as[j+1])/2,at=(u:number,v:number)=>[L/2+lerp(xs[i],xs[i+1],u),lerp(as[j],as[j+1],v)];
  const radial=(inner:number,outer:number,n:number)=>{for(let k=0;k<n;k++)brick((u,v,t)=>{const [x,b]=at(u,v),r=lerp(inner,outer,(k+t)/n);return [x,r*Math.cos(b),r*Math.sin(b)];});};
  radial(ri,ro,w);
  if(x<px&&a<pa)radial(ro,rs,p);
  if(plated(x,a))for(let k=0;k<hs.length-1;k++)brick((u,v,t)=>{const [x,b]=at(u,v);return [x,lerp(rs*Math.cos(b),top,lerp(hs[k],hs[k+1],t)),rs*Math.sin(b)];});
 }
 if(cells.length!==anticipated)throw Error("Quarter cell budget count differs from generated mesh.");
 if(coordinates.length>30000)throw Error("Quadratic shoe exceeds 30,000-node budget.");
 const {boundary,topology}=quadraticBoundary(cells,coordinates.length),faces:QuadraticShoeMesh["faces"]={symX:[],symZ:[],end:[],base:[],physicalExterior:[]};
 for(const face of boundary){const on=(k:number,v:number)=>face.nodes.every(n=>Math.abs(coordinates[n][k]-v)<1e-9);const k=on(0,L/2)?"symX":on(2,0)?"symZ":on(0,L)?"end":on(1,top)?"base":"physicalExterior";faces[k].push(face);}
 if(Object.values(faces).some(f=>!f.length))throw Error("Missing quarter-domain boundary.");
 const gauges=gaugeAngles.map((angleRad,i)=>{const pointM:Vec3=[L/2+gx,rs*Math.cos(angleRad),rs*Math.sin(angleRad)],node=ids.get(pointM.map(v=>Math.round(v/1e-10)).join(":"));
  if(node===undefined||!faces.physicalExterior.some(f=>f.nodes.includes(node)))throw Error("Source gauge not on physical outer pad surface.");
  return {node,pointM,angleRad,distanceM:[.4,1][i]*T,touchingCells:cells.flatMap((c,i)=>c.nodes.includes(node)?[i]:[])};
 });
 return {schema:"g3d-quadratic-shoe-quarter/1",request:r,coordinates,cells,faces,gauges,cad,topology};
}
