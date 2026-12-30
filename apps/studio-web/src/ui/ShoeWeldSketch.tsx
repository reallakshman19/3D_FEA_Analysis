import {PAD_WELD,filletThroat,shoeRunAngleDeg,shoeWeldFillet,shoeWeldSection,shoeWeldThroat,type ShoeDimensions,type ShoeJoint} from "@g3d/core-contracts";
type P=[number,number];
const RAD=Math.PI/180,path=(...p:P[])=>p.map(([x,y])=>`${x.toFixed(2)},${(-y).toFixed(2)}`).join(" ");
/** Cross-section of one weld, drawn to scale in mm. The vertical plate is the one that is
 * welded on, with its edge cut to the surface; that surface leans the way the pipe does at the outermost line of the weld. */
export function ShoeWeldSketch({shoe,joint}:{shoe:ShoeDimensions;joint:ShoeJoint}){
 const s=shoeWeldSection(shoe,joint),mm=(v:number)=>1000*v,t=mm(s.thicknessM),fillet=shoeWeldFillet(joint.type),pad=joint.id===PAD_WELD,web=!pad&&!joint.id.endsWith("-base");
 // On a web, the gusset is the plate that stands up, so the two legs change places.
 const up=mm(web?s.legM:s.plateLegM),along=mm(web?s.plateLegM:s.legM),gap=mm(s.gapM),angles=joint.runs.map(r=>shoeRunAngleDeg(joint,r)),lean=fillet?Math.max(...angles)-90:0;
 const both=!pad&&(fillet?joint.type==="fillet":s.sides===2),reach=Math.max(fillet?Math.max(up,along):t*.6,t*.5,4),wide=t/2+2*reach,high=(pad?t:Math.max(2.4*reach,t))+gap;
 const slope=Math.tan(lean*RAD),ground=(x:number)=>-(x)*slope,left=pad?-1.6*wide:-wide,right=wide;
 const deep=Math.max(6,.8*reach),shapes:P[][]=[];
 let throat:[P,P]|null=null,face="";
 const bead=(side:1|-1)=>{
  const x=side*t/2,root:P=[x,ground(x)],toe:P=[x+side*along*Math.cos(lean*RAD),ground(x+side*along*Math.cos(lean*RAD))],top:P=[x,root[1]+(pad?Math.min(up,t+gap):up)];
  const n:P=[(top[1]-toe[1])*side,(toe[0]-top[0])*side],l=Math.hypot(...n)||1,bow=2*mm(s.faceM)*(s.face==="concave"?-1:s.face==="convex"?1:0),mid:P=[(top[0]+toe[0])/2+n[0]/l*bow,(top[1]+toe[1])/2+n[1]/l*bow];
  face+=`M${path(root)} L${path(top)} Q${path(mid)} ${path(toe)} Z `;
  const h=filletThroat(up,along,90+side*lean)-(s.face==="concave"?mm(s.faceM):0);
  if(side===1||h<Math.hypot(throat![1][0]-throat![0][0],throat![1][1]-throat![0][1]))throat=[root,[root[0]+n[0]/l*h,root[1]+n[1]/l*h]];
 };
 if(fillet){if(both){bead(1);bead(-1);}else bead(1);}
 const depth=mm(joint.type==="groove"?(s.thicknessM-Math.min(s.rootFaceM,s.thicknessM))/s.sides:Math.min(s.depthM,s.thicknessM/s.sides)),rise=depth*Math.tan(s.bevelDeg*RAD);
 if(!fillet)for(const side of (both?[1,-1]:[1]) as Array<1|-1>)shapes.push([[side*(t/2-depth),0],[side*(t/2-depth),gap],[side*t/2,gap+rise],[side*t/2,0]]);
 if(joint.type==="groove")shapes.push([[-t/2,0],[-t/2,gap],[t/2,gap],[t/2,0]]);
 const tall=fillet?high+Math.abs(ground(t/2)):Math.max(high,gap+rise+4),font=Math.max(2,(right-left)/20),stroke=font/12,plateLeft=pad?left:-t/2;
 const total=1000*Math.min(...joint.runs.map(r=>shoeWeldThroat(shoe,joint,shoeRunAngleDeg(joint,r)))),top=pad?Math.max(t+gap,up)+font*2:tall+font*1.5,low=Math.min(ground(right),ground(left))-deep-font*1.7;
 return <svg role="img" aria-label={`Section of weld ${joint.id}, throat ${total.toFixed(1)} mm`} className="w-full rounded bg-slate-950" style={{maxHeight:190}} viewBox={`${(left-font).toFixed(2)} ${(-top).toFixed(2)} ${(right-left+2*font).toFixed(2)} ${(top-low).toFixed(2)}`}>
  <polygon fill="#334155" stroke="#94a3b8" strokeWidth={stroke} points={path([left,ground(left)],[right,ground(right)],[right,ground(right)-deep],[left,ground(left)-deep])}/>
  <polygon fill="#475569" stroke="#94a3b8" strokeWidth={stroke} points={pad?path([plateLeft,gap],[t/2,gap],[t/2,gap+t],[plateLeft,gap+t]):path([-t/2,ground(-t/2)+gap],[t/2,ground(t/2)+gap],[t/2,tall],[-t/2,tall])}/>
  {face&&<path d={face} fill="#f59e0b" fillOpacity={.75} stroke="#fcd34d" strokeWidth={stroke}/>}
  {shapes.map((p,i)=><polygon key={i} fill="#c98a1c" points={path(...p)}/>)}
  {throat&&<line x1={throat[0][0]} y1={-throat[0][1]} x2={throat[1][0]} y2={-throat[1][1]} stroke="#0f172a" strokeWidth={2.5*stroke}/>}
  <g fill="#e2e8f0" fontSize={font}><text x={left} y={-top+font}>{fillet?"Smallest throat":joint.type==="groove"?"Full plate":"Throat of all sides"} {total.toFixed(1)} mm</text>
   <text x={left} y={-(low+font*.4)}>{web?joint.parts[0]:joint.parts[1]}</text>{!pad&&<text textAnchor="middle" x={0} y={-(tall-font*1.2)} fontSize={Math.min(font,t/3)}>{web?joint.parts[1]:joint.parts[0]}</text>}{pad&&<text x={left+font/2} y={-(gap+t/2-font*.35)}>pad</text>}</g></svg>;
}
