import {IDENTITY_TRANSFORM,DEFAULT_WORKPLANE_XY_ID,shoePlates,shoePad,shoePartsError,shoeArrangementPlates,shoePlateBounds,shoeBeadError,type ShoeCarrier,type ShoeDimensions,type PrimitiveOp,type SolidNode,type MetadataMap,type Transform3D,type Vec3} from "@g3d/core-contracts";
import {eulerDegToQuat} from "./pvPipingLibrary";
import type {PvComponentSpec} from "./pvPipingTypes";
import {buildShoeBeads} from "./shoeBeads";
const NUMERIC=["webLengthM","webThicknessM","gussetSpanM","gussetThicknessM","gussetSpacingM","heightM","padLengthM","padArcWidthM","padThicknessM","weldLegM"] as const satisfies readonly (keyof ShoeDimensions)[];
const carrierOf=(s:PvComponentSpec):ShoeCarrier=>({outerRadiusM:s.innerDiameterM/2+s.wallThicknessM,wallM:s.wallThicknessM,lengthM:s.lengthM});
export function shoeError(s:PvComponentSpec):string|null{
 return shapeError(s)??(s.kind==="pipe_shoe"&&s.shoe?shoeBeadError(s.shoe,carrierOf(s)):null);
}
function shapeError(s:PvComponentSpec):string|null{
 if(s.kind!=="pipe_shoe")return null;
 const d=s.shoe,r=s.innerDiameterM/2+s.wallThicknessM;
 if(!(s.innerDiameterM>0&&s.wallThicknessM>0&&s.lengthM>0))return "The pipe needs a positive length, and a wall thinner than half its outside diameter.";
 if(d?.arrangement==="PARTS")return shoePartsError(d,carrierOf(s));
 if(d?.arrangement){
  if(!Number.isFinite(r)||r<=0||s.wallThicknessM<=0||!Number.isFinite(d.heightM)||d.heightM<=0||!Number.isFinite(d.weldLegM)||d.weldLegM<0)return "Invalid shoe or carrier dimensions.";
  try{const plates=shoeArrangementPlates(d,d.arrangement),b=shoePlateBounds(plates);if(plates.some(p=>!(p.lengthM>0&&p.thicknessM>0))||b.xMax-b.xMin>=s.lengthM||Math.max(Math.abs(b.zMin),Math.abs(b.zMax))>=.9*(r-s.wallThicknessM/2))return "Unpadded shoe plates must fit the carrier and shell domain.";}catch{return "Invalid unpadded shoe arrangement.";}return null;
 }
 if(!d||!NUMERIC.every(k=>Number.isFinite(d[k]))||!Number.isFinite(r)||r<=0||s.wallThicknessM<=0||Math.min(d.webLengthM,d.webThicknessM,d.gussetSpanM,d.gussetThicknessM,d.gussetSpacingM,d.heightM,d.padLengthM,d.padArcWidthM,d.padThicknessM)<=0)return "All shoe geometry dimensions must be positive.";
 if(d.gussetSpacingM>d.webLengthM||d.gussetSpacingM/2+d.gussetThicknessM/2>d.padLengthM/2||d.padLengthM>s.lengthM||d.padArcWidthM>=Math.PI*r||d.gussetSpanM/2>=r*Math.sin(d.padArcWidthM/(2*r))||d.heightM<=d.padThicknessM||d.weldLegM<0)return "Shoe plates and pad must fit the carrier and web span.";
 return null;
}
export function buildPipeShoeNodes(s:PvComponentSpec,id:string,materialId:string,transform:Transform3D,metadata:MetadataMap){
 const error=shoeError(s);if(error)throw Error(error);
 const d=s.shoe!,ri=s.innerDiameterM/2,ro=ri+s.wallThicknessM,L=s.lengthM,xc=L/2,top=ro+d.heightM,rot=eulerDegToQuat(0,0,-90);
 const nodes:SolidNode[]=[];
 const primitive=(suffix:string,name:string,op:PrimitiveOp,pose:Transform3D=IDENTITY_TRANSFORM)=>{const k=id+suffix;nodes.push({id:k,name,type:"primitive",visible:true,transform:pose,materialId,op,modifiers:[]});return k;};
 const bool=(suffix:string,name:string,booleanOp:"union"|"subtract"|"intersect",operandIds:string[],pose:Transform3D=IDENTITY_TRANSFORM,meta?:MetadataMap)=>{const k=id+suffix;nodes.push({id:k,name,type:"boolean",visible:true,transform:pose,materialId,booleanOp,operandIds,modifiers:[],metadata:meta});return k;};
 const cylinder=(suffix:string,name:string,r:number,l:number)=>primitive(suffix,name,{kind:"cylinder",radiusTop:r,radiusBottom:r,height:l,segments:48},{...IDENTITY_TRANSFORM,position:[xc,0,0],rotation:rot});
 const carrier=cylinder("_carrier","Carrier outer",ro,L),bore=cylinder("_bore","Carrier bore",ri,L+.04);
 const buildPad=()=>{
  const pOuter=cylinder("_pad_cyl","Conformal pad outer",ro+d.padThicknessM,d.padLengthM);
  const theta=d.padArcWidthM/(2*ro),R=2*(ro+d.padThicknessM)/Math.cos(theta);
  const wedge=primitive("_pad_sector","Pad angular boundary",{kind:"extrude",workplaneId:DEFAULT_WORKPLANE_XY_ID,outerLoop2d:[[0,0],[R*Math.cos(theta),-R*Math.sin(theta)],[R*Math.cos(theta),R*Math.sin(theta)]],depth:d.padLengthM},{...IDENTITY_TRANSFORM,position:[xc-d.padLengthM/2,0,0],rotation:[.5,.5,.5,.5]});
  return bool("_pad","Conformal arc-length pad","intersect",[pOuter,wedge]);
 };
 const beads=()=>d.welds?.beads?buildShoeBeads(d,carrierOf(s),{primitive,intersect:(k,name,operands)=>bool(k,name,"intersect",operands)}):[];
 if(d.arrangement){
  const pad=shoePad(d)?[buildPad()]:[];
  const plates=shoePlates(d).map(p=>primitive("_"+p.id,p.id,{kind:"box",size:[p.kind==="web"?p.lengthM:p.thicknessM,top,p.kind==="web"?p.thicknessM:p.lengthM],centered:true},{...IDENTITY_TRANSFORM,position:[xc+p.xM,top/2,p.zM]}));
  const welds=beads(),all=bool("_union",welds.length?"Joined carrier, plates and weld beads":pad.length?"Joined carrier, pad and plates (no weld bead)":"Joined carrier and unpadded plates (no weld bead)","union",[carrier,...pad,...plates,...welds]);
  bool("",s.name,"subtract",[all,bore],transform,metadata);return {rootNodeId:id,nodes};
 }
 const pad=buildPad();
 const plate=(suffix:string,name:string,x:number,length:number,width:number)=>primitive(suffix,name,{kind:"box",size:[length,top,width],centered:true},{...IDENTITY_TRANSFORM,position:[x,top/2,0] as Vec3});
 const web=plate("_web","Shoe longitudinal web",xc,d.webLengthM,d.webThicknessM),g1=plate("_g1","Shoe end gusset A",xc-d.gussetSpacingM/2,d.gussetThicknessM,d.gussetSpanM),g2=plate("_g2","Shoe end gusset B",xc+d.gussetSpacingM/2,d.gussetThicknessM,d.gussetSpanM);
 const all=bool("_union","Joined parent, pad and plate steel (no explicit weld bead)","union",[carrier,pad,web,g1,g2,...beads()]);
 bool("",s.name,"subtract",[all,bore],transform,metadata);
 return {rootNodeId:id,nodes};
}
