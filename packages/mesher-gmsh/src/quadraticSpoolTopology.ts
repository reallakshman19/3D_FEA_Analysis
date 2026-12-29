import {quadraticEdges,quadraticFaces,type QuadraticCell,type QuadraticFace} from "@g3d/core-contracts";
const key=(a:number[])=>[...a].sort((x,y)=>x-y).join(":");
export function quadraticBoundary(cells:QuadraticCell[],nodeCount:number){
 const faces=new Map<string,{face:QuadraticFace;corners:number[];kind:string;count:number}>();
 const used=new Set<number>(),unique=new Set<string>(),parents=Array.from({length:cells.length},(_,i)=>i);
 const root=(a:number):number=>parents[a]===a?a:(parents[a]=root(parents[a]));
 let interiorFaces=0,mixedInterfaces=0;
 for(const [owner,cell]of cells.entries()){
  const nc=cell.kind==="hex20"?8:6,edges=quadraticEdges[cell.kind],ids=cell.nodes;
  if(ids.length!==nc+edges.length||new Set(ids).size!==ids.length||ids.some(i=>!Number.isInteger(i)||i<0||i>=nodeCount))throw Error("Invalid quadratic cell connectivity.");
  const identity=key(ids.slice(0,nc));if(unique.has(identity))throw Error("Repeated quadratic cell.");unique.add(identity);ids.forEach(i=>used.add(i));
  const mids=new Map(edges.map(([a,b],i)=>[key([a,b]),ids[nc+i]]));
  for(const local of quadraticFaces[cell.kind]){
   const corners=local.map(i=>ids[i]),extra=local.map((i,j)=>mids.get(key([i,local[(j+1)%local.length]]))!);
   const f={nodes:[...corners,...extra],owner},k=key(corners),old=faces.get(k);
   if(!old){faces.set(k,{face:f,corners,kind:cell.kind,count:1});continue;}
   if(old.count!==1)throw Error("Nonmanifold quadratic face.");
   const n=corners.length,p=old.corners.indexOf(corners[0]);
   if(p<0||corners.some((c,j)=>c!==old.corners[(p-j+n)%n]))throw Error("Quadratic shared face orientation conflict.");
   // Same corner edges must have exactly the same shared physical midside node.
   if(extra.some((m,j)=>m!==old.face.nodes[n+(p-j-1+n)%n]))throw Error("Nonconforming quadratic shared face midside.");
   parents[root(owner)]=root(old.face.owner);old.count++;interiorFaces++;
   if(old.kind!==cell.kind)mixedInterfaces++;
  }
 }
 if(used.size!==nodeCount||new Set(parents.map((_,i)=>root(i))).size!==1)throw Error("Unused or disconnected quadratic mesh nodes.");
 const boundary=[...faces.values()].filter(f=>f.count===1).map(f=>f.face);
 return {boundary,topology:{interiorFaces,mixedInterfaces,boundaryFaces:boundary.length}};
}
