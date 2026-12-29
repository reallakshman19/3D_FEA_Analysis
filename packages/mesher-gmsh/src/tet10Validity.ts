/** The quadratic isoparametric mapping has an affine Jacobian matrix.
 * Its determinant is a cubic polynomial on the reference tetrahedron.
 * Bernstein control values bound the polynomial on each sub-tetrahedron;
 * positive samples alone do not certify the complete mapped element. */
type J = Float64Array;
type Tet = [J,J,J,J];
export type Tet10Validity = "certified" | "invalid" | "unresolved";
const vertices = [[0,0,0],[1,0,0],[0,1,0],[0,0,1]] as const;

function jacobian(coords:Float64Array,conn:Int32Array,base:number,xi:number,eta:number,zeta:number):J {
  const l0=1-xi-eta-zeta,l1=xi,l2=eta,l3=zeta,d0=-(4*l0-1);
  const dx=[d0,4*l1-1,0,0,4*(l0-l1),4*l2,-4*l2,-4*l3,0,4*l3];
  const dy=[d0,0,4*l2-1,0,-4*l1,4*l1,4*(l0-l2),-4*l3,4*l3,0];
  const dz=[d0,0,0,4*l3-1,-4*l1,0,-4*l2,4*(l0-l3),4*l2,4*l1];
  const j=new Float64Array(9);
  // Translate origin before differentiation to avoid cancellation at large world coordinates.
  const o=conn[base]*3;
  for(let a=0;a<10;a++) {
    const i=conn[base+a]*3;
    for(let k=0;k<3;k++){const p=coords[i+k]-coords[o+k];j[3*k]+=p*dx[a];j[3*k+1]+=p*dy[a];j[3*k+2]+=p*dz[a];}
  }
  return j;
}
function det(a:J,b:J,c:J) {
  return a[0]*(b[4]*c[8]-c[5]*b[7])-b[1]*(a[3]*c[8]-c[5]*a[6])+c[2]*(a[3]*b[7]-b[4]*a[6]);
}
const groups=Array.from({length:4},(_,a)=>Array.from({length:4-a},(_,n)=>a+n).flatMap(b=>
  Array.from({length:4-b},(_,n)=>b+n).map(c=>[a,b,c] as const))).flat();
const triples=groups.map(g=>{
  const [a,b,c]=g;return [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]].filter((v,i,arr)=>arr.findIndex(w=>w.every((x,k)=>x===v[k]))===i);
});
const mid=(a:J,b:J):J=>Float64Array.from(a,(x,k)=>(x+b[k])/2);
function bound(t:Tet,tol:number,depth:number):Tet10Validity {
  for(const j of t){const d=det(j,j,j);if(!Number.isFinite(d)||d<=tol)return "invalid";}
  let lower=Infinity;
  for(const ts of triples){let sum=0;for(const [a,b,c] of ts)sum+=det(t[a],t[b],t[c]);lower=Math.min(lower,sum/ts.length);}
  if(lower>tol)return "certified";
  if(depth===0)return "unresolved";
  const [a,b,c,d]=t,e=mid(a,b),f=mid(a,c),g=mid(a,d),h=mid(b,c),i=mid(b,d),j=mid(c,d);
  const children:Tet[]=[[a,e,f,g],[b,e,h,i],[c,f,h,j],[d,g,i,j],[e,f,g,j],[e,g,i,j],[e,i,h,j],[e,h,f,j]];
  let unresolved=false;
  for(const child of children){const status=bound(child,tol,depth-1);if(status==="invalid")return status;if(status==="unresolved")unresolved=true;}
  return unresolved?"unresolved":"certified";
}
export function certifyTet10(coords:Float64Array,conn:Int32Array,base:number):Tet10Validity {
  const t=vertices.map(v=>jacobian(coords,conn,base,v[0],v[1],v[2])) as Tet;
  // A scale-aware positive margin; ambiguous near-zero controls cannot be passed.
  const scale=Math.max(...t.map(j=>Math.max(...j.map(Math.abs))));
  const tol=Math.max(1e-24,128*Number.EPSILON*scale**3);
  return bound(t,tol,3);
}
