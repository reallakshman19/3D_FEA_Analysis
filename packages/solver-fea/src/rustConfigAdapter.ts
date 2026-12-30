import {buildBearingConfig} from "./bearingConfig";
import {harmonicAxialDatum,harmonicPressureConfig} from "./harmonicCylinderConfig";
import {cylindricalConstraint} from "./cylindricalConstraint";
import {SHOE_FORCE_ID,SHOE_MOMENT_ID,crossVec3,subVec3,normalOffsetEllipseDistance,cylinderBucklingPressure} from "@g3d/core-contracts";
import type {
  FeaStudySpec,
  Generic3dDocument,
  PhysicalGroupSet,
  TopoEntityRef,
  Vec3,
  VolumeMeshPayload,
} from "@g3d/core-contracts";
import { resolveStudyMaterial } from "./memoryEstimator";

export function matchGroups(targets: readonly TopoEntityRef[], mesh: VolumeMeshPayload, requiredFor?: string): PhysicalGroupSet[] {
  const out: PhysicalGroupSet[] = [];
  const seen = new Set<number | PhysicalGroupSet>();
  const addGroup = (group: PhysicalGroupSet) => {
    const key = requiredFor === undefined ? group.tag : group;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(group);
    }
  };
  for (const t of targets) {
    const fKey = `face_${t.entityId}`;
    const nfKey = `${t.nodeId}:face_${t.entityId}`;
    const parts = t.signature?.split("|") ?? [];
    const tol = parts.find(p=>p.startsWith("tol:"));
    const groups = mesh.physicalGroups.filter(g => {
      if (g.name === fKey || g.name === nfKey) return true;
      if (tol !== undefined) return false;
      // Physical group tags can repeat a CAD face ID without representing that face.
      return g.name === t.signature || (requiredFor === undefined && g.tag === t.entityId);
    });
    if (requiredFor !== undefined && tol === undefined && (groups.length !== 1 || !groups[0].nodeIndices.length)) {
      throw new Error(`${requiredFor} has a missing, ambiguous or empty mesh target for face ${t.entityId}.`);
    }
    // Generated benchmark targets must be mapped, unique, and planar.
    // Dropping an unmatched support or wrench silently is not a valid solve.
    if (tol !== undefined) {
      const tolerance=Number(tol.slice(4));
      const point=parts.find(p=>p.startsWith("pt:"))?.slice(3).split(",").map(Number);
      const normal=parts.find(p=>p.startsWith("n:"))?.slice(2).split(",").map(Number);
      const nlen=normal?.length===3?Math.hypot(...normal):0;
      if (groups.length!==1 || groups[0].nodeIndices.length<3 || !Number.isFinite(tolerance) || tolerance<=0 ||
          point?.length!==3 || normal?.length!==3 || !point.every(Number.isFinite) || !normal.every(Number.isFinite) || nlen<1e-9) {
        throw new Error(`Qualified benchmark face ${fKey} is missing, ambiguous or invalid.`);
      }
      const footprint=groups[0].qualifiedFootprint;
      if(footprint){
        const tip=parts.find(p=>p.startsWith("attachmentTip:"))?.slice(14).split(",").map(Number);
        if(!mesh.shellMeta?.isShellMesh||tip?.length!==3||!tip.every(Number.isFinite)||!Number.isFinite(footprint.areaM2)||footprint.areaM2<=0||!footprint.centroid.every(Number.isFinite)||Math.hypot(...tip.map((x,i)=>x-footprint.tipCenter[i]))>1e-6)throw Error("Invalid equivalent footprint wrench mapping.");
        addGroup(groups[0]);
        continue;
      }
      const ellipseTol=Number(parts.find(p=>p.startsWith("profile_tol:"))?.slice(12)??tolerance);
      const ellipse=parts.find(p=>p.startsWith("profile_ellipse:"))?.slice(16).split(",").map(Number);
      const physicalCylinder=parts.find(p=>p.startsWith("cylinder_surface:"))?.slice(17);
      const cyl=parts.find(p=>p.startsWith("cylinder:"))?.slice(9).split(",").map(Number);
      const axis=parts.find(p=>p.startsWith("axis:"))?.slice(5).split(",").map(Number);
      const origin=parts.find(p=>p.startsWith("origin:"))?.slice(7).split(",").map(Number);
      const alen=axis?.length===3?Math.hypot(...axis):0;
      if(cyl&&(!axis||!origin||origin.length!==3||(cyl.length<2||cyl.length>3)||!cyl.every(x=>Number.isFinite(x)&&x>0)||!origin.every(Number.isFinite)||!Number.isFinite(alen)||alen<1e-9))throw Error("Invalid qualified cylinder target.");
      if(physicalCylinder!==undefined&&(!axis||!origin||axis.length!==3||origin.length!==3||!axis.every(Number.isFinite)||!origin.every(Number.isFinite)||!(alen>1e-9)||!Number.isFinite(Number(physicalCylinder))||Number(physicalCylinder)<=0||mesh.shellMeta?.isShellMesh))throw Error("Invalid physical solid cylindrical surface target.");
      if(ellipse&&(!axis||!origin||ellipse.length!==4||ellipse.some(x=>!Number.isFinite(x))||ellipse[0]<=0||ellipse[1]<=0||ellipse[3]<0||!Number.isFinite(ellipseTol)||ellipseTol<=0||ellipseTol>tolerance||!(alen>1e-9)||mesh.shellMeta?.isShellMesh))throw Error("Invalid physical ellipse profile target.");
      const witness=groups[0].qualifiedCylinder;
      if(cyl&&mesh.shellMeta?.isShellMesh){
        const outer=cyl.slice(1).map(r=>2*r-cyl[0]),tol=Math.max(1e-7,(outer[0]-cyl[0])*1e-3);
        let maxT=mesh.shellMeta.defaultThicknessM;for(const t of mesh.shellMeta.elementThicknessesM??[])maxT=Math.max(maxT,t);
        if(!witness||Math.abs(witness.innerRadiusM-cyl[0])>tol||witness.outerRadiiM.length!==outer.length||outer.some((r,i)=>Math.abs(r-witness.outerRadiiM[i])>tol)||witness.maxDeviationM>tol||witness.maxOffsetM>maxT/2+tol)throw Error("Qualified shell pressure target has no valid original cylinder witness.");
      }
      for (const node of groups[0].nodeIndices) {
        const i=node*3;
        const plane=Math.abs((mesh.nodeCoordsF64[i]-point[0])*normal[0]+(mesh.nodeCoordsF64[i+1]-point[1])*normal[1]+(mesh.nodeCoordsF64[i+2]-point[2])*normal[2])/nlen;
        if(ellipse&&axis&&origin){
          const v=Array.from(mesh.nodeCoordsF64.subarray(i,i+3)).map((x,k)=>x-origin[k]),z=v.reduce((sum,x,k)=>sum+x*axis[k]/alen,0),r=Math.hypot(...v.map((x,k)=>x-z*axis[k]/alen));
          if(!Number.isFinite(r)||normalOffsetEllipseDistance(ellipse[0],ellipse[1],ellipse[2],ellipse[3],r,z)>ellipseTol)throw Error("Physical head face "+fKey+" deviates from declared normal-offset ellipse.");
        }else if(physicalCylinder!==undefined&&axis&&origin){
          const v=Array.from(mesh.nodeCoordsF64.subarray(i,i+3)).map((x,k)=>x-origin[k]),a=v.reduce((sum,x,k)=>sum+x*axis[k]/alen,0);
          const radius=Math.hypot(...v.map((x,k)=>x-a*axis[k]/alen));
          if(!Number.isFinite(radius)||Math.abs(radius-Number(physicalCylinder))>tolerance)throw Error("Physical cylinder "+fKey+" is off its declared radius.");
        }else if(cyl&&axis&&origin){
          const v=[mesh.nodeCoordsF64[i]-origin[0],mesh.nodeCoordsF64[i+1]-origin[1],mesh.nodeCoordsF64[i+2]-origin[2]];
          const a=(v[0]*axis[0]+v[1]*axis[1]+v[2]*axis[2])/alen;
          const radius=Math.hypot(...v.map((x,k)=>x-a*axis[k]/alen));
          const min=mesh.shellMeta?.isShellMesh?cyl[1]:cyl[0],max=mesh.shellMeta?.isShellMesh?(cyl[2]??min):min;
          if(!Number.isFinite(radius)||(mesh.shellMeta?.isShellMesh&&witness?Math.min(...(witness.sourceSurface==="inner"?[witness.innerRadiusM]:witness.outerRadiiM).map(r=>Math.abs(radius-r)))>witness.maxOffsetM+tolerance:radius<min-tolerance||radius>max+tolerance))throw Error(`Qualified wetted face ${fKey} is off the declared cylinder.`);
        }else if (!Number.isFinite(plane) || plane>tolerance) throw new Error(`Qualified benchmark face ${fKey} is off its declared plane.`);
      }
    }
    groups.forEach(addGroup);
  }
  return out;
}

