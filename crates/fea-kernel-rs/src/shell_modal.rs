use crate::frames::{build_node_frames,cross3,NodeFrame};
use crate::modal::{init_subspace,invert_lower_triangular,ModalOutput,ModeSummary};
use crate::shell::plane_stress_mat;
use crate::shell_general::{build_general_element,GeneralShellConfig};
use crate::types::BoundaryConstraint;
use faer::{Mat,Side};
use faer::sparse::{SparseColMat,Triplet};
use faer::linalg::solvers::Solve;
use serde::{Deserialize,Serialize};

#[derive(Deserialize,Serialize)]
pub struct ShellModalConfig {
    pub shell:GeneralShellConfig,
    pub num_modes:usize,
    pub shift_omega_sq:f64,
    pub max_iterations:usize,
    pub rel_tol:f64,
}
fn basis(f:&NodeFrame,k:usize)->[f64;6]{
    let mut a=[0.;6];
    if k<3 {a[..3].copy_from_slice(&f.q[k]);} else {a[k]=1.;}
    a
}
pub fn solve_shell_modal(coords:&[f64],conn:&[u32],cfg:&ShellModalConfig)->Result<ModalOutput,String>{
    let c=&cfg.shell;
    let n=coords.len()/3;let nd=n*6;
    if n==0||coords.len()%3!=0||conn.is_empty()||conn.len()%3!=0||conn.iter().any(|&i|i as usize>=n){return Err("Invalid shell modal mesh.".into())}
    if !c.material.density_kg_m3.is_finite()||c.material.density_kg_m3<=0.||c.default_thickness_m<=0. {return Err("Shell modal requires positive density and thickness.".into())}
    if c.constraints.iter().any(|v|!matches!(v,BoundaryConstraint::Fixed{..}|BoundaryConstraint::SlidingPlane{..}|BoundaryConstraint::CylindricalSupport{..})){return Err("Shell modal: only fixed and homogeneous directional constraints are qualified.".into())}
    let frames=build_node_frames(coords,&c.constraints)?;
    let mut fixed=vec![false;nd];
    for i in 0..n{for k in 0..3{fixed[6*i+k]=frames[i].fixed_local[k];}}
    for v in &c.constraints {if let BoundaryConstraint::Fixed{node_indices}=v {for &i in node_indices{for k in 3..6{fixed[6*i as usize+k]=true;}}}}
    let free=fixed.iter().filter(|x|!**x).count();if free==0{return Err("No free shell modal equations.".into())}
    let m=cfg.num_modes.clamp(1,free);let q=(2*m).max(m+8).min(free);
    let d=plane_stress_mat(c.material.youngs_modulus_pa,c.material.poissons_ratio);
    let mut kt=Vec::new();let mut mt=Vec::new();let mut lump=vec![0.;n];
    for (e,ids) in conn.chunks_exact(3).enumerate(){
        let t=c.element_thicknesses_m.as_ref().and_then(|v|v.get(e)).copied().unwrap_or(c.default_thickness_m);
        if !t.is_finite()||t<=0.{return Err("Invalid element thickness.".into())}
        let el=build_general_element([ids[0]as usize,ids[1]as usize,ids[2]as usize],coords,t,c.material.youngs_modulus_pa,&d)?;
        let mass=c.material.density_kg_m3*t*el.area;let normal=cross3(el.ex,el.ey);
        for &a in &el.nodes{lump[a]+=mass/3.;}
        let sigma=cfg.shift_omega_sq.max(0.);
        for a in 0..3 {for b in 0..3{
            let na=el.nodes[a];let nb=el.nodes[b];let coeff=mass*(if a==b{2.}else{1.})/12.;
            for i in 0..6 {let r=na*6+i;if fixed[r]{continue} let u=basis(&frames[na],i);
                for j in 0..6{let s=nb*6+j;if fixed[s]{continue}let v=basis(&frames[nb],j);
                    let mm=if i<3&&j<3{coeff*(0..3).map(|k|u[k]*v[k]).sum::<f64>()}
                    else if i>=3&&j>=3 {coeff*t*t/12.*((if i==j{1.}else{0.})-(1.-1e-4)*normal[i-3]*normal[j-3])}else{0.};
                    if mm.abs()>1e-30{mt.push(Triplet::new(r,s,mm));}
                    if r>=s{let mut k=0.;for h in 0..6{if u[h]==0.{continue}for z in 0..6{k+=u[h]*el.k_global[a*6+h][b*6+z]*v[z];}}
                    let kv=k+sigma*mm;if kv.abs()>1e-25{kt.push(Triplet::new(r,s,kv));}}
                }
            }
        }}
    }
    for i in 0..nd{if fixed[i]{kt.push(Triplet::new(i,i,1.));}}
    let k=SparseColMat::<usize,f64>::try_new_from_triplets(nd,nd,&kt).map_err(|e|format!("Shell modal K assembly: {e:?}"))?;
    let mass=SparseColMat::<usize,f64>::try_new_from_triplets(nd,nd,&mt).map_err(|e|format!("Shell modal M assembly: {e:?}"))?;
    let factor=k.sp_cholesky(Side::Lower).map_err(|_|"Shell modal stiffness singular; constrain the model or supply a positive shift.")?;
    let mut x=init_subspace(nd,q,&fixed);let mut eigs=vec![0.;m];let mut converged=false;let mut iterations=0;
    for iter in 1..=cfg.max_iterations.max(2){
        iterations=iter;let mx=&mass*&x;let y=factor.solve(&mx);let my=&mass*&y;
        let mut mr=y.transpose()*&my;let mut kr=y.transpose()*&mx;
        for i in 0..q{for j in 0..=i{let a=0.5*(mr[(i,j)]+mr[(j,i)]);let b=0.5*(kr[(i,j)]+kr[(j,i)])-cfg.shift_omega_sq.max(0.)*a;mr[(i,j)]=a;mr[(j,i)]=a;kr[(i,j)]=b;kr[(j,i)]=b;}}
        let l=mr.llt(Side::Lower).map_err(|_|"Shell modal subspace mass is singular.")?;let li=invert_lower_triangular(l.L());
        let a=&li*&kr*li.transpose();let ev=a.self_adjoint_eigen(Side::Lower).map_err(|e|format!("Shell modal eigen: {e:?}"))?;
        let values=ev.S().column_vector();let mut order:Vec<_>=(0..q).collect();order.sort_by(|&i,&j|values[i].total_cmp(&values[j]));
        let z=Mat::from_fn(q,q,|i,j|ev.U()[(i,order[j])]);x=&y*(li.transpose()*z);
        let mut err=0.0_f64;
        for i in 0..m{let v=values[order[i]];if v< -1e-6{return Err("Negative shell modal eigenvalue.".into())}err=err.max((v-eigs[i]).abs()/v.abs().max(1e-6));eigs[i]=v.max(0.);}
        if iter>1&&err<cfg.rel_tol{converged=true;break}
    }
    let tm=lump.iter().sum::<f64>();let mut modes=Vec::new();let mut shapes=Vec::new();
    for i in 0..m{let mut gamma=[0.;3];for a in 0..n{let g=frames[a].to_global([x[(6*a,i)],x[(6*a+1,i)],x[(6*a+2,i)]]);for k in 0..3{gamma[k]+=lump[a]*g[k];shapes.push(g[k]as f32);}}
      let omega=eigs[i].sqrt();let eff=gamma.map(|g|g*g);
      modes.push(ModeSummary{mode_index:i+1,frequency_hz:omega/(2.*std::f64::consts::PI),omega_rad_s:omega,participation_factors:gamma,effective_mass_kg:eff,effective_mass_ratio:eff.map(|g|g/tm)});
    }
    // Rendering uses 3 translational components per node; six equations per node were solved.
    Ok(ModalOutput{dof_count:3*n,total_mass_kg:tm,iterations,converged,modes,mode_shapes_f32:shapes})
}
#[cfg(test)] mod tests{
 use super::*;
 use crate::types::MaterialProps;
 #[test] fn shell_modal_cantilever_mass_and_frequency(){
  let nx=24; let ny=4;let mut p=Vec::new();let mut tri=Vec::new();
  for i in 0..=nx{for j in 0..=ny{p.extend([i as f64/nx as f64,0.1*j as f64/ny as f64,0.]);}}
  for i in 0..nx{for j in 0..ny{let a=(i*(ny+1)+j)as u32;let b=a+(ny+1)as u32;tri.extend([a,b,b+1,a,b+1,a+1]);}}
  let c=ShellModalConfig{shell:GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::Fixed{node_indices:(0..=ny as u32).collect()}],loads:vec![]},num_modes:3,shift_omega_sq:0.,max_iterations:50,rel_tol:1e-7};
  let r=solve_shell_modal(&p,&tri,&c).unwrap();let expected=1.875104068711961_f64.powi(2)/(2.*std::f64::consts::PI)*(200e9*0.01_f64.powi(2)/(12.*7850.)).sqrt();
  eprintln!("Shell cantilever: f={} Hz, beam={expected}, mass={}",r.modes[0].frequency_hz,r.total_mass_kg);
  assert!(r.converged);assert!((r.total_mass_kg-7.85).abs()<1e-9);assert!((r.modes[0].frequency_hz/expected-1.).abs()<0.08);assert!(r.modes[0].effective_mass_ratio[2]>0.45);
 }
}
