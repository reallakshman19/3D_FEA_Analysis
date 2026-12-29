/** Inspect the actual offset Tri3 mesh. The shape measure is 4√3 A / Σl²
 * (one for an equilateral triangle), not a volume-element Jacobian. */
export function inspectShellTopology(coords:Float64Array,tris:Uint32Array){
 const n=coords.length/3,parent=Uint32Array.from({length:n},(_,i)=>i);
 const find=(x:number):number=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x];}return x;};
 let minShape=1,maxAspect=1,degenerate=0;const elementShapes=new Float32Array(tris.length/3);
 for(let i=0;i<tris.length;i+=3){
  const [a,b,c]=[tris[i],tris[i+1],tris[i+2]];
  for(const x of [b,c])parent[find(x)]=find(a);
  const A=3*a,B=3*b,C=3*c,u=[coords[B]-coords[A],coords[B+1]-coords[A+1],coords[B+2]-coords[A+2]],v=[coords[C]-coords[A],coords[C+1]-coords[A+1],coords[C+2]-coords[A+2]];
  const ab=Math.hypot(...u),ac=Math.hypot(...v),bc=Math.hypot(...u.map((x,k)=>x-v[k]));
  const twiceArea=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]),sum=ab*ab+ac*ac+bc*bc;
  const q=sum>0?2*Math.sqrt(3)*twiceArea/sum:0;
  elementShapes[i/3]=Number.isFinite(q)?q:0;
  if(!Number.isFinite(q)||q<1e-12)degenerate++;
  minShape=Math.min(minShape,q);maxAspect=Math.max(maxAspect,twiceArea>0?Math.max(ab,ac,bc)**2/twiceArea:Infinity);
 }
 const parts=new Map<number,number>();for(let i=0;i<n;i++){const r=find(i);parts.set(r,(parts.get(r)??0)+1);}
 return {componentSizes:[...parts.values()].sort((a,b)=>b-a),minShape,maxAspect,degenerate,elementShapes};
}
