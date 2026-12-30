import {PAD_WELD,shoeJoints,shoePad,type ShoeMeshProfile,type VolumeMeshPayload} from "@g3d/core-contracts";
/** Mean element edge, weighted by area so that the small elements at plate ends do not hide coarse ones,
 * on the skin within one wall of the welds that join the shoe to
 * the pipe or pad, measured on the mesh that was solved and not taken from settings. */
export function weldElementSizeM(p:ShoeMeshProfile,mesh:Pick<VolumeMeshPayload,"nodeCoordsF64"|"boundaryTriIndices">):number|undefined{
 const d=p.dimensions,wall=p.hostThicknessM+(shoePad(d)?.thicknessM??0),reach=wall+d.weldLegM,x=mesh.nodeCoordsF64,tris=mesh.boundaryTriIndices,points:number[][]=[];
 for(const j of shoeJoints(d,{outerRadiusM:p.innerRadiusM+p.hostThicknessM,wallM:p.hostThicknessM,lengthM:p.lengthM}))if(j.id===PAD_WELD||j.id.endsWith("-base"))for(const line of j.lines)for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])/reach));
  for(let k=0;k<=n;k++){const q=a.map((v,c)=>v+(b[c]-v)*k/n);points.push(p.origin.map((o,c)=>o+q[0]*p.axis[c]+q[1]*p.up[c]+q[2]*p.transverse[c]));}
 }
 // Welds are sorted along x so that each corner is compared only with points close to it.
 points.sort((a,b)=>a[0]-b[0]);
 const near=(a:number,b:number,c:number)=>{
  let lo=0,hi=points.length;while(lo<hi){const m=(lo+hi)>>1;if(points[m][0]<a-reach)lo=m+1;else hi=m;}
  for(;lo<points.length&&points[lo][0]<=a+reach;lo++){const q=points[lo];if((q[0]-a)**2+(q[1]-b)**2+(q[2]-c)**2<=reach*reach)return true;}
  return false;
 };
 let sum=0,count=0;
 for(let i=0;i+2<tris.length;i+=3){
  const c=[3*tris[i],3*tris[i+1],3*tris[i+2]],mid=(k:number)=>(x[c[0]+k]+x[c[1]+k]+x[c[2]+k])/3;
  // A coarse triangle can pass over the weld with its middle far away, so its corners count too.
  if(!c.some(a=>near(x[a],x[a+1],x[a+2]))&&!near(mid(0),mid(1),mid(2)))continue;
  const [a,b,g]=[0,1,2].map(k=>Math.hypot(...[0,1,2].map(q=>x[c[k]+q]-x[c[(k+1)%3]+q]))),h=(a+b+g)/2,area=Math.sqrt(Math.max(0,h*(h-a)*(h-b)*(h-g)));sum+=area*(a+b+g)/3;count+=area;
 }
 return count?sum/count:undefined;
}
