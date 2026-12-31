import {dotVec3,shoePlates,subVec3,type FeaResultPayload,type ShoeMeshProfile,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {tet10LinearElasticStress,type StationMaterial} from "./elementLocalStationStress";
type Reach=readonly [number,number,number];
/** Half sizes of the region a reading is fitted over: away from the weld, along it and through the wall. */
const REACH:Reach=[.8,2.5,1.1];
/** Tighter region for a trunnion, whose toe stress climbs faster. It widens a little
 * until enough points are inside; a coarse mesh gets no reading from it. */
export const TOE_REACH:Reach=[.32,1,.24];
const A=.5854101966249685,B=.1381966011250105,GAUSS=[0,1,2,3].map(i=>[0,1,2,3].map(j=>i===j?A:B)),EDGES=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
const LEAST=24,TERMS=7;
/** Least squares by the normal equations; the last entry of each row is the right-hand side. */
function firstCoefficient(m:Float64Array,n:number):number|null{
 const w=n+1,total=Math.max(1e-30,m[0]);
 for(let i=0;i<n;i++){
  let p=i;for(let r=i+1;r<n;r++)if(Math.abs(m[r*w+i])>Math.abs(m[p*w+i]))p=r;
  if(!(Math.abs(m[p*w+i])>1e-9*total))return null;
  if(p!==i)for(let k=0;k<w;k++){const q=m[i*w+k];m[i*w+k]=m[p*w+k];m[p*w+k]=q;}
  for(let r=0;r<n;r++)if(r!==i){const f=m[r*w+i]/m[i*w+i];if(f)for(let k=i;k<w;k++)m[r*w+k]-=f*m[i*w+k];}
 }
 return m[n]/m[0];
}
export interface ShoeStressAt{x:number;angle:number;radius:number;component:"axial"|"hoop";wall:number;skin:number}
/** A pipe with something welded to it. `covered` tells which points along (x), across (z), at a radius and an angle
 * belong to the joint; `fromM` and `toM` bound the search along the pipe. */
export interface StressFitPipe{origin:Vec3;axis:Vec3;up:Vec3;transverse:Vec3;outerRadiusM:number;wallM:number;fromM:number;toM:number;reach?:Reach;covered:(x:number,z:number,radius:number,angle:number)=>boolean}
export function shoeStressFit(p:ShoeMeshProfile,mesh:VolumeMeshPayload,result:FeaResultPayload,material:StationMaterial){
 const plates=shoePlates(p.dimensions),xc=p.lengthM/2,wallM=p.hostThicknessM,fromM=Math.min(...plates.map(a=>xc+a.xM-a.lengthM/2),xc-(p.dimensions.padLengthM??0)/2)-8*wallM;
 return pipeStressFit({origin:p.origin as Vec3,axis:p.axis as Vec3,up:p.up as Vec3,transverse:p.transverse as Vec3,outerRadiusM:p.innerRadiusM+wallM,wallM,fromM,toM:2*xc-fromM,
  covered:(x,z)=>plates.some(a=>{const web=a.kind==="web";return Math.abs(x-xc-a.xM)<(web?a.lengthM:a.thicknessM)/2&&Math.abs(z-a.zM)<(web?a.thicknessM:a.lengthM)/2;})},mesh,result,material);
}
/** Weld-toe stress of a Tet10 pipe attachment from a smooth fit instead of averaged corner values. Corner values
 * swing by several percent from one element to the next. This takes the stress at the four most accurate
 * points inside every element, and fits one smooth surface through those in the wall around the reading
 * point. Points in or under the attachment are left out, because the stress there belongs to the joint. */
export function pipeStressFit(p:StressFitPipe,mesh:VolumeMeshPayload,result:FeaResultPayload,material:StationMaterial):((q:ShoeStressAt)=>number|null)|null{
 const conn=mesh.elementConn,xyz=mesh.nodeCoordsF64,u=result.nodalDisplacementF32,ro=p.outerRadiusM,outer=ro+.03,lo=p.fromM,hi=p.toM;
 if(mesh.elementType!=="tet10"||u.length!==xyz.length||!conn.length)return null;
 const cell=p.wallM,bins=new Map<number,number[]>(),X:number[]=[],TH:number[]=[],R:number[]=[],AX:number[]=[],HO:number[]=[],place=(x:number,s:number)=>Math.floor(x/cell)*100003+Math.floor(s/cell);
 for(let e=0;e<conn.length;e+=10){
  const at=(i:number,a:ArrayLike<number>)=>[a[3*conn[e+i]],a[3*conn[e+i]+1],a[3*conn[e+i]+2]] as Vec3,q0=subVec3(at(0,xyz),p.origin),x0=dotVec3(q0,p.axis);
  if(x0<lo||x0>hi||Math.hypot(dotVec3(q0,p.up),dotVec3(q0,p.transverse))>outer)continue;
  const c=Array.from({length:10},(_,i)=>at(i,xyz)),d=Array.from({length:10},(_,i)=>at(i,u));
  for(const l of GAUSS){
   const N=[...l.map(v=>v*(2*v-1)),...EDGES.map(([i,j])=>4*l[i]*l[j])],q=subVec3([0,1,2].map(k=>N.reduce((s,n,i)=>s+n*c[i][k],0)) as Vec3,p.origin),y=dotVec3(q,p.up),z=dotVec3(q,p.transverse),x=dotVec3(q,p.axis),th=Math.atan2(z,y),r=Math.hypot(y,z);
   if(r>outer||p.covered(x,z,r,th))continue;
   const s=tet10LinearElasticStress(c,d,l,material);if(!s)continue;
   const pull=(v:Vec3)=>(s[0]*v[0]**2+s[1]*v[1]**2+s[2]*v[2]**2+2*(s[3]*v[0]*v[1]+s[4]*v[1]*v[2]+s[5]*v[0]*v[2]))/1e6,t=p.up.map((v,k)=>-Math.sin(th)*v+Math.cos(th)*p.transverse[k]) as Vec3;
   const id=X.length;X.push(x);TH.push(th);R.push(r);AX.push(pull(p.axis));HO.push(pull(t));const b=place(x,th*ro),old=bins.get(b);if(old)old.push(id);else bins.set(b,[id]);
  }
 }
 const m=new Float64Array(TERMS*(TERMS+1)),f=new Float64Array(TERMS+1);
 const reach=p.reach??REACH,widest=p.reach?1.8:2.2;
 return q=>{
  const axial=q.component==="axial",base=Math.min(q.wall,1.35*p.wallM),value=axial?AX:HO;
  for(let grow=1;grow<widest;grow*=1.15){
   const kn=reach[0]*base*grow,kt=reach[1]*base*grow,kz=reach[2]*base*grow,kx=axial?kn:kt,ks=(axial?kt:kn)*ro/q.radius;let count=0;m.fill(0);
   for(let i=Math.floor((q.x-kx)/cell);i<=Math.floor((q.x+kx)/cell);i++)for(let j=Math.floor((q.angle*ro-ks)/cell);j<=Math.floor((q.angle*ro+ks)/cell);j++)for(const g of bins.get(i*100003+j)??[]){
    if(R[g]>q.skin+1e-5)continue;
    const dx=X[g]-q.x,ds=(TH[g]-q.angle)*q.radius,n=axial?dx:ds,t=axial?ds:dx,z=R[g]-q.radius,D=(n/kn)**2+(t/kt)**2+(z/kz)**2;if(D>=1)continue;
    const w=Math.max(1-D,.02)**2,a=n/kn,b=t/kn,c=z/kn;f[0]=1;f[1]=a;f[2]=b;f[3]=c;f[4]=a*a;f[5]=a*c;f[6]=b*b;f[7]=value[g];count++;
    for(let r=0;r<TERMS;r++)for(let k=0;k<=TERMS;k++)m[r*(TERMS+1)+k]+=w*f[r]*f[k];
   }
   if(count>=LEAST){const v=firstCoefficient(m,TERMS);if(v!==null&&Number.isFinite(v))return v;}
  }
  return null;
 };
}
