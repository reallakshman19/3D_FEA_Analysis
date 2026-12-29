import type {ShoeDimensions,ShoeArrangement} from "./shoeSpec";
export interface ShoePlatePlan {id:string;kind:"web"|"gusset";xM:number;zM:number;lengthM:number;thicknessM:number}
export const SHOE_ARRANGEMENTS:Readonly<Record<ShoeArrangement,string>>={A:"One web",B:"L: eccentric web and end gusset",E:"I: web and two end gussets",I:"Cross: web and central gusset",J:"Four webs and central gusset"};
/** Physical plate coordinates relative to the bounding footprint centre, using
 * chord coordinates in the transverse direction (not arc length). This same
 * plan drives CAD, shell topology, load centroid and stress sampling. */
export function shoeArrangementPlates(d:ShoeDimensions,type:ShoeArrangement):ShoePlatePlan[]{
 const L=d.webLengthM,G=d.gussetSpanM,t=d.webThicknessM,g=d.gussetThicknessM;
 const web=(xM:number,zM:number):ShoePlatePlan=>({id:"",kind:"web",xM,zM,lengthM:L,thicknessM:t});
 const gus=(xM:number,zM:number):ShoePlatePlan=>({id:"",kind:"gusset",xM,zM,lengthM:G,thicknessM:g});
 const raw:Record<ShoeArrangement,ShoePlatePlan[]>={A:[web(0,0)],B:[web(L/2,G),gus(L,G/2)],E:[web(L/2,G/2),gus(0,G/2),gus(L,G/2)],I:[web(L/2,G/2),gus(L/2,G/2)],J:[0,1,2,3].map(i=>web(L/2,i*G/3)).concat([gus(L/2,G/2)])};
 const plates=raw[type];if(!plates)throw Error("Unsupported shoe arrangement.");
 const bounds=plates.map(p=>({x0:p.xM-(p.kind==="web"?p.lengthM:p.thicknessM)/2,x1:p.xM+(p.kind==="web"?p.lengthM:p.thicknessM)/2,z0:p.zM-(p.kind==="web"?p.thicknessM:p.lengthM)/2,z1:p.zM+(p.kind==="web"?p.thicknessM:p.lengthM)/2}));
 const xc=(Math.min(...bounds.map(b=>b.x0))+Math.max(...bounds.map(b=>b.x1)))/2,zc=(Math.min(...bounds.map(b=>b.z0))+Math.max(...bounds.map(b=>b.z1)))/2;
 return plates.map((p,i)=>({...p,id:p.kind+"-"+(i+1),xM:p.xM-xc,zM:p.zM-zc}));
}
export function shoeLineCentroid(plates:readonly ShoePlatePlan[]):[number,number]{
 const L=plates.reduce((s,p)=>s+p.lengthM,0);if(!(L>0))throw Error("Shoe load footprint is empty.");
 return [plates.reduce((s,p)=>s+p.xM*p.lengthM,0)/L,plates.reduce((s,p)=>s+p.zM*p.lengthM,0)/L];
}
export function shoePlateBounds(plates:readonly ShoePlatePlan[]){
 const x=plates.flatMap(p=>[p.xM-(p.kind==="web"?p.lengthM:p.thicknessM)/2,p.xM+(p.kind==="web"?p.lengthM:p.thicknessM)/2]);
 const z=plates.flatMap(p=>[p.zM-(p.kind==="web"?p.thicknessM:p.lengthM)/2,p.zM+(p.kind==="web"?p.thicknessM:p.lengthM)/2]);
 return {xMin:Math.min(...x),xMax:Math.max(...x),zMin:Math.min(...z),zMax:Math.max(...z)};
}
