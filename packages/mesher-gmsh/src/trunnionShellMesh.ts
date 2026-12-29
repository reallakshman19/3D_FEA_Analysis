import {externalPadSectionNote} from "./padReferenceSection";
import {projectCylinderZones,addSpanKeys,spanSize} from "./structuredZoneSizing";
import {crossVec3,dotVec3,subVec3,type CylindricalNozzleMeshProfile,type FeaMeshSettings,type VolumeMeshPayload,type PhysicalGroupSet,type Vec3} from "@g3d/core-contracts";
import {inspectShellTopology} from "./shellTopology";
import {stationAlignedRingOffsets,rebalanceLastInterval} from "./stationAlignedRings";
import {triangulateConcentricSaddle} from "./concentricSaddleTriangulation";
/** Closed carrier and hollow tube share their analytic saddle. The carrier
 * inside the tube is explicitly retained, not inferred from overlapping BRep faces. */
export function trunnionShellMesh(p:CylindricalNozzleMeshProfile,s:FeaMeshSettings):VolumeMeshPayload{
 const R=p.hostOuterRadiusM-p.hostThicknessM/2,r=p.attachmentOuterRadiusM-p.attachmentThicknessM/2,T=p.hostThicknessM,t=p.attachmentThicknessM,L=2*p.stationM,top=p.hostOuterRadiusM+(p.trunnionProjectionM??0),axis=p.hostAxis,up=p.attachmentAxis,side=crossVec3(axis,up);
 const zones=projectCylinderZones(s.refinementZones??[],p.origin,axis,up,side,R,L,true);
 const fine=Math.min(s.localJunctionElementSizeM??Math.min(T,t),zones.minimum),coarse=s.maxElementSizeM??R*.3,reach=Math.max(2*T,2*fine);
 const edge=R*Math.asin(r/R),pad=p.padUnrolledWidthM??0,padT=pad?(p.padThicknessM??0):0,toe=pad?(p.attachmentOuterRadiusM-r)+pad:0,zoneEnd=toe+1.5*T,half=pad?Math.min(.85*Math.PI*R,Math.max(2.5*r,1.5*(edge+zoneEnd)),.44*L):Math.min(Math.max(2.2*edge,edge+reach*2),.8*Math.PI*R,.44*L);
 if(!(R>r&&r>0&&top>R&&half>edge+reach&&fine>0&&coarse>=fine&&(!pad||padT>0&&half>1.15*(edge+zoneEnd))))throw Error("Closed trunnion saddle does not fit the authored carrier and mesh.");
 const aligned=Boolean(pad&&s.alignTrunnionStressRings),angularH=aligned?Math.max(fine,Math.min(2*fine,t/2)):fine;
 const m=8*Math.max(4,Math.ceil(Math.PI*r/(4*angularH))),n=m/4,coords:number[]=[],tri:number[]=[],thick:number[]=[],map=new Map<string,number>();
 if(m>512)throw Error("Closed trunnion local mesh is too fine.");
 const P=(x:number,y:number,z:number)=>p.origin.map((o,k)=>o+(x+L/2)*axis[k]+y*up[k]+z*side[k]) as Vec3;
 const node=(x:number,y:number,z:number)=>{const q=P(x,y,z),k=q.map(v=>Math.round(v*1e10)).join(":");let a=map.get(k);if(a===undefined){a=coords.length/3;map.set(k,a);coords.push(...q);}return a};
 const host=(x:number,arc:number)=>node(x,R*Math.cos(arc/R),R*Math.sin(arc/R));
 const angle=(j:number)=>2*Math.PI*j/m;
 const weld=(j:number,f=1):[number,number]=>[f*r*Math.sin(angle(j)),R*Math.asin(f*r*Math.cos(angle(j))/R)];
 const square=(j:number):[number,number]=>{const a=angle(j),k=Math.round(a/(Math.PI/2)),v=half*(a-k*Math.PI/2)/(Math.PI/4);return [[v,half],[half,-v],[-v,-half],[-half,v]][(k%4+4)%4] as [number,number]};
 const xyz=(i:number)=>Array.from(coords.slice(3*i,3*i+3)) as Vec3;
 const addTri=(ids:number[],h:number,carrier:boolean)=>{if(new Set(ids).size!==3)return;const q=ids.map(xyz),c=q.reduce((acc,v)=>acc.map((u,k)=>u+v[k]/3) as Vec3,[0,0,0] as Vec3),v=subVec3(c,p.origin),normal=crossVec3(subVec3(q[1],q[0]),subVec3(q[2],q[0]));
 const rad=carrier?v.map((a,k)=>a-dotVec3(v,axis)*axis[k]) as Vec3:v.map((a,k)=>a-p.stationM*axis[k]-dotVec3(v,up)*up[k]) as Vec3;
 if(dotVec3(normal,rad)<0)[ids[1],ids[2]]=[ids[2],ids[1]];tri.push(...ids);thick.push(h);};
 const quad=(a:number,b:number,c:number,d:number,h:number,carrier:boolean,j:number)=>{if(j%2){addTri([a,b,d],h,carrier);addTri([b,c,d],h,carrier);}else{addTri([a,b,c],h,carrier);addTri([a,c,d],h,carrier);}};
 const levels=(dist:number,small:number,big:number)=>{let x=0,h=small,out=[0];while(x<dist-1e-10){x=Math.min(dist,x+h);out.push(x/dist);h=Math.min(big,h*1.35);}return rebalanceLastInterval(out);};
 const ni=Math.max(4,Math.ceil(r/fine/2));
 // Do not carry full weld azimuth density to the center: that creates
 // vanishing circumferential edge lengths under local refinement.
 triangulateConcentricSaddle(m,ni,(a,f)=>host(...weld(a*m,f)),ids=>addTri(ids,T+padT,true));
 // Weld-to-square graded rings. Exact shared outer grid and weld edges.
 const rr=levels(half-edge,fine,Math.max(fine,coarse/2));
 const at=(j:number,f:number)=>{const a=weld(j),b=square(j);return host(a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f);};
 if(pad){
  const rings=aligned?stationAlignedRingOffsets(p.attachmentOuterRadiusM-r,pad,T,padT,fine):[...levels(toe,fine,Math.max(fine,T/2)).map(f=>f*toe),...levels(zoneEnd-toe,fine,Math.max(fine,T/2)).slice(1).map(f=>toe+f*(zoneEnd-toe))];
  const offset=(j:number,d:number)=>{const a=weld(j),l=Math.hypot(...a);return a.map(v=>v*(1+d/l)) as [number,number];};
  const on=(j:number,d:number)=>host(...offset(j,d));
  for(let k=0;k<rings.length-1;k++)for(let j=0;j<m;j++)quad(on(j,rings[k]),on(j+1,rings[k]),on(j+1,rings[k+1]),on(j,rings[k+1]),rings[k]<toe?T+padT:T,true,j+k);
  const f=levels(half-edge-zoneEnd,fine,Math.max(fine,coarse/2));
  const blend=(j:number,a:number)=>{const x=offset(j,zoneEnd),b=square(j);return host(x[0]+a*(b[0]-x[0]),x[1]+a*(b[1]-x[1]));};
  for(let k=0;k<f.length-1;k++)for(let j=0;j<m;j++)quad(blend(j,f[k]),blend(j+1,f[k]),blend(j+1,f[k+1]),blend(j,f[k+1]),T,true,j+k);
 }else for(let k=0;k<rr.length-1;k++)for(let j=0;j<m;j++)quad(at(j,rr[k]),at(j+1,rr[k]),at(j+1,rr[k+1]),at(j,rr[k+1]),T,true,j+k);
 const outer=(end:number,angular:boolean)=>{const pos=levels(end-half,Math.min(coarse,2*half/n),coarse).map(f=>half+(end-half)*f),patch=Array.from({length:n+1},(_,i)=>-half+2*half*i/n),spans=angular?zones.arc:zones.axial.map(v=>({lo:v.lo-L/2,hi:v.hi-L/2,h:v.h})),base=[...pos.slice(1).reverse().map(v=>-v),...patch,...pos.slice(1)],out:number[]=[];if(!spans.length)return base;for(let i=0;i<base.length-1;i++){const a=base[i],b=base[i+1];if(a>=-half-1e-10&&b<=half+1e-10){out.push(a);continue;}const keys=addSpanKeys([a,b],spans);for(let j=0;j<keys.length-1;j++){const x=keys[j],y=keys[j+1],h=spanSize(spans,(x+y)/2,coarse),count=Math.max(1,Math.ceil((y-x)/h));for(let k=0;k<count;k++)out.push(x+(y-x)*k/count);}}out.push(end);return out;};
 const xs=outer(L/2,false),ss=outer(Math.PI*R,true);
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<ss.length-1;j++){if(Math.abs((xs[i]+xs[i+1])/2)<half&&Math.abs((ss[j]+ss[j+1])/2)<half)continue;
 quad(host(xs[i],ss[j]),host(xs[i],ss[j+1]),host(xs[i+1],ss[j+1]),host(xs[i+1],ss[j]),T,true,i+j);}
 const h=levels(top-R,fine,coarse);
 const neck=(j:number,f:number)=>{const a=angle(j),x=r*Math.sin(a),z=r*Math.cos(a),y=Math.sqrt(R*R-z*z);return node(x,y+(top-y)*f,z)};
 for(let k=0;k<h.length-1;k++)for(let j=0;j<m;j++)quad(neck(j,h[k]),neck(j+1,h[k]),neck(j+1,h[k+1]),neck(j,h[k+1]),t,false,j+k);
 const edges=(a:number[])=>a.flatMap((v,i)=>[v,a[(i+1)%a.length]]),group=(name:string,a:number[],tag:number):PhysicalGroupSet=>({name,tag,dim:1,nodeIndices:Uint32Array.from([...new Set(a)]),edgeSegments:Uint32Array.from(edges(a))});
 const groups=[group("face_900001",ss.slice(0,-1).map(x=>host(-L/2,x)),100),group("face_900002",ss.slice(0,-1).map(x=>host(L/2,x)),101),group("face_900003",Array.from({length:m},(_,j)=>neck(j,1)),102)];
 const flat=Float64Array.from(coords),conn=Uint32Array.from(tri),q=inspectShellTopology(flat,conn),count=tri.length/3;
 if(q.componentSizes.length!==1||q.degenerate||count>150000)throw Error("Invalid closed trunnion shell topology or density.");
 return{nodeCoordsF64:flat,elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:conn,boundaryTriToElement:Uint32Array.from({length:count},(_,i)=>i),elementQuality:q.elementShapes,physicalGroups:groups,qualityStats:{elementCount:count,nodeCount:coords.length/3,minScaledJacobian:q.minShape,maxAspectRatio:q.maxAspect,invertedElementCount:q.degenerate},shellMeta:{isShellMesh:true,defaultThicknessM:T,elementThicknessesM:Float64Array.from(thick),approximationNotes:["Closed carrier wall retained inside the hollow tube; exact shared analytic saddle, radius-scaled conformal inner rings and balanced graded full cylindrical mesh. No physical weld bead. User zones conservatively refine saddle and projected far-field grid stripes.",...(pad?["Unrolled pad edge follows midsurface saddle offset; conformal thickness T+pad, centred shell reference approximation, not actual eccentric solid pad or weld geometry.",externalPadSectionNote(T,padT)]:[]),...(aligned?["Opt-in source-aligned weld toe, 0.4t, 1.0t and pad-edge rings; balanced interval lengths and bounded angular density. Verify actual shape and stress convergence."]:[])]}};
}
