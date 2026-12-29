use crate::frames::{build_node_frames, cross3, dot3, norm3, normalize3, rotate_block_3x3};
use crate::shell::{dkt_b_matrix, dkt_interpolation_map, plane_stress_mat, sub3, tresca_2d};
use crate::stress::{principal_stresses, von_mises_from_tensor};
use crate::surface::solve_sym3_pinv;
use crate::types::{BoundaryConstraint, EquilibriumAudit, MaterialProps};
use faer::linalg::solvers::Solve;
use faer::sparse::{SparseColMat, Triplet};
use faer::{Col, Side};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
#[path="shell_mindlin.rs"]
mod shell_mindlin;

pub(crate) fn recover_shell_surface_envelope(
    top_sum: [f64; 6], bottom_sum: [f64; 6], area: f64,
) -> [f64; 6] {
    if area <= 0.0 { return [0.0; 6]; }
    let top = top_sum.map(|v| v / area);
    let bottom = bottom_sum.map(|v| v / area);
    let pt = principal_stresses(top);
    let pb = principal_stresses(bottom);
    if pt[0] - pt[2] >= pb[0] - pb[2] { top } else { bottom }
}

const DKT_IP: [[f64; 3]; 3] = [
    [2.0 / 3.0, 1.0 / 6.0, 1.0 / 6.0],
    [1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0],
    [1.0 / 6.0, 1.0 / 6.0, 2.0 / 3.0],
];

const TRI_GAUSS_3: [[f64; 3]; 3] = [
    [1.0 / 6.0, 1.0 / 6.0, 1.0 / 6.0],
    [2.0 / 3.0, 1.0 / 6.0, 1.0 / 6.0],
    [1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0],
];

