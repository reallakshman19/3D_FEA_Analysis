use crate::frames::{cross3, norm3};

/// 6-point symmetric degree-4 Dunavant quadrature on the reference triangle (sum w = 0.5).
const A1: f64 = 0.816847572980459;
const B1: f64 = 0.091576213509771;
const W1: f64 = 0.054975871827661;

const A2: f64 = 0.108103018168070;
const B2: f64 = 0.445948490915965;
const W2: f64 = 0.1116907948390055;

const TRI_GAUSS_6: [[f64; 3]; 6] = [
    [A1, B1, W1],
    [B1, A1, W1],
    [B1, B1, W1],
    [A2, B2, W2],
    [B2, A2, W2],
    [B2, B2, W2],
];

fn eval_surface_tri(
    r: f64,
    s: f64,
    nodes_per_tri: usize,
    n: &mut [f64; 6],
    dr: &mut [f64; 6],
    ds: &mut [f64; 6],
) {
    let l0 = 1.0 - r - s;
    let l1 = r;
    let l2 = s;

    if nodes_per_tri == 3 {
        n[0] = l0;
        n[1] = l1;
        n[2] = l2;
        dr[0] = -1.0;
        dr[1] = 1.0;
        dr[2] = 0.0;
        ds[0] = -1.0;
        ds[1] = 0.0;
        ds[2] = 1.0;
    } else {
        n[0] = l0 * (2.0 * l0 - 1.0);
        n[1] = l1 * (2.0 * l1 - 1.0);
        n[2] = l2 * (2.0 * l2 - 1.0);
        n[3] = 4.0 * l0 * l1;
        n[4] = 4.0 * l1 * l2;
        n[5] = 4.0 * l2 * l0;

        let d0 = -(4.0 * l0 - 1.0);
        dr[0] = d0;
        ds[0] = d0;
        dr[1] = 4.0 * l1 - 1.0;
        ds[1] = 0.0;
        dr[2] = 0.0;
        ds[2] = 4.0 * l2 - 1.0;
        dr[3] = 4.0 * (l0 - l1);
        ds[3] = -4.0 * l1;
        dr[4] = 4.0 * l2;
        ds[4] = 4.0 * l1;
        dr[5] = -4.0 * l2;
        ds[5] = 4.0 * (l0 - l2);
    }
}

fn surface_directed_jacobian(
    coords: &[f64],
    tri_nodes: &[u32],
    nodes_per_tri: usize,
    dr: &[f64; 6],
    ds: &[f64; 6],
) -> [f64; 3] {
    let mut gr = [0.0; 3];
    let mut gs = [0.0; 3];
    for a in 0..nodes_per_tri {
        let idx = tri_nodes[a] as usize * 3;
        let (px, py, pz) = (coords[idx], coords[idx + 1], coords[idx + 2]);
        gr[0] += dr[a] * px;
        gr[1] += dr[a] * py;
        gr[2] += dr[a] * pz;
        gs[0] += ds[a] * px;
        gs[1] += ds[a] * py;
        gs[2] += ds[a] * pz;
    }
    cross3(gr, gs)
}

pub fn integrate_surface_area(
    coords: &[f64],
    surface_tris: &[u32],
    nodes_per_tri: usize,
) -> Result<f64, String> {
    if nodes_per_tri != 3 && nodes_per_tri != 6 {
        return Err(format!("Surface triangles must have 3 or 6 nodes, got {nodes_per_tri}."));
    }
    if surface_tris.len() % nodes_per_tri != 0 {
        return Err("Surface triangle array length is not a multiple of nodes_per_tri.".into());
    }
    let mut n = [0.0; 6];
    let mut dr = [0.0; 6];
    let mut ds = [0.0; 6];
    let mut total_area = 0.0;

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let j_vec = surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds);
            total_area += w * norm3(j_vec);
        }
    }
    Ok(total_area)
}

