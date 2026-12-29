import {projectCylinderZones,addSpanKeys,spanSize} from "./structuredZoneSizing";
import type {FeaMeshSettings,ShoeMeshProfile,VolumeMeshPayload,PhysicalGroupSet,Vec3} from "@g3d/core-contracts";
import {inspectShellTopology} from "./shellTopology";
/** Common normalized plate levels, graded from the carrier/weld root.
 * Integrate 1/h(z) for h=min(coarse, local+0.35z); equal metric intervals
 * avoid a vanishing final cell and preserve the joined web/gusset columns. */
export function shoePlateLevels(height:number,local:number,coarse:number):number[]{
 if(!(Number.isFinite(height)&&height>0&&Number.isFinite(local)&&local>0&&Number.isFinite(coarse)&&coarse>=local))throw Error("Invalid plate height mesh sizing.");
 const slope=.35,transition=Math.min(height,(coarse-local)/slope),qm=Math.log1p(slope*transition/local)/slope;
 const total=qm+(height-transition)/coarse,n=Math.max(2,Math.ceil(total));
 return Array.from({length:n+1},(_,i)=>{if(i===n)return 1;const q=i*total/n;return (q<=qm?local*Math.expm1(slope*q)/slope:transition+(q-qm)*coarse)/height;});
}
/** Source-style, conforming parametric shell mesh of actual authored shoe.
 * No duplicate web/gusset/host nodes. Pad thickness region preserves carrier
 * midsurface per the WRC_EMP type-E shell witness. */
