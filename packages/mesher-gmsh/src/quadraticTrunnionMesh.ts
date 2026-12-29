import type {QuadraticTrunnionRequest,QuadraticTrunnionMesh,Vec3} from "@g3d/core-contracts";
import {quadraticBoundary} from "./quadraticSpoolTopology";
import {MappedQuadraticBlocks,gradedBlockGrid,lerp} from "./quadraticMappedBlocks";
type V2=[number,number];type Map2=(u:number,v:number)=>V2;
const mix=(a:V2,b:V2,t:number):V2=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
function geometry(r:QuadraticTrunnionRequest){
 const {innerM:ri,outerM:ro,lengthM:L,attachmentOuterM:a,attachmentWallM:tw,projectionM:H,padWidthM:width,padThicknessM:tp,sideDivisions:n,fineRatio:f,coarseRatio:c,wallLayers:w,padLayers:p,tubeLayers:t}=r;
 const T=ro-ri,Rs=ro+tp,b=a-tw,top=ro+H,composite=T+tp;
 if(!Object.values(r).every(Number.isFinite)||!(ri>0&&ro>ri&&L>0&&a>0&&a<ro*.92&&b>0&&tp>0&&width>composite&&top>Rs&&f>0&&c>0&&n>=3&&n<=10&&Number.isInteger(n))||![w,p,t].every(k=>Number.isInteger(k)&&k>=1&&k<=5))throw Error("Invalid centred hollow outside-pad trunnion block dimensions.");
 const footprint=(rr:number,phi:number):V2=>[Rs*Math.asin(rr*Math.cos(phi)/Rs),rr*Math.sin(phi)];
 const beyond=(phi:number,d:number):V2=>{const q=footprint(a,phi),fac=1+d/Math.hypot(...q);return [q[0]*fac,q[1]*fac];};
 const square=footprint(a,0)[0]+width+Math.max(.04,1.2*T);
 if(square>.8*Math.PI*Rs||square>=L/2)throw Error("Wrapped pad mesh cannot fit host end/side margins.");
 return {ri,ro,L,a,b,top,Rs,T,tp,width,composite,n,f,c,w,p,t,footprint,beyond,square};
}
/** Independent physical volume from developed pad area and projected tube annulus
 * integral; actual section-approximated CAD must be checked separately. */
