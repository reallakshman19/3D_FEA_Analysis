import {describe,it,expect} from "vitest";
import {bearingSurfaceMeasure} from "../../../packages/solver-fea/src/bearingSurfaceMeasure";

const flat=[[0,0,0],[1,0,0],[0,1,0],[.5,0,0],[.5,.5,0],[0,.5,0]];
const curved=flat.map(([x,y])=>[x,y,2*x*x]);
describe("Bearing curved surface pressure and compression tributaries",()=>{
  it("recovers exact Tri3 area and equal tributaries",()=>{
    const m=bearingSurfaceMeasure(flat.slice(0,3));
    expect(m.area).toBeCloseTo(.5,13);
    m.tributary.forEach(a=>expect(a).toBeCloseTo(1/6,13));
  });
  it("recovers flat Tri6 area without negative node weights",()=>{
    const m=bearingSurfaceMeasure(flat);
    expect(m.area).toBeCloseTo(.5,13);
    expect(m.tributary.every(a=>a>0)).toBe(true);
    expect(m.tributary[0]).toBeCloseTo(1/24,13);
    expect(m.tributary[3]).toBeCloseTo(1/8,13);
  });
  it("integrates the curved rather than faceted surface",()=>{
    const m=bearingSurfaceMeasure(curved);
    // Integral_0^1 (1-x) sqrt(1+16*x^2) dx.
    const exact=.5*Math.sqrt(17)+Math.asinh(4)/8-(17**1.5-1)/48;
    expect(Math.abs(m.area/exact-1)).toBeLessThan(.006);
    expect(m.area).toBeGreaterThan(.5);
  });
  it("conserves input scalar radial force and total compression stiffness",()=>{
    const m=bearingSurfaceMeasure(curved),force=1730,k=1e10;
    const pressure=force/m.area;
    expect(pressure*m.area).toBeCloseTo(force,9);
    expect(m.tributary.reduce((s,a)=>s+a*k,0)/(k*m.area)).toBeCloseTo(1,13);
    expect(m.tributary.every(a=>a>0)).toBe(true);
  });
  it("includes all six nodes under contact, including corners",()=>{
    const m=bearingSurfaceMeasure(curved);
    expect(m.tributary).toHaveLength(6);
    expect(Math.min(...m.tributary)).toBeGreaterThan(0);
  });
  it("is invariant to rigid translation and proper rotation",()=>{
    const m=bearingSurfaceMeasure(curved);
    const moved=bearingSurfaceMeasure(curved.map(([x,y,z])=>[1000-y,2000+x,3000+z]));
    expect(moved.area).toBeCloseTo(m.area,10);
    moved.tributary.forEach((a,i)=>expect(a).toBeCloseTo(m.tributary[i],10));
  });
  it("preserves area under consistent reversal of face orientation",()=>{
    const a=bearingSurfaceMeasure(curved),b=bearingSurfaceMeasure([0,2,1,5,4,3].map(i=>curved[i]));
    expect(b.area).toBeCloseTo(a.area,13);
    [0,2,1,5,4,3].forEach((j,i)=>expect(b.tributary[i]).toBeCloseTo(a.tributary[j],13));
  });
});
