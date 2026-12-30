import {shoePad,shoePlateBounds,shoePlates,type FeaMeshSettings,type ShoeDimensions} from "@g3d/core-contracts";
export type StressMesh=Pick<FeaMeshSettings,"preset"|"minElementSizeM"|"maxElementSizeM"|"localJunctionElementSizeM">;
/** Estimated elements up to which the browser solved the checked shoes without running out of memory. */
const MOST={tet10:28_500,shell:64_000};
/** Triangles in the shell grid at junction size `h`. Its lines cross the whole pipe, so every fine line counts twice. */
export function shoeShellElements(d:ShoeDimensions,c:{outerRadiusM:number;wallM:number;lengthM:number},h:number,coarse:number):number{
 const plates=shoePlates(d),b=shoePlateBounds(plates),pad=shoePad(d),wall=c.wallM+(pad?.thicknessM??0),zone=d.weldLegM+1.2*wall,extra=2*zone*(1/Math.min(h,.4*h*wall/c.wallM)-1/h),reach=d.weldLegM+2*c.wallM;
 const lines=(span:number,whole:number,ends:number)=>span/h+Math.max(0,whole-span)/coarse+ends*extra,webs=new Set(plates.filter(a=>a.kind==="web").map(a=>a.zM)).size;
 const nx=lines(Math.max(b.xMax-b.xMin,pad?.lengthM??0)+2*reach,c.lengthM,2),ns=lines(Math.max(b.zMax-b.zMin,pad?.arcWidthM??0)+2*reach,2*Math.PI*c.outerRadiusM,webs);
 return 2*nx*ns+plates.reduce((s,a)=>s+2*(a.lengthM/h+(a.kind==="web"?2*extra:0))*(4+5*Math.log(Math.max(2,d.heightM/h))),0)/2;
}
/** Mesh that brings weld-toe stresses close to the CalculiX reference: 1.15 walls at the welds in Tet10 (1.3 with a
 * pad) and 0.3 in the shell. Plate ends get smaller elements on top of that. A long shoe or a thinned wall would need
 * more elements than the browser can hold at that size, so the size then grows until the mesh fits. The Tet10 count
 * comes from meshes measured on seven shoes. */
export function shoeStressMesh(d:ShoeDimensions,c:{outerRadiusM:number;wallM:number;lengthM:number},analysisWallM:number,shell:boolean):StressMesh{
 const drawn=c.wallM,t=Math.max(analysisWallM,drawn/1.3),pad=Boolean(shoePad(d)),mm=(v:number)=>Math.round(v*2000)/2000,tenth=(v:number)=>Number(v.toFixed(4));
 if(shell){
  const coarse=mm(3.2*drawn);let h=.3*analysisWallM;while(h<coarse&&shoeShellElements(d,{...c,wallM:analysisWallM},h,coarse)>MOST.shell)h*=1.03;
  return {preset:"custom",minElementSizeM:tenth(h/3),maxElementSizeM:coarse,localJunctionElementSizeM:tenth(h)};
 }
 const plateLengthM=shoePlates(d).reduce((s,a)=>s+a.lengthM,0),roomM=drawn*((15_200+134*plateLengthM/drawn+(pad?11_000:0))/MOST.tet10)**(1/1.1);
 return {preset:"custom",minElementSizeM:mm(.65*t),maxElementSizeM:mm(4.3*t),localJunctionElementSizeM:mm(Math.max((pad?1.3:1.15)*t,roomM))};
}
