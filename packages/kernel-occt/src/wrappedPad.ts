import {draw,makeCylinder,Plane,type Shape3D,type SketchInterface} from "replicad";
import type {PrimitiveOp} from "@g3d/core-contracts";
/** Interpolated angular sections follow an offset saddle in developed (arc, axial)
 * coordinates. Oversize loft intersected with an exact outer carrier cylinder;
 * its inner radius overlaps the carrier for a sound union before bore cut. */
export function buildWrappedPad(op:Extract<PrimitiveOp,{kind:"wrapped_pad"}>):Shape3D{
 const {hostOuterRadiusM:R,attachmentRadiusM:r,widthM:w,thicknessM:t,sections:n}=op,Rs=R+t;
 if(!(R>r&&r>0&&w>0&&t>0&&Number.isInteger(n)&&n>=16&&n<=96))throw Error("Invalid wrapped reinforcement dimensions.");
 const sketches:SketchInterface[]=[];
 const inner=R-Math.min(t*.75,R*.05),outer=(Rs+.001)/Math.cos(Math.PI/n);
 // Trim the vanishing-width end by a dimensioned sub-degree section. A 1 µm
 // artificial cap previously forced severely distorted tetrahedra at the tip.
 const end=Math.min(.02,Math.PI/(4*n));
 for(let i=0;i<=n;i++){
  const phi=end+(Math.PI-2*end)*i/n,s=Rs*Math.asin(r*Math.cos(phi)/Rs),x=r*Math.sin(phi),factor=1+w/Math.hypot(s,x),theta=s*factor/Rs,h=x*factor;
  const plane=new Plane([0,0,0],[1,0,0],[0,-Math.sin(theta),Math.cos(theta)]);
  try{const sk=draw([-h,inner]).lineTo([h,inner]).lineTo([h,outer]).lineTo([-h,outer]).close().sketchOnPlane(plane);if(!("loftWith" in sk))throw Error("Expected a single section wire.");sketches.push(sk);}finally{plane.delete();}
 }
 const loft=sketches[0].loftWith(sketches.slice(1),{ruled:false});
 const cap=makeCylinder(Rs,2*(r+w+.01),[-r-w-.01,0,0],[1,0,0]);
 try{const result=loft.intersect(cap);if(!("fuse" in result))throw Error("Wrapped pad intersection did not produce solid.");return result;}finally{loft.delete();cap.delete();}
}