function collectSurfaceTris(groups: readonly PhysicalGroupSet[], mesh: VolumeMeshPayload): { surface_tris: number[]; nodes_per_tri: 3 | 6 } {
  const surface_tris: number[] = [];
  let nodes_per_tri: 3 | 6 = 3;
  for (const g of groups) {
    if (g.surfaceTris && g.surfaceTris.length > 0 && g.nodesPerSurfaceTri) {
      nodes_per_tri = g.nodesPerSurfaceTri;
      for (let i = 0; i < g.surfaceTris.length; i += 1) surface_tris.push(g.surfaceTris[i]);
    } else if (g.boundaryTriIds) {
      for (let i = 0; i < g.boundaryTriIds.length; i += 1) {
        const b = g.boundaryTriIds[i] * 3;
        surface_tris.push(mesh.boundaryTriIndices[b], mesh.boundaryTriIndices[b + 1], mesh.boundaryTriIndices[b + 2]);
      }
    }
  }
  return { surface_tris, nodes_per_tri };
}

function requireFaceGroups(targets: readonly TopoEntityRef[], mesh: VolumeMeshPayload, targetNodeId: string, action: string): PhysicalGroupSet[] {
  if (!targets.length || targets.some(target => target.kind !== "face" || target.nodeId !== targetNodeId)) {
    throw new Error(`${action} must reference a face on the meshed analysis body.`);
  }
  return matchGroups(targets, mesh, action);
}

