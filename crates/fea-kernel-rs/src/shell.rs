use crate::frames::{cross3, dot3, norm3, normalize3};
use crate::stress::{principal_stresses, von_mises_from_tensor};
use crate::types::EquilibriumAudit;
use faer::linalg::solvers::Solve;
use faer::sparse::{SparseColMat, Triplet};
use faer::{Col, Side};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::PI;

const DKT_IP: [[f64; 3]; 3] = [
    [2.0 / 3.0, 1.0 / 6.0, 1.0 / 6.0],
    [1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0],
    [1.0 / 6.0, 1.0 / 6.0, 2.0 / 3.0],
];

const LOCATIONS: [&str; 8] = ["Au", "Al", "Bu", "Bl", "Cu", "Cl", "Du", "Dl"];

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ShellWrcLoads {
    #[serde(rename = "P")]
    pub p_n: f64,
    #[serde(rename = "Vc")]
    pub vc_n: f64,
    #[serde(rename = "Vl")]
    pub vl_n: f64,
    #[serde(rename = "Mc")]
    pub mc_nm: f64,
    #[serde(rename = "Ml")]
    pub ml_nm: f64,
    #[serde(rename = "Mt")]
    pub mt_nm: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellNozzleConfig {
    pub attachment_kind: String,
    pub shell_od_m: f64,
    pub shell_thickness_m: f64,
    pub corrosion_allowance_m: f64,
    pub cylinder_length_m: f64,
    pub attachment_station_m: f64,
    pub attachment_angle_deg: f64,
    pub attachment_od_m: f64,
    pub lug_width_around_m: Option<f64>,
    pub lug_length_along_m: Option<f64>,
    pub pad_od_m: Option<f64>,
    pub pad_thickness_m: Option<f64>,
    pub elastic_modulus_pa: f64,
    pub poissons_ratio: f64,
    pub yield_strength_pa: f64,
    pub strength_knockdown: Option<f64>,
    pub wrc_loads: ShellWrcLoads,
    pub patch_divisions: Option<usize>,
    pub rings: Option<usize>,
    pub plug_factor: Option<f64>,
    pub run_convergence: Option<bool>,
    pub design_pressure_pa: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellPointResult {
    pub location: String,
    pub circumferential_mpa: f64,
    pub longitudinal_mpa: f64,
    pub shear_mpa: f64,
    pub stress_intensity_mpa: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellNozzleOutput {
    pub node_count: usize,
    pub element_count: usize,
    pub dof_count: usize,
    pub node_coords_f64: Vec<f64>,
    pub boundary_tri_indices: Vec<u32>,
    pub boundary_tri_to_element: Vec<u32>,
    pub element_quality: Vec<f32>,
    pub nodal_disp_f32: Vec<f32>,
    pub nodal_stress_tensor_f32: Vec<f32>,
    pub nodal_principals_f32: Vec<f32>,
    pub nodal_von_mises_f32: Vec<f32>,
    pub nodal_tresca_f32: Vec<f32>,
    pub nodal_safety_factor_f32: Vec<f32>,
    pub nodal_stress_error_f32: Vec<f32>,
    pub max_displacement_m: f64,
    pub max_von_mises_pa: f64,
    pub max_tresca_pa: f64,
    pub max_principal_pa: f64,
    pub min_principal_pa: f64,
    pub min_safety_factor: f64,
    pub wrc_points: Vec<ShellPointResult>,
    pub pressure_plus_external_points: Vec<ShellPointResult>,
    pub pressure_hoop_mpa: Option<f64>,
    pub governing_location: String,
    pub governing_si_mpa: f64,
    pub shell_rm_m: f64,
    pub shell_thick_m: f64,
    pub effective_r0_m: f64,
    pub gamma: f64,
    pub beta: f64,
    pub gci_pct: Option<f64>,
    pub convergence_word: Option<String>,
    pub richardson_mpa: Option<f64>,
    pub audit: EquilibriumAudit,
    pub notes: Vec<String>,
}

#[derive(Clone)]
struct ShellNode {
    pos: [f64; 3],
    director: [f64; 3],
    basis1: [f64; 3],
    basis2: [f64; 3],
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ElemKind {
    Ring { k: usize, col: usize },
    Outer,
    Plug,
}

#[derive(Clone)]
struct ShellElem {
    nodes: [usize; 3],
    thickness: f64,
    kind: ElemKind,
}

struct FacetFrame {
    ordered: [usize; 3],
    ex: [f64; 3],
    ey: [f64; 3],
    ez: [f64; 3],
    area: f64,
}

struct BuiltMesh {
    nodes: Vec<ShellNode>,
    elements: Vec<ShellElem>,
    angles: Vec<f64>,
    m: usize,
    ns_lug: usize,
    nx_lug: usize,
    c1: f64,
    c2: f64,
    r_mean: f64,
    r0: f64,
    xc: f64,
    is_lug: bool,
    fixed_nodes: Vec<usize>,
    loads: Vec<(usize, [f64; 5])>,
}

#[inline]
pub(crate) fn sub3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
pub(crate) fn add3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

pub(crate) fn plane_stress_mat(e_mod: f64, nu: f64) -> [[f64; 3]; 3] {
    let f = e_mod / (1.0 - nu * nu);
    [
        [f, f * nu, 0.0],
        [f * nu, f, 0.0],
        [0.0, 0.0, f * 0.5 * (1.0 - nu)],
    ]
}

fn canonical_facet(raw_nodes: [usize; 3], all_nodes: &[ShellNode]) -> Result<FacetFrame, String> {
    let mut sorted = raw_nodes;
    sorted.sort_unstable();
    let cand0 = [sorted[0], sorted[1], sorted[2]];
    let cand1 = [sorted[0], sorted[2], sorted[1]];

    for cand in [cand0, cand1] {
        let p0 = all_nodes[cand[0]].pos;
        let p1 = all_nodes[cand[1]].pos;
        let p2 = all_nodes[cand[2]].pos;
        let e12 = sub3(p1, p0);
        let e13 = sub3(p2, p0);
        let av = cross3(e12, e13);
        let dbl = norm3(av);
        if dbl <= 1e-18 {
            continue;
        }
        let ex = normalize3(e12)?;
        let ez = [av[0] / dbl, av[1] / dbl, av[2] / dbl];
        if dot3(ez, all_nodes[cand[0]].director) >= 0.8
            && dot3(ez, all_nodes[cand[1]].director) >= 0.8
            && dot3(ez, all_nodes[cand[2]].director) >= 0.8
        {
            let ey = cross3(ez, ex);
            return Ok(FacetFrame {
                ordered: cand,
                ex,
                ey,
                ez,
                area: 0.5 * dbl,
            });
        }
    }
    Err("Shell element facet has incoherent director alignment or degenerate area.".into())
}

pub(crate) fn dkt_interpolation_map(c2d: [[f64; 2]; 3]) -> [[f64; 9]; 12] {
    let mut map = [[0.0f64; 9]; 12];
    for node in 0..3 {
        map[2 * node][3 * node + 1] = 1.0;
        map[2 * node + 1][3 * node + 2] = 1.0;
    }
    let edges = [(0usize, 1usize), (1, 2), (2, 0)];
    for (edge_idx, &(a, b)) in edges.iter().enumerate() {
        let dx = c2d[b][0] - c2d[a][0];
        let dy = c2d[b][1] - c2d[a][1];
        let len = dx.hypot(dy);
        let tx = dx / len;
        let ty = dy / len;
        let nx = -ty;
        let ny = tx;
        let r0 = 2 * (edge_idx + 3);

        // w_a, rx_a, ry_a, w_b, rx_b, ry_b contributions
        let dw_a = 1.5 / len;
        let dw_b = -1.5 / len;
        map[r0][3 * a] = dw_a * nx;
        map[r0 + 1][3 * a] = dw_a * ny;
        map[r0][3 * b] = dw_b * nx;
        map[r0 + 1][3 * b] = dw_b * ny;

        for node in [a, b] {
            let rx_row0 = 0.5 * tx * tx - 0.25 * nx * nx;
            let ry_row0 = 0.5 * ty * tx - 0.25 * ny * nx;
            let rx_row1 = 0.5 * tx * ty - 0.25 * nx * ny;
            let ry_row1 = 0.5 * ty * ty - 0.25 * ny * ny;
            map[r0][3 * node + 1] += rx_row0;
            map[r0][3 * node + 2] += ry_row0;
            map[r0 + 1][3 * node + 1] += rx_row1;
            map[r0 + 1][3 * node + 2] += ry_row1;
        }
    }
    map
}

pub(crate) fn dkt_b_matrix(
    l: [f64; 3],
    lin_d: [[f64; 2]; 3],
    interp: &[[f64; 9]; 12],
) -> [[f64; 9]; 3] {
    let mut sd = [[0.0f64; 2]; 6];
    for i in 0..3 {
        let f = 4.0 * l[i] - 1.0;
        sd[i] = [f * lin_d[i][0], f * lin_d[i][1]];
    }
    let pairs = [(0usize, 1usize, l[1], l[0]), (1, 2, l[2], l[1]), (2, 0, l[0], l[2])];
    for (k, &(i, j, fi, fj)) in pairs.iter().enumerate() {
        sd[3 + k] = [
            4.0 * (fi * lin_d[i][0] + fj * lin_d[j][0]),
            4.0 * (fi * lin_d[i][1] + fj * lin_d[j][1]),
        ];
    }

    let mut bb = [[0.0f64; 9]; 3];
    for dof in 0..9 {
        let mut theta_xx = 0.0;
        let mut theta_xy = 0.0;
        let mut theta_yx = 0.0;
        let mut theta_yy = 0.0;
        for shape in 0..6 {
            let ddx = sd[shape][0];
            let ddy = sd[shape][1];
            let rx = interp[2 * shape][dof];
            let ry = interp[2 * shape + 1][dof];
            theta_xx += ddx * rx;
            theta_xy += ddy * rx;
            theta_yx += ddx * ry;
            theta_yy += ddy * ry;
        }
        bb[0][dof] = theta_yx;
        bb[1][dof] = -theta_xy;
        bb[2][dof] = theta_yy - theta_xx;
    }
    bb
}

struct ElementMatrices {
    ordered: [usize; 3],
    frame: FacetFrame,
    t_mat: [[f64; 15]; 15],
    b_mem: [[f64; 6]; 3],
    b_bend: [[[f64; 9]; 3]; 3],
    k_global: [[f64; 15]; 15],
    thickness: f64,
}

fn build_element_matrices(
    elem: &ShellElem,
    nodes: &[ShellNode],
    d_ps: &[[f64; 3]; 3],
) -> Result<ElementMatrices, String> {
    let frame = canonical_facet(elem.nodes, nodes)?;
    let n0 = &nodes[frame.ordered[0]];
    let n1 = &nodes[frame.ordered[1]];
    let n2 = &nodes[frame.ordered[2]];

    let mut c2d = [[0.0f64; 2]; 3];
    for (i, ni) in [n0, n1, n2].iter().enumerate() {
        let rel = sub3(ni.pos, n0.pos);
        c2d[i] = [dot3(rel, frame.ex), dot3(rel, frame.ey)];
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

    let mut k_local = [[0.0f64; 15]; 15];
    let mem_scale = frame.area * elem.thickness;
    let mem_map = [0usize, 1, 5, 6, 10, 11];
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
    let bend_scale = frame.area * (elem.thickness.powi(3) / 12.0) / 3.0;
    let bend_map = [2usize, 3, 4, 7, 8, 9, 12, 13, 14];
    let mut b_bend = [[[0.0f64; 9]; 3]; 3];
    for (ip_idx, &bary) in DKT_IP.iter().enumerate() {
        let bb = dkt_b_matrix(bary, lin_d, &interp);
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

    // 5-DOF Transformation with DISPLACEMENT normal rotation rule
    let mut t_mat = [[0.0f64; 15]; 15];
    let elem_nodes = [n0, n1, n2];
    for a in 0..3 {
        let row = 5 * a;
        let col = 5 * a;
        for j in 0..3 {
            t_mat[row][col + j] = frame.ex[j];
            t_mat[row + 1][col + j] = frame.ey[j];
            t_mat[row + 2][col + j] = frame.ez[j];
        }
        t_mat[row + 3][col + 3] = dot3(elem_nodes[a].basis1, frame.ex);
        t_mat[row + 3][col + 4] = dot3(elem_nodes[a].basis2, frame.ex);
        t_mat[row + 4][col + 3] = dot3(elem_nodes[a].basis1, frame.ey);
        t_mat[row + 4][col + 4] = dot3(elem_nodes[a].basis2, frame.ey);
    }

    let edges = [
        sub3(n2.pos, n1.pos),
        sub3(n0.pos, n2.pos),
        sub3(n1.pos, n0.pos),
    ];
    let double_area = 2.0 * frame.area;
    let mut rot_rows = [[0.0f64; 9]; 3];
    for s in 0..3 {
        let dx = -dot3(edges[s], frame.ey) / double_area;
        let dy = dot3(edges[s], frame.ex) / double_area;
        for j in 0..3 {
            let ax = dy * frame.ez[j];
            let ay = -dx * frame.ez[j];
            let az = 0.5 * (dx * frame.ey[j] - dy * frame.ex[j]);
            for comp in 0..3 {
                rot_rows[comp][3 * s + j] =
                    ax * frame.ex[comp] + ay * frame.ey[comp] + az * frame.ez[comp];
            }
        }
    }

    for a in 0..3 {
        let dir = elem_nodes[a].director;
        for (k, axis) in [frame.ex, frame.ey].iter().enumerate() {
            let share = dot3(*axis, dir);
            for s in 0..3 {
                for j in 0..3 {
                    let about = dir[0] * rot_rows[0][3 * s + j]
                        + dir[1] * rot_rows[1][3 * s + j]
                        + dir[2] * rot_rows[2][3 * s + j];
                    t_mat[5 * a + 3 + k][5 * s + j] += share * about;
                }
            }
        }
    }

    let mut kt = [[0.0f64; 15]; 15];
    for i in 0..15 {
        for j in 0..15 {
            let mut sum = 0.0;
            for k in 0..15 {
                sum += k_local[i][k] * t_mat[k][j];
            }
            kt[i][j] = sum;
        }
    }
    let mut k_global = [[0.0f64; 15]; 15];
    for i in 0..15 {
        for j in i..15 {
            let mut sum = 0.0;
            for k in 0..15 {
                sum += t_mat[k][i] * kt[k][j];
            }
            k_global[i][j] = sum;
            k_global[j][i] = sum;
        }
    }

    Ok(ElementMatrices {
        ordered: frame.ordered,
        frame,
        t_mat,
        b_mem,
        b_bend,
        k_global,
        thickness: elem.thickness,
    })
}

fn grow_lines(start: f64, end: f64, h0: f64, growth: f64, max_step: f64) -> Vec<f64> {
    let mut out = Vec::new();
    let mut step = (h0 * growth).min(max_step);
    let mut pos = start;
    let dir = (end - start).signum();
    while (end - pos).abs() > step * 1.5 {
        pos += dir * step;
        out.push(pos);
        step = (step * growth).min(max_step);
    }
    out
}

fn build_cyl_node(s: f64, x: f64, r: f64) -> ShellNode {
    let th = s / r;
    let st = th.sin();
    let ct = th.cos();
    ShellNode {
        pos: [x, r * st, r * ct],
        director: [0.0, st, ct],
        basis1: [1.0, 0.0, 0.0],
        basis2: [0.0, ct, -st],
    }
}

fn wrc_loads_to_shell(w: &ShellWrcLoads) -> [f64; 6] {
    [-w.p_n, w.mc_nm, -w.ml_nm, w.vc_n, w.vl_n, w.mt_nm]
}

fn build_nozzle_mesh(
    r: f64,
    t: f64,
    r0: f64,
    length: f64,
    xc: f64,
    w: &ShellWrcLoads,
    n_div: usize,
    rings: usize,
    plug_factor: f64,
) -> Result<BuiltMesh, String> {
    let a = 2.5 * r0;
    if !(xc - a > 0.0 && xc + a < length) {
        return Err(format!(
            "Nozzle FE patch [x - 2.5*r0, x + 2.5*r0] = [{:.3}, {:.3}] m extends past cylinder ends [0, {:.3}] m.",
            xc - a,
            xc + a,
            length
        ));
    }
    if !(a < PI * r) {
        return Err("Nozzle FE patch 2.5*r0 exceeds half circumference PI*Rm.".into());
    }
    let outer_growth = 1.35;
    let max_outer = 0.4;
    let ring_grading = 1.7;
    let plug_rings = 3usize;
    let h0 = (2.0 * a) / n_div as f64;

    let patch_line = |c: f64| -> Vec<f64> {
        (0..=n_div)
            .map(|k| c - a + (2.0 * a * k as f64) / n_div as f64)
            .collect()
    };
    let s_patch = patch_line(0.0);
    let s_right = grow_lines(a, PI * r, h0, outer_growth, max_outer);
    let mut s_left = grow_lines(-a, -PI * r, h0, outer_growth, max_outer);
    s_left.reverse();
    let i_patch0 = 1 + s_left.len();
    let mut s_lines = Vec::with_capacity(1 + s_left.len() + s_patch.len() + s_right.len());
    s_lines.push(-PI * r);
    s_lines.extend(s_left);
    s_lines.extend(&s_patch);
    s_lines.extend(s_right);

    let x_patch = patch_line(xc);
    let mut x_left = grow_lines(xc - a, 0.0, h0, outer_growth, max_outer);
    x_left.reverse();
    let x_right = grow_lines(xc + a, length, h0, outer_growth, max_outer);
    let j_patch0 = 1 + x_left.len();
    let mut x_lines = Vec::with_capacity(2 + x_left.len() + x_patch.len() + x_right.len());
    x_lines.push(0.0);
    x_lines.extend(x_left);
    x_lines.extend(&x_patch);
    x_lines.extend(x_right);
    x_lines.push(length);

    let ns = s_lines.len();
    let nx = x_lines.len();
    let mut nodes = Vec::new();
    let mut grid_map = vec![usize::MAX; ns * nx];

    let inside_patch = |i: usize, j: usize| -> bool {
        i > i_patch0 && i < i_patch0 + n_div && j > j_patch0 && j < j_patch0 + n_div
    };
    for i in 0..ns {
        for j in 0..nx {
            if inside_patch(i, j) {
                continue;
            }
            let idx = nodes.len();
            nodes.push(build_cyl_node(s_lines[i], x_lines[j], r));
            grid_map[i * nx + j] = idx;
        }
    }
    let grid_id = |i: usize, j: usize| -> usize { grid_map[(i % ns) * nx + j] };

    let mut square = Vec::with_capacity(4 * n_div);
    for k in 0..n_div {
        square.push((i_patch0 + k, j_patch0));
    }
    for k in 0..n_div {
        square.push((i_patch0 + n_div, j_patch0 + k));
    }
    for k in 0..n_div {
        square.push((i_patch0 + n_div - k, j_patch0 + n_div));
    }
    for k in 0..n_div {
        square.push((i_patch0, j_patch0 + n_div - k));
    }
    let m = square.len();
    let angles: Vec<f64> = square
        .iter()
        .map(|&(i, j)| (x_lines[j] - xc).atan2(s_lines[i]))
        .collect();

    let mut ring_ids = Vec::with_capacity(rings + 1);
    for k in 0..=rings {
        if k == rings {
            ring_ids.push(square.iter().map(|&(i, j)| grid_id(i, j)).collect());
        } else {
            let tf = (k as f64 / rings as f64).powf(ring_grading);
            let mut row = Vec::with_capacity(m);
            for (q, &(i, j)) in square.iter().enumerate() {
                let cs = r0 * angles[q].cos();
                let cx = r0 * angles[q].sin();
                let s = cs + tf * (s_lines[i] - cs);
                let x = xc + cx + tf * (x_lines[j] - xc - cx);
                row.push(nodes.len());
                nodes.push(build_cyl_node(s, x, r));
            }
            ring_ids.push(row);
        }
    }

    let mut plug_ids = Vec::with_capacity(plug_rings + 1);
    plug_ids.push(ring_ids[0].clone());
    for k in 1..=plug_rings {
        let rr = r0 * (1.0 - k as f64 / (plug_rings + 1) as f64);
        let mut row = Vec::with_capacity(m);
        for &ang in &angles {
            row.push(nodes.len());
            nodes.push(build_cyl_node(rr * ang.cos(), xc + rr * ang.sin(), r));
        }
        plug_ids.push(row);
    }
    let centre_idx = nodes.len();
    nodes.push(build_cyl_node(0.0, xc, r));

    let mut elements = Vec::new();
    let push_tri = |elems: &mut Vec<ShellElem>, a_i: usize, b_i: usize, c_i: usize, thick: f64, kind: ElemKind, nodes: &[ShellNode]| {
        let pa = nodes[a_i].pos;
        let pb = nodes[b_i].pos;
        let pc = nodes[c_i].pos;
        let norm = cross3(sub3(pb, pa), sub3(pc, pa));
        let cx = (pa[0] + pb[0] + pc[0]) / 3.0;
        let cy = (pa[1] + pb[1] + pc[1]) / 3.0;
        let cz = (pa[2] + pb[2] + pc[2]) / 3.0;
        let _ = cx;
        let ordered = if dot3(norm, [0.0, cy, cz]) < 0.0 {
            [a_i, c_i, b_i]
        } else {
            [a_i, b_i, c_i]
        };
        elems.push(ShellElem { nodes: ordered, thickness: thick, kind });
    };
    let push_quad = |elems: &mut Vec<ShellElem>, p1: usize, p2: usize, p3: usize, p4: usize, thick: f64, kind: ElemKind, nodes: &[ShellNode]| {
        push_tri(elems, p1, p2, p3, thick, kind, nodes);
        push_tri(elems, p1, p3, p4, thick, kind, nodes);
    };

    for i in 0..ns {
        for j in 0..(nx - 1) {
            if i >= i_patch0 && i < i_patch0 + n_div && j >= j_patch0 && j < j_patch0 + n_div {
                continue;
            }
            push_quad(&mut elements, grid_id(i, j), grid_id(i + 1, j), grid_id(i + 1, j + 1), grid_id(i, j + 1), t, ElemKind::Outer, &nodes);
        }
    }
    for k in 0..rings {
        for q in 0..m {
            let q1 = (q + 1) % m;
            push_quad(&mut elements, ring_ids[k][q], ring_ids[k + 1][q], ring_ids[k + 1][q1], ring_ids[k][q1], t, ElemKind::Ring { k, col: q }, &nodes);
        }
    }
    for k in (0..plug_rings).rev() {
        for q in 0..m {
            let q1 = (q + 1) % m;
            push_quad(&mut elements, plug_ids[k + 1][q], plug_ids[k][q], plug_ids[k][q1], plug_ids[k + 1][q1], plug_factor * t, ElemKind::Plug, &nodes);
        }
    }
    let innermost = plug_ids.last().unwrap();
    for q in 0..m {
        push_tri(&mut elements, centre_idx, innermost[q], innermost[(q + 1) % m], plug_factor * t, ElemKind::Plug, &nodes);
    }

    let fixed_nodes: Vec<usize> = nodes
        .iter()
        .enumerate()
        .filter(|(_, nd)| nd.pos[0].abs() < 1e-9 || (nd.pos[0] - length).abs() < 1e-9)
        .map(|(idx, _)| idx)
        .collect();

    let [p_sh, mc_sh, ml_sh, vc_sh, vl_sh, mt_sh] = wrc_loads_to_shell(w);
    let mut loads = vec![(centre_idx, [0.0, 0.0, p_sh, mc_sh, ml_sh])];
    if vc_sh != 0.0 || vl_sh != 0.0 || mt_sh != 0.0 {
        let load_ring = 1usize;
        let ring_r = r0 * (1.0 - load_ring as f64 / (plug_rings + 1) as f64);
        let span = |from: f64, to: f64| -> f64 { (to - from).rem_euclid(2.0 * PI) };
        for q in 0..m {
            let w_q = (span(angles[(q + m - 1) % m], angles[q])
                + span(angles[q], angles[(q + 1) % m]))
                / (4.0 * PI);
            let nid = plug_ids[load_ring][q];
            let pos = nodes[nid].pos;
            let th = pos[1].atan2(pos[2]);
            let circ_dir = [0.0, th.cos(), -th.sin()];
            let long_dir = [1.0, 0.0, 0.0];
            let ts = -angles[q].sin();
            let tx = angles[q].cos();
            let fs = vc_sh * w_q + (mt_sh * w_q / ring_r) * ts;
            let fx = vl_sh * w_q + (mt_sh * w_q / ring_r) * tx;
            loads.push((
                nid,
                [
                    fs * circ_dir[0] + fx * long_dir[0],
                    fs * circ_dir[1] + fx * long_dir[1],
                    fs * circ_dir[2] + fx * long_dir[2],
                    0.0,
                    0.0,
                ],
            ));
        }
    }

    Ok(BuiltMesh {
        nodes,
        elements,
        angles,
        m,
        ns_lug: 0,
        nx_lug: 0,
        c1: 0.0,
        c2: 0.0,
        r_mean: r,
        r0,
        xc,
        is_lug: false,
        fixed_nodes,
        loads,
    })
}

fn build_lug_mesh(
    r: f64,
    t: f64,
    c1: f64,
    c2: f64,
    length: f64,
    xc: f64,
    w: &ShellWrcLoads,
    n_div: usize,
    rings: usize,
    plug_factor: f64,
) -> Result<BuiltMesh, String> {
    if !(c1 > 0.0 && c2 > 0.0) {
        return Err("Lug footprint width and length must be positive.".into());
    }
    let d = (2.5 - 1.0) * c1.max(c2) / 0.875;
    let as_p = c1 + d;
    let ax = c2 + d;
    if !(xc - ax > 0.0 && xc + ax < length) {
        return Err("Lug FE patch extends past cylinder ends.".into());
    }
    if !(as_p < PI * r) {
        return Err("Lug FE patch wraps past half circumference.".into());
    }
    let h = 2.0 * as_p.max(ax) / n_div as f64;
    let even = |v: f64| -> usize { (2 * (v / 2.0).round() as usize).max(8) };
    let ns_p = even(2.0 * as_p / h);
    let nx_p = even(2.0 * ax / h);

    let line = |c: f64, half: f64, cnt: usize| -> Vec<f64> {
        (0..=cnt)
            .map(|k| c - half + (2.0 * half * k as f64) / cnt as f64)
            .collect()
    };
    let s_patch = line(0.0, as_p, ns_p);
    let s_right = grow_lines(as_p, PI * r, 2.0 * as_p / ns_p as f64, 1.35, 0.4);
    let mut s_left = grow_lines(-as_p, -PI * r, 2.0 * as_p / ns_p as f64, 1.35, 0.4);
    s_left.reverse();
    let i_patch0 = 1 + s_left.len();
    let mut s_lines = Vec::new();
    s_lines.push(-PI * r);
    s_lines.extend(s_left);
    s_lines.extend(&s_patch);
    s_lines.extend(s_right);

    let x_patch = line(xc, ax, nx_p);
    let mut x_left = grow_lines(xc - ax, 0.0, 2.0 * ax / nx_p as f64, 1.35, 0.4);
    x_left.reverse();
    let x_right = grow_lines(xc + ax, length, 2.0 * ax / nx_p as f64, 1.35, 0.4);
    let j_patch0 = 1 + x_left.len();
    let mut x_lines = Vec::new();
    x_lines.push(0.0);
    x_lines.extend(x_left);
    x_lines.extend(&x_patch);
    x_lines.extend(x_right);
    x_lines.push(length);

    let nsl = s_lines.len();
    let nxl = x_lines.len();
    let mut nodes = Vec::new();
    let mut grid_map = vec![usize::MAX; nsl * nxl];
    let inside = |i: usize, j: usize| i > i_patch0 && i < i_patch0 + ns_p && j > j_patch0 && j < j_patch0 + nx_p;
    for i in 0..nsl {
        for j in 0..nxl {
            if !inside(i, j) {
                grid_map[i * nxl + j] = nodes.len();
                nodes.push(build_cyl_node(s_lines[i], x_lines[j], r));
            }
        }
    }
    let grid_id = |i: usize, j: usize| -> usize { grid_map[(i % nsl) * nxl + j] };

    let mut boundary = Vec::with_capacity(2 * ns_p + 2 * nx_p);
    for k in 0..ns_p { boundary.push((i_patch0 + k, j_patch0)); }
    for k in 0..nx_p { boundary.push((i_patch0 + ns_p, j_patch0 + k)); }
    for k in 0..ns_p { boundary.push((i_patch0 + ns_p - k, j_patch0 + nx_p)); }
    for k in 0..nx_p { boundary.push((i_patch0, j_patch0 + nx_p - k)); }
    let m = boundary.len();

    let mut ring_ids = Vec::with_capacity(rings + 1);
    for k in 0..=rings {
        if k == rings {
            ring_ids.push(boundary.iter().map(|&(i, j)| grid_id(i, j)).collect());
        } else {
            let tf = (k as f64 / rings as f64).powf(1.7);
            let mut row = Vec::with_capacity(m);
            for &(i, j) in &boundary {
                let so = s_lines[i];
                let xo = x_lines[j] - xc;
                let si = so * c1 / as_p;
                let xi = xo * c2 / ax;
                row.push(nodes.len());
                nodes.push(build_cyl_node(si + tf * (so - si), xc + xi + tf * (xo - xi), r));
            }
            ring_ids.push(row);
        }
    }

    let ring0 = &ring_ids[0];
    let mut interior_idx = Vec::new();
    let mut interior_grid = vec![usize::MAX; (ns_p + 1) * (nx_p + 1)];
    for a in 0..=ns_p {
        for b in 0..=nx_p {
            let id = if b == 0 && a < ns_p {
                ring0[a]
            } else if a == ns_p && b < nx_p {
                ring0[ns_p + b]
            } else if b == nx_p && a > 0 {
                ring0[ns_p + nx_p + (ns_p - a)]
            } else if a == 0 && b > 0 {
                ring0[2 * ns_p + nx_p + (nx_p - b)]
            } else {
                let idx = nodes.len();
                nodes.push(build_cyl_node(
                    -c1 + (2.0 * c1 * a as f64) / ns_p as f64,
                    xc - c2 + (2.0 * c2 * b as f64) / nx_p as f64,
                    r,
                ));
                interior_idx.push(idx);
                idx
            };
            interior_grid[a * (nx_p + 1) + b] = id;
        }
    }

    let mut elements = Vec::new();
    let push_tri = |elems: &mut Vec<ShellElem>, a_i: usize, b_i: usize, c_i: usize, thick: f64, kind: ElemKind, nodes: &[ShellNode]| {
        let pa = nodes[a_i].pos;
        let pb = nodes[b_i].pos;
        let pc = nodes[c_i].pos;
        let norm = cross3(sub3(pb, pa), sub3(pc, pa));
        let cy = (pa[1] + pb[1] + pc[1]) / 3.0;
        let cz = (pa[2] + pb[2] + pc[2]) / 3.0;
        let ordered = if dot3(norm, [0.0, cy, cz]) < 0.0 { [a_i, c_i, b_i] } else { [a_i, b_i, c_i] };
        elems.push(ShellElem { nodes: ordered, thickness: thick, kind });
    };
    let push_quad = |elems: &mut Vec<ShellElem>, p1: usize, p2: usize, p3: usize, p4: usize, thick: f64, kind: ElemKind, nodes: &[ShellNode]| {
        push_tri(elems, p1, p2, p3, thick, kind, nodes);
        push_tri(elems, p1, p3, p4, thick, kind, nodes);
    };
    for i in 0..nsl {
        for j in 0..(nxl - 1) {
            if i >= i_patch0 && i < i_patch0 + ns_p && j >= j_patch0 && j < j_patch0 + nx_p { continue; }
            push_quad(&mut elements, grid_id(i, j), grid_id(i + 1, j), grid_id(i + 1, j + 1), grid_id(i, j + 1), t, ElemKind::Outer, &nodes);
        }
    }
    for k in 0..rings {
        for q in 0..m {
            let q1 = (q + 1) % m;
            push_quad(&mut elements, ring_ids[k][q], ring_ids[k + 1][q], ring_ids[k + 1][q1], ring_ids[k][q1], t, ElemKind::Ring { k, col: q }, &nodes);
        }
    }
    for a in 0..ns_p {
        for b in 0..nx_p {
            push_quad(
                &mut elements,
                interior_grid[a * (nx_p + 1) + b],
                interior_grid[(a + 1) * (nx_p + 1) + b],
                interior_grid[(a + 1) * (nx_p + 1) + b + 1],
                interior_grid[a * (nx_p + 1) + b + 1],
                plug_factor * t,
                ElemKind::Plug,
                &nodes,
            );
        }
    }

    let fixed_nodes: Vec<usize> = nodes
        .iter()
        .enumerate()
        .filter(|(_, nd)| nd.pos[0].abs() < 1e-9 || (nd.pos[0] - length).abs() < 1e-9)
        .map(|(idx, _)| idx)
        .collect();

    let [p_sh, mc_sh, ml_sh, vc_sh, vl_sh, mt_sh] = wrc_loads_to_shell(w);
    let nf = interior_idx.len() as f64;
    let c_ref = [xc, 0.0, r];
    let rels: Vec<[f64; 3]> = interior_idx.iter().map(|&idx| sub3(nodes[idx].pos, c_ref)).collect();
    let xx: f64 = rels.iter().map(|ri| ri[0] * ri[0]).sum();
    let yy: f64 = rels.iter().map(|ri| ri[1] * ri[1]).sum();
    let kt = mt_sh / (xx + yy);
    let mut forces: Vec<[f64; 3]> = rels.iter().map(|ri| [vl_sh / nf + kt * ri[1], vc_sh / nf - kt * ri[0], 0.0]).collect();
    let mut m_inplane = [0.0; 3];
    for (i, f) in forces.iter().enumerate() {
        let mm = cross3(rels[i], *f);
        m_inplane[0] += mm[0];
        m_inplane[1] += mm[1];
        m_inplane[2] += mm[2];
    }
    let mx = mc_sh - m_inplane[0];
    let my = ml_sh - m_inplane[1];
    let mut loads = Vec::with_capacity(interior_idx.len());
    for (i, &nid) in interior_idx.iter().enumerate() {
        forces[i][2] = p_sh / nf + (mx * rels[i][1]) / yy - (my * rels[i][0]) / xx;
        loads.push((nid, [forces[i][0], forces[i][1], forces[i][2], 0.0, 0.0]));
    }

    Ok(BuiltMesh {
        nodes,
        elements,
        angles: Vec::new(),
        m,
        ns_lug: ns_p,
        nx_lug: nx_p,
        c1,
        c2,
        r_mean: r,
        r0: (c1 * c2).sqrt(),
        xc,
        is_lug: true,
        fixed_nodes,
        loads,
    })
}

pub(crate) fn tresca_2d(sx: f64, sy: f64, txy: f64) -> f64 {
    let rad = (0.5 * (sx - sy)).hypot(txy);
    let avg = 0.5 * (sx + sy);
    let p1 = avg + rad;
    let p2 = avg - rad;
    (p1 - p2).abs().max(p1.abs()).max(p2.abs())
}

fn project_stress(s: [f64; 3], a: f64, b: f64) -> f64 {
    a * a * s[0] + b * b * s[1] + 2.0 * a * b * s[2]
}

fn shear_project(s: [f64; 3], a1: f64, b1: f64, a2: f64, b2: f64) -> f64 {
    a1 * a2 * s[0] + b1 * b2 * s[1] + (a1 * b2 + a2 * b1) * s[2]
}

fn in_plane_axis(dir: [f64; 3], frame: &FacetFrame) -> (f64, f64) {
    let a = dot3(dir, frame.ex);
    let b = dot3(dir, frame.ey);
    let len = a.hypot(b).max(1e-30);
    (a / len, b / len)
}

struct SingleSolveOutcome {
    mesh: BuiltMesh,
    mats: Vec<ElementMatrices>,
    u_global: Vec<f64>,
    elem_avg_top: Vec<[f64; 3]>,
    elem_avg_bot: Vec<[f64; 3]>,
    wrc_points: Vec<ShellPointResult>,
    governing_location: String,
    governing_si_mpa: f64,
    audit: EquilibriumAudit,
}

fn solve_single_mesh(
    mesh: BuiltMesh,
    e_mod: f64,
    nu: f64,
) -> Result<SingleSolveOutcome, String> {
    let d_ps = plane_stress_mat(e_mod, nu);
    let mats: Result<Vec<ElementMatrices>, String> = mesh
        .elements
        .par_iter()
        .map(|el| build_element_matrices(el, &mesh.nodes, &d_ps))
        .collect();
    let mats = mats?;

    let node_count = mesh.nodes.len();
    let dof_count = node_count * 5;
    let mut fixed_mask = vec![false; dof_count];
    for &n in &mesh.fixed_nodes {
        for d in 0..5 {
            fixed_mask[5 * n + d] = true;
        }
    }

    let mut rhs = vec![0.0f64; dof_count];
    let mut total_app_f = [0.0f64; 3];
    let mut total_app_m = [0.0f64; 3];
    for &(nid, f5) in &mesh.loads {
        for d in 0..5 {
            rhs[5 * nid + d] += f5[d];
        }
        let f_vec = [f5[0], f5[1], f5[2]];
        let m_loc = add3(
            [mesh.nodes[nid].basis1[0] * f5[3], mesh.nodes[nid].basis1[1] * f5[3], mesh.nodes[nid].basis1[2] * f5[3]],
            [mesh.nodes[nid].basis2[0] * f5[4], mesh.nodes[nid].basis2[1] * f5[4], mesh.nodes[nid].basis2[2] * f5[4]],
        );
        let rxf = cross3(mesh.nodes[nid].pos, f_vec);
        for k in 0..3 {
            total_app_f[k] += f_vec[k];
            total_app_m[k] += rxf[k] + m_loc[k];
        }
    }

    let mut triplets = Vec::with_capacity(mats.len() * 120 + dof_count);
    let mut dof_map = [0usize; 15];
    for mat in &mats {
        for a in 0..3 {
            let b = mat.ordered[a] * 5;
            for d in 0..5 {
                dof_map[5 * a + d] = b + d;
            }
        }
        for i in 0..15 {
            let gi = dof_map[i];
            if fixed_mask[gi] {
                continue;
            }
            for j in 0..15 {
                let gj = dof_map[j];
                if !fixed_mask[gj] && gi >= gj {
                    let v = mat.k_global[i][j];
                    if v.abs() > 1e-24 {
                        triplets.push(Triplet::new(gi, gj, v));
                    }
                }
            }
        }
    }
    for d in 0..dof_count {
        if fixed_mask[d] {
            triplets.push(Triplet::new(d, d, 1.0));
            rhs[d] = 0.0;
        }
    }

    let k_mat = SparseColMat::<usize, f64>::try_new_from_triplets(dof_count, dof_count, &triplets)
        .map_err(|e| format!("Failed to construct shell sparse matrix: {e:?}"))?;
    let llt = k_mat
        .sp_cholesky(Side::Lower)
        .map_err(|e| format!("Shell sparse Cholesky failed: {e:?}"))?;
    let b_col = Col::<f64>::from_fn(dof_count, |i| rhs[i]);
    let u_col = llt.solve(&b_col);
    let u_global: Vec<f64> = (0..dof_count).map(|i| u_col[i]).collect();

    // Recover element internal forces at fixed DOFs & surface average stresses
    let mut k_u_global = vec![0.0f64; dof_count];
    for mat in &mats {
        let mut u_el = [0.0f64; 15];
        for a in 0..3 {
            let b = mat.ordered[a] * 5;
            for d in 0..5 {
                u_el[5 * a + d] = u_global[b + d];
            }
        }
        for i in 0..15 {
            let gi = mat.ordered[i / 5] * 5 + (i % 5);
            if !fixed_mask[gi] {
                continue;
            }
            let mut row_v = 0.0;
            for j in 0..15 {
                row_v += mat.k_global[i][j] * u_el[j];
            }
            k_u_global[gi] += row_v;
        }
    }

    let mut total_reac_f = [0.0f64; 3];
    let mut total_reac_m = [0.0f64; 3];
    for &nid in &mesh.fixed_nodes {
        let b = 5 * nid;
        let rf = [k_u_global[b], k_u_global[b + 1], k_u_global[b + 2]];
        let rm_loc = add3(
            [mesh.nodes[nid].basis1[0] * k_u_global[b + 3], mesh.nodes[nid].basis1[1] * k_u_global[b + 3], mesh.nodes[nid].basis1[2] * k_u_global[b + 3]],
            [mesh.nodes[nid].basis2[0] * k_u_global[b + 4], mesh.nodes[nid].basis2[1] * k_u_global[b + 4], mesh.nodes[nid].basis2[2] * k_u_global[b + 4]],
        );
        let rxf = cross3(mesh.nodes[nid].pos, rf);
        for k in 0..3 {
            total_reac_f[k] += rf[k];
            total_reac_m[k] += rxf[k] + rm_loc[k];
        }
    }

    let res_f = [
        total_app_f[0] + total_reac_f[0],
        total_app_f[1] + total_reac_f[1],
        total_app_f[2] + total_reac_f[2],
    ];
    let res_m = [
        total_app_m[0] + total_reac_m[0],
        total_app_m[1] + total_reac_m[1],
        total_app_m[2] + total_reac_m[2],
    ];
    let f_scale = norm3(total_app_f).max(norm3(total_reac_f)).max(1.0);
    let m_scale = norm3(total_app_m).max(norm3(total_reac_m)).max(1.0);

    let recovered: Vec<([f64; 3], [f64; 3])> = mats
        .par_iter()
        .map(|mat| {
            let mut u_g = [0.0f64; 15];
            for a in 0..3 {
                let b = mat.ordered[a] * 5;
                for d in 0..5 {
                    u_g[5 * a + d] = u_global[b + d];
                }
            }
            let mut u_loc = [0.0f64; 15];
            for i in 0..15 {
                let mut s = 0.0;
                for j in 0..15 {
                    s += mat.t_mat[i][j] * u_g[j];
                }
                u_loc[i] = s;
            }
            let mem_d = [u_loc[0], u_loc[1], u_loc[5], u_loc[6], u_loc[10], u_loc[11]];
            let bnd_d = [u_loc[2], u_loc[3], u_loc[4], u_loc[7], u_loc[8], u_loc[9], u_loc[12], u_loc[13], u_loc[14]];
            let mut eps_m = [0.0f64; 3];
            for r in 0..3 {
                for c in 0..6 {
                    eps_m[r] += mat.b_mem[r][c] * mem_d[c];
                }
            }
            let mut sig_m = [0.0f64; 3];
            for r in 0..3 {
                sig_m[r] = d_ps[r][0] * eps_m[0] + d_ps[r][1] * eps_m[1] + d_ps[r][2] * eps_m[2];
            }
            let mut top = [0.0f64; 3];
            let mut bot = [0.0f64; 3];
            let z = 0.5 * mat.thickness;
            for ip in 0..3 {
                let mut kap = [0.0f64; 3];
                for r in 0..3 {
                    for c in 0..9 {
                        kap[r] += mat.b_bend[ip][r][c] * bnd_d[c];
                    }
                }
                let eps_b = [z * kap[0], z * kap[1], z * kap[2]];
                let sig_b = [
                    d_ps[0][0] * eps_b[0] + d_ps[0][1] * eps_b[1] + d_ps[0][2] * eps_b[2],
                    d_ps[1][0] * eps_b[0] + d_ps[1][1] * eps_b[1] + d_ps[1][2] * eps_b[2],
                    d_ps[2][0] * eps_b[0] + d_ps[2][1] * eps_b[1] + d_ps[2][2] * eps_b[2],
                ];
                for c in 0..3 {
                    top[c] += (sig_m[c] + sig_b[c]) / 3.0;
                    bot[c] += (sig_m[c] - sig_b[c]) / 3.0;
                }
            }
            (top, bot)
        })
        .collect();

    let mut elem_avg_top = Vec::with_capacity(recovered.len());
    let mut elem_avg_bot = Vec::with_capacity(recovered.len());
    for (t_s, b_s) in recovered {
        elem_avg_top.push(t_s);
        elem_avg_bot.push(b_s);
    }

    // Lookup Ring k, Col c -> two triangle indices (k >= 0)
    let mut ring_lookup: HashMap<(usize, usize), [usize; 2]> = HashMap::new();
    for (eid, el) in mesh.elements.iter().enumerate() {
        if let ElemKind::Ring { k, col } = el.kind {
            ring_lookup
                .entry((k, col))
                .and_modify(|pair| pair[1] = eid)
                .or_insert([eid, usize::MAX]);
        }
    }

    let axis_cols: [(&str, usize); 4] = if mesh.is_lug {
        let ns = mesh.ns_lug;
        let nx = mesh.nx_lug;
        [
            ("A", ns / 2),
            ("B", ns + nx + ns / 2),
            ("C", 2 * ns + nx + nx / 2),
            ("D", ns + nx / 2),
        ]
    } else {
        let targets = [
            ("A", -PI / 2.0),
            ("B", PI / 2.0),
            ("C", PI),
            ("D", 0.0),
        ];
        targets.map(|(lbl, target)| {
            let q = mesh
                .angles
                .iter()
                .enumerate()
                .min_by(|(_, &a1), (_, &a2)| {
                    let g1 = (a1 - target).sin().atan2((a1 - target).cos()).abs();
                    let g2 = (a2 - target).sin().atan2((a2 - target).cos()).abs();
                    g1.partial_cmp(&g2).unwrap()
                })
                .map(|(idx, _)| idx)
                .unwrap_or(0);
            (lbl, q)
        })
    };

    let mut wrc_map: HashMap<String, ShellPointResult> = HashMap::new();
    for &(label, q) in &axis_cols {
        let cols = [(q + mesh.m - 1) % mesh.m, q];
        let ring_sample = |k: usize, is_top: bool| -> (f64, f64, f64, f64) {
            let mut sum_c = 0.0;
            let mut sum_l = 0.0;
            let mut sum_sh = 0.0;
            let mut sum_d = 0.0;
            let mut cnt = 0.0;
            for c in cols {
                if let Some(&pair) = ring_lookup.get(&(k, c)) {
                    for eid in pair {
                        if eid == usize::MAX {
                            continue;
                        }
                        let el = &mesh.elements[eid];
                        let mat = &mats[eid];
                        let mut cent = [0.0; 3];
                        for &nid in &el.nodes {
                            let p = mesh.nodes[nid].pos;
                            cent[0] += p[0] / 3.0;
                            cent[1] += p[1] / 3.0;
                            cent[2] += p[2] / 3.0;
                        }
                        let th = cent[1].atan2(cent[2]);
                        let circ_dir = [0.0, th.cos(), -th.sin()];
                        let long_dir = [1.0, 0.0, 0.0];
                        let (ca, cb) = in_plane_axis(circ_dir, &mat.frame);
                        let (la, lb) = in_plane_axis(long_dir, &mat.frame);
                        let st = if is_top { elem_avg_top[eid] } else { elem_avg_bot[eid] };
                        sum_c += project_stress(st, ca, cb);
                        sum_l += project_stress(st, la, lb);
                        sum_sh += shear_project(st, ca, cb, la, lb);
                        let s_pos = mesh.r_mean * th;
                        let x_rel = cent[0] - mesh.xc;
                        let dist = if mesh.is_lug {
                            match label {
                                "A" => -x_rel - mesh.c2,
                                "B" => x_rel - mesh.c2,
                                "C" => -s_pos - mesh.c1,
                                _ => s_pos - mesh.c1,
                            }
                        } else {
                            s_pos.hypot(x_rel)
                        };
                        sum_d += dist;
                        cnt += 1.0;
                    }
                }
            }
            (sum_c / cnt, sum_l / cnt, sum_sh / cnt, sum_d / cnt)
        };

        for (suffix, is_top) in [("u", true), ("l", false)] {
            let v1 = ring_sample(0, is_top);
            let v2 = ring_sample(1, is_top);
            let target_r = if mesh.is_lug { 0.0 } else { mesh.r0 };
            let f = (target_r - v1.3) / (v2.3 - v1.3);
            let circ = (v1.0 + f * (v2.0 - v1.0)) * 1e-6;
            let long = (v1.1 + f * (v2.1 - v1.1)) * 1e-6;
            let shear_sign = if label == "C" || label == "D" { -1.0 } else { 1.0 };
            let shear = shear_sign * (v1.2 + f * (v2.2 - v1.2)) * 1e-6;
            let si = tresca_2d(circ, long, shear);
            let loc = format!("{label}{suffix}");
            wrc_map.insert(
                loc.clone(),
                ShellPointResult {
                    location: loc,
                    circumferential_mpa: circ,
                    longitudinal_mpa: long,
                    shear_mpa: shear,
                    stress_intensity_mpa: si,
                },
            );
        }
    }

    let wrc_points: Vec<ShellPointResult> = LOCATIONS
        .iter()
        .map(|&l| wrc_map.remove(l).unwrap())
        .collect();
    let gov = wrc_points
        .iter()
        .max_by(|a, b| a.stress_intensity_mpa.partial_cmp(&b.stress_intensity_mpa).unwrap())
        .unwrap()
        .clone();

    let audit = EquilibriumAudit {
        support_reactions:None,
        total_applied_force_n: total_app_f,
        total_reaction_force_n: total_reac_f,
        force_balance_scale_n:f_scale,
        moment_balance_scale_nm:m_scale,
        force_balance_rel_error: norm3(res_f) / f_scale,
        total_applied_moment_nm: total_app_m,
        total_reaction_moment_nm: total_reac_m,
        moment_balance_rel_error: norm3(res_m) / m_scale,
        max_stress_discontinuity_pa: 0.0,
        mean_stress_discontinuity_ratio: 0.0,
    };

    Ok(SingleSolveOutcome {
        mesh,
        mats,
        u_global,
        elem_avg_top,
        elem_avg_bot,
        wrc_points,
        governing_location: gov.location,
        governing_si_mpa: gov.stress_intensity_mpa,
        audit,
    })
}

fn observed_order_celik(change_ratio: f64, r21: f64, r32: f64) -> Option<f64> {
    if !(change_ratio > r21.ln() / r32.ln()) {
        return None;
    }
    let excess = |p: f64| -> f64 { (r21.powf(p) - 1.0) / (1.0 - r32.powf(-p)) - change_ratio };
    let mut low = 0.0f64;
    let mut high = 1.0f64;
    while excess(high) < 0.0 {
        low = high;
        high *= 2.0;
        if high > 64.0 {
            return Some(64.0);
        }
    }
    for _ in 0..200 {
        if high - low <= 1e-13 * high {
            break;
        }
        let mid = 0.5 * (low + high);
        if excess(mid) < 0.0 {
            low = mid;
        } else {
            high = mid;
        }
    }
    Some(0.5 * (low + high))
}

fn compute_gci(vals: [f64; 3], dofs: [usize; 3]) -> (Option<f64>, Option<f64>, String) {
    let h = [
        1.0 / (dofs[0] as f64).sqrt(),
        1.0 / (dofs[1] as f64).sqrt(),
        1.0 / (dofs[2] as f64).sqrt(),
    ];
    let r21 = h[0] / h[1];
    let r32 = h[1] / h[2];
    let e21 = vals[0] - vals[1];
    let e32 = vals[1] - vals[2];
    let fine = vals[2];
    if fine.abs() < 1e-12 {
        return (None, None, "Not judged".into());
    }
    if e21 * e32 < 0.0 {
        let swing = (vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            - vals.iter().cloned().fold(f64::INFINITY, f64::min))
            / fine.abs();
        let word = if swing <= 0.02 { "Pass (small swing)" } else { "Oscillatory" };
        return (None, None, word.into());
    }
    if e32.abs() <= 1e-12 {
        return (Some(0.0), Some(fine), "Pass".into());
    }
    if let Some(p) = observed_order_celik((e21 / e32).abs(), r21, r32) {
        let denom = r32.powf(p) - 1.0;
        if denom > 0.0 {
            let rich = fine + (fine - vals[1]) / denom;
            let gci_pct = 100.0 * 1.25 * (fine - vals[1]).abs() / (denom * fine.abs());
            let word = if gci_pct <= 5.0 { "Pass" } else { "Not converged" };
            return (Some(gci_pct), Some(rich), word.into());
        }
    }
    (None, None, "Divergent / Pre-asymptotic".into())
}

fn map_point_to_world(pos_local: [f64; 3], length: f64, cos_a: f64, sin_a: f64) -> [f64; 3] {
    let x_w = length - pos_local[0];
    let y0 = pos_local[2];
    let z0 = pos_local[1];
    [x_w, y0 * cos_a - z0 * sin_a, y0 * sin_a + z0 * cos_a]
}

fn map_vec_to_world(vec_local: [f64; 3], cos_a: f64, sin_a: f64) -> [f64; 3] {
    let vx = -vec_local[0];
    let vy0 = vec_local[2];
    let vz0 = vec_local[1];
    [vx, vy0 * cos_a - vz0 * sin_a, vy0 * sin_a + vz0 * cos_a]
}

pub fn solve_shell_nozzle(cfg: &ShellNozzleConfig) -> Result<ShellNozzleOutput, String> {
    let t = cfg.shell_thickness_m - cfg.corrosion_allowance_m.max(0.0);
    if t <= 0.0 {
        return Err("Corroded shell thickness (T - CA) must be positive.".into());
    }
    if cfg.shell_od_m <= 2.0 * t {
        return Err("Shell OD must exceed 2 * thickness.".into());
    }
    let rm = 0.5 * (cfg.shell_od_m - t);
    let gamma = rm / t;
    let is_lug = cfg.attachment_kind.eq_ignore_ascii_case("lug")
        || cfg.attachment_kind.eq_ignore_ascii_case("rectangular");

    let mut notes = Vec::new();
    let pad_od = cfg.pad_od_m.unwrap_or(0.0);
    let pad_t = cfg.pad_thickness_m.unwrap_or(0.0);
    let use_pad_edge = !is_lug && pad_od > cfg.attachment_od_m + 1e-6 && pad_t > 1e-6;
    let effective_att_od = if use_pad_edge {
        notes.push(format!(
            "Reinforcing pad present: Shell FE models rigid pad edge OD {:.1} mm on bare shell {:.1} mm (LAFEA PAD_EDGE rule).",
            pad_od * 1e3,
            t * 1e3
        ));
        pad_od
    } else {
        cfg.attachment_od_m
    };

    let r0 = if is_lug {
        0.5 * cfg.lug_width_around_m.unwrap_or(0.1).max(cfg.lug_length_along_m.unwrap_or(0.1))
    } else {
        0.5 * effective_att_od
    };
    let beta = if is_lug { 0.5 * cfg.lug_width_around_m.unwrap_or(0.1) / rm } else { 0.875 * r0 / rm };
    let default_plug = if is_lug { 4.0 } else { 10.0 };
    let plug_factor = cfg.plug_factor.unwrap_or(default_plug);
    let n_div = cfg.patch_divisions.unwrap_or(16);
    let n_rings = cfg.rings.unwrap_or(10);
    let length = cfg.cylinder_length_m;
    let xc_model = length - cfg.attachment_station_m;

    let build_for = |nd: usize, nr: usize| -> Result<BuiltMesh, String> {
        if is_lug {
            let c1 = 0.5 * cfg.lug_width_around_m.unwrap_or(0.1);
            let c2 = 0.5 * cfg.lug_length_along_m.unwrap_or(0.2);
            build_lug_mesh(rm, t, c1, c2, length, xc_model, &cfg.wrc_loads, nd, nr, plug_factor)
        } else {
            build_nozzle_mesh(rm, t, r0, length, xc_model, &cfg.wrc_loads, nd, nr, plug_factor)
        }
    };

    let shown_mesh = build_for(n_div, n_rings)?;
    let shown = solve_single_mesh(shown_mesh, cfg.elastic_modulus_pa, cfg.poissons_ratio)?;

    let (mut gci_pct, mut richardson_mpa, mut conv_word) = (None, None, None);
    if cfg.run_convergence.unwrap_or(true) && n_div == 16 && n_rings == 10 {
        if let (Ok(m_c), Ok(m_f)) = (build_for(12, 8), build_for(24, 15)) {
            if let (Ok(r_c), Ok(r_f)) = (
                solve_single_mesh(m_c, cfg.elastic_modulus_pa, cfg.poissons_ratio),
                solve_single_mesh(m_f, cfg.elastic_modulus_pa, cfg.poissons_ratio),
            ) {
                let vals = [r_c.governing_si_mpa, shown.governing_si_mpa, r_f.governing_si_mpa];
                let dofs = [
                    r_c.mesh.nodes.len() * 5,
                    shown.mesh.nodes.len() * 5,
                    r_f.mesh.nodes.len() * 5,
                ];
                let (g, r_val, w) = compute_gci(vals, dofs);
                gci_pct = g;
                richardson_mpa = r_val;
                conv_word = Some(w);
            }
        }
    }

    // Transform geometry, displacements & nodal shell surface stresses to World 3D coordinates (+X cylinder, angleDeg around +X from +Y)
    let angle_rad = cfg.attachment_angle_deg.to_radians();
    let cos_a = angle_rad.cos();
    let sin_a = angle_rad.sin();
    let node_count = shown.mesh.nodes.len();
    let elem_count = shown.mesh.elements.len();

    let mut node_coords_f64 = Vec::with_capacity(node_count * 3);
    let mut nodal_disp_f32 = Vec::with_capacity(node_count * 3);
    let mut max_disp = 0.0f64;
    for (nid, nd) in shown.mesh.nodes.iter().enumerate() {
        let pw = map_point_to_world(nd.pos, length, cos_a, sin_a);
        node_coords_f64.extend_from_slice(&pw);
        let ul = [shown.u_global[5 * nid], shown.u_global[5 * nid + 1], shown.u_global[5 * nid + 2]];
        let uw = map_vec_to_world(ul, cos_a, sin_a);
        nodal_disp_f32.push(uw[0] as f32);
        nodal_disp_f32.push(uw[1] as f32);
        nodal_disp_f32.push(uw[2] as f32);
        max_disp = max_disp.max(norm3(uw));
    }

    let mut boundary_tri_indices = Vec::with_capacity(elem_count * 3);
    let mut boundary_tri_to_element = Vec::with_capacity(elem_count);
    let mut element_quality = vec![1.0f32; elem_count];

    let mut node_shell_area = vec![0.0f64; node_count];
    let mut node_tensor_sum = vec![[0.0f64; 6]; node_count];
    let mut elem_global_tensor = vec![[0.0f64; 6]; elem_count];
    let mut elem_tresca_pa = vec![0.0f64; elem_count];
    let mut elem_vm_pa = vec![0.0f64; elem_count];

    for (eid, el) in shown.mesh.elements.iter().enumerate() {
        boundary_tri_indices.push(el.nodes[0] as u32);
        boundary_tri_indices.push(el.nodes[1] as u32);
        boundary_tri_indices.push(el.nodes[2] as u32);
        boundary_tri_to_element.push(eid as u32);
        if matches!(el.kind, ElemKind::Plug) {
            element_quality[eid] = 0.85;
            continue;
        }
        let top = shown.elem_avg_top[eid];
        let bot = shown.elem_avg_bot[eid];
        let tr_t = tresca_2d(top[0], top[1], top[2]);
        let tr_b = tresca_2d(bot[0], bot[1], bot[2]);
        let chosen = if tr_t >= tr_b { top } else { bot };
        let ex_w = map_vec_to_world(shown.mats[eid].frame.ex, cos_a, sin_a);
        let ey_w = map_vec_to_world(shown.mats[eid].frame.ey, cos_a, sin_a);
        let g = [
            chosen[0] * ex_w[0] * ex_w[0] + chosen[1] * ey_w[0] * ey_w[0] + 2.0 * chosen[2] * ex_w[0] * ey_w[0],
            chosen[0] * ex_w[1] * ex_w[1] + chosen[1] * ey_w[1] * ey_w[1] + 2.0 * chosen[2] * ex_w[1] * ey_w[1],
            chosen[0] * ex_w[2] * ex_w[2] + chosen[1] * ey_w[2] * ey_w[2] + 2.0 * chosen[2] * ex_w[2] * ey_w[2],
            chosen[0] * ex_w[0] * ex_w[1] + chosen[1] * ey_w[0] * ey_w[1] + chosen[2] * (ex_w[0] * ey_w[1] + ex_w[1] * ey_w[0]),
            chosen[0] * ex_w[1] * ex_w[2] + chosen[1] * ey_w[1] * ey_w[2] + chosen[2] * (ex_w[1] * ey_w[2] + ex_w[2] * ey_w[1]),
            chosen[0] * ex_w[2] * ex_w[0] + chosen[1] * ey_w[2] * ey_w[0] + chosen[2] * (ex_w[2] * ey_w[0] + ex_w[0] * ey_w[2]),
        ];
        elem_global_tensor[eid] = g;
        elem_tresca_pa[eid] = tr_t.max(tr_b);
        elem_vm_pa[eid] = von_mises_from_tensor(g);

        let w_a = shown.mats[eid].frame.area.max(1e-18);
        for &nid in &el.nodes {
            node_shell_area[nid] += w_a;
            for c in 0..6 {
                node_tensor_sum[nid][c] += g[c] * w_a;
            }
        }
    }

    // Nodal averaged shell surface stresses (plug-only nodes remain 0)
    let eff_yield = cfg.yield_strength_pa * cfg.strength_knockdown.unwrap_or(1.0);
    let mut nodal_stress_tensor_f32 = Vec::with_capacity(node_count * 6);
    let mut nodal_principals_f32 = Vec::with_capacity(node_count * 3);
    let mut nodal_von_mises_f32 = Vec::with_capacity(node_count);
    let mut nodal_tresca_f32 = Vec::with_capacity(node_count);
    let mut nodal_safety_factor_f32 = Vec::with_capacity(node_count);
    let mut node_tresca_val = vec![0.0f64; node_count];
    let mut err_sq = vec![0.0f64; node_count];
    let mut err_cnt = vec![0u32; node_count];

    let mut max_vm = 0.0f64;
    let mut max_tr = 0.0f64;
    let mut max_s1 = f64::NEG_INFINITY;
    let mut min_s3 = f64::INFINITY;
    let mut min_sf = f64::INFINITY;

    for nid in 0..node_count {
        let s = if node_shell_area[nid] > 0.0 {
            let inv = 1.0 / node_shell_area[nid];
            let a = node_tensor_sum[nid];
            [a[0] * inv, a[1] * inv, a[2] * inv, a[3] * inv, a[4] * inv, a[5] * inv]
        } else {
            [0.0; 6]
        };
        for c in 0..6 {
            nodal_stress_tensor_f32.push(s[c] as f32);
        }
        let p = principal_stresses(s);
        nodal_principals_f32.push(p[0] as f32);
        nodal_principals_f32.push(p[1] as f32);
        nodal_principals_f32.push(p[2] as f32);
        let vm = von_mises_from_tensor(s);
        let tr = p[0] - p[2];
        node_tresca_val[nid] = tr;
        let sf = if tr > 1e-3 { (eff_yield / tr).min(99.9) } else { 99.9 };
        nodal_von_mises_f32.push(vm as f32);
        nodal_tresca_f32.push(tr as f32);
        nodal_safety_factor_f32.push(sf as f32);
        if node_shell_area[nid] > 0.0 {
            max_vm = max_vm.max(vm);
            max_tr = max_tr.max(tr);
            max_s1 = max_s1.max(p[0]);
            min_s3 = min_s3.min(p[2]);
            min_sf = min_sf.min(sf);
        }
    }

    for (eid, el) in shown.mesh.elements.iter().enumerate() {
        if matches!(el.kind, ElemKind::Plug) {
            continue;
        }
        for &nid in &el.nodes {
            let d = (elem_tresca_pa[eid] - node_tresca_val[nid]).abs();
            err_sq[nid] += d * d;
            err_cnt[nid] += 1;
        }
    }
    let mut nodal_stress_error_f32 = Vec::with_capacity(node_count);
    let mut max_err = 0.0f64;
    let mut sum_err = 0.0f64;
    let mut sum_tr = 0.0f64;
    let mut active_nodes = 0usize;
    for nid in 0..node_count {
        let rms = if err_cnt[nid] > 0 {
            (err_sq[nid] / err_cnt[nid] as f64).sqrt()
        } else {
            0.0
        };
        nodal_stress_error_f32.push(rms as f32);
        if err_cnt[nid] > 0 {
            max_err = max_err.max(rms);
            sum_err += rms;
            sum_tr += node_tresca_val[nid];
            active_nodes += 1;
        }
    }
    let mut audit = shown.audit;
    audit.max_stress_discontinuity_pa = max_err;
    audit.mean_stress_discontinuity_ratio = if active_nodes > 0 && sum_tr > 1e-6 {
        sum_err / sum_tr
    } else {
        0.0
    };

    notes.push(format!(
        "5-DOF CST+DKT thin-shell model: {} nodes, {} elements ({} DOFs), DISPLACEMENT normal rotation.",
        node_count, elem_count, node_count * 5
    ));

    // External FE is intentionally preserved as its own reference result.
    // Closed-end nominal pressure membrane is a separately named linear
    // superposition at the WRC surface points, not pressure-driven nodal FEA.
    let pressure = cfg.design_pressure_pa.unwrap_or(0.0);
    if !pressure.is_finite() || pressure < 0.0 {
        return Err("Design pressure must be finite and nonnegative.".into());
    }
    let pressure_hoop_mpa = if pressure > 0.0 { Some(pressure * rm / t * 1e-6) } else { None };
    let pressure_plus_external_points = match pressure_hoop_mpa {
        None => Vec::new(),
        Some(hoop) => {
            notes.push("Pressure comparison is closed-end nominal membrane superimposed on external-load WRC-point FE stresses; the mesh contour and displacements remain external-load-only.".into());
            shown.wrc_points.iter().map(|r| {
                let c = r.circumferential_mpa + hoop;
                let l = r.longitudinal_mpa + hoop / 2.0;
                ShellPointResult {location:r.location.clone(),circumferential_mpa:c,longitudinal_mpa:l,shear_mpa:r.shear_mpa,stress_intensity_mpa:tresca_2d(c,l,r.shear_mpa)}
            }).collect()
        }
    };

    Ok(ShellNozzleOutput {
        node_count,
        element_count: elem_count,
        dof_count: node_count * 5,
        node_coords_f64,
        boundary_tri_indices,
        boundary_tri_to_element,
        element_quality,
        nodal_disp_f32,
        nodal_stress_tensor_f32,
        nodal_principals_f32,
        nodal_von_mises_f32,
        nodal_tresca_f32,
        nodal_safety_factor_f32,
        nodal_stress_error_f32,
        max_displacement_m: max_disp,
        max_von_mises_pa: max_vm,
        max_tresca_pa: max_tr,
        max_principal_pa: if max_s1.is_finite() { max_s1 } else { 0.0 },
        min_principal_pa: if min_s3.is_finite() { min_s3 } else { 0.0 },
        min_safety_factor: if min_sf.is_finite() { min_sf } else { 99.9 },
        wrc_points: shown.wrc_points,
        pressure_plus_external_points,
        pressure_hoop_mpa,
        governing_location: shown.governing_location,
        governing_si_mpa: shown.governing_si_mpa,
        shell_rm_m: rm,
        shell_thick_m: t,
        effective_r0_m: r0,
        gamma,
        beta,
        gci_pct,
        convergence_word: conv_word,
        richardson_mpa,
        audit,
        notes,
    })
}