const LINE_GAUSS_3: [[f64; 2]; 3] = [
    [0.1127016653792583, 5.0 / 18.0],
    [0.5, 8.0 / 18.0],
    [0.8872983346207417, 5.0 / 18.0],
];

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GeneralShellLoad {
    ThermalNodal {alpha:f64,reference_c:f64,temperatures_c:Vec<f64>},
    ThermalExpansion {alpha:f64, mean_delta_c:f64, gradient_c_m:f64,top_delta_c:f64,bottom_delta_c:f64},
    HarmonicCylinder(crate::types::HarmonicCylinderPressure),
    Pressure {
        surface_tris: Vec<u32>,
        pressure_pa: f64,
        #[serde(default)]
        along_normal: bool,
        #[serde(default)]
        reference_coords: Option<Vec<f64>>,
    },
    PointForce {node_index:u32,force_n:[f64;3]},
    /// Concentrated global-axis couple (N·m), conjugate to nodal shell rotations.
    /// Unlike ForceAndMoment, this creates no artificial translational force pair.
    PointMoment {node_index:u32,moment_nm:[f64;3]},
    TotalFaceForce {
        #[serde(default)]
        surface_tris: Vec<u32>,
        #[serde(default)]
        edge_segments: Vec<u32>,
        force_n: [f64; 3],
    },
    ForceAndMoment {
        #[serde(default)]
        surface_tris: Vec<u32>,
        #[serde(default)]
        edge_segments: Vec<u32>,
        force_n: [f64; 3],
        moment_nm: [f64; 3],
    },
    Gravity {
        acceleration_m_s2: [f64; 3],
    },
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GeneralShellConfig {
    pub default_thickness_m: f64,
    #[serde(default)]
    pub element_thicknesses_m: Option<Vec<f64>>,
    pub material: MaterialProps,
    pub constraints: Vec<BoundaryConstraint>,
    pub loads: Vec<GeneralShellLoad>,
}

/// An explicit opt-in: the legacy Kirchhoff CST-DKT solver is unchanged.
#[derive(Debug,Clone,Copy,PartialEq)]
pub enum ShellFormulation {
    KirchhoffDkt,
    /// Isotropic Reissner-Mindlin edge-projected transverse shear.
    /// Caller supplies a physical shear correction for its section.
    MindlinEdge { shear_correction:f64 },
}
impl ShellFormulation{
    fn validate(self)->Result<(),String>{
        match self{
            Self::KirchhoffDkt=>Ok(()),
            Self::MindlinEdge{shear_correction} if shear_correction.is_finite()&&shear_correction>0.&&shear_correction<=1.=>Ok(()),
            _=>Err("Shear correction must be finite and in (0, 1] for this isotropic section".into()),
        }
    }
}
struct ShearRecovery {operators:[[[f64;9];2];3],scale:f64}
#[derive(Debug, Clone, Serialize)]
pub struct GeneralShellOutput {
    pub dof_count: usize,
    pub nnz_lower: usize,
    pub max_displacement_m: f64,
    pub max_von_mises_pa: f64,
    pub max_tresca_pa: f64,
    pub max_principal_pa: f64,
    pub min_principal_pa: f64,
    pub min_safety_factor: f64,
    pub nodal_disp_f32: Vec<f32>,
    pub nodal_stress_tensor_f32: Vec<f32>,
    pub layers_f32:[Vec<f32>;3],
    pub element_surface_tensors_f32:[Vec<f32>;2],
    /// Optional signed global tangent shear resultant vector (N/m), element-major.
    #[serde(skip_serializing_if="Option::is_none")]
    pub element_shear_resultant_vectors_f32:Option<Vec<f32>>,
    // Diagnostic native DKT quadrature (top, bottom; element-major, 3 x 6).
    #[cfg(test)]
    #[serde(skip)]
    pub(crate) element_dkt_surface_tensors_f32:[Vec<f32>;2],
    pub nodal_principals_f32: Vec<f32>,
    pub nodal_von_mises_f32: Vec<f32>,
    pub nodal_tresca_f32: Vec<f32>,
    pub nodal_safety_factor_f32: Vec<f32>,
    pub nodal_stress_error_f32: Vec<f32>,
    pub audit: EquilibriumAudit,
    pub contact:Option<crate::compression_contact::ContactAudit>,
}

pub(crate) struct GenShellElem {
    pub(crate) nodes: [usize; 3],
    pub(crate) ex: [f64; 3],
    pub(crate) ey: [f64; 3],
    pub(crate) area: f64,
    pub(crate) thickness: f64,
    pub(crate) b_mem: [[f64; 6]; 3],
    b_bend: [[[f64; 9]; 3]; 3],
    shear: Option<Box<ShearRecovery>>,
    pub(crate) k_global: [[f64; 18]; 18],
    pub(crate) t_mat: [[f64; 18]; 18],
}

pub(crate) fn build_general_element(
    tri: [usize; 3],
    coords: &[f64],
    thickness: f64,
    e_mod: f64,
    d_ps: &[[f64; 3]; 3],
) -> Result<GenShellElem, String> {
    build_general_element_with_formulation(tri,coords,thickness,e_mod,d_ps,ShellFormulation::KirchhoffDkt)
}

fn build_general_element_with_formulation(
    tri:[usize;3],coords:&[f64],thickness:f64,e_mod:f64,
    d_ps:&[[f64;3];3],formulation:ShellFormulation,
)->Result<GenShellElem,String>{
    let p = [
        [coords[tri[0] * 3], coords[tri[0] * 3 + 1], coords[tri[0] * 3 + 2]],
        [coords[tri[1] * 3], coords[tri[1] * 3 + 1], coords[tri[1] * 3 + 2]],
        [coords[tri[2] * 3], coords[tri[2] * 3 + 1], coords[tri[2] * 3 + 2]],
    ];
    let e12 = sub3(p[1], p[0]);
    let e13 = sub3(p[2], p[0]);
    let av = cross3(e12, e13);
    let dbl = norm3(av);
    if dbl <= 1e-18 {
        return Err("Degenerate shell triangle encountered.".into());
    }
    let area = 0.5 * dbl;
    let ex = normalize3(e12)?;
    let ez = [av[0] / dbl, av[1] / dbl, av[2] / dbl];
    let ey = cross3(ez, ex);

    let mut c2d = [[0.0f64; 2]; 3];
    for i in 0..3 {
        let rel = sub3(p[i], p[0]);
        c2d[i] = [dot3(rel, ex), dot3(rel, ey)];
    }
    let det = (c2d[1][0] - c2d[0][0]) * (c2d[2][1] - c2d[0][1])
        - (c2d[2][0] - c2d[0][0]) * (c2d[1][1] - c2d[0][1]);
    let lin_d = [
        [(c2d[1][1] - c2d[2][1]) / det, (c2d[2][0] - c2d[1][0]) / det],
        [(c2d[2][1] - c2d[0][1]) / det, (c2d[0][0] - c2d[2][0]) / det],
        [(c2d[0][1] - c2d[1][1]) / det, (c2d[1][0] - c2d[0][0]) / det],
    ];

    let mut b_mem = [[0.0f64; 6]; 3];
    for i in 0..3 {
        b_mem[0][2 * i] = lin_d[i][0];
        b_mem[1][2 * i + 1] = lin_d[i][1];
        b_mem[2][2 * i] = lin_d[i][1];
        b_mem[2][2 * i + 1] = lin_d[i][0];
    }

    let mut k_local = [[0.0f64; 18]; 18];
    let mem_scale = area * thickness;
    let mem_map = [0usize, 1, 6, 7, 12, 13];
    let mut db_m = [[0.0f64; 6]; 3];
    for r in 0..3 {
        for c in 0..6 {
            db_m[r][c] = d_ps[r][0] * b_mem[0][c] + d_ps[r][1] * b_mem[1][c] + d_ps[r][2] * b_mem[2][c];
        }
    }
    for i in 0..6 {
        for j in 0..6 {
            let v = mem_scale
                * (b_mem[0][i] * db_m[0][j] + b_mem[1][i] * db_m[1][j] + b_mem[2][i] * db_m[2][j]);
            k_local[mem_map[i]][mem_map[j]] += v;
        }
    }

    let interp = dkt_interpolation_map(c2d);
    let mindlin_b = match formulation{
        ShellFormulation::KirchhoffDkt=>None,
        ShellFormulation::MindlinEdge{..}=>Some(shell_mindlin::bending_b(lin_d)),
    };
    let bend_scale = area * (thickness.powi(3) / 12.0) / 3.0;
    let bend_map = [2usize, 3, 4, 8, 9, 10, 14, 15, 16];
    let mut b_bend = [[[0.0f64; 9]; 3]; 3];
    for (ip_idx, &bary) in DKT_IP.iter().enumerate() {
        let bb = mindlin_b.unwrap_or_else(||dkt_b_matrix(bary,lin_d,&interp));
        b_bend[ip_idx] = bb;
        let mut db_b = [[0.0f64; 9]; 3];
        for r in 0..3 {
            for c in 0..9 {
                db_b[r][c] = d_ps[r][0] * bb[0][c] + d_ps[r][1] * bb[1][c] + d_ps[r][2] * bb[2][c];
            }
        }
        for i in 0..9 {
            for j in 0..9 {
                let v = bend_scale
                    * (bb[0][i] * db_b[0][j] + bb[1][i] * db_b[1][j] + bb[2][i] * db_b[2][j]);
                k_local[bend_map[i]][bend_map[j]] += v;
            }
        }
    }

    let shear=if let ShellFormulation::MindlinEdge{shear_correction}=formulation{
        let scale=shear_correction*d_ps[2][2]*thickness;
        let(k,operators)=shell_mindlin::shear_stiffness(c2d,lin_d,scale*area);
        for i in 0..9{for j in 0..9{k_local[bend_map[i]][bend_map[j]]+=k[i][j];}}
        Some(Box::new(ShearRecovery{operators,scale}))
    }else{None};

    // Rigid-rotation-exact relative drilling stabilizer (Hughes-Brezzi, alpha = 1e-3)
    let k_drill = 1e-3 * e_mod * thickness * area;
    for node_i in 0..3 {
        let mut bz = [0.0f64; 18];
        bz[6 * node_i + 5] = 1.0;
        for j in 0..3 {
            bz[6 * j] += 0.5 * lin_d[j][1];
            bz[6 * j + 1] -= 0.5 * lin_d[j][0];
        }
        for i in 0..18 {
            if bz[i] == 0.0 {
                continue;
            }
            for j in 0..18 {
                if bz[j] != 0.0 {
                    k_local[i][j] += k_drill * bz[i] * bz[j];
                }
            }
        }
    }

    let r_rows = [ex, ey, ez];
    let mut t_mat = [[0.0f64; 18]; 18];
    for blk in 0..6 {
        let off = blk * 3;
        for r in 0..3 {
            for c in 0..3 {
                t_mat[off + r][off + c] = r_rows[r][c];
            }
        }
    }

    let mut kt = [[0.0f64; 18]; 18];
    for i in 0..18 {
        for j in 0..18 {
            let mut sum = 0.0;
            for k in 0..18 {
                sum += k_local[i][k] * t_mat[k][j];
            }
            kt[i][j] = sum;
        }
    }
    let mut k_global = [[0.0f64; 18]; 18];
    for i in 0..18 {
        for j in i..18 {
            let mut sum = 0.0;
            for k in 0..18 {
                sum += t_mat[k][i] * kt[k][j];
            }
            k_global[i][j] = sum;
            k_global[j][i] = sum;
        }
    }

    Ok(GenShellElem {
        nodes: tri,
        ex,
        ey,
        area,
        thickness,
        b_mem,
        b_bend,
        shear,
        k_global,
        t_mat,
    })
}

fn integrate_shell_wrench_or_force(
    coords: &[f64],
    surface_tris: &[u32],
    edge_segments: &[u32],
    force_n: [f64; 3],
    moment_nm: [f64; 3],
    rhs_global: &mut [f64],
) -> Result<(), String> {
    let has_moment = moment_nm[0].abs() > 0.0 || moment_nm[1].abs() > 0.0 || moment_nm[2].abs() > 0.0;
    if surface_tris.len() >= 3 && surface_tris.len() % 3 == 0 {
        let mut area = 0.0;
        let mut wpos = [0.0; 3];
        for tri in surface_tris.chunks_exact(3) {
            let p0 = [coords[tri[0] as usize * 3], coords[tri[0] as usize * 3 + 1], coords[tri[0] as usize * 3 + 2]];
            let p1 = [coords[tri[1] as usize * 3], coords[tri[1] as usize * 3 + 1], coords[tri[1] as usize * 3 + 2]];
            let p2 = [coords[tri[2] as usize * 3], coords[tri[2] as usize * 3 + 1], coords[tri[2] as usize * 3 + 2]];
            let a = 0.5 * norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
            area += a;
            for k in 0..3 {
                wpos[k] += a * (p0[k] + p1[k] + p2[k]) / 3.0;
            }
        }
        if area <= 1e-20 {
            return Err("Shell loaded surface has zero area.".into());
        }
        let cent = [wpos[0] / area, wpos[1] / area, wpos[2] / area];
        let t0 = [force_n[0] / area, force_n[1] / area, force_n[2] / area];
        let mut omega = [0.0; 3];
        if has_moment {
            let mut inertia = [[0.0; 3]; 3];
            for tri in surface_tris.chunks_exact(3) {
                let p = [
                    [coords[tri[0] as usize * 3], coords[tri[0] as usize * 3 + 1], coords[tri[0] as usize * 3 + 2]],
                    [coords[tri[1] as usize * 3], coords[tri[1] as usize * 3 + 1], coords[tri[1] as usize * 3 + 2]],
                    [coords[tri[2] as usize * 3], coords[tri[2] as usize * 3 + 1], coords[tri[2] as usize * 3 + 2]],
                ];
                let twice_a = norm3(cross3(sub3(p[1], p[0]), sub3(p[2], p[0])));
                for &[r, s, w] in &TRI_GAUSS_3 {
                    let n = [1.0 - r - s, r, s];
                    let da = twice_a * w;
                    let xq = [
                        n[0] * p[0][0] + n[1] * p[1][0] + n[2] * p[2][0],
                        n[0] * p[0][1] + n[1] * p[1][1] + n[2] * p[2][1],
                        n[0] * p[0][2] + n[1] * p[1][2] + n[2] * p[2][2],
                    ];
                    let rx = xq[0] - cent[0];
                    let ry = xq[1] - cent[1];
                    let rz = xq[2] - cent[2];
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
        for tri in surface_tris.chunks_exact(3) {
            let p = [
                [coords[tri[0] as usize * 3], coords[tri[0] as usize * 3 + 1], coords[tri[0] as usize * 3 + 2]],
                [coords[tri[1] as usize * 3], coords[tri[1] as usize * 3 + 1], coords[tri[1] as usize * 3 + 2]],
                [coords[tri[2] as usize * 3], coords[tri[2] as usize * 3 + 1], coords[tri[2] as usize * 3 + 2]],
            ];
            let twice_a = norm3(cross3(sub3(p[1], p[0]), sub3(p[2], p[0])));
            for &[r, s, w] in &TRI_GAUSS_3 {
                let n = [1.0 - r - s, r, s];
                let da = twice_a * w;
                let xq = [
                    n[0] * p[0][0] + n[1] * p[1][0] + n[2] * p[2][0],
                    n[0] * p[0][1] + n[1] * p[1][1] + n[2] * p[2][1],
                    n[0] * p[0][2] + n[1] * p[1][2] + n[2] * p[2][2],
                ];
                let rot = cross3(omega, sub3(xq, cent));
                let trac = [t0[0] + rot[0], t0[1] + rot[1], t0[2] + rot[2]];
                for a in 0..3 {
                    let b = tri[a] as usize * 6;
                    let na = da * n[a];
                    rhs_global[b] += na * trac[0];
                    rhs_global[b + 1] += na * trac[1];
                    rhs_global[b + 2] += na * trac[2];
                }
            }
        }
        return Ok(());
    }

    if edge_segments.len() >= 2 && edge_segments.len() % 2 == 0 {
        let mut tot_len = 0.0;
        let mut wpos = [0.0; 3];
        for seg in edge_segments.chunks_exact(2) {
            let p0 = [coords[seg[0] as usize * 3], coords[seg[0] as usize * 3 + 1], coords[seg[0] as usize * 3 + 2]];
            let p1 = [coords[seg[1] as usize * 3], coords[seg[1] as usize * 3 + 1], coords[seg[1] as usize * 3 + 2]];
            let l = norm3(sub3(p1, p0));
            tot_len += l;
            for k in 0..3 {
                wpos[k] += l * 0.5 * (p0[k] + p1[k]);
            }
        }
        if tot_len <= 1e-18 {
            return Err("Shell loaded rim has zero length.".into());
        }
        let cent = [wpos[0] / tot_len, wpos[1] / tot_len, wpos[2] / tot_len];
        let f0 = [force_n[0] / tot_len, force_n[1] / tot_len, force_n[2] / tot_len];
        let mut omega = [0.0; 3];
        if has_moment {
            let mut inertia = [[0.0; 3]; 3];
            for seg in edge_segments.chunks_exact(2) {
                let p0 = [coords[seg[0] as usize * 3], coords[seg[0] as usize * 3 + 1], coords[seg[0] as usize * 3 + 2]];
                let p1 = [coords[seg[1] as usize * 3], coords[seg[1] as usize * 3 + 1], coords[seg[1] as usize * 3 + 2]];
                let l = norm3(sub3(p1, p0));
                for &[xi, wi] in &LINE_GAUSS_3 {
                    let ds = l * wi;
                    let xq = [(1.0 - xi) * p0[0] + xi * p1[0], (1.0 - xi) * p0[1] + xi * p1[1], (1.0 - xi) * p0[2] + xi * p1[2]];
                    let rx = xq[0] - cent[0];
                    let ry = xq[1] - cent[1];
                    let rz = xq[2] - cent[2];
                    let r2 = rx * rx + ry * ry + rz * rz;
                    inertia[0][0] += ds * (r2 - rx * rx);
                    inertia[1][1] += ds * (r2 - ry * ry);
                    inertia[2][2] += ds * (r2 - rz * rz);
                    inertia[0][1] -= ds * rx * ry;
                    inertia[1][0] = inertia[0][1];
                    inertia[0][2] -= ds * rx * rz;
                    inertia[2][0] = inertia[0][2];
                    inertia[1][2] -= ds * ry * rz;
                    inertia[2][1] = inertia[1][2];
                }
            }
            omega = solve_sym3_pinv(inertia, moment_nm);
        }
        for seg in edge_segments.chunks_exact(2) {
            let p0 = [coords[seg[0] as usize * 3], coords[seg[0] as usize * 3 + 1], coords[seg[0] as usize * 3 + 2]];
            let p1 = [coords[seg[1] as usize * 3], coords[seg[1] as usize * 3 + 1], coords[seg[1] as usize * 3 + 2]];
            let l = norm3(sub3(p1, p0));
            for &[xi, wi] in &LINE_GAUSS_3 {
                let ds = l * wi;
                let n = [1.0 - xi, xi];
                let xq = [n[0] * p0[0] + n[1] * p1[0], n[0] * p0[1] + n[1] * p1[1], n[0] * p0[2] + n[1] * p1[2]];
                let rot = cross3(omega, sub3(xq, cent));
                let fl = [f0[0] + rot[0], f0[1] + rot[1], f0[2] + rot[2]];
                for a in 0..2 {
                    let b = seg[a] as usize * 6;
                    rhs_global[b] += ds * n[a] * fl[0];
                    rhs_global[b + 1] += ds * n[a] * fl[1];
                    rhs_global[b + 2] += ds * n[a] * fl[2];
                }
            }
        }
        return Ok(());
    }
    Err("Force or wrench load has neither shell surface triangles nor rim edge segments.".into())
}

pub fn solve_general_shell(node_coords:&[f64],tri_conn:&[u32],config:&GeneralShellConfig)->Result<GeneralShellOutput,String>{
    solve_general_shell_with_formulation(node_coords,tri_conn,config,ShellFormulation::KirchhoffDkt)
}
/// Explicit native entry point; no existing static/buckling solver default changes.
pub fn solve_general_shell_with_formulation(node_coords:&[f64],tri_conn:&[u32],config:&GeneralShellConfig,formulation:ShellFormulation)->Result<GeneralShellOutput,String>{
    formulation.validate()?;
    let all=crate::compression_contact::springs(&config.constraints,node_coords.len()/3)?;
    if all.is_empty(){return solve_general_shell_linear(node_coords,tri_conn,config,formulation)}
    let (mut result,audit)=crate::compression_contact::resolve_contact(&all,&config.constraints,|constraints|{let mut c=config.clone();c.constraints=constraints;solve_general_shell_linear(node_coords,tri_conn,&c,formulation)},|o|&o.nodal_disp_f32)?;
    result.contact=Some(audit);Ok(result)
}
fn solve_general_shell_linear(
    node_coords: &[f64],
    tri_conn: &[u32],
    config: &GeneralShellConfig,
    formulation:ShellFormulation,
) -> Result<GeneralShellOutput, String> {
    if node_coords.len() % 3 != 0 || node_coords.is_empty() {
        return Err("node_coords must be a non-empty flat [x,y,z,...] f64 slice.".into());
    }
    if tri_conn.is_empty() || tri_conn.len() % 3 != 0 {
        return Err("tri_conn must be a non-empty flat [n0,n1,n2,...] u32 slice.".into());
    }
    let node_count = node_coords.len() / 3;
    let elem_count = tri_conn.len() / 3;
    let dof_count = node_count * 6;
    let t_default = config.default_thickness_m;
    if !(t_default > 0.0) {
        return Err("Shell default_thickness_m must be positive.".into());
    }

    let d_ps = plane_stress_mat(config.material.youngs_modulus_pa, config.material.poissons_ratio);
    let elems: Result<Vec<GenShellElem>, String> = (0..elem_count)
        .into_par_iter()
        .map(|e| {
            let tri = [tri_conn[e * 3] as usize, tri_conn[e * 3 + 1] as usize, tri_conn[e * 3 + 2] as usize];
            let th = config
                .element_thicknesses_m
                .as_ref()
                .and_then(|v| v.get(e).copied())
                .unwrap_or(t_default)
                .max(1e-5);
            build_general_element_with_formulation(tri,node_coords,th,config.material.youngs_modulus_pa,&d_ps,formulation)
        })
        .collect();
    let elems = elems?;

    let frames = build_node_frames(node_coords, &config.constraints)?;
    let rotations = crate::shell_rotation::frames(node_count,&config.constraints)?;
    if rotations.iter().any(|r|r.is_rotated)&&config.constraints.iter().any(|c|matches!(c,BoundaryConstraint::RigidRing{..})){return Err("Explicit directional shell rotation is not qualified with rigid-ring reduction.".into());}

    let mut fixed_mask = vec![false; dof_count];
    let mut prescribed_local = vec![0.0f64; dof_count];
    let mut active_trans_dofs = 0usize;
    for n in 0..node_count {
        for d in 0..3 {
            fixed_mask[n * 6 + d] = frames[n].fixed_local[d];
            prescribed_local[n * 6 + d] = frames[n].prescribed_local[d];
            if frames[n].fixed_local[d] {
                active_trans_dofs += 1;
            }
        }
        for d in 0..3 { fixed_mask[n * 6 + 3 + d] = rotations[n].fixed_local[d]; }
    }
    if active_trans_dofs < 6 {
        return Err(format!(
            "Under-constrained shell model ({active_trans_dofs} fixed translation DOFs < 6 required for 3D stability)."
        ));
    }

    let thermal:Vec<_>=config.loads.iter().filter_map(|l|if let GeneralShellLoad::ThermalExpansion{alpha,mean_delta_c,gradient_c_m,top_delta_c,bottom_delta_c}=l{Some([*alpha,*mean_delta_c,*gradient_c_m,*top_delta_c,*bottom_delta_c])}else{None}).collect();
    if thermal.len()>1||thermal.iter().flatten().any(|v|!v.is_finite()){return Err("Invalid or multiple shell thermal expansion fields.".into());}
    let nodal_thermal:Vec<_>=config.loads.iter().filter_map(|l|if let GeneralShellLoad::ThermalNodal{alpha,reference_c,temperatures_c}=l{Some((*alpha,*reference_c,temperatures_c))}else{None}).collect();
    if nodal_thermal.len()>1||!nodal_thermal.is_empty()&&!thermal.is_empty()||nodal_thermal.iter().any(|(a,r,t)|!a.is_finite()||!r.is_finite()||t.len()!=node_count||t.iter().any(|v|!v.is_finite())){return Err("Invalid shell nodal thermal field.".into());}
    let uniform=thermal.first().copied().unwrap_or([0.;5]);
    let thermal_values:Vec<[f64;5]>=elems.iter().map(|el|if let Some((a,r,t))=nodal_thermal.first(){let d=el.nodes.iter().map(|&n|t[n]).sum::<f64>()/3.-r;[*a,d,0.,d,d]}else{uniform}).collect();
    let mut rhs_global = vec![0.0f64; dof_count];
    for load in &config.loads {
        match load {
            GeneralShellLoad::ThermalExpansion{..}|GeneralShellLoad::ThermalNodal{..}=>{
                for (e,el) in elems.iter().enumerate(){
                    let thermal=thermal_values[e];
                    let mut local=[0.;18];
                    let dt=|r:usize,v:f64| (d_ps[r][0]+d_ps[r][1])*thermal[0]*v;
                    let mm=[0,1,6,7,12,13];
                    for i in 0..6{local[mm[i]]+=el.area*el.thickness*(0..3).map(|r|el.b_mem[r][i]*dt(r,thermal[1])).sum::<f64>();}
                    let bm=[2,3,4,8,9,10,14,15,16];
                    for ip in 0..3{for i in 0..9{local[bm[i]]+=el.area*el.thickness.powi(3)/36.*(0..3).map(|r|el.b_bend[ip][r][i]*dt(r,thermal[2])).sum::<f64>();}}
                    for a in 0..3{for k in 0..6{let j=6*a+k;rhs_global[6*el.nodes[a]+k]+=(0..18).map(|h|el.t_mat[h][j]*local[h]).sum::<f64>();}}
                }
            }
            GeneralShellLoad::HarmonicCylinder(p) => {
                let mut rhs = vec![0.0; node_coords.len()];
                crate::surface::integrate_harmonic_cylinder(node_coords,p,&mut rhs)?;
                for (i,v) in rhs.chunks_exact(3).enumerate(){for k in 0..3{rhs_global[6*i+k]+=v[k];}}
            }
            GeneralShellLoad::Pressure { surface_tris, pressure_pa, along_normal, reference_coords } => {
                crate::shell_pressure::integrate_shell_pressure(node_coords,reference_coords.as_deref(),surface_tris,*pressure_pa,*along_normal,&mut rhs_global)?;
            }
            GeneralShellLoad::PointForce{node_index,force_n}=>{
                let n=*node_index as usize;if n>=node_count||force_n.iter().any(|v|!v.is_finite()){return Err("Invalid shell point load.".into());}
                for k in 0..3{rhs_global[6*n+k]+=force_n[k];}
            }
            GeneralShellLoad::PointMoment{node_index,moment_nm}=>{
                let n=*node_index as usize;
                if n>=node_count||moment_nm.iter().any(|v|!v.is_finite()){return Err("Invalid shell point moment.".into());}
                for k in 0..3{rhs_global[6*n+3+k]+=moment_nm[k];}
            }
            GeneralShellLoad::TotalFaceForce { surface_tris, edge_segments, force_n } => {
                integrate_shell_wrench_or_force(node_coords, surface_tris, edge_segments, *force_n, [0.0; 3], &mut rhs_global)?;
            }
            GeneralShellLoad::ForceAndMoment { surface_tris, edge_segments, force_n, moment_nm } => {
                integrate_shell_wrench_or_force(node_coords, surface_tris, edge_segments, *force_n, *moment_nm, &mut rhs_global)?;
            }
            GeneralShellLoad::Gravity { acceleration_m_s2 } => {
                let rho = config.material.density_kg_m3;
                for el in &elems {
                    let w = rho * el.thickness * el.area / 3.0;
                    for &nid in &el.nodes {
                        let b = nid * 6;
                        rhs_global[b] += w * acceleration_m_s2[0];
                        rhs_global[b + 1] += w * acceleration_m_s2[1];
                        rhs_global[b + 2] += w * acceleration_m_s2[2];
                    }
                }
            }
        }
    }

    let mut rhs_local = vec![0.0f64; dof_count];
    for n in 0..node_count {
        let f_loc = frames[n].to_local([rhs_global[n * 6], rhs_global[n * 6 + 1], rhs_global[n * 6 + 2]]);
        rhs_local[n * 6] = f_loc[0];
        rhs_local[n * 6 + 1] = f_loc[1];
        rhs_local[n * 6 + 2] = f_loc[2];
        let m_loc=rotations[n].to_local([rhs_global[n*6+3],rhs_global[n*6+4],rhs_global[n*6+5]]);
        rhs_local[n*6+3..n*6+6].copy_from_slice(&m_loc);
    }

    let mut triplets = Vec::with_capacity(elems.len() * 171 + dof_count);
    for el in &elems {
        for a in 0..3 {
            let na = el.nodes[a];
            let fa = &frames[na];
            for b in a..3 {
                let nb = el.nodes[b];
                let fb = &frames[nb];
                let rot_blk = |r0: usize, c0: usize| -> [[f64; 3]; 3] {
                    let mut blk = [[0.0; 3]; 3];
                    for i in 0..3 {
                        for j in 0..3 {
                            blk[i][j] = el.k_global[a * 6 + r0 + i][b * 6 + c0 + j];
                        }
                    }
                    blk
                };
                let k_tt = rotate_block_3x3(&rot_blk(0, 0), fa, fb);
                let k_tr=rotate_block_3x3(&rot_blk(0,3),fa,&rotations[nb]);
                let k_rt=rotate_block_3x3(&rot_blk(3,0),&rotations[na],fb);
                let k_rr=rotate_block_3x3(&rot_blk(3,3),&rotations[na],&rotations[nb]);

                let mut push_sub = |r0: usize, c0: usize, mat: &[[f64; 3]; 3], sym_diag: bool, triplets: &mut Vec<Triplet<usize, usize, f64>>| {
                    for r in 0..3 {
                        let gr = na * 6 + r0 + r;
                        for col_i in 0..3 {
                            let gc = nb * 6 + c0 + col_i;
                            let val = mat[r][col_i];
                            if val.abs() < 1e-24 {
                                continue;
                            }
                            if sym_diag && col_i > r {
                                continue;
                            }
                            let pairs: &[(usize, usize)] = if a == b && sym_diag {
                                if r == col_i { &[(gr, gc)] } else { &[(gr, gc), (gc, gr)] }
                            } else if a == b {
                                &[(gr, gc), (gc, gr)]
                            } else {
                                &[(gr, gc), (gc, gr)]
                            };
                            for &(row, col) in pairs {
                                if !fixed_mask[row] && !fixed_mask[col] && row >= col {
                                    triplets.push(Triplet::new(row, col, val));
                                } else if !fixed_mask[row] && fixed_mask[col] {
                                    let uc = prescribed_local[col];
                                    if uc != 0.0 {
                                        rhs_local[row] -= val * uc;
                                    }
                                }
                            }
                        }
                    }
                };
                push_sub(0, 0, &k_tt, a == b, &mut triplets);
                push_sub(0, 3, &k_tr, false, &mut triplets);
                if a != b {
                    push_sub(3, 0, &k_rt, false, &mut triplets);
                }
                push_sub(3, 3, &k_rr, a == b, &mut triplets);
            }
        }
    }

    let mut elastic_blocks = Vec::new();
    for c in &config.constraints {
        if let BoundaryConstraint::ElasticFoundation { surface_tris, stiffness_n_m3, .. } = c {
            for tri in surface_tris.chunks_exact(3) {
                let n = [tri[0] as usize, tri[1] as usize, tri[2] as usize];
                let p = [
                    [node_coords[n[0] * 3], node_coords[n[0] * 3 + 1], node_coords[n[0] * 3 + 2]],
                    [node_coords[n[1] * 3], node_coords[n[1] * 3 + 1], node_coords[n[1] * 3 + 2]],
                    [node_coords[n[2] * 3], node_coords[n[2] * 3 + 1], node_coords[n[2] * 3 + 2]],
                ];
                let a = 0.5 * norm3(cross3(sub3(p[1], p[0]), sub3(p[2], p[0])));
                let k_w = stiffness_n_m3 * a;
                for &na in &n {
                    for &nb in &n {
                        let w = if na == nb { k_w / 6.0 } else { k_w / 12.0 };
                        elastic_blocks.push((na, nb, w));
                        let k_rot = rotate_block_3x3(&[[w, 0.0, 0.0], [0.0, w, 0.0], [0.0, 0.0, w]], &frames[na], &frames[nb]);
                        for r in 0..3 {
                            let row = na * 6 + r;
                            for col_i in 0..3 {
                                let col = nb * 6 + col_i;
                                let val = k_rot[r][col_i];
                                if !fixed_mask[row] && !fixed_mask[col] && row >= col && val.abs() > 1e-24 {
                                    triplets.push(Triplet::new(row, col, val));
                                } else if !fixed_mask[row] && fixed_mask[col] {
                                    let uc = prescribed_local[col];
                                    if uc != 0.0 {
                                        rhs_local[row] -= val * uc;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let directional=crate::compression_contact::directional_springs(&config.constraints);
    for p in &directional{
        if p.node>=node_count||fixed_mask[p.node*6..p.node*6+3].iter().any(|x|*x){return Err("Compression spring overlaps hard restraint".into());}
        let q=frames[p.node].to_local(p.normal);
        for i in 0..3{let row=p.node*6+i;rhs_local[row]+=p.k*p.gap*q[i];for j in 0..=i{triplets.push(Triplet::new(row,p.node*6+j,p.k*q[i]*q[j]));}}
    }
    for d in 0..dof_count {
        if fixed_mask[d] {
            triplets.push(Triplet::new(d, d, 1.0));
            rhs_local[d] = prescribed_local[d];
        }
    }

    let reduction=crate::rigid_ring::RingReduction::build(node_coords,6,&fixed_mask,&config.constraints)?;
    let solve_dofs=if let Some(r)=&reduction{let (k,b)=r.reduce(&triplets,&rhs_local);triplets=k;rhs_local=b;r.size}else{dof_count};
    let k_mat = SparseColMat::<usize, f64>::try_new_from_triplets(solve_dofs, solve_dofs, &triplets)
        .map_err(|e| format!("Failed to construct general shell sparse matrix: {e:?}"))?;
    let nnz_lower = k_mat.compute_nnz();
    drop(triplets); // CSC owns the assembled matrix; free lower triplets before factorization.
    let llt = k_mat
        .sp_cholesky(Side::Lower)
        .map_err(|e| shell_cholesky_error(&format!("{e:?}")))?;
    let b_col = Col::<f64>::from_fn(solve_dofs, |i| rhs_local[i]);
    let u_loc_reduced = llt.solve(&b_col);
    let reduced_vec:Vec<f64>=(0..solve_dofs).map(|i|u_loc_reduced[i]).collect();
    let u_loc=if let Some(r)=reduction{r.expand(&reduced_vec)}else{reduced_vec};
    drop(llt); drop(k_mat); // Numerical recovery no longer needs the factor or CSC.

    let mut u_global = vec![0.0f64; dof_count];
    for n in 0..node_count {
        let ug = frames[n].to_global([u_loc[n * 6], u_loc[n * 6 + 1], u_loc[n * 6 + 2]]);
        u_global[n * 6] = ug[0];
        u_global[n * 6 + 1] = ug[1];
        u_global[n * 6 + 2] = ug[2];
        let rg=rotations[n].to_global([u_loc[n*6+3],u_loc[n*6+4],u_loc[n*6+5]]);
        u_global[n*6+3..n*6+6].copy_from_slice(&rg);
    }

    let mut k_u_global = vec![0.0f64; dof_count];
    let mut contact_reactions=vec![[0.;3];node_count];
    for p in &directional{let i=p.node*6;let pen=dot3([u_global[i],u_global[i+1],u_global[i+2]],p.normal)-p.gap;for k in 0..3{let f=p.k*pen*p.normal[k];k_u_global[i+k]+=f;contact_reactions[p.node][k]-=f;}}
    for el in &elems {
        let mut u_e = [0.0f64; 18];
        for a in 0..3 {
            let b = el.nodes[a] * 6;
            for d in 0..6 {
                u_e[a * 6 + d] = u_global[b + d];
            }
        }
        for i in 0..18 {
            let gi = el.nodes[i / 6] * 6 + (i % 6);
            let mut sum = 0.0;
            for j in 0..18 {
                sum += el.k_global[i][j] * u_e[j];
            }
            k_u_global[gi] += sum;
        }
    }
    for (na, nb, w) in elastic_blocks {
        for axis in 0..3 {
            k_u_global[na * 6 + axis] += w * u_global[nb * 6 + axis];
        }
    }

    struct ElementRecovery {
        top:[f64;6], bottom:[f64;6], tresca:f64,
        mid_shear:[f64;6],shear_resultant:[f64;3],
        #[cfg(test)]
        quadrature:[[[f32;6];3];2],
    }
    let elem_res: Vec<ElementRecovery> = elems
        .par_iter().enumerate()
        .map(|(e,el)| {
            let thermal=thermal_values[e];
            let mut u_g = [0.0f64; 18];
            for a in 0..3 {
                let b = el.nodes[a] * 6;
                for d in 0..6 {
                    u_g[a * 6 + d] = u_global[b + d];
                }
            }
            let mut u_l = [0.0f64; 18];
            for i in 0..18 {
                let mut s = 0.0;
                for j in 0..18 {
                    s += el.t_mat[i][j] * u_g[j];
                }
                u_l[i] = s;
            }
            let mem_d = [u_l[0], u_l[1], u_l[6], u_l[7], u_l[12], u_l[13]];
            let bnd_d = [u_l[2], u_l[3], u_l[4], u_l[8], u_l[9], u_l[10], u_l[14], u_l[15], u_l[16]];
            let mut eps_m = [0.0f64; 3];
            for r in 0..3 {
                for c in 0..6 {
                    eps_m[r] += el.b_mem[r][c] * mem_d[c];
                }
            }
            let sig_m = [
                d_ps[0][0] * eps_m[0] + d_ps[0][1] * eps_m[1] + d_ps[0][2] * eps_m[2],
                d_ps[1][0] * eps_m[0] + d_ps[1][1] * eps_m[1] + d_ps[1][2] * eps_m[2],
                d_ps[2][0] * eps_m[0] + d_ps[2][1] * eps_m[1] + d_ps[2][2] * eps_m[2],
            ];
            let mut top = [0.0f64; 3];
            let mut bot = [0.0f64; 3];
            let global = |chosen: [f64; 3]| [
                chosen[0] * el.ex[0] * el.ex[0] + chosen[1] * el.ey[0] * el.ey[0] + 2.0 * chosen[2] * el.ex[0] * el.ey[0],
                chosen[0] * el.ex[1] * el.ex[1] + chosen[1] * el.ey[1] * el.ey[1] + 2.0 * chosen[2] * el.ex[1] * el.ey[1],
                chosen[0] * el.ex[2] * el.ex[2] + chosen[1] * el.ey[2] * el.ey[2] + 2.0 * chosen[2] * el.ex[2] * el.ey[2],
                chosen[0] * el.ex[0] * el.ex[1] + chosen[1] * el.ey[0] * el.ey[1] + chosen[2] * (el.ex[0] * el.ey[1] + el.ex[1] * el.ey[0]),
                chosen[0] * el.ex[1] * el.ex[2] + chosen[1] * el.ey[1] * el.ey[2] + chosen[2] * (el.ex[1] * el.ey[2] + el.ex[2] * el.ey[1]),
                chosen[0] * el.ex[2] * el.ex[0] + chosen[1] * el.ey[2] * el.ey[0] + chosen[2] * (el.ex[2] * el.ey[0] + el.ex[0] * el.ey[2]),
            ];
            #[cfg(test)]
            let mut quadrature=[[[0.;6];3];2];
            let z = 0.5 * el.thickness;
            for ip in 0..3 {
                let mut kap = [0.0f64; 3];
                for r in 0..3 {
                    for c in 0..9 {
                        kap[r] += el.b_bend[ip][r][c] * bnd_d[c];
                    }
                }
                let sig_b = [
                    d_ps[0][0] * z * kap[0] + d_ps[0][1] * z * kap[1] + d_ps[0][2] * z * kap[2],
                    d_ps[1][0] * z * kap[0] + d_ps[1][1] * z * kap[1] + d_ps[1][2] * z * kap[2],
                    d_ps[2][0] * z * kap[0] + d_ps[2][1] * z * kap[1] + d_ps[2][2] * z * kap[2],
                ];
                let ip_top: [f64;3]=std::array::from_fn(|c|sig_m[c]+sig_b[c]-(d_ps[c][0]+d_ps[c][1])*thermal[0]*thermal[3]);
                let ip_bot: [f64;3]=std::array::from_fn(|c|sig_m[c]-sig_b[c]-(d_ps[c][0]+d_ps[c][1])*thermal[0]*thermal[4]);
                for c in 0..3 {
                    top[c] += ip_top[c] / 3.0;
                    bot[c] += ip_bot[c] / 3.0;
                }
                #[cfg(test)]
                {
                    quadrature[0][ip]=global(ip_top).map(|v|v as f32);
                    quadrature[1][ip]=global(ip_bot).map(|v|v as f32);
                }
            }
            let tr_t = tresca_2d(top[0], top[1], top[2]);
            let tr_b = tresca_2d(bot[0], bot[1], bot[2]);
            // Recover both physical surfaces before smoothing. Choosing the
            // winning surface per element and then averaging can cancel
            // opposing signs at an otherwise continuous bending location.
            let(t,b)=(global(top),global(bot));
            let(mid_shear,shear_resultant)=if let Some(s)=&el.shear{
                let q=shell_mindlin::mean_resultants(&s.operators,bnd_d,s.scale);
                (shell_mindlin::shear_mid_tensor(q,el.thickness,el.ex,el.ey,cross3(el.ex,el.ey)),
                 std::array::from_fn(|i|q[0]*el.ex[i]+q[1]*el.ey[i]))
            }else{([0.;6],[0.;3])};
            let tresca=if el.shear.is_some(){
                let mid=std::array::from_fn(|i|0.5*(t[i]+b[i])+mid_shear[i]);
                let mid_p=principal_stresses(mid);tr_t.max(tr_b).max(mid_p[0]-mid_p[2])
            }else{tr_t.max(tr_b)};
            ElementRecovery {top:t,bottom:b,tresca,mid_shear,shear_resultant,#[cfg(test)] quadrature}
        })
        .collect();

    let mut node_area = vec![0.0f64; node_count];
    let mut node_top_sum = vec![[0.0f64; 6]; node_count];
    let mut node_bottom_sum = vec![[0.0f64; 6]; node_count];
    let mut node_mid_shear_sum=if matches!(formulation,ShellFormulation::MindlinEdge{..}){Some(vec![[0.;6];node_count])}else{None};
    for (eid, el) in elems.iter().enumerate() {
        let w = el.area.max(1e-18);
        for &nid in &el.nodes {
            node_area[nid] += w;
            for c in 0..6 {
                node_top_sum[nid][c] += elem_res[eid].top[c] * w;
                node_bottom_sum[nid][c] += elem_res[eid].bottom[c] * w;
                if let Some(sum)=&mut node_mid_shear_sum{sum[nid][c]+=elem_res[eid].mid_shear[c]*w;}
            }
        }
    }

    let eff_yield = config.material.yield_strength_pa * config.material.strength_knockdown.unwrap_or(1.0);
    let mut nodal_disp_f32 = Vec::with_capacity(node_count * 3);
    let mut nodal_stress_tensor_f32 = Vec::with_capacity(node_count * 6);
    let mut nodal_principals_f32 = Vec::with_capacity(node_count * 3);
    let mut nodal_von_mises_f32 = Vec::with_capacity(node_count);
    let mut nodal_tresca_f32 = Vec::with_capacity(node_count);
    let mut nodal_safety_factor_f32 = Vec::with_capacity(node_count);
    let mut node_tr = vec![0.0f64; node_count];

    let mut max_disp = 0.0f64;
    let mut max_vm = 0.0f64;
    let mut max_tr = 0.0f64;
    let mut max_s1 = f64::NEG_INFINITY;
    let mut min_s3 = f64::INFINITY;
    let mut min_sf = f64::INFINITY;
    let mut app_f = [0.0f64; 3];
    let mut reac_f = [0.0f64; 3];
    let mut support_reactions=crate::support_reaction_audit::SupportReactionAccumulator::new(node_count,&config.constraints);
    let mut force_l1=0.0_f64; let mut moment_l1=0.0_f64;
    let harmonic=config.loads.iter().any(|l|matches!(l,GeneralShellLoad::HarmonicCylinder(_)|GeneralShellLoad::ThermalExpansion{..}|GeneralShellLoad::ThermalNodal{..}));
    let mut layers_f32=std::array::from_fn(|_|Vec::with_capacity(node_count*12));
    let mut app_m = [0.0f64; 3];
    let mut reac_m = [0.0f64; 3];

    for n in 0..node_count {
        let pos = [node_coords[n * 3], node_coords[n * 3 + 1], node_coords[n * 3 + 2]];
        let u = [u_global[n * 6], u_global[n * 6 + 1], u_global[n * 6 + 2]];
        nodal_disp_f32.push(u[0] as f32);
        nodal_disp_f32.push(u[1] as f32);
        nodal_disp_f32.push(u[2] as f32);
        max_disp = max_disp.max(norm3(u));

        let mid_shear=node_mid_shear_sum.as_ref().map(|a|a[n]).unwrap_or([0.;6]);
        if node_mid_shear_sum.is_some(){
            crate::shell_layers::push_layers_with_mid(node_top_sum[n],node_bottom_sum[n],mid_shear,node_area[n],eff_yield,&mut layers_f32);
        }else{
            crate::shell_layers::push_layers(node_top_sum[n],node_bottom_sum[n],node_area[n],eff_yield,&mut layers_f32);
        }
        let mut s = recover_shell_surface_envelope(node_top_sum[n], node_bottom_sum[n], node_area[n]);
        if node_mid_shear_sum.is_some()&&node_area[n]>0.{
            let mid=std::array::from_fn(|i|(0.5*(node_top_sum[n][i]+node_bottom_sum[n][i])+mid_shear[i])/node_area[n]);
            let p=principal_stresses(s);let pm=principal_stresses(mid);
            if pm[0]-pm[2]>p[0]-p[2]{s=mid;}
        }
        for c in 0..6 {
            nodal_stress_tensor_f32.push(s[c] as f32);
        }
        let p = principal_stresses(s);
        nodal_principals_f32.push(p[0] as f32);
        nodal_principals_f32.push(p[1] as f32);
        nodal_principals_f32.push(p[2] as f32);
        max_s1 = max_s1.max(p[0]);
        min_s3 = min_s3.min(p[2]);

        let vm = von_mises_from_tensor(s);
        let tr = p[0] - p[2];
        node_tr[n] = tr;
        let sf = if vm > 1e-3 { (eff_yield / vm).min(99.9) } else { 99.9 };
        nodal_von_mises_f32.push(vm as f32);
        nodal_tresca_f32.push(tr as f32);
        nodal_safety_factor_f32.push(sf as f32);
        max_vm = max_vm.max(vm);
        max_tr = max_tr.max(tr);
        min_sf = min_sf.min(sf);

        let f_ext = [rhs_global[n * 6], rhs_global[n * 6 + 1], rhs_global[n * 6 + 2]];
        let mut m_ext = cross3(pos, f_ext);
        for k in 0..3 {m_ext[k]+=rhs_global[n*6+3+k];}
        force_l1+=norm3(f_ext);moment_l1+=norm3(m_ext);
        let resid_f = [k_u_global[n * 6] - f_ext[0], k_u_global[n * 6 + 1] - f_ext[1], k_u_global[n * 6 + 2] - f_ext[2]];
        let mut r_loc = frames[n].to_local(resid_f);
        for k in 0..3 {
            if !frames[n].fixed_local[k] {
                r_loc[k] = 0.0;
            }
        }
        let r_glob = frames[n].to_global(r_loc);
        let mut rm_loc = rotations[n].to_local([k_u_global[n*6+3]-rhs_global[n*6+3],k_u_global[n*6+4]-rhs_global[n*6+4],k_u_global[n*6+5]-rhs_global[n*6+5]]);
        for k in 0..3 { if !rotations[n].fixed_local[k] { rm_loc[k]=0.0; } }
        let rm_loc = rotations[n].to_global(rm_loc);
        let r_glob=std::array::from_fn(|k|r_glob[k]+contact_reactions[n][k]);
        let rm_tot = cross3(pos, r_glob);
        support_reactions.record(n,r_glob,std::array::from_fn(|k|rm_tot[k]+rm_loc[k]));
        for k in 0..3 {
            app_f[k] += f_ext[k];
            app_m[k] += m_ext[k];
            reac_f[k] += r_glob[k];
            reac_m[k] += rm_tot[k] + rm_loc[k];
        }
    }

    let mut err_sq = vec![0.0f64; node_count];
    let mut err_cnt = vec![0u32; node_count];
    for (eid, el) in elems.iter().enumerate() {
        for &nid in &el.nodes {
            let d = (elem_res[eid].tresca - node_tr[nid]).abs();
            err_sq[nid] += d * d;
            err_cnt[nid] += 1;
        }
    }
    let mut nodal_stress_error_f32 = Vec::with_capacity(node_count);
    let mut max_err = 0.0f64;
    let mut sum_err = 0.0f64;
    let mut sum_tr = 0.0f64;
    for n in 0..node_count {
        let rms = if err_cnt[n] > 0 { (err_sq[n] / err_cnt[n] as f64).sqrt() } else { 0.0 };
        nodal_stress_error_f32.push(rms as f32);
        max_err = max_err.max(rms);
        sum_err += rms;
        sum_tr += node_tr[n];
    }

    let f_res = [app_f[0] + reac_f[0], app_f[1] + reac_f[1], app_f[2] + reac_f[2]];
    let m_res = [app_m[0] + reac_m[0], app_m[1] + reac_m[1], app_m[2] + reac_m[2]];
    let f_scale = if harmonic||norm3(app_f)<1e-6*force_l1{force_l1.max(1.0)}else{norm3(app_f).max(norm3(reac_f)).max(1.0)};
    let m_scale = if harmonic||norm3(app_m)<1e-6*moment_l1{moment_l1.max(1.0)}else{norm3(app_m).max(norm3(reac_m)).max(1.0)};

    Ok(GeneralShellOutput {
        dof_count,
        nnz_lower,
        max_displacement_m: max_disp,
        max_von_mises_pa: max_vm,
        max_tresca_pa: max_tr,
        max_principal_pa: if max_s1.is_finite() { max_s1 } else { 0.0 },
        min_principal_pa: if min_s3.is_finite() { min_s3 } else { 0.0 },
        min_safety_factor: if min_sf.is_finite() { min_sf } else { 99.9 },
        nodal_disp_f32,
        nodal_stress_tensor_f32,
        layers_f32,
        element_surface_tensors_f32: [elem_res.iter().flat_map(|r|r.top.map(|v|v as f32)).collect(),elem_res.iter().flat_map(|r|r.bottom.map(|v|v as f32)).collect()],
        element_shear_resultant_vectors_f32: if node_mid_shear_sum.is_some(){Some(elem_res.iter().flat_map(|r|r.shear_resultant.map(|v|v as f32)).collect())}else{None},
        #[cfg(test)]
        element_dkt_surface_tensors_f32: std::array::from_fn(|skin|elem_res.iter().flat_map(|r|r.quadrature[skin].into_iter().flatten()).collect()),
        nodal_principals_f32,
        nodal_von_mises_f32,
        nodal_tresca_f32,
        nodal_safety_factor_f32,
        nodal_stress_error_f32,
        contact:None,
        audit: EquilibriumAudit {
            support_reactions:Some(support_reactions.finish()),
            total_applied_force_n: app_f,
            total_reaction_force_n: reac_f,
            force_balance_scale_n:f_scale,
            moment_balance_scale_nm:m_scale,
            force_balance_rel_error: norm3(f_res) / f_scale,
            total_applied_moment_nm: app_m,
            total_reaction_moment_nm: reac_m,
            moment_balance_rel_error: norm3(m_res) / m_scale,
            max_stress_discontinuity_pa: max_err,
            mean_stress_discontinuity_ratio: if node_count > 0 && sum_tr > 1e-6 { sum_err / sum_tr } else { 0.0 },
        },
    })
}

fn shell_cholesky_error(detail:&str)->String{
    if detail.contains("OutOfMemory"){
        format!("[MEMORY_BUDGET_EXCEEDED] General shell sparse factorization exhausted available memory; select a coarser mesh. {detail}")
    }else{
        format!("General shell Cholesky failed (unconstrained or disconnected shell): {detail}")
    }
}
#[cfg(test)]
#[test]
fn shell_cholesky_distinguishes_memory_from_singularity(){
    assert!(shell_cholesky_error("Generic(OutOfMemory)").contains("[MEMORY_BUDGET_EXCEEDED]"));
    assert!(!shell_cholesky_error("NotPositiveDefinite").contains("[MEMORY_BUDGET_EXCEEDED]"));
}