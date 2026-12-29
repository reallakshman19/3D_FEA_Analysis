import {describe,it,expect} from "vitest";
import {parseSketchCoordinates} from "../src/ui/sketchCoordinates";
describe("Exact visible sketch coordinate entry",()=>{
 it("preserves unit-converted source coordinates",()=>expect(parseSketchCoordinates("0,0\n100,0\n100,50\n0,50","mm")).toEqual([[0,0],[.1,0],[.1,.05],[0,.05]]));
 it("rejects self-intersection, duplicate, blank and bad token",()=>{for(const x of ["0,0\n10,10\n0,10\n10,0","0,0\n10,0\n10,0\n0,10","0,0\n1,1","0,0\nNaN,0\n0,1"])expect(()=>parseSketchCoordinates(x,"mm")).toThrow()});
});
