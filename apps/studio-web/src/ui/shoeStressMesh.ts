import {parseShoe,shoePad,shoePlateBounds,shoePlates,type FeaMeshSettings,type FeaStudySpec,type ShoeDimensions,type SolidNode} from "@g3d/core-contracts";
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
const SIZES=["preset","minElementSizeM","maxElementSizeM","localJunctionElementSizeM"] as const;
export const PLAIN:StressMesh={preset:"standard",minElementSizeM:undefined,maxElementSizeM:undefined,localJunctionElementSizeM:undefined};
export const sameMesh=(a:Partial<StressMesh>,b:Partial<StressMesh>)=>SIZES.every(k=>a[k]===b[k]);
/** True while the mesh is one the app chose, or the untouched starting one. */
const isAutomatic=(s:FeaMeshSettings)=>s.autoMesh?sameMesh(s,s.autoMesh):sameMesh(s,PLAIN);
/** The stress mesh for this shoe, form and wall. Tet4 is only for quick looks, so it keeps the plain mesh. */
export function shoeMeshFor(node:SolidNode|undefined,study:FeaStudySpec):StressMesh|null{
 const m=node?.metadata;if(m?.pvKind!=="pipe_shoe")return null;
 if(study.meshSettings.formulation==="tet4")return PLAIN;
 const wallM=Number(m.pvWtM);
 try{return shoeStressMesh(parseShoe(m.pvShoe),{outerRadiusM:Number(m.pvIdM)/2+wallM,wallM,lengthM:Number(m.pvLengthM)},study.shoeStudy?.wallM??wallM,study.meshSettings.formulation==="shell_5dof");}catch{return null;}
}
/** Installs a mesh the app chose, unless the user picked another one. */
export function withAutoMesh(study:FeaStudySpec,mesh:StressMesh|null):FeaStudySpec{
 return mesh&&isAutomatic(study.meshSettings)?{...study,meshSettings:{...study.meshSettings,...mesh,autoMesh:mesh}}:study;
}
/** Gives a shoe its stress mesh unless the user picked another one. */
export const withShoeMesh=(node:SolidNode|undefined,study:FeaStudySpec):FeaStudySpec=>withAutoMesh(study,shoeMeshFor(node,study));
/** Settings for another component or study: sizes the app chose for the last one would be wrong for it. */
export function withoutAutoMesh(s:FeaMeshSettings):FeaMeshSettings{
 if(!s.autoMesh)return s;
 const {autoMesh,...rest}=s;return sameMesh(s,autoMesh)?{...rest,...PLAIN}:rest;
}
