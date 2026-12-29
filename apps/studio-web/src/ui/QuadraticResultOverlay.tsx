import {useEffect,useMemo,useRef,useState} from "react";
import {quadraticFaceScalars,quadraticFieldUnits,type QuadraticExport,type QuadraticRuntimeResult,type QuadraticField} from "@g3d/core-contracts";
const fields:QuadraticField[]=["sxx","syy","szz","sxy","syz","szx","u","ux","uy","uz","rx","ry","rz"];
export function QuadraticResultOverlay({mesh,result}:{mesh:QuadraticExport["receipt"]["mesh"];result:QuadraticRuntimeResult}){
 const [field,F]=useState<QuadraticField>("sxx"),[az,A]=useState(38),[el,E]=useState(28),[scale,S]=useState(0),[node,N]=useState(0),[expanded,X]=useState(false),[zoom,Z]=useState(1),canvas=useRef<HTMLCanvasElement>(null);
 const faces=useMemo(()=>quadraticFaceScalars(mesh,result,field),[mesh,result,field]),range=useMemo(()=>faces.reduce((a,f)=>[Math.min(a[0],f.value),Math.max(a[1],f.value)],[Infinity,-Infinity]),[faces]);
 const maxU=useMemo(()=>mesh.coordinates.reduce((m,_p,i)=>Math.max(m,Math.hypot(...result.displacements.slice(3*i,3*i+3))),0),[mesh,result]);
 const c=canvas.current;
 useEffect(()=>{
  const context=canvas.current?.getContext("2d");if(!context||!canvas.current)return;
  const {width,height}=canvas.current,b=az*Math.PI/180,a=el*Math.PI/180,co=Math.cos(b),si=Math.sin(b);
  const pts=mesh.coordinates.map((p,i)=>p.map((x,k)=>x+scale*result.displacements[3*i+k])).map(([x,y,z])=>{const d=x*si+z*co;return [x*co-z*si,y*Math.cos(a)-d*Math.sin(a),y*Math.sin(a)+d*Math.cos(a)];});
  const low=[Infinity,Infinity],high=[-Infinity,-Infinity];for(const p of pts)for(let k=0;k<2;k++){low[k]=Math.min(low[k],p[k]);high[k]=Math.max(high[k],p[k]);}
  const fit=.86*zoom*Math.min(width/Math.max(1e-10,high[0]-low[0]),height/Math.max(1e-10,high[1]-low[1]));
  const project=(i:number)=>[(pts[i][0]-(high[0]+low[0])/2)*fit+width/2,height/2-(pts[i][1]-(high[1]+low[1])/2)*fit];
  const abs=Math.max(Math.abs(range[0]),Math.abs(range[1]),1e-30),color=(v:number)=>{const k=Math.max(-1,Math.min(1,v/abs)),t=Math.round(240-170*Math.abs(k));return k>=0?`rgb(240,${t},${t})`:`rgb(${t},${t},240)`;};
  context.fillStyle="#101a2b";context.fillRect(0,0,width,height);
  const ordered=faces.map(f=>({...f,depth:f.face.nodes.reduce((x,i)=>x+pts[i][2],0)/f.face.nodes.length})).sort((x,y)=>x.depth-y.depth);
  for(const {face,value}of ordered){const n=face.nodes.length/2,loop=Array.from({length:n},(_,i)=>[face.nodes[i],face.nodes[n+i]]).flat();context.beginPath();loop.forEach((i,j)=>{const [x,y]=project(i);j?context.lineTo(x,y):context.moveTo(x,y)});context.closePath();context.fillStyle=color(value);context.fill();context.strokeStyle="#27344a";context.lineWidth=.5;context.stroke();}
  if(node>=0&&node<pts.length){const [x,y]=project(node);context.fillStyle="#ffd45a";context.beginPath();context.arc(x,y,4,0,2*Math.PI);context.fill();}
 },[mesh,result,faces,range,az,el,scale,node,zoom,expanded,c]);
 const n=Math.max(0,Math.min(mesh.coordinates.length-1,node)),fixed=new Set(result.fixedDofs);
 return <div className={expanded?"fixed inset-6 z-[100] overflow-auto rounded border border-sky-500 bg-slate-950 p-3 text-xs shadow-xl":"space-y-1 rounded border border-sky-700 p-2"}><div className="flex justify-between font-semibold text-sky-300"><span>Quadratic physical result overlay</span><button className="rounded bg-slate-800 px-2" onClick={()=>X(!expanded)} aria-label={expanded?"Close expanded quadratic overlay":"Expand quadratic overlay"}>{expanded?"Close":"Expand"}</button></div><p>Actual {mesh.schema.includes("quarter")?"quarter":mesh.schema.includes("half")?"half":"full"} domain; signed element Gauss mean (not surface stress), face-mean displacement or fixed-DOF reaction components. No weld/code check.</p>
 <label>Overlay field <select aria-label="Quadratic overlay field" value={field} onChange={e=>F(e.target.value as QuadraticField)} className="bg-slate-950">{fields.map(f=><option key={f}>{f}</option>)}</select></label><canvas ref={canvas} width={expanded?1200:560} height={expanded?700:360} className={expanded?"w-full max-h-[70vh] object-contain bg-slate-950":"w-full bg-slate-950"} aria-label="Quadratic physical mesh result overlay"/>
 <div className="flex justify-between"><span className="text-blue-300">{(-Math.max(Math.abs(range[0]),Math.abs(range[1]))).toPrecision(5)}</span><span>{quadraticFieldUnits(field)} · 0</span><span className="text-red-300">{Math.max(Math.abs(range[0]),Math.abs(range[1])).toPrecision(5)}</span></div>
 <label>Azimuth <input aria-label="Quadratic overlay azimuth" type="range" min="-180" max="180" value={az} onChange={e=>A(+e.target.value)}/></label><label> Elevation <input aria-label="Quadratic overlay elevation" type="range" min="-89" max="89" value={el} onChange={e=>E(+e.target.value)}/></label>
 <label>Zoom <input aria-label="Quadratic overlay zoom" type="range" min=".5" max="3" step=".1" value={zoom} onChange={e=>Z(+e.target.value)}/></label><label>Deformation factor <input aria-label="Quadratic deformation factor" type="number" min="0" max="100000" value={scale} onChange={e=>S(Math.max(0,Math.min(100000,+e.target.value)))}/></label><p>Max displacement {(maxU*1000).toPrecision(5)} mm</p>
 <label>Physical node (0-based) <input aria-label="Quadratic physical node" type="number" min="0" max={mesh.coordinates.length-1} value={node} onChange={e=>N(Math.floor(+e.target.value))}/></label><div>u mm: {Array.from(result.displacements.slice(3*n,3*n+3),v=>(1000*v).toPrecision(5)).join(", ")}<br/>Fixed reaction N: {[0,1,2].map(k=>fixed.has(3*n+k)?(result.internalForces[3*n+k]-result.appliedForces[3*n+k]).toPrecision(5):"not fixed").join(", ")}</div>
 </div>;
}
