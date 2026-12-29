import type {DisplayUnit,Vec2} from "@g3d/core-contracts";
import {displayToMeters} from "./units";
const cross=(a:Vec2,b:Vec2,c:Vec2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const on=(a:Vec2,b:Vec2,c:Vec2,e:number)=>Math.abs(cross(a,b,c))<=e&&c[0]>=Math.min(a[0],b[0])-e&&c[0]<=Math.max(a[0],b[0])+e&&c[1]>=Math.min(a[1],b[1])-e&&c[1]<=Math.max(a[1],b[1])+e;
const intersects=(a:Vec2,b:Vec2,c:Vec2,d:Vec2,e:number)=>cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0||on(a,b,c,e)||on(a,b,d,e)||on(c,d,a,e)||on(c,d,b,e);
export function parseSketchCoordinates(text:string,unit:DisplayUnit):Vec2[]{
 const rows=text.trim().split(/\r?\n/).filter(r=>r.trim());
 if(rows.length<3||rows.length>200)throw Error("Enter 3–200 coordinate pairs.");
 const p:Vec2[]=rows.map((r,i)=>{const fields=r.trim().split(/[\s,;]+/);if(fields.length!==2||!fields.every(s=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)&&Number.isFinite(Number(s))))throw Error("Invalid coordinate pair at row "+(i+1));return [displayToMeters(Number(fields[0]),unit),displayToMeters(Number(fields[1]),unit)];});
 const scale=Math.max(1,...p.map(v=>Math.max(Math.abs(v[0]),Math.abs(v[1])))),eps=1e-14*scale*scale;
 for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-9)throw Error("Repeated vertices or zero-length edge.");for(let j=i+2;j<p.length;j++){if(i===0&&j===p.length-1)continue;if(intersects(a,b,p[j],p[(j+1)%p.length],eps))throw Error("Sketch polygon self-intersects.");}}
 const area=p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-a[1]*b[0]},0);
 if(Math.abs(area)<1e-10)throw Error("Sketch polygon has zero area.");
 return p;
}
