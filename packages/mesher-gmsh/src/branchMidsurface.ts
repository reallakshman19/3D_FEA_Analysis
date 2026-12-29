import {crossVec3,dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
/** Exact coaxial analytic projection of original outer cylindrical CAD skin.
 * At the shared host/neck edge enforce both midsurface radii instead of
 * averaged thickness/normal offset, which misses the saddle intersection. */
export function branchMidsurfacePoint(p:CylindricalNozzleMeshProfile,x:Vec3):Vec3{
 const o=p.origin.map((v,i)=>v+p.stationM*p.hostAxis[i]) as Vec3,a=p.hostAxis,b=p.attachmentAxis,c=crossVec3(a,b),q=subVec3(x,o);
 const u=dotVec3(q,a),v=dotVec3(q,b),w=dotVec3(q,c),rho=Math.hypot(v,w),r=Math.hypot(u,w);
 const host=Math.abs(rho-p.hostOuterRadiusM)<1e-6,neck=Math.abs(r-p.attachmentOuterRadiusM)<1e-6;
 const R=p.hostOuterRadiusM-p.hostThicknessM/2,T=p.attachmentOuterRadiusM-p.attachmentThicknessM/2;
 let xx=u,yy=v,zz=w;
 if(host&&neck){xx=u*T/r;zz=w*T/r;if(Math.abs(zz)>R+1e-10)throw Error("No physical branch midsurface saddle");yy=Math.sqrt(Math.max(0,R*R-zz*zz));}
 else if(host){yy=v*R/rho;zz=w*R/rho;}
 else if(neck){xx=u*T/r;zz=w*T/r;}
 else throw Error("Branch shell CAD node not on the qualified exterior host or neck.");
 return o.map((z,i)=>z+xx*a[i]+yy*b[i]+zz*c[i]) as Vec3;
}