function requireSurfaceTriangles(groups: readonly PhysicalGroupSet[], mesh: VolumeMeshPayload, action: string) {
  const surfaces = groups.map(group => collectSurfaceTris([group], mesh));
  const width = mesh.shellMeta?.isShellMesh ? 3 : surfaces[0].nodes_per_tri;
  const nodeCount = mesh.nodeCoordsF64.length / 3;
  const invalid = surfaces.findIndex(({ surface_tris, nodes_per_tri }) =>
    !surface_tris.length || nodes_per_tri !== width || surface_tris.length % width !== 0 ||
    surface_tris.some(node => !Number.isInteger(node) || node < 0 || node >= nodeCount));
  if (invalid !== -1) {
    throw new Error(`${action} has no compatible surface triangles on ${groups[invalid].name}.`);
  }
  return { surface_tris: surfaces.flatMap(surface => surface.surface_tris), nodes_per_tri: width };
}

function estimateGroupNormal(groups: readonly PhysicalGroupSet[], mesh: VolumeMeshPayload): Vec3 {
  let nx = 0, ny = 0, nz = 0;
  for (const g of groups) {
    if (g.averageNormal) {
      nx += g.averageNormal[0]; ny += g.averageNormal[1]; nz += g.averageNormal[2];
    } else if (g.boundaryTriIds) {
      const c = mesh.nodeCoordsF64;
      for (let i = 0; i < g.boundaryTriIds.length; i += 1) {
        const b = g.boundaryTriIds[i] * 3;
        const p0 = mesh.boundaryTriIndices[b] * 3, p1 = mesh.boundaryTriIndices[b + 1] * 3, p2 = mesh.boundaryTriIndices[b + 2] * 3;
        const ux = c[p1] - c[p0], uy = c[p1 + 1] - c[p0 + 1], uz = c[p1 + 2] - c[p0 + 2];
        const vx = c[p2] - c[p0], vy = c[p2 + 1] - c[p0 + 1], vz = c[p2 + 2] - c[p0 + 2];
        nx += uy * vz - uz * vy; ny += uz * vx - ux * vz; nz += ux * vy - uy * vx;
      }
    }
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-12 ? [nx / len, ny / len, nz / len] : [0, 1, 0];
}

function buildConstraintsList(study: FeaStudySpec, mesh: VolumeMeshPayload, targetNodeId: string): unknown[] {
  const constraints: unknown[] = [];
  for (const c of study.constraints) {
    const support = `Support "${c.id}"`;
    const groups = requireFaceGroups(c.targets, mesh, targetNodeId, support);
    const nodeIndices = Array.from(new Set(groups.flatMap((g) => Array.from(g.nodeIndices))));
    if (nodeIndices.some(node => node >= mesh.nodeCoordsF64.length / 3)) {
      throw new Error(`${support} references mesh nodes outside the analysis mesh.`);
    }
    if(c.kind==="rigid_ring"){constraints.push({kind:"rigid_ring",node_indices:nodeIndices});}
    else if (c.kind === "fixed") {
      constraints.push({ kind: "fixed", node_indices: nodeIndices });
    } else if (c.kind === "sliding") {
      constraints.push({ kind: "sliding_plane", node_indices: nodeIndices, normal: c.normalOverride ?? estimateGroupNormal(groups, mesh) });
    } else if (c.kind === "cylindrical") {
      if(c.fixMeridionalSlope&&study.analysisType!=="linear_static"&&study.analysisType!=="coupled_thermal_static")throw Error("Directional shell slope restraint is qualified only for static or coupled thermal-static shell FE.");
      constraints.push(...cylindricalConstraint(c,mesh,nodeIndices));
    } else if (c.kind === "prescribed") {
      constraints.push({ kind: "prescribed_displacement", node_indices: nodeIndices, direction: c.direction, value_m: c.valueM });
    } else if (c.kind === "elastic") {
      const { surface_tris, nodes_per_tri } = requireSurfaceTriangles(groups, mesh, support);
      constraints.push({ kind: "elastic_foundation", surface_tris, nodes_per_tri, stiffness_n_m3: c.stiffnessNm3 });
    } else {
      throw new Error(`${support} requires a configured bearing contact study.`);
    }
  }
  return [...constraints,...harmonicAxialDatum(study.bucklingCylinder?{...study,harmonicCylinder:{...study.bucklingCylinder,waves:2}}:study,mesh)];
}

export function buildRustSolveConfig(
  doc: Generic3dDocument,
  study: FeaStudySpec,
  mesh: VolumeMeshPayload,
  thermalFieldF64?: Float64Array
) {
  const { props, targetNodeId } = resolveStudyMaterial(doc, study);
  const bearing=study.bearingStudy?buildBearingConfig(study,mesh):undefined;
  const loads: unknown[] = [];
  for (const l of bearing||study.bucklingCylinder?[]:study.loads) {
    if (l.kind === "gravity") { loads.push({ kind: "gravity", acceleration_m_s2: l.accelerationMs2 }); continue; }
    const load = `Load "${l.id}"`;
    const groups = requireFaceGroups(l.targets, mesh, targetNodeId, load);
    if(l.id==="harmonic_cylinder_pressure"){if(groups.length!==1||l.kind!=="pressure")throw Error("Harmonic pressure needs one qualified cylinder");loads.push(harmonicPressureConfig(study,groups[0],mesh));continue;}
    const { surface_tris, nodes_per_tri } = requireSurfaceTriangles(groups, mesh, load);
    if (l.kind === "pressure") loads.push({ kind: "pressure", surface_tris, nodes_per_tri, pressure_pa: l.pressurePa });
    else if(l.kind==="force"&&study.shoeStudy&&l.id===SHOE_FORCE_ID&&groups[0]?.qualifiedShoeFootprint){
      const g=groups[0].qualifiedShoeFootprint,r=g.sourcePoint.map((v,k)=>v-g.centroid[k]),f=l.vectorN;
      loads.push({kind:"force_and_moment",surface_tris,nodes_per_tri,force_n:f,moment_nm:[r[1]*f[2]-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]-r[1]*f[0]]});
    } else if (l.kind === "force") loads.push({ kind: "total_face_force", surface_tris, nodes_per_tri, force_n: l.vectorN });
    else if (l.kind === "wrench") loads.push({ kind: "force_and_moment", surface_tris, nodes_per_tri, force_n: l.forceN, moment_nm: l.momentNm });
  }

  if(study.bucklingCylinder){
    const b=study.bucklingCylinder,g=mesh.physicalGroups.find(g=>g.name==="face_930003"),ro=2*b.meanRadiusM-b.surfaceRadiusM;
    if(!g?.surfaceTris?.length||mesh.shellMeta?.isShellMesh)throw Error("Missing physical outer solid cylinder face for buckling.");
    for(const i of g.nodeIndices){const v=Array.from(mesh.nodeCoordsF64.slice(3*i,3*i+3)).map((x,k)=>x-b.origin[k]),x=v.reduce((a,u,k)=>a+u*b.axis[k],0),r=Math.hypot(...v.map((u,k)=>u-x*b.axis[k]));if(Math.abs(r-ro)>Math.max(1e-6,(ro-b.surfaceRadiusM)*.1))throw Error("Buckling pressure must bind the true outer cylindrical surface.");}
    loads.push({kind:"pressure",surface_tris:Array.from(g.surfaceTris),nodes_per_tri:g.nodesPerSurfaceTri??3,pressure_pa:cylinderBucklingPressure(b).solidPressurePa});
  }
  return {
    element_type: mesh.elementType,
    material: {
      youngs_modulus_pa: props.youngsModulusPa,
      poissons_ratio: props.poissonsRatio,
      density_kg_m3: props.densityKgM3,
      yield_strength_pa: props.yieldStrengthPa,
      strength_knockdown: props.isAnisotropicFdm ? (props.zAxisStrengthFactor ?? 0.65) : null,
    },
    constraints: bearing?.constraints??buildConstraintsList(study, mesh, targetNodeId),
    loads:bearing?.loads??loads,
    thermal_field: thermalFieldF64
      ? {
          thermal_expansion_coeff: props.thermalExpansionCoeff ?? 23.1e-6,
          reference_temp: study.thermalSettings?.referenceTempC ?? 20.0,
          nodal_temperatures: Array.from(thermalFieldF64),
        }
      : null,
    num_threads: null,
  };
}

