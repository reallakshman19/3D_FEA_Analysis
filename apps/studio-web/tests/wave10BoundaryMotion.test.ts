import {describe,it,expect} from "vitest";
import {auditBoundaryMotion} from "../../../packages/mesher-gmsh/src/boundaryMotionAudit";
import type {CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
const profile={hostThicknessM:.01,attachmentThicknessM:.002,hostOuterRadiusM:.1,attachmentOuterRadiusM:.02} as CylindricalNozzleMeshProfile;
const original=new Float64Array([0,0,0,1,0,0,0,1,0,.5,0,.002,.5,.5,0,0,.5,0,0,0,1,1,0,1,0,1,1,.5,0,1,.5,.5,1,0,.5,1]);
describe("W10 whole exterior motion independently checked",()=>{
 it("reports displaced non-cap face even if loading cap retains shape",()=>{const coords=original.slice();coords[3*3+2]=.001;const before=new Map([3,4,5,9,10,11].map(i=>[i,original.slice(i*3,i*3+3)]));const a=auditBoundaryMotion(coords,before,new Map([[4,[0,1,2,3,4,5]],[8,[6,7,8,9,10,11]]]),profile);expect(a.status).toBe("geometry_drift");expect(a.thresholdM).toBeCloseTo(.0001,9);expect(a.faces[0].surfaceTag).toBe(4);expect(a.faces[0].worstPointBeforeM).toEqual([.5,0,.002]);expect(a.faces[0].worstPointAfterM).toEqual([.5,0,.001]);expect(a.faces[0].maxMoveM).toBeCloseTo(.001,10);expect(a.faces[1].maxMoveM).toBe(0);expect(a.faces[0].incidentEdgeM).toBeCloseTo(Math.SQRT2);});
 it("does not certify absent source wall or missing before coordinates",()=>{expect(auditBoundaryMotion(original,new Map(),new Map([[4,[0,1,2,3,4,5]]]),profile).status).toBe("not_verified");expect(auditBoundaryMotion(original,new Map([3,4,5].map(i=>[i,original.slice(i*3,i*3+3)])),new Map([[4,[0,1,2,3,4,5]]])).status).toBe("not_verified");});
});
