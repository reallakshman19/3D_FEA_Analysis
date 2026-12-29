import {describe,it,expect} from "vitest";
import {normalizeNativeFaceGroups} from "../../../packages/kernel-occt/src/nativeFaceGroups";
describe("Replicad native face hashes are not topology ordinals",()=>{
 it("maps arbitrary native hashes to exact 1-based B-Rep IDs even when mesh groups are reordered",()=>{const r=normalizeNativeFaceGroups([{faceId:89417,start:0,count:3},{faceId:56230241,start:3,count:6}],[56230241,89417],9);expect(r.ok).toBe(true);expect(Array.from(r.triFaceIds)).toEqual([2,1,1])});
 it("refuses hash collision, missing and unrecognized faces rather than guessing",()=>{for(const hashes of [[1,1],[1,2,3],[2,3]])expect(normalizeNativeFaceGroups([{faceId:1,start:0,count:3},{faceId:2,start:3,count:3}],hashes,6).ok).toBe(false)})
});