function collectEdgeSegments(groups: readonly PhysicalGroupSet[]): number[] {
  const segs: number[] = [];
  for (const g of groups) {
    if (g.edgeSegments) for (let i = 0; i < g.edgeSegments.length; i += 1) segs.push(g.edgeSegments[i]);
  }
  return segs;
}

/** The solver spreads a moment as forces along the loaded edges. Forces on one straight
 * line have no moment about that line, and it would be dropped without a word. */
function assertEdgeCarriesMoment(segments: readonly number[], xyz: Float64Array, moment: Vec3, load: string): void {
  const size = Math.hypot(...moment), at = (i: number): Vec3 => [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]];
  if (!(size > 0) || !segments.length) return;
  const from = at(segments[0]);
  let far: Vec3 = [0, 0, 0];
  for (const i of segments) { const d = subVec3(at(i), from); if (Math.hypot(...d) > Math.hypot(...far)) far = d; }
  const length = Math.hypot(...far), line = far.map(v => v / length) as Vec3;
  if (segments.some(i => Math.hypot(...crossVec3(line, subVec3(at(i), from))) > 1e-6 * length)) return;
  if (Math.abs(line.reduce((s, v, k) => s + v * moment[k], 0)) > 1e-9 * size) throw new Error(`${load} turns a single straight shell edge about itself, which shell FE cannot carry. Use 3D Solid Tet10.`);
}

