/** Bounded Kellogg 3810 line-load and Blodgett rectangular footprint screening.
 * Units mm, N, MPa. No code or weld-detail qualification is implied. */
export type ShoeHandPlate={kind:"web"|"gusset";x:number;z:number;length:number;thickness:number;bothFaces?:boolean};
type Segment=[number,number,number,number];
type Rect={x0:number;x1:number;z0:number;z1:number};
export interface ShoeHandInput {
 plates:ShoeHandPlate[];outerDiameter:number;wall:number;corrosion:number;millTolerancePct:number;pad?:{length:number;width:number;thickness:number;millTolerancePct:number};
 height:number;leg:number;W:number;WL:number;WC:number;
 /** Applied moments, N·mm. Positive ML and MC add to WL × height and WC × height; MT twists about the shoe's own axis. */
 ML?:number;MC?:number;MT?:number;
 pressure:number;Sc:number;Sh:number;factorCold:number;factorHot:number;totalLimit:boolean;thermal:boolean;shoeAllowable:number;
}
function outline(lines:Segment[]){
 const data=lines.map(([x,z,X,Z])=>({l:Math.hypot(X-x,Z-z),x:(x+X)/2,z:(z+Z)/2,dx:X-x,dz:Z-z,ends:[x,z,X,Z]}));
 const length=data.reduce((a,p)=>a+p.l,0);if(!(length>0))throw Error("Empty weld line outline.");
 const cx=data.reduce((a,p)=>a+p.l*p.x,0)/length,cz=data.reduce((a,p)=>a+p.l*p.z,0)/length;
 let IL=0,IC=0,cL=0,cC=0;
 for(const p of data){IL+=p.l*(p.dx**2/12+(p.x-cx)**2);IC+=p.l*(p.dz**2/12+(p.z-cz)**2);cL=Math.max(cL,Math.abs(p.ends[0]-cx),Math.abs(p.ends[2]-cx));cC=Math.max(cC,Math.abs(p.ends[1]-cz),Math.abs(p.ends[3]-cz));}
 if(!(IL>0&&IC>0&&cL>0&&cC>0))throw Error("Weld outline cannot resist both bending directions.");
 const reach=Math.max(...data.flatMap(p=>[Math.hypot(p.ends[0]-cx,p.ends[1]-cz),Math.hypot(p.ends[2]-cx,p.ends[3]-cz)]));
 return {length,IL,IC,ZL:IL/cL,ZC:IC/cC,ZT:(IL+IC)/reach};
}
function footprint(rects:Rect[]){
 const x=[...new Set(rects.flatMap(r=>[r.x0,r.x1]))].sort((a,b)=>a-b),z=[...new Set(rects.flatMap(r=>[r.z0,r.z1]))].sort((a,b)=>a-b);
 const active=(i:number,j:number)=>i>=0&&j>=0&&i<x.length-1&&j<z.length-1&&rects.some(r=>(x[i]+x[i+1])/2>r.x0&&(x[i]+x[i+1])/2<r.x1&&(z[j]+z[j+1])/2>r.z0&&(z[j]+z[j+1])/2<r.z1);
 const cells:Array<[number,number]>=[];let area=0,mx=0,mz=0;
 for(let i=0;i<x.length-1;i++)for(let j=0;j<z.length-1;j++)if(active(i,j)){cells.push([i,j]);const a=(x[i+1]-x[i])*(z[j+1]-z[j]);area+=a;mx+=a*(x[i]+x[i+1])/2;mz+=a*(z[j]+z[j+1])/2;}
 if(!(area>0))throw Error("Empty plate footprint.");
 const cx=mx/area,cz=mz/area;let IL=0,IC=0,cL=0,cC=0;const edge:Segment[]=[];
 for(const [i,j] of cells){const [x0,x1,z0,z1]=[x[i],x[i+1],z[j],z[j+1]],w=x1-x0,h=z1-z0,a=w*h;
  IL+=a*(w*w/12+((x0+x1)/2-cx)**2);IC+=a*(h*h/12+((z0+z1)/2-cz)**2);
  cL=Math.max(cL,Math.abs(x0-cx),Math.abs(x1-cx));cC=Math.max(cC,Math.abs(z0-cz),Math.abs(z1-cz));
  if(!active(i-1,j))edge.push([x0,z0,x0,z1]);if(!active(i+1,j))edge.push([x1,z0,x1,z1]);if(!active(i,j-1))edge.push([x0,z0,x1,z0]);if(!active(i,j+1))edge.push([x0,z1,x1,z1]);
 }
 return {area,ZL:IL/cL,ZC:IC/cC,edge};
}
const rectangle=(x0:number,x1:number,z0:number,z1:number):Segment[]=>[[x0,z0,x1,z0],[x0,z1,x1,z1],[x0,z0,x0,z1],[x1,z0,x1,z1]];
export function kelloggLineStress(f:{fL:number;fC:number;fA:number},R:number,t:number,T:number,P:number,thermal:boolean){
 if(![f.fL,f.fC,f.fA,R,t,T,P].every(Number.isFinite)||Math.min(f.fL,f.fC,f.fA,P)<0||!(R>0&&t>0&&T>0))throw Error("Invalid line-load inputs.");
 const shape=Math.sqrt(R)/t**1.5,k=thermal?1:1.5;
 return {SL:1.17*(f.fL+1.5*f.fA)*shape+P*R/(2*T),SC:(f.fL===0&&f.fC===0?1.75*f.fA:1.17*(Math.hypot(f.fL,k*f.fC)+1.5*f.fA))*shape+P*R/T};
}
/** Pipe wall left for strength: nominal less mill under-tolerance, less corrosion. */
export const reducedWall=(nominal:number,millTolerancePct:number,corrosion:number)=>nominal*(1-millTolerancePct/100)-corrosion;
export function calculateShoeHand(i:ShoeHandInput){
 const ML=i.ML??0,MC=i.MC??0,MT=i.MT??0;
 if(!i.plates.length||i.plates.length>30||i.plates.some(p=>![p.x,p.z,p.length,p.thickness].every(Number.isFinite)||!(p.length>0&&p.thickness>0)))throw Error("Each plate needs explicit finite geometry.");
 if(![i.outerDiameter,i.wall,i.corrosion,i.millTolerancePct,i.height,i.leg,i.W,i.WL,i.WC,ML,MC,MT,i.pressure,i.Sc,i.Sh,i.factorCold,i.factorHot,i.shoeAllowable].every(Number.isFinite)||!(i.outerDiameter>2*i.wall&&i.wall>0&&i.height>0&&i.leg>0&&i.Sc>0&&i.Sh>0&&i.shoeAllowable>0)||i.corrosion<0||i.millTolerancePct<0||i.millTolerancePct>=100||i.pressure<0||i.factorCold<0||i.factorHot<0)throw Error("Complete the explicit valid material, load and wall inputs.");
 const wall=reducedWall(i.wall,i.millTolerancePct,i.corrosion);if(!(wall>0))throw Error("Effective pipe wall is not positive.");
 if(i.pad&&(![i.pad.length,i.pad.width,i.pad.thickness,i.pad.millTolerancePct].every(Number.isFinite)||!(i.pad.length>0&&i.pad.width>0&&i.pad.thickness>0)||i.pad.millTolerancePct<0||i.pad.millTolerancePct>=100))throw Error("Invalid pad inputs.");
 const lines=i.plates.flatMap(p=>{
  const offsets=p.bothFaces?[-p.thickness/2,p.thickness/2]:[0];
  return offsets.map((q):Segment=>p.kind==="web"?[p.x-p.length/2,p.z+q,p.x+p.length/2,p.z+q]:[p.x+q,p.z-p.length/2,p.x+q,p.z+p.length/2]);
 });
 const shoe=outline(lines),pad=i.pad?outline(rectangle(-i.pad.length/2,i.pad.length/2,-i.pad.width/2,i.pad.width/2)):undefined;
 const LM=Math.abs(i.WL*i.height+ML),CM=Math.abs(i.WC*i.height+MC),W=Math.abs(i.W),R=i.outerDiameter/2;
 const cap=30000*.006894757,allowable=Math.min(i.factorCold*i.Sc+i.factorHot*i.Sh,i.totalLimit?cap:Infinity);if(!(allowable>0))throw Error("Calculated allowable must be positive.");
 const place=(o:ReturnType<typeof outline>,t:number,P=i.pressure,thermal=i.thermal)=>{
  const fL=LM/o.ZL,fC=CM/o.ZC,fA=W/o.length,{SL,SC}=kelloggLineStress({fL,fC,fA},R,t,wall,P,thermal);
  return {fL,fC,fA,SL,SC,ratio:Math.max(SL,SC)/allowable};
 };
 const tShoe=wall+(i.pad?i.pad.thickness*(1-i.pad.millTolerancePct/100):0);
 const rects=i.plates.map(p=>{const w=p.kind==="web"?p.length:p.thickness,h=p.kind==="web"?p.thickness:p.length;return {x0:p.x-w/2,x1:p.x+w/2,z0:p.z-h/2,z1:p.z+h/2};});
 const f=footprint(rects),o=outline(f.edge),throat=i.leg/Math.SQRT2;
 const part=(ZL:number,ZC:number,A:number)=>({ZL,ZC,A,longitudinal:LM/ZL+W/A,circumferential:CM/ZC+W/A,ratio:Math.max(LM/ZL+W/A,CM/ZC+W/A)/i.shoeAllowable});
 // Twist loads the weld lines in shear. The Kellogg wall method has no twist term, so none is claimed there.
 const line=part(o.ZL*throat,o.ZC*throat,o.length*throat),twist=Math.abs(MT)/(o.ZT*throat);
 const weld={...line,twist,ratio:Math.hypot(line.ratio,twist/i.shoeAllowable)};
 return {wall,tShoe,allowable,shoeOutline:shoe,padOutline:pad,shoe:place(shoe,tShoe),shoeThermal:place(shoe,tShoe,i.pressure,true),pad:pad?place(pad,wall):undefined,padBending:pad?place(pad,wall,0):undefined,weld,section:part(f.ZL,f.ZC,f.area)};
}