pub fn integrate_consistent_pressure(
    coords: &[f64],
    surface_tris: &[u32],
    nodes_per_tri: usize,
    pressure_pa: f64,
    rhs_global: &mut [f64],
) -> Result<(), String> {
    if nodes_per_tri != 3 && nodes_per_tri != 6 {
        return Err(format!("Unsupported surface triangle node count: {nodes_per_tri}"));
    }
    let mut n = [0.0; 6];
    let mut dr = [0.0; 6];
    let mut ds = [0.0; 6];

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let j_vec = surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds);
            let scale = -pressure_pa * w;
            for a in 0..nodes_per_tri {
                let d3 = tri[a] as usize * 3;
                let na = scale * n[a];
                rhs_global[d3] += na * j_vec[0];
                rhs_global[d3 + 1] += na * j_vec[1];
                rhs_global[d3 + 2] += na * j_vec[2];
            }
        }
    }
    Ok(())
}

pub fn integrate_consistent_total_force(
    coords: &[f64],
    surface_tris: &[u32],
    nodes_per_tri: usize,
    total_force_n: [f64; 3],
    rhs_global: &mut [f64],
) -> Result<(), String> {
    let area = integrate_surface_area(coords, surface_tris, nodes_per_tri)?;
    if area <= 1e-20 {
        return Err("Loaded surface has zero area.".into());
    }
    let traction = [
        total_force_n[0] / area,
        total_force_n[1] / area,
        total_force_n[2] / area,
    ];
    let mut n = [0.0; 6];
    let mut dr = [0.0; 6];
    let mut ds = [0.0; 6];

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let j_vec = surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds);
            let da = w * norm3(j_vec);
            for a in 0..nodes_per_tri {
                let d3 = tri[a] as usize * 3;
                let na = da * n[a];
                rhs_global[d3] += na * traction[0];
                rhs_global[d3 + 1] += na * traction[1];
                rhs_global[d3 + 2] += na * traction[2];
            }
        }
    }
    Ok(())
}

/// Solve symmetric 3x3 system `a * x = b` with tiny eigenvalue clamping for degenerate flat/sliver faces.
pub(crate) fn solve_sym3_pinv(mut a: [[f64; 3]; 3], b: [f64; 3]) -> [f64; 3] {
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    for _ in 0..24 {
        let mut p = 0;
        let mut q = 1;
        let mut max_off = a[0][1].abs();
        if a[0][2].abs() > max_off {
            p = 0;
            q = 2;
            max_off = a[0][2].abs();
        }
        if a[1][2].abs() > max_off {
            p = 1;
            q = 2;
            max_off = a[1][2].abs();
        }
        if max_off <= 1e-24 {
            break;
        }
        let app = a[p][p];
        let aqq = a[q][q];
        let apq = a[p][q];
        let phi = 0.5 * (2.0 * apq).atan2(aqq - app);
        let c = phi.cos();
        let s = phi.sin();
        a[p][p] = c * c * app - 2.0 * s * c * apq + s * s * aqq;
        a[q][q] = s * s * app + 2.0 * s * c * apq + c * c * aqq;
        a[p][q] = 0.0;
        a[q][p] = 0.0;
        let r = 3 - p - q;
        let arp = a[r][p];
        let arq = a[r][q];
        a[r][p] = c * arp - s * arq;
        a[p][r] = a[r][p];
        a[r][q] = s * arp + c * arq;
        a[q][r] = a[r][q];
        for row in &mut v {
            let vp = row[p];
            let vq = row[q];
            row[p] = c * vp - s * vq;
            row[q] = s * vp + c * vq;
        }
    }
    let tr = (a[0][0] + a[1][1] + a[2][2]).abs();
    let tol = 1e-12 * tr;
    let mut x = [0.0; 3];
    for k in 0..3 {
        let lam = a[k][k];
        if lam.abs() <= tol {
            continue;
        }
        let dot_vb = v[0][k] * b[0] + v[1][k] * b[1] + v[2][k] * b[2];
        let coeff = dot_vb / lam;
        x[0] += coeff * v[0][k];
        x[1] += coeff * v[1][k];
        x[2] += coeff * v[2][k];
    }
    x
}

