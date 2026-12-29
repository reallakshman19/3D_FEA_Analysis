import {q8,quadraticEdges,quadraticFaces,type Vec3,type BondedRequest,type BondedBody,type BondedMesh,type QuadraticFace} from "@g3d/core-contracts";
const corners=[[0,0,0],[2,0,0],[2,2,0],[0,2,0],[0,0,2],[2,0,2],[2,2,2],[0,2,2]];
const mids=quadraticEdges.hex20.map(([a,b])=>corners[a].map((x,k)=>(x+corners[b][k])/2));
const offsets=[...corners,...mids];
/** Original structured Hex20R mesh and nonmatching planar Q8 interpolation.
 * Only exact coincident equal-section axis-aligned boxes; never bridge physical gaps. */
function validate(b:BondedBody){
 if(!b.id||!b.size.every(x=>Number.isFinite(x)&&x>1e-6&&x<=100)||!b.center.every(Number.isFinite)||
 ![b.axial,b.transverse].every(x=>Number.isInteger(x)&&x>=1&&x<=8)||
 !Number.isFinite(b.material.youngsModulusPa)||b.material.youngsModulusPa<=0||!Number.isFinite(b.material.poissonsRatio)||b.material.poissonsRatio<=-1||b.material.poissonsRatio>=.5)throw Error("Invalid body dimensions, material or divisions (1–8).");
}
export function meshBondedBlocks(request:BondedRequest):BondedMesh{
 const {left,right,master,forceN,momentNm}=request;validate(left);validate(right);
 const near=(a:number,b:number)=>Math.abs(a-b)<=1e-9;
 if(left.id===right.id||!near(left.center[0]+left.size[0]/2,right.center[0]-right.size[0]/2)||![1,2].every(k=>near(left.center[k],right.center[k])&&near(left.size[k],right.size[k])))throw Error("Bond refused: two distinct boxes must have fully coincident equal-section X faces (gap/overlap ≤ 1 nm).");
 if(!["left","right"].includes(master)||![...forceN,...momentNm].every(Number.isFinite)||![...forceN,...momentNm].some(x=>x!==0))throw Error("Enter finite nonzero signed cut resultants.");
 const coordinates:Vec3[]=[],cells:BondedMesh["cells"]=[],faces:BondedMesh["faces"]={start:[],end:[],exterior:[]};
 const grid=(b:BondedBody,side:"left"|"right")=>{
  const n=[b.axial,b.transverse,b.transverse],nodes=new Map<string,number>(),interfaceNodes=new Set<number>();
  const lo=b.center.map((x,k)=>x-b.size[k]/2),xface=side==="left"?2*n[0]:0;
  const at=(x:number,y:number,z:number)=>{
   const key=[x,y,z].join(",");let id=nodes.get(key);
   if(id===undefined){id=coordinates.length;nodes.set(key,id);coordinates.push([x,y,z].map((a,k)=>lo[k]+b.size[k]*a/(2*n[k])) as Vec3);}
   if(x===xface)interfaceNodes.add(id);return id;
  };
  function face(ids:number[],j:number,owner:number):QuadraticFace{
   const c=quadraticFaces.hex20[j],edges=c.map((a,i)=>quadraticEdges.hex20.findIndex(e=>e.some(x=>x===a)&&e.some(x=>x===c[(i+1)%4])));
   return {nodes:[...c.map(a=>ids[a]),...edges.map(e=>ids[8+e])],owner};
  }
  for(let i=0;i<n[0];i++)for(let j=0;j<n[1];j++)for(let k=0;k<n[2];k++){
   const ids=offsets.map(([x,y,z])=>at(2*i+x,2*j+y,2*k+z)),owner=cells.length;
   cells.push({kind:"hex20",nodes:ids});
   // Face 5 = x-min; face 3 = x-max; other four are exterior.
   if(i===0&&side==="left")faces.start.push(face(ids,5,owner));
   if(i===n[0]-1&&side==="right")faces.end.push(face(ids,3,owner));
   for(const [yes,f]of [[k===0,0],[k===n[2]-1,1],[j===0,2],[j===n[1]-1,4]] as const)if(yes)faces.exterior.push(face(ids,f,owner));
  }
  return {n,at,interfaceNodes,xface,lo,b};
 };
 const l=grid(left,"left"),bodySplit=cells.length,r=grid(right,"right"),m=master==="left"?l:r,s=master==="left"?r:l;
 // Nested grids make the slave Q8 trace exactly represent every master
 // polynomial on each subface. Non-nested/coarser slaves can leave parts
 // of the master trace unconstrained; do not label those as perfect bond.
 if(s.n[1]%m.n[1]!==0)throw Error("Bond refused: slave transverse divisions must be an integer multiple of master divisions (nested Q8 traces). Reverse master or change mesh divisions.");
 const ties=[...s.interfaceNodes].map(slave=>{
  const p=coordinates[slave],dy=m.b.size[1]/m.n[1],dz=m.b.size[2]/m.n[2];
  const y=(p[1]-m.lo[1])/dy,z=(p[2]-m.lo[2])/dz,i=Math.max(0,Math.min(m.n[1]-1,Math.floor(y))),j=Math.max(0,Math.min(m.n[2]-1,Math.floor(z)));
  const xy=[[0,0],[2,0],[2,2],[0,2],[1,0],[2,1],[1,2],[0,1]];
  const w=q8(2*(y-i)-1,2*(z-j)-1),masters=xy.map(([a,b],k)=>({node:m.at(m.xface,2*i+a,2*j+b),weight:w[k]})).filter(x=>Math.abs(x.weight)>1e-12);
  const reproduced=[0,1,2].map(k=>masters.reduce((v,a)=>v+a.weight*coordinates[a.node][k],0));
  if(Math.abs(masters.reduce((v,a)=>v+a.weight,0)-1)>1e-10||reproduced.some((x,k)=>!near(x,p[k])))throw Error("Interface interpolation failed affine reproduction.");
  return {slave,masters};
 });
 if(!ties.length)throw Error("No bound interface nodes.");
 return {schema:"g3d-quadratic-bonded/1",request,coordinates,cells,faces,bodySplit,ties};
}