export function buildRustGeneralShellConfig(
  doc: Generic3dDocument,
  study: FeaStudySpec,
  mesh: VolumeMeshPayload
) {
  const { props, targetNodeId } = resolveStudyMaterial(doc, study);
  const bearing=study.bearingStudy?buildBearingConfig(study,mesh):undefined;
  const loads: unknown[] = [];
  for (const l of bearing||study.bucklingCylinder?[]:study.loads) {
    if (l.kind === "gravity") { loads.push({ kind: "gravity", acceleration_m_s2: l.accelerationMs2 }); continue; }
    const load = `Load "${l.id}"`;
    const groups = requireFaceGroups(l.targets, mesh, targetNodeId, load);
    if(l.id==="harmonic_cylinder_pressure"){if(groups.length!==1||l.kind!=="pressure")throw Error("Harmonic pressure needs one qualified cylinder");loads.push(harmonicPressureConfig(study,groups[0],mesh));continue;}
    if (l.kind === "pressure") {
      for (const g of groups) {
        const { surface_tris } = requireSurfaceTriangles([g], mesh, load);
        loads.push({
          kind: "pressure",
          surface_tris,
          pressure_pa: l.pressurePa,
          along_normal: Boolean(g.shellOutwardPressure),
          reference_coords: g.qualifiedCylinder?.sourceSurface==="inner"&&mesh.shellMeta?.pressureReferenceCoordsF64?Array.from(mesh.shellMeta.pressureReferenceCoordsF64):null,
        });
      }
    } else if (l.kind === "force" || l.kind === "wrench") {
      const usesSurface = groups.some(g => g.surfaceTris?.length || g.boundaryTriIds?.length);
      const surface_tris = usesSurface ? requireSurfaceTriangles(groups, mesh, load).surface_tris : [];
      const edge_segments = usesSurface ? [] : collectEdgeSegments(groups);
      if (!usesSurface && groups.some(g => !g.edgeSegments?.length || g.edgeSegments.length % 2 !== 0 ||
        g.edgeSegments.some(node => node >= mesh.nodeCoordsF64.length / 3))) {
        throw new Error(`Load "${l.id}" has no compatible shell edge segments on one or more targets.`);
      }
      if (l.kind === "force") {
        loads.push({ kind: "total_face_force", surface_tris, edge_segments, force_n: l.vectorN });
      } else {
        const footprint=groups.find(g=>g.qualifiedFootprint)?.qualifiedFootprint;
        if(footprint&&groups.length!==1)throw Error("Equivalent footprint wrench requires a single explicit target.");
        if(!usesSurface&&l.id===SHOE_MOMENT_ID)assertEdgeCarriesMoment(edge_segments,mesh.nodeCoordsF64,l.momentNm,load);
        const delta=footprint?crossVec3(subVec3(footprint.tipCenter,footprint.centroid),l.forceN):[0,0,0];
        loads.push({ kind: "force_and_moment", surface_tris, edge_segments, force_n: l.forceN, moment_nm: l.momentNm.map((m,i)=>m+delta[i]) });
      }
    }
  }
  if(study.bucklingCylinder){
    const g=mesh.physicalGroups.find(g=>g.name==="face_930003");
    if(!g?.surfaceTris?.length||!mesh.shellMeta?.isShellMesh)throw Error("Buckling requires qualified cylinder shell skin.");
    loads.splice(0,loads.length,{kind:"pressure",surface_tris:Array.from(g.surfaceTris),pressure_pa:cylinderBucklingPressure(study.bucklingCylinder).shellPressurePa,along_normal:false});
  }
  return {
    default_thickness_m: study.meshSettings.shellThicknessM ?? mesh.shellMeta?.defaultThicknessM ?? 0.012,
    element_thicknesses_m: mesh.shellMeta?.elementThicknessesM ? Array.from(mesh.shellMeta.elementThicknessesM) : null,
    material: {
      youngs_modulus_pa: props.youngsModulusPa,
      poissons_ratio: props.poissonsRatio,
      density_kg_m3: props.densityKgM3,
      yield_strength_pa: props.yieldStrengthPa,
      strength_knockdown: props.isAnisotropicFdm ? (props.zAxisStrengthFactor ?? 0.65) : null,
    },
    constraints: bearing?.constraints??buildConstraintsList(study, mesh, targetNodeId),
    loads:bearing?.loads??loads,
  };
}

