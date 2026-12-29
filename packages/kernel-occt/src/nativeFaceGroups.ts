import {validateAndExpandFaceGroups,type RawFaceGroup,type ValidatedFaceGroupsResult} from "./invariants";
/** Replicad mesh.faceGroups.faceId is the native face hash, NOT a B-Rep ordinal. */
export function normalizeNativeFaceGroups(groups:readonly RawFaceGroup[],hashes:readonly number[],indexCount:number):ValidatedFaceGroupsResult{
 const ordinals=new Map<number,number>();
 for(let i=0;i<hashes.length;i++){const hash=hashes[i];if(!Number.isSafeInteger(hash)||ordinals.has(hash))return {ok:false,triFaceIds:new Uint32Array(Math.floor(indexCount/3)),reason:"Ambiguous native face hash; require per-face triangulation."};ordinals.set(hash,i);}
 if(groups.some(g=>!ordinals.has(g.faceId))||groups.length!==hashes.length)return {ok:false,triFaceIds:new Uint32Array(Math.floor(indexCount/3)),reason:"Native face groups do not cover every B-Rep face."};
 return validateAndExpandFaceGroups(groups.map(g=>({...g,faceId:ordinals.get(g.faceId)!})),indexCount);
}