export function trunnionPhysicalVolume(r:QuadraticTrunnionRequest){
 const {ri,ro,L,a,b,top,Rs,width,beyond}=geometry(r);let area=0,tube=0;
 const N=2048;for(let i=0;i<N;i++){const q=beyond(i*Math.PI/(2*N),width),p=beyond((i+1)*Math.PI/(2*N),width);area+=(q[0]*p[1]-q[1]*p[0])/2;}
 const M=128;for(let i=0;i<M;i++)for(let j=0;j<M;j++){const rr=lerp(b,a,(i+.5)/M),ang=(j+.5)*Math.PI/(2*M),z=rr*Math.cos(ang);tube+=rr*(a-b)/M*Math.PI/(2*M)*(top-Math.sqrt(Rs*Rs-z*z));}
 return Math.PI*(ro*ro-ri*ri)*L+4*area*(Rs*Rs-ro*ro)/(2*Rs)+4*tube;
}
export function buildQuadraticTrunnion(r:QuadraticTrunnionRequest,cad:QuadraticTrunnionMesh["cad"]):QuadraticTrunnionMesh{
 const {ri,ro,L,a,b,top,Rs,T,width,composite,n,f,c,w,p,t,footprint,beyond,square}=geometry(r),m=2*n;
 const mesh=new MappedQuadraticBlocks(),phi=(q:number)=>(Math.PI/2)*q/m;
 const onWall=(flat:Map2,padded:boolean)=>{
  const radial=(inner:number,outer:number,count:number)=>{for(let k=0;k<count;k++)mesh.brick((u,v,z)=>{const [s,x]=flat(u,v),R=lerp(inner,outer,(k+z)/count);return [L/2+x,R*Math.cos(s/Rs),R*Math.sin(s/Rs)];});};
  radial(ri,ro,w);if(padded)radial(ro,Rs,p);
 };
 const up=gradedBlockGrid(0,1,f*Math.min(composite,3*(a-b))/(top-Rs),Math.min(.3,.12*c),"start");
 const standing=(plan:Map2)=>{for(let k=0;k<up.length-1;k++)mesh.brick((u,v,z)=>{const [y,x]=plan(u,v);return [L/2+x,lerp(Math.sqrt(Rs*Rs-y*y),top,lerp(up[k],up[k+1],z)),y];});};
 const core=.55*b,coreEdge=(q:number):V2=>q<=n?[core,core*q/n]:[core*(m-q)/n,core];
 const patch=(plan:Map2)=>onWall((u,v)=>{const [z,x]=plan(u,v);return [Rs*Math.asin(z/Rs),x];},true);
 for(let i=0;i<n;i++)for(let j=0;j<n;j++)patch((u,v)=>[core*(i+u)/n,core*(j+v)/n]);
 const coreBlend=gradedBlockGrid(0,1,Math.min(.3,2*f*composite/(b-core)),.34,"end");
 for(let k=0;k<coreBlend.length-1;k++)for(let q=0;q<m;q++)patch((u,v)=>{const ang=phi(q+v);return mix(coreEdge(q+v),[b*Math.cos(ang),b*Math.sin(ang)],lerp(coreBlend[k],coreBlend[k+1],u));});
 for(let k=0;k<t;k++)for(let q=0;q<m;q++){
  onWall((u,v)=>footprint(lerp(b,a,(k+u)/t),phi(q+v)),true);
  standing((u,v)=>{const rr=lerp(b,a,(k+u)/t),ang=phi(q+v);return [rr*Math.cos(ang),rr*Math.sin(ang)];});
 }
 const h=f*composite,rings=[0];for(const [A,B,far]of [[0,.4*composite,h],[.4*composite,composite,2*h],[composite,width,.4*composite*c+h]])rings.push(...gradedBlockGrid(A,B,h,far,"start").slice(1));
 for(let k=0;k<rings.length-1;k++)for(let q=0;q<m;q++)onWall((u,v)=>beyond(phi(q+v),lerp(rings[k],rings[k+1],u)),true);
 const edge=(q:number):V2=>q<=n?[square,square*q/n]:[square*(m-q)/n,square];
 const blend=gradedBlockGrid(0,1,.2,.34,"start");
 for(let k=0;k<blend.length-1;k++)for(let q=0;q<m;q++)onWall((u,v)=>mix(beyond(phi(q+v),width),edge(q+v),lerp(blend[k],blend[k+1],u)),false);
 const line=(end:number)=>[...Array.from({length:n},(_,i)=>square*i/n),...gradedBlockGrid(square,end,1.3*square/n,Math.max(square/n,.55*(ro-T/2)*c),"start")];
 const ss=line(Math.PI*Rs),xx=line(L/2);
 for(let i=0;i<ss.length-1;i++)for(let j=0;j<xx.length-1;j++)if(i>=n||j>=n)onWall((u,v)=>[lerp(ss[i],ss[i+1],u),lerp(xx[j],xx[j+1],v)],false);
 const {coordinates,cells}=mesh,{boundary,topology}=quadraticBoundary(cells,coordinates.length),faces:QuadraticTrunnionMesh["faces"]={symX:[],symZ:[],end:[],base:[],physicalExterior:[]};
 for(const face of boundary){const on=(k:number,v:number)=>face.nodes.every(n=>Math.abs(coordinates[n][k]-v)<1e-9);const k=on(0,L/2)?"symX":on(2,0)?"symZ":on(0,L)?"end":on(1,top)?"base":"physicalExterior";faces[k].push(face);}
 if(Object.values(faces).some(f=>!f.length))throw Error("Missing physical trunnion boundary.");
 const gauges:QuadraticTrunnionMesh["gauges"]=[];
 for(const [surface,R]of [["outer",Rs],["inner",ri]] as const)for(const frac of [.4,1]){
  const distanceM=frac*composite,angleRad=beyond(0,distanceM)[0]/Rs,q:Vec3=[L/2,R*Math.cos(angleRad),R*Math.sin(angleRad)],node=mesh.find(q);
  if(node===undefined||!faces.physicalExterior.some(f=>f.nodes.includes(node)))throw Error("Trunnion gauge not on physical radial surface.");
  gauges.push({node,pointM:q,angleRad,distanceM,surface,touchingCells:cells.flatMap((c,i)=>c.nodes.includes(node)?[i]:[])});
 }
 // Fixed CAD witness angles independent of mesh density.
 const padEdgeWitnessPoints=Array.from({length:65},(_,i)=>{const [s,x]=beyond((Math.PI/2)*i/64,width);return [L/2+x,Rs*Math.cos(s/Rs),Rs*Math.sin(s/Rs)] as Vec3;});
 return {schema:"g3d-quadratic-trunnion-quarter/1",request:r,coordinates,cells,faces,gauges,padEdgeWitnessPoints,cad,topology};
}