export function buildRustModalConfig(doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload) {
  const { props, targetNodeId } = resolveStudyMaterial(doc, study);
  if(study.constraints.some(c=>c.kind==="rigid_ring"))throw Error("Rigid-ring modal reduction not yet qualified.");
  return {
    element_type: mesh.elementType,
    material: {
      youngs_modulus_pa: props.youngsModulusPa,
      poissons_ratio: props.poissonsRatio,
      density_kg_m3: props.densityKgM3,
      yield_strength_pa: props.yieldStrengthPa,
      strength_knockdown: null,
    },
    constraints: buildConstraintsList(study, mesh, targetNodeId),
    num_modes: study.modalSettings?.numModes ?? 6,
    shift_omega_sq: study.modalSettings?.shiftOmegaSq ?? 0.0,
    max_iterations: 40,
    rel_tol: 1e-7,
    num_threads: null,
  };
}

export function buildRustThermalConfig(doc: Generic3dDocument, study: FeaStudySpec, mesh: VolumeMeshPayload) {
  const { props } = resolveStudyMaterial(doc, study);
  const boundaries: unknown[] = [];
  for (const bc of study.thermalSettings?.boundaries ?? []) {
    const groups = matchGroups(bc.targets, mesh);
    if (groups.length === 0) continue;
    if (bc.kind === "fixed_temp") {
      const nodeIndices = Array.from(new Set(groups.flatMap((g) => Array.from(g.nodeIndices))));
      boundaries.push({ kind: "fixed_temperature", node_indices: nodeIndices, temperature: bc.temperatureC });
    } else if (bc.kind === "convection") {
      const { surface_tris, nodes_per_tri } = collectSurfaceTris(groups, mesh);
      boundaries.push({ kind: "convection", surface_tris, nodes_per_tri, h_w_m2k: bc.hWm2K, ambient_temp: bc.ambientTempC });
    } else if (bc.kind === "heat_flux") {
      const { surface_tris, nodes_per_tri } = collectSurfaceTris(groups, mesh);
      boundaries.push({ kind: "heat_flux", surface_tris, nodes_per_tri, flux_w_m2: bc.fluxWm2 });
    }
  }
  return {
    element_type: mesh.elementType,
    conductivity_w_mk: study.radialThermal?.conductivityWmK ?? props.thermalConductivityWmK ?? 50.0,
    volumetric_heat_w_m3: study.thermalSettings?.volumetricHeatWm3 ?? null,
    boundaries,
    num_threads: null,
  };
}

