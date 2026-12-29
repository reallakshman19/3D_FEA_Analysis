/** Physical Tri3/Tri6 area matching the native solver's degree-4
 * Dunavant rule; compression springs use positive subtriangle tributary
 * weights, normalized to the same integrated area. No fictitious flat
 * area replaces the curved pressure surface.
 */
type Point = readonly number[];
const q = [
  [.816847572980459,.091576213509771,.054975871827661],
  [.091576213509771,.816847572980459,.054975871827661],
  [.091576213509771,.091576213509771,.054975871827661],
  [.108103018168070,.445948490915965,.1116907948390055],
  [.445948490915965,.108103018168070,.1116907948390055],
  [.445948490915965,.445948490915965,.1116907948390055],
] as const;
const reference = [[0,0],[1,0],[0,1],[.5,0],[.5,.5],[0,.5]] as const;
const subdivisions = [[0,3,5],[3,1,4],[5,4,2],[3,4,5]] as const;

export function bearingSurfaceMeasure(points:readonly Point[]):{area:number;tributary:number[]} {
  const count=points.length;
  if (count!==3 && count!==6) throw Error("Bearing surface requires Tri3 or Tri6.");
  // Relative coordinates avoid cancellation in translated assemblies.
  const p=points.map(x=>x.map((v,k)=>v-points[0][k]));
  const jacobian=(r:number,s:number)=>{
    const l=1-r-s;
    const dr=count===3?[-1,1,0]:[1-4*l,4*r-1,0,4*(l-r),4*s,-4*s];
    const ds=count===3?[-1,0,1]:[1-4*l,0,4*s-1,-4*r,4*r,4*(l-s)];
    const a=[0,0,0],b=[0,0,0];
    for(let i=0;i<count;i++)for(let k=0;k<3;k++){
      a[k]+=dr[i]*p[i][k];b[k]+=ds[i]*p[i][k];
    }
    return Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]);
  };
  const area=q.reduce((sum,[r,s,w])=>sum+w*jacobian(r,s),0);
  if(count===3)return {area,tributary:[area/3,area/3,area/3]};
  const tributary=Array(6).fill(0) as number[];
  // Integrate positive piecewise-linear partitions over the actual
  // quadratic surface. Each reference subtriangle has 1/4 the measure.
  for(const tri of subdivisions){
    for(const [r,s,w] of q){
      const l=[1-r-s,r,s];
      const x=tri.reduce<number>((sum,i,j)=>sum+l[j]*reference[i][0],0);
      const y=tri.reduce<number>((sum,i,j)=>sum+l[j]*reference[i][1],0);
      const da=w*jacobian(x,y)/4;
      tri.forEach((i,j)=>{tributary[i]+=l[j]*da;});
    }
  }
  const sum=tributary.reduce((a,b)=>a+b,0);
  return {area,tributary:sum>0?tributary.map(a=>a*area/sum):tributary};
}