export function shoeShellMesh(p:ShoeMeshProfile,s:FeaMeshSettings):VolumeMeshPayload{
 const d=p.dimensions,t=p.hostThicknessM,R=p.innerRadiusM+t/2,Ro=R+t/2,L=p.lengthM,xc=L/2,top=Ro+d.heightM;
 const arcHalf=d.padArcWidthM/2*R/Ro,gArc=R*Math.asin(d.gussetSpanM/(2*R)),x1=xc-d.gussetSpacingM/2,x2=xc+d.gussetSpacingM/2;
 if(!Number.isFinite(gArc)||gArc>arcHalf)throw Error("Invalid shoe shell pad/plate span.");
 const coarse=s.maxElementSizeM??Math.min(R*.2,.04),fine=s.localJunctionElementSizeM??Math.min(t*.5,coarse);
 if(!(fine>0&&coarse>=fine))throw Error("Invalid shoe mesh sizes.");
 const zones=projectCylinderZones(s.refinementZones??[],p.origin,p.axis,p.up,p.transverse,R,L,true);
 const grid=(keys:number[],fineRange:[number,number],angular=false)=>{const spans=angular?zones.arc:zones.axial,vals=addSpanKeys(keys,spans),out:number[]=[];for(let i=0;i<vals.length-1;i++){const a=vals[i],b=vals[i+1],mid=(a+b)/2,h=spanSize(spans,mid,mid>=fineRange[0]&&mid<=fineRange[1]?fine:coarse),n=Math.max(1,Math.ceil((b-a)/h));for(let j=0;j<n;j++)out.push(a+(b-a)*j/n);}out.push(vals.at(-1)!);return out;};
  // The pad toe lies outside the step. Refine both sides far enough to
 // resolve its weld-leg datum and IIW 0.4t/1.0t host-wall read stations.
 const reach=d.weldLegM+2*t,readOffsets=[d.weldLegM+.4*t,d.weldLegM+t,reach];
 const xLeft=xc-d.padLengthM/2,xRight=xc+d.padLengthM/2;
 const xRead=readOffsets.flatMap(v=>[xLeft-v,xRight+v]).filter(v=>v>0&&v<L);
 const xs=grid([0,L,xLeft,xRight,xc-d.webLengthM/2,xc+d.webLengthM/2,x1,x2,xc,...xRead],[Math.max(0,xLeft-reach),Math.min(L,xRight+reach)]);
  const arcLimit=Math.PI*R,arcRead=readOffsets.flatMap(v=>[-arcHalf-v,arcHalf+v]).filter(v=>Math.abs(v)<arcLimit);
 const ss=grid([-arcLimit,arcLimit,-arcHalf,arcHalf,-gArc,gArc,0,...arcRead],[-Math.min(arcLimit,arcHalf+reach),Math.min(arcLimit,arcHalf+reach)],true);
 if(xs.length*ss.length>150000)throw Error("Structured shoe zone refinement exceeds mesh budget.");
 const coords:number[]=[],tri:number[]=[],thick:number[]=[],ids=new Map<string,number>(),capEdges:number[]=[];
 const world=(x:number,y:number,z:number)=>p.origin.map((o,i)=>o+x*p.axis[i]+y*p.up[i]+z*p.transverse[i]) as Vec3;
 const node=(x:number,y:number,z:number)=>{const q=world(x,y,z),key=q.map(v=>Math.round(v*1e10)).join(":");let id=ids.get(key);if(id===undefined){id=coords.length/3;ids.set(key,id);coords.push(...q);}return id;};
 const add=(a:number,b:number,c:number,d:number,h:number)=>{tri.push(a,b,c,a,c,d);thick.push(h,h);};
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<ss.length-1;j++){
  const x=xs[i],x2=xs[i+1],q=ss[j]/R,q2=ss[j+1]/R,mid=(ss[j]+ss[j+1])/2;
  const h=Math.abs((x+x2)/2-xc)<d.padLengthM/2&&Math.abs(mid)<arcHalf?t+d.padThicknessM:t;
  add(node(x,R*Math.cos(q),R*Math.sin(q)),node(x,R*Math.cos(q2),R*Math.sin(q2)),node(x2,R*Math.cos(q2),R*Math.sin(q2)),node(x2,R*Math.cos(q),R*Math.sin(q)),h);
 }
 const height=top-Math.sqrt(R*R-(d.gussetSpanM/2)**2),up=shoePlateLevels(height,Math.min(fine,zones.minimum),coarse);if(up.length>5000)throw Error("Shoe vertical mesh refinement exceeds mesh budget.");
 // Every plate vertical line uses the same through-height levels, ensuring
 // common endpoint columns at web-gusset intersections.
 const plates=[{web:true,x:xc,h:d.webThicknessM},{web:false,x:x1,h:d.gussetThicknessM},{web:false,x:x2,h:d.gussetThicknessM}];
 for(const plate of plates){
  const line=plate.web?xs.filter(x=>Math.abs(x-xc)<=d.webLengthM/2+1e-10):ss.filter(v=>Math.abs(v)<=gArc+1e-10);
  const at=(q:number,f:number)=>{const x=plate.web?q:plate.x,z=plate.web?0:R*Math.sin(q/R),y=Math.sqrt(R*R-z*z);return node(x,y+(top-y)*f,z);};
  for(let i=0;i<line.length-1;i++){for(let j=0;j<up.length-1;j++)add(at(line[i],up[j]),at(line[i+1],up[j]),at(line[i+1],up[j+1]),at(line[i],up[j+1]),plate.h);capEdges.push(at(line[i],1),at(line[i+1],1));}
 }
 const rim=(x:number)=>ss.slice(0,-1).map(q=>node(x,R*Math.cos(q/R),R*Math.sin(q/R)));
 const group=(name:string,edgeSegments:number[],tag:number):PhysicalGroupSet=>({name,tag,dim:1,nodeIndices:Uint32Array.from([...new Set(edgeSegments)]),edgeSegments:Uint32Array.from(edgeSegments)});
 const edges=(q:number[])=>q.flatMap((n,i)=>[n,q[(i+1)%q.length]]);
 const groups=[group("face_950001",edges(rim(0)),100),group("face_950002",edges(rim(L)),101),group("face_950003",capEdges,102)];
 const flat=Float64Array.from(coords),conn=Uint32Array.from(tri),qual=inspectShellTopology(flat,conn);
 if(qual.componentSizes.length!==1||qual.degenerate>0)throw Error("Shoe shell topology is disconnected or degenerate.");
 const count=tri.length/3;
 return {nodeCoordsF64:flat,elementConn:new Int32Array(0),elementType:"tet4",boundaryTriIndices:conn,boundaryTriToElement:Uint32Array.from({length:count},(_,i)=>i),elementQuality:qual.elementShapes,physicalGroups:groups,qualityStats:{elementCount:count,nodeCount:coords.length/3,minScaledJacobian:qual.minShape,maxAspectRatio:qual.maxAspect,invertedElementCount:qual.degenerate},shellMeta:{isShellMesh:true,defaultThicknessM:t,elementThicknessesM:Float64Array.from(thick),approximationNotes:["Parametric welded shell midsurfaces of authored carrier, conformal pad, web and two gussets. Explicit shared-node intersections; source pad stiffness uses t+pad thickness on carrier midsurface. No physical weld beads. Plate height is graded from the weld root; pad-edge fine zones extend beyond the toe through the host-wall read stations. All plates share normalized levels. User zones project conservatively to structured grid stripes and plate levels; inspect actual local sizes."]}};
}
