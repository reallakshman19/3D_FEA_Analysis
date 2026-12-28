import type {BearingStudy} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
/** Refine only the narrow physical surface footprint, grading through the wall.
 * Ball spacing is bounded by the half-width chord so the whole footprint is covered. */
export function bearingFieldSizing(p:BearingStudy,maxSize:number,requested?:number){
 if(p.mode==="pinch")throw Error("Ideal shell pinch is singular for solid contact; choose finite paired patches.");
 const wall=p.outerM-p.innerM,local=Math.min(maxSize,requested??Math.min(wall*.7,p.footprintWidthM/3));
 const theta=p.footprintWidthM/(p.outerM+p.innerM),halfChord=2*p.outerM*Math.sin(theta/2);
 const radius=Math.max(2*local,halfChord+local),transition=Math.max(wall,radius*1.5);
 if(![wall,local,radius,transition,p.footprintLengthM].every(v=>Number.isFinite(v)&&v>0))throw Error("Invalid bearing mesh sizing.");
 const spacing=Math.min(radius,1.8*Math.sqrt(radius*radius-halfChord*halfChord)),steps=Math.max(1,Math.ceil(p.footprintLengthM/spacing));
 if(steps>500)throw Error("Bearing sizing field too long for the chosen local mesh size.");
 return {local,radius,transition,halfChord,steps};
}
/** Graded tube of sizing balls covers the complete footprint, including both load and contact when required. */
export function configureBearingField(gmsh:GmshApi,p:BearingStudy,maxSize:number,requested?:number,collect?:number[]):number{
 if(p.mode==="band"){
  const local=Math.min(maxSize,requested??(p.outerM-p.innerM)*.7),center=p.origin.map((o,k)=>o+p.axis[k]*p.lengthM*.5),half=p.axis.map(a=>Math.abs(a)*p.footprintLengthM*.5+p.outerM*Math.sqrt(Math.max(0,1-a*a))+local);
  if(!(local>0&&Number.isFinite(local)))throw Error("Invalid band mesh sizing.");
  const f=gmsh.model.mesh.field,tag=f.add("Box");
  for(const [k,v] of Object.entries({XMin:center[0]-half[0],XMax:center[0]+half[0],YMin:center[1]-half[1],YMax:center[1]+half[1],ZMin:center[2]-half[2],ZMax:center[2]+half[2],VIn:local,VOut:maxSize,Thickness:Math.max(p.outerM-p.innerM,2*local)}))f.setNumber(tag,k,v);
  if(collect)collect.push(tag);else f.setAsBackgroundMesh(tag);return local;
 }
 const {local,radius,transition,steps}=bearingFieldSizing(p,maxSize,requested),f=gmsh.model.mesh.field,tags:number[]=[];
 for(const sign of p.mode==="compression"||p.mode==="paired"?[1,-1]:[1]){
  for(let i=0;i<=steps;i++){
   const x=p.lengthM/2-p.footprintLengthM/2+p.footprintLengthM*i/steps,c=p.origin.map((v,k)=>v+x*p.axis[k]+sign*p.outerM*p.normal[k]);
   const tag=f.add("Ball");tags.push(tag);
   for(const [key,value] of Object.entries({XCenter:c[0],YCenter:c[1],ZCenter:c[2],Radius:radius,Thickness:transition,VIn:local,VOut:maxSize}))f.setNumber(tag,key,value);
  }
 }
 if(collect)collect.push(...tags);else{const tag=f.add("Min");f.setNumbers(tag,"FieldsList",tags);f.setAsBackgroundMesh(tag);}return local;
}