/// Integrate force (N) + moment couple (N*m about surface centroid) using consistent Tri3/Tri6 quadrature:
/// t(x) = F / A + omega x (x - c), where I_c * omega = M.
pub fn integrate_consistent_wrench(
    coords: &[f64],
    surface_tris: &[u32],
    nodes_per_tri: usize,
    force_n: [f64; 3],
    moment_nm: [f64; 3],
    rhs_global: &mut [f64],
) -> Result<(), String> {
    if nodes_per_tri != 3 && nodes_per_tri != 6 {
        return Err(format!("Unsupported surface triangle node count: {nodes_per_tri}"));
    }
    if surface_tris.len() % nodes_per_tri != 0 {
        return Err("Surface triangle array length is not a multiple of nodes_per_tri.".into());
    }
    let mut n = [0.0; 6];
    let mut dr = [0.0; 6];
    let mut ds = [0.0; 6];
    let mut area = 0.0;
    let mut weighted_pos = [0.0; 3];

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let da = w * norm3(surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds));
            area += da;
            for a in 0..nodes_per_tri {
                let idx = tri[a] as usize * 3;
                weighted_pos[0] += da * n[a] * coords[idx];
                weighted_pos[1] += da * n[a] * coords[idx + 1];
                weighted_pos[2] += da * n[a] * coords[idx + 2];
            }
        }
    }
    if area <= 1e-20 {
        return Err("Loaded surface has zero area.".into());
    }
    let centroid = [
        weighted_pos[0] / area,
        weighted_pos[1] / area,
        weighted_pos[2] / area,
    ];
    let t0 = [force_n[0] / area, force_n[1] / area, force_n[2] / area];

    let has_moment =
        moment_nm[0].abs() > 0.0 || moment_nm[1].abs() > 0.0 || moment_nm[2].abs() > 0.0;
    let mut omega = [0.0; 3];
    if has_moment {
        let mut inertia = [[0.0; 3]; 3];
        for tri in surface_tris.chunks_exact(nodes_per_tri) {
            for &[r, s, w] in &TRI_GAUSS_6 {
                eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
                let da = w * norm3(surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds));
                let mut xq = [0.0; 3];
                for a in 0..nodes_per_tri {
                    let idx = tri[a] as usize * 3;
                    xq[0] += n[a] * coords[idx];
                    xq[1] += n[a] * coords[idx + 1];
                    xq[2] += n[a] * coords[idx + 2];
                }
                let rx = xq[0] - centroid[0];
                let ry = xq[1] - centroid[1];
                let rz = xq[2] - centroid[2];
                let r2 = rx * rx + ry * ry + rz * rz;
                inertia[0][0] += da * (r2 - rx * rx);
                inertia[1][1] += da * (r2 - ry * ry);
                inertia[2][2] += da * (r2 - rz * rz);
                inertia[0][1] -= da * rx * ry;
                inertia[1][0] = inertia[0][1];
                inertia[0][2] -= da * rx * rz;
                inertia[2][0] = inertia[0][2];
                inertia[1][2] -= da * ry * rz;
                inertia[2][1] = inertia[1][2];
            }
        }
        omega = solve_sym3_pinv(inertia, moment_nm);
    }

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let da = w * norm3(surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds));
            let mut xq = [0.0; 3];
            for a in 0..nodes_per_tri {
                let idx = tri[a] as usize * 3;
                xq[0] += n[a] * coords[idx];
                xq[1] += n[a] * coords[idx + 1];
                xq[2] += n[a] * coords[idx + 2];
            }
            let rel = [xq[0] - centroid[0], xq[1] - centroid[1], xq[2] - centroid[2]];
            let rot = cross3(omega, rel);
            let traction = [t0[0] + rot[0], t0[1] + rot[1], t0[2] + rot[2]];
            for a in 0..nodes_per_tri {
                let d3 = tri[a] as usize * 3;
                let na = da * n[a];
                rhs_global[d3] += na * traction[0];
                rhs_global[d3 + 1] += na * traction[1];
                rhs_global[d3 + 2] += na * traction[2];
            }
        }
    }
    Ok(())
}

