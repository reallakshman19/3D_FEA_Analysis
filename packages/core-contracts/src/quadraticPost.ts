import type {QuadraticExport,QuadraticRuntimeResult} from "./quadraticResults";
export type QuadraticField="sxx"|"syy"|"szz"|"sxy"|"syz"|"szx"|"u"|"ux"|"uy"|"uz"|"rx"|"ry"|"rz";
export const quadraticFieldUnits=(field:QuadraticField)=>field.startsWith("s")?"MPa":field.startsWith("r")?"N":"mm";
export function quadraticFaceScalars(mesh:QuadraticExport["receipt"]["mesh"],result:QuadraticRuntimeResult,field:QuadraticField){
 const stress=["sxx","syy","szz","sxy","syz","szx"].indexOf(field),comp=field==="u"?-1:["ux","uy","uz","rx","ry","rz"].indexOf(field)%3;
 const fixed=new Set(result.fixedDofs),elementSlot=new Map(Array.from(result.elementIds,(v,i)=>[v-1,i]));
 const nodeValue=(i:number)=>field==="u"?Math.hypot(...result.displacements.slice(3*i,3*i+3))*1000:field.startsWith("r")?(fixed.has(3*i+comp)?result.internalForces[3*i+comp]-result.appliedForces[3*i+comp]:0):result.displacements[3*i+comp]*1000;
 const element=(owner:number)=>{const slot=elementSlot.get(owner);if(slot===undefined)throw Error("Missing element identity");let a=0;const lo=result.gaussOffsets[slot],hi=result.gaussOffsets[slot+1];for(let i=lo;i<hi;i++)a+=result.gauss[12*i+6+stress];return a/(hi-lo)*1e-6};
 return Object.entries(mesh.faces).flatMap(([boundary,faces])=>faces.map(face=>({face,boundary,value:stress>=0?element(face.owner):face.nodes.reduce((a,i)=>a+nodeValue(i),0)/face.nodes.length})));
}
