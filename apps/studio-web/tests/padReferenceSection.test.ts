import {describe,it} from "vitest";
import assert from "node:assert/strict";
import {externalPadSection,externalPadSectionNote} from "../../../packages/mesher-gmsh/src/padReferenceSection";

const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<=1e-12*Math.max(1e-9,Math.abs(b)));
describe("external homogeneous pad geometric section receipt",()=>{
  const T=.010,h=.006,s=externalPadSection(T,h);
  it("locates the neutral-axis shift independently from two material strips",()=>{
    near(s.centroidOffsetM,h*(T/2+h/2)/(T+h));
    near(s.thicknessM,T+h);
  });
  it("computes the first moment by actual strip boundaries",()=>{
    near(s.firstMomentM2,((T/2+h)**2-(-T/2)**2)/2);
    assert.ok(s.firstMomentM2>0);
  });
  it("computes actual host-reference second moment by direct integration",()=>{
    near(s.hostReferenceSecondMomentM3,((T/2+h)**3-(-T/2)**3)/3);
    assert.ok(s.hostReferenceSecondMomentM3>s.centroidSecondMomentM3);
  });
  it("computes neutral-axis second moment independently from both strip moments",()=>{
    near(s.centroidSecondMomentM3,T**3/12+T*s.centroidOffsetM**2+h**3/12+h*(T/2+h/2-s.centroidOffsetM)**2);
    near(s.referenceInertiaRatio,s.hostReferenceSecondMomentM3/s.centroidSecondMomentM3);
  });
  it("returns the actual unpadded homogeneous section without coupling",()=>{
    const q=externalPadSection(T,0);
    near(q.firstMomentM2,0);near(q.centroidOffsetM,0);near(q.referenceInertiaRatio,1);
  });
  it("the dimensionless ratio is invariant to units and grows with external pad thickness",()=>{
    const scaled=externalPadSection(T*10,h*10),thicker=externalPadSection(T,h*2);
    near(s.referenceInertiaRatio,scaled.referenceInertiaRatio);
    near(scaled.hostReferenceSecondMomentM3,1000*s.hostReferenceSecondMomentM3);
    assert.ok(thicker.referenceInertiaRatio>s.referenceInertiaRatio);
  });
  it("discloses the actual section reference and does not report compliance correction",()=>{
    const note=externalPadSectionNote(T,h);
    assert.match(note,/3\.000 mm outside/);assert.match(note,/1\.4219/);
    assert.match(note,/not a predicted stiffness or compliance ratio/);assert.match(note,/Tet10/);
  });
});