pub fn integrate_elastic_foundation_blocks(
    coords: &[f64],
    surface_tris: &[u32],
    nodes_per_tri: usize,
    stiffness_n_m3: f64,
) -> Result<Vec<(usize, usize, f64)>, String> {
    if nodes_per_tri != 3 && nodes_per_tri != 6 {
        return Err(format!("Unsupported surface triangle node count: {nodes_per_tri}"));
    }
    let mut n = [0.0; 6];
    let mut dr = [0.0; 6];
    let mut ds = [0.0; 6];
    let mut entries =
        Vec::with_capacity((surface_tris.len() / nodes_per_tri) * nodes_per_tri * nodes_per_tri);

    for tri in surface_tris.chunks_exact(nodes_per_tri) {
        let mut local_m = [[0.0; 6]; 6];
        for &[r, s, w] in &TRI_GAUSS_6 {
            eval_surface_tri(r, s, nodes_per_tri, &mut n, &mut dr, &mut ds);
            let da = w * norm3(surface_directed_jacobian(coords, tri, nodes_per_tri, &dr, &ds));
            let kw = stiffness_n_m3 * da;
            for a in 0..nodes_per_tri {
                for b in 0..nodes_per_tri {
                    local_m[a][b] += kw * n[a] * n[b];
                }
            }
        }
        for a in 0..nodes_per_tri {
            for b in 0..nodes_per_tri {
                let v = local_m[a][b];
                if v.abs() > 1e-24 {
                    entries.push((tri[a] as usize, tri[b] as usize, v));
                }
            }
        }
    }
    Ok(entries)
}

/// Consistent signed radial traction; area_factor maps actual inner solid
/// pressure area to source midsurface pressure area for shell/solid comparison.
pub fn integrate_harmonic_cylinder(coords:&[f64],p:&crate::types::HarmonicCylinderPressure,rhs:&mut[f64])->Result<(),String>{
    use crate::frames::{dot3,normalize3};
    let count=p.nodes_per_tri;
    if ![3,6].contains(&count)||p.surface_tris.len()%count!=0||p.surface_tris.is_empty()||p.surface_tris.iter().any(|i|*i as usize>=coords.len()/3)||!p.length_m.is_finite()||p.length_m<=0.||!p.amplitude_pa.is_finite()||!p.area_factor.is_finite()||p.area_factor<=0.||p.waves<2||p.waves>32{return Err("Invalid harmonic pressure domain.".into());}
    let axis=normalize3(p.axis)?;let r0=normalize3(p.radial_reference)?;
    if dot3(axis,r0).abs()>1e-8{return Err("Harmonic reference not perpendicular to cylinder axis.".into());}
    let tangent=cross3(axis,r0);
    let mut n=[0.;6];let mut dr=[0.;6];let mut ds=[0.;6];
    for tri in p.surface_tris.chunks_exact(count){
        for &[r,s,w] in &TRI_GAUSS_6{
            eval_surface_tri(r,s,count,&mut n,&mut dr,&mut ds);
            let j=surface_directed_jacobian(coords,tri,count,&dr,&ds);
            let mut v=p.origin.map(|x|-x);
            for a in 0..count{for k in 0..3{v[k]+=n[a]*coords[tri[a] as usize*3+k];}}
            let x=dot3(v,axis);let radial=normalize3([v[0]-x*axis[0],v[1]-x*axis[1],v[2]-x*axis[2]])?;
            let theta=dot3(radial,tangent).atan2(dot3(radial,r0));
            let d=p.amplitude_pa*(p.waves as f64*theta).cos()*(std::f64::consts::PI*x/p.length_m).sin()*norm3(j)*w*p.area_factor;
            for a in 0..count{for k in 0..3{rhs[tri[a] as usize*3+k]+=d*n[a]*radial[k];}}
        }
    } Ok(())
}