export function buildRustShellNozzleConfig(doc: Generic3dDocument, study: FeaStudySpec) {
  const { props } = resolveStudyMaterial(doc, study);
  const sh = study.shellNozzleSettings;
  if (!sh) throw new Error("shellNozzleSettings are required for shell_nozzle analysis.");
  return {
    attachmentKind: sh.attachmentKind,
    shellOdM: sh.shellOdM,
    shellThicknessM: sh.shellThicknessM,
    corrosionAllowanceM: sh.corrosionAllowanceM,
    cylinderLengthM: sh.cylinderLengthM,
    attachmentStationM: sh.attachmentStationM,
    attachmentAngleDeg: sh.attachmentAngleDeg,
    attachmentOdM: sh.attachmentOdM,
    lugWidthAroundM: sh.lugWidthAroundM ?? null,
    lugLengthAlongM: sh.lugLengthAlongM ?? null,
    padOdM: sh.padOdM ?? null,
    padThicknessM: sh.padThicknessM ?? null,
    elasticModulusPa: props.youngsModulusPa,
    poissonsRatio: props.poissonsRatio,
    yieldStrengthPa: props.yieldStrengthPa,
    strengthKnockdown: props.isAnisotropicFdm ? (props.zAxisStrengthFactor ?? 0.65) : null,
    wrcLoads: sh.wrcLoads,
    patchDivisions: 16,
    rings: 10,
    plugFactor: sh.attachmentKind === "lug" ? 4.0 : 10.0,
    runConvergence: sh.runConvergence ?? true,
    designPressurePa: sh.designPressurePa??0,
  };
}
