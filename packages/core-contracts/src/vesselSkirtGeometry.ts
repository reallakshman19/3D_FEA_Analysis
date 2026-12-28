/** Exact meridian dimensions for a welded cylindrical vessel/skirt junction with a
 * true normal-offset 2:1 ellipsoidal lower head and an explicit solid ring. SI units. */
export interface VesselSkirtDimensions{insideRadiusM:number;shellWallM:number;headWallM:number;skirtInsideRadiusM:number;skirtWallM:number;skirtHeightM:number;junctionDepthM:number;shellLengthM:number}
export function validateVesselSkirtGeometry(s:VesselSkirtDimensions){
 const {insideRadiusM:a,shellWallM:ts,headWallM:th,skirtInsideRadiusM:ri,skirtWallM:t,skirtHeightM:H,junctionDepthM:w,shellLengthM:L}=s;
 if(![a,ts,th,ri,t,H,w,L].every(v=>Number.isFinite(v)&&v>0)||ri<a+th-1e-9||ri>a+ts+2*t||H<4*t)throw Error("Invalid vessel skirt dimensions or overlapping head/skirt. Preserve the explicit connection ring.");
}
export function vesselSkirtRadii(s:VesselSkirtDimensions){return {shellOuter:s.insideRadiusM+s.shellWallM,skirtOuter:s.skirtInsideRadiusM+s.skirtWallM,ringOuter:Math.max(s.insideRadiusM+s.shellWallM,s.skirtInsideRadiusM+s.skirtWallM)};}
/** Independent integral of exact head normal-offset volume plus straight ring/walls. */
export function vesselSkirtVolume(s:VesselSkirtDimensions){
 validateVesselSkirtGeometry(s);
 const a=s.insideRadiusM,b=a/2,t=s.headWallM,{shellOuter,skirtOuter,ringOuter}=vesselSkirtRadii(s),N=1024,h=Math.PI/2/N;
 const f=(phi:number)=>{const c=Math.cos(phi),v=Math.sin(phi),qr=c/a,qz=v/b,n=Math.hypot(qr,qz),dqr=-v/a,dqz=c/b,dn=(qr*dqr+qz*dqz)/n,dNz=dqz/n-qz*dn/(n*n),r=a*c+t*qr/n;return Math.PI*r*r*(b*c+t*dNz);};
 let sum=f(0)+f(Math.PI/2);for(let i=1;i<N;i++)sum+=(i%2?4:2)*f(i*h);
 const head=sum*h/3-2*Math.PI*a*a*b/3;
 return head+Math.PI*((ringOuter**2-a*a)*s.junctionDepthM+(shellOuter**2-a*a)*s.shellLengthM+(skirtOuter**2-s.skirtInsideRadiusM**2)*s.skirtHeightM);
}
export const J1_DIMENSIONS:VesselSkirtDimensions={insideRadiusM:1,shellWallM:.018,headWallM:.018,skirtInsideRadiusM:1.018,skirtWallM:.018,skirtHeightM:3.25,junctionDepthM:.018,shellLengthM:.8085987880277833};
/** Nearest true normal-offset ellipse meridian, not semiaxes a+t,b+t. */
export function normalOffsetEllipseDistance(a:number,b:number,z0:number,t:number,r:number,z:number){
 const f=(p:number)=>{const qr=Math.cos(p)/a,qz=Math.sin(p)/b,n=Math.hypot(qr,qz);return Math.hypot(r-a*Math.cos(p)-t*qr/n,z-z0+b*Math.sin(p)+t*qz/n);};
 let lo=0,hi=Math.PI/2;for(let i=0;i<45;i++){const x=(2*lo+hi)/3,y=(lo+2*hi)/3;if(f(x)<f(y))hi=y;else lo=x;}return Math.min(f((lo+hi)/2),f(0),f(Math.PI/2));
}
/** Independent true inner/outer offset meridian surface area over a sector angle. */
export function vesselSkirtHeadArea(a:number,b:number,t:number,angle:number){
 const N=512,h=Math.PI/2/N,f=(p:number)=>{const c=Math.cos(p),s=Math.sin(p),qr=c/a,qz=s/b,dqr=-s/a,dqz=c/b,n=Math.hypot(qr,qz),dn=(qr*dqr+qz*dqz)/n;
  const r=a*c+t*qr/n,dr=-a*s+t*(dqr/n-qr*dn/(n*n)),dz=-b*c-t*(dqz/n-qz*dn/(n*n));return angle*r*Math.hypot(dr,dz);};
 let sum=f(0)+f(Math.PI/2);for(let i=1;i<N;i++)sum+=(i%2?4:2)*f(i*h);return sum*h/3;
}