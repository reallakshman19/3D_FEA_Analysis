import type {Vec3} from "@g3d/core-contracts";
export interface WettedCylinder { innerRadiusM:number;midRadiiM:number[];axis:Vec3;origin:Vec3 }
export function parseWettedCylinder(parts:readonly string[]):WettedCylinder|undefined{
 const find=(k:string)=>parts.find(p=>p.startsWith(k+":"))?.slice(k.length+1).split(",").map(Number);
 const radii=find("cylinder");if(!radii)return;
 const axis=find("axis"),origin=find("origin"),len=axis?.length===3?Math.hypot(...axis):0;
 if(radii.length<2||radii.length>3||radii.some((n,i)=>!Number.isFinite(n)||n<=0||(i>0&&n<=radii[i-1]))||!axis||len<1e-9||!Number.isFinite(len)||origin?.length!==3||!origin.every(Number.isFinite))throw Error("Invalid qualified cylinder target.");
 return {innerRadiusM:radii[0],midRadiiM:radii.slice(1),axis:axis.map(n=>n/len) as Vec3,origin:origin as Vec3};
}
export function cylinderRadius(point:Vec3,c:WettedCylinder):number{
 const v=point.map((x,i)=>x-c.origin[i]),a=v.reduce((s,x,i)=>s+x*c.axis[i],0);return Math.hypot(...v.map((x,i)=>x-a*c.axis[i]));
}
export function sourceCylinderDeviation(points:readonly Vec3[],c:WettedCylinder,r:number):number{
 if(points.length<3)return Infinity;
 return points.reduce((d,p)=>Math.max(d,Math.abs(cylinderRadius(p,c)-r)),0);
}
export function exteriorRadii(c:WettedCylinder):number[]{return c.midRadiiM.map(m=>2*m-c.innerRadiusM);}
