import {PAD_WELD,shoePlates,shoePad,shoePlateBounds,shoeWeldLeg,type FeaMeshSettings,type ShoeMeshProfile,type Vec3,type VolumeMeshPayload,type PhysicalGroupSet} from "@g3d/core-contracts";
import {projectCylinderZones,addSpanKeys,spanSize} from "./structuredZoneSizing";
import {inspectShellTopology} from "./shellTopology";
import {shoePlateLevels} from "./shoeShellMesh";
/** Element size around a free plate end as a share of the size at the shoe, on a wall without a pad. */
const END_SHARE=.4;
/** Connected carrier/plate midsurfaces of a shoe layout. Plates share exact x/chord
 * stations at every intersection; one common vertical level grid. A pad thickens
 * the carrier wall on its midsurface, as the qualified type E pad shell does. */
export function unpaddedShoeShellMesh(p:ShoeMeshProfile,s:FeaMeshSettings):VolumeMeshPayload{
 const d=p.dimensions,t=p.hostThicknessM,R=p.innerRadiusM+t/2,L=p.lengthM,xc=L/2,top=R+t/2+d.heightM;
 if(!d.arrangement)throw Error("Explicit shoe arrangement required.");
 const pad=shoePad(d),wall=t+(pad?.thicknessM??0),padX=pad?pad.lengthM/2:0,padS=pad?pad.arcWidthM/2*R/(R+t/2):0,padLeg=shoeWeldLeg(d,PAD_WELD);
 const plates=shoePlates(d),b=shoePlateBounds(plates),seam=Math.PI*R,arc=(z:number)=>R*Math.asin(z/R),zAt=(ss:number)=>R*Math.sin(ss/R);
 if(!(b.xMin+xc>0&&b.xMax+xc<L&&Math.max(Math.abs(b.zMin),Math.abs(b.zMax))<.9*R))throw Error("Shoe exceeds source carrier shell span.");
 const coarse=s.maxElementSizeM??Math.min(R*.2,.04),fine=s.localJunctionElementSizeM??Math.min(t*.5,coarse);
 if(!(fine>0&&coarse>=fine))throw Error("Invalid shoe mesh sizes.");
 const zones=projectCylinderZones(s.refinementZones??[],p.origin,p.axis,p.up,p.transverse,R,L,true);
 const reach=pad?padLeg+2*t:d.weldLegM+2*t;
 if(pad&&!(padX+reach<xc&&padS+reach<seam))throw Error("Shoe pad leaves no pipe wall to mesh around it.");
 const xKeys=[0,L,xc],sKeys=[-seam,seam,0],xEnds:number[]=[],sEnds:number[]=[];
 // Stress climbs steeply around a free plate end, so an explicit junction size also makes the grid finer there.
 const zone=d.weldLegM+1.2*wall,atEnd=Math.min(fine,END_SHARE*fine*wall/t);
 // Reading points for weld-toe stress sit 0.4 and 1.0 wall beyond each toe.
 if(pad)for(const f of [0,padLeg+.4*t,padLeg+t])for(const s of [-1,1]){xKeys.push(xc+s*(padX+f));sKeys.push(s*(padS+f));}
 if(s.localJunctionElementSizeM!==undefined)for(const a of plates)for(const s of [-1,1]){
  const web=a.kind==="web",x=a.xM+(web?s*a.lengthM/2:0),z=a.zM+(web?0:s*a.lengthM/2);
  if(plates.some(o=>o!==a&&Math.abs(x-o.xM)<=(o.kind==="web"?o.lengthM/2:0)+1e-6&&Math.abs(z-o.zM)<=(o.kind==="web"?0:o.lengthM/2)+1e-6))continue;
  xEnds.push(xc+x);sEnds.push(arc(z));for(const f of [-1,1]){xKeys.push(xc+x+f*zone);sKeys.push(arc(z)+f*zone);}
 }
 for(const a of plates){
  const leg=shoeWeldLeg(d,`${a.id}-base`);
  if(a.kind==="web"){
   xKeys.push(xc+a.xM-a.lengthM/2,xc+a.xM+a.lengthM/2);
   for(const f of [.4,1])xKeys.push(xc+a.xM-a.lengthM/2-leg-f*wall,xc+a.xM+a.lengthM/2+leg+f*wall);
   sKeys.push(arc(a.zM));
   for(const offset of [a.thicknessM/2+leg+.4*wall,a.thicknessM/2+leg+wall])sKeys.push(arc(a.zM)-offset,arc(a.zM)+offset);
  }else{
   xKeys.push(xc+a.xM);
   sKeys.push(arc(a.zM-a.lengthM/2),arc(a.zM+a.lengthM/2));
   for(const f of [.4,1])sKeys.push(arc(a.zM-a.lengthM/2)-leg-f*wall,arc(a.zM+a.lengthM/2)+leg+f*wall);
   for(const offset of [a.thicknessM/2+leg+.4*wall,a.thicknessM/2+leg+wall])xKeys.push(xc+a.xM-offset,xc+a.xM+offset);
  }
 }
 const grid=(keys:number[],fineRange:[number,number],angular:boolean)=>{const spans=angular?zones.arc:zones.axial,vals=addSpanKeys(keys,spans),out:number[]=[];for(let i=0;i<vals.length-1;i++){const a=vals[i],b=vals[i+1],mid=(a+b)/2,h=spanSize(spans,mid,(angular?sEnds:xEnds).some(e=>Math.abs(mid-e)<zone)?atEnd:mid>=fineRange[0]&&mid<=fineRange[1]?fine:coarse),n=Math.max(1,Math.ceil((b-a)/h));for(let j=0;j<n;j++)out.push(a+(b-a)*j/n);}out.push(vals.at(-1)!);return out;};
 const unique=(keys:number[],lo:number,hi:number)=>[...new Set(keys.filter(v=>v>=lo&&v<=hi))].sort((a,b)=>a-b);
 const xs=grid(unique(xKeys,0,L),[Math.max(0,xc+Math.min(b.xMin,-padX)-reach),Math.min(L,xc+Math.max(b.xMax,padX)+reach)],false);
 const ss=grid(unique(sKeys,-seam,seam),[Math.max(-seam,Math.min(arc(b.zMin),-padS)-reach),Math.min(seam,Math.max(arc(b.zMax),padS)+reach)],true);
 if(xs.length*ss.length>150000)throw Error("Shoe mesh exceeds resource budget.");
 const coords:number[]=[],tri:number[]=[],thick:number[]=[],ids=new Map<string,number>(),capEdges:number[]=[];
 const world=(x:number,y:number,z:number)=>p.origin.map((o,i)=>o+x*p.axis[i]+y*p.up[i]+z*p.transverse[i]) as Vec3;
 const node=(x:number,y:number,z:number)=>{const q=world(x,y,z),key=q.map(v=>Math.round(v*1e10)).join(":");let id=ids.get(key);if(id===undefined){id=coords.length/3;ids.set(key,id);coords.push(...q);}return id;};
 const root=(x:number,u:number)=>node(x,R*Math.cos(u/R),zAt(u));
 const add=(a:number,b:number,c:number,d:number,h:number,flip=false)=>{if(flip)tri.push(a,b,d,b,c,d);else tri.push(a,b,c,a,c,d);thick.push(h,h);};
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<ss.length-1;j++)add(root(xs[i],ss[j]),root(xs[i],ss[j+1]),root(xs[i+1],ss[j+1]),root(xs[i+1],ss[j]),pad&&Math.abs((xs[i]+xs[i+1])/2-xc)<padX&&Math.abs((ss[j]+ss[j+1])/2)<padS?wall:t,((xs[i]+xs[i+1])/2-xc)*(ss[j]+ss[j+1])<0);
 const maxZ=Math.max(Math.abs(b.zMin),Math.abs(b.zMax)),levels=shoePlateLevels(top-Math.sqrt(R*R-maxZ*maxZ),Math.min(fine,zones.minimum),coarse);
 if(levels.length>5000)throw Error("Shoe vertical refinement exceeds mesh budget.");
 for(const a of plates){
  const web=a.kind==="web",x0=xc+a.xM-a.lengthM/2,x1=xc+a.xM+a.lengthM/2,s0=web?0:arc(a.zM-a.lengthM/2),s1=web?0:arc(a.zM+a.lengthM/2);
  const line=web?xs.filter(x=>x>=x0-1e-10&&x<=x1+1e-10):ss.filter(v=>v>=s0-1e-10&&v<=s1+1e-10);
  const at=(q:number,f:number)=>{const x=web?q:xc+a.xM,z=web?a.zM:zAt(q),y=Math.sqrt(R*R-z*z);return node(x,y+(top-y)*f,z);};
  for(let i=0;i<line.length-1;i++){for(let j=0;j<levels.length-1;j++)add(at(line[i],levels[j]),at(line[i+1],levels[j]),at(line[i+1],levels[j+1]),at(line[i],levels[j+1]),a.thicknessM,(line[i]+line[i+1])/2<(web?xc:0));capEdges.push(at(line[i],1),at(line[i+1],1));}
 }
 const rim=(x:number)=>ss.slice(0,-1).map(u=>root(x,u)),edges=(v:number[])=>v.flatMap((n,i)=>[n,v[(i+1)%v.length]]);
 const group=(name:string,e:number[],tag:number):PhysicalGroupSet=>({name,tag,dim:1,nodeIndices:Uint32Array.from([...new Set(e)]),edgeSegments:Uint32Array.from(e)});
 const groups=[group("face_950001",edges(rim(0)),100),group("face_950002",edges(rim(L)),101),group("face_950003",capEdges,102)];
 const flat=Float64Array.from(coords),conn=Uint32Array.from(tri),quality=inspectShellTopology(flat,conn);
 if(quality.componentSizes.length!==1||quality.degenerate>0)throw Error("Shoe shell disconnected or degenerate.");
 const count=tri.length/3;
 return {nodeCoordsF64:flat,elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:conn,boundaryTriToElement:Uint32Array.from({length:count},(_,i)=>i),elementQuality:quality.elementShapes,physicalGroups:groups,qualityStats:{elementCount:count,nodeCount:coords.length/3,minScaledJacobian:quality.minShape,maxAspectRatio:quality.maxAspect,invertedElementCount:quality.degenerate},shellMeta:{isShellMesh:true,defaultThicknessM:t,elementThicknessesM:Float64Array.from(thick),approximationNotes:["Explicit plate midsurfaces, chord-plan alignment and connected carrier shell. Weld beads are not modelled."+(pad?" Pad stiffness uses pipe wall plus pad thickness on the carrier midsurface, fully joined over its area.":"")]}};
}
