use crate::frames::{build_node_frames,NodeFrame,dot3};
#[path="shell_pressure_tangent.rs"]
mod shell_pressure_tangent;
use crate::modal::{init_subspace,invert_lower_triangular};
use crate::shell::{plane_stress_mat};
use crate::shell_general::{build_general_element,solve_general_shell,GeneralShellConfig};
use crate::types::BoundaryConstraint;
use faer::{Mat,Side};
use faer::sparse::{SparseColMat,Triplet};
use faer::linalg::solvers::Solve;
use serde::{Deserialize,Serialize};

#[derive(Deserialize,Serialize)]
pub struct BucklingConfig{pub shell:GeneralShellConfig,pub num_modes:usize,pub max_iterations:usize,pub rel_tol:f64,#[serde(default)] pub follower_pressure:bool}
#[derive(Serialize)]
pub struct BucklingResult{pub factors:Vec<f64>,pub mode_shapes:Vec<f32>,pub equation_dofs:usize,pub iterations:usize,pub converged:bool,pub residuals:Vec<f64>}
fn basis(f:&NodeFrame,k:usize)->[f64;6]{let mut a=[0.;6];if k<3{a[..3].copy_from_slice(&f.q[k])}else{a[k]=1.}a}
/// Linearized stability with actual computed membrane stress and fixed load direction.
/// Optional symmetric follower-load tangent on midsurface pressure; no imperfections, contact, plasticity or collapse qualification.
pub fn shell_buckling(coords:&[f64],conn:&[u32],cfg:&BucklingConfig)->Result<BucklingResult,String>{
 let c=&cfg.shell;let n=coords.len()/3;let nd=n*6;
 if n==0||coords.len()%3!=0||conn.is_empty()||conn.len()%3!=0||conn.iter().any(|&i|i as usize>=n){return Err("Invalid shell buckling mesh.".into())}
 if c.loads.is_empty(){return Err("Buckling requires physical reference loads.".into())}
 if c.constraints.iter().any(|v|!matches!(v,BoundaryConstraint::Fixed{..}|BoundaryConstraint::SlidingPlane{..}|BoundaryConstraint::CylindricalSupport{..})){return Err("Buckling requires homogeneous fixed or directional support, not contact or rigid MPC.".into())}
 let prestress=solve_general_shell(coords,conn,c)?;
 let frames=build_node_frames(coords,&c.constraints)?;let mut fixed=vec![false;nd];
 for i in 0..n{for k in 0..3{fixed[6*i+k]=frames[i].fixed_local[k];}}
 for v in &c.constraints{if let BoundaryConstraint::Fixed{node_indices}=v{for &i in node_indices{for k in 3..6{fixed[i as usize*6+k]=true;}}}}
 let free=fixed.iter().filter(|v|!**v).count();if free==0{return Err("No free buckling equations.".into())}
 let m=cfg.num_modes.clamp(1,free);let q=(m*3).max(m+12).min(free);
 let d=plane_stress_mat(c.material.youngs_modulus_pa,c.material.poissons_ratio);
 let mut kt=Vec::new();let mut gt=Vec::new();
 for (e,ids) in conn.chunks_exact(3).enumerate(){
  let t=c.element_thicknesses_m.as_ref().and_then(|v|v.get(e)).copied().unwrap_or(c.default_thickness_m);
  let el=build_general_element([ids[0]as usize,ids[1]as usize,ids[2]as usize],coords,t,c.material.youngs_modulus_pa,&d)?;
  let mut u=[0.;6];let mut eps=[0.;3];
  for (a,&i) in el.nodes.iter().enumerate(){let v=std::array::from_fn(|k|prestress.nodal_disp_f32[3*i+k]as f64);u[2*a]=dot3(v,el.ex);u[2*a+1]=dot3(v,el.ey);}
  for k in 0..3{eps[k]=(0..6).map(|j|el.b_mem[k][j]*u[j]).sum();}
  let ns:[f64;3]=std::array::from_fn(|k|t*(0..3).map(|j|d[k][j]*eps[j]).sum::<f64>());
  for a in 0..3{for b in 0..3{
   let na=el.nodes[a];let nb=el.nodes[b];let bx=el.b_mem[0][2*a];let by=el.b_mem[1][2*a+1];let cx=el.b_mem[0][2*b];let cy=el.b_mem[1][2*b+1];
   let g=-el.area*(ns[0]*bx*cx+ns[1]*by*cy+ns[2]*(bx*cy+by*cx));
   for i in 0..6{let r=na*6+i;if fixed[r]{continue}let u=basis(&frames[na],i);
    for j in 0..6{let s=nb*6+j;if fixed[s]{continue}let v=basis(&frames[nb],j);
     if i<3&&j<3{let gv=g*(0..3).map(|k|u[k]*v[k]).sum::<f64>();if gv.abs()>1e-24{gt.push(Triplet::new(r,s,gv));}}
     if r>=s{let mut kv=0.;for h in 0..6{if u[h]==0.{continue}for z in 0..6{kv+=u[h]*el.k_global[6*a+h][6*b+z]*v[z];}}if kv.abs()>1e-24{kt.push(Triplet::new(r,s,kv));}}
    }
   }
  }}
 }
 if cfg.follower_pressure{shell_pressure_tangent::add_follower_pressure(coords,&c.loads,&frames,&fixed,&mut gt)?;}
 for i in 0..nd{if fixed[i]{kt.push(Triplet::new(i,i,1.))}}
 let ev=stability_modes(nd,&fixed,kt,gt,m,q,cfg.max_iterations,cfg.rel_tol)?;
 let mut shapes=Vec::new();
 for i in 0..m{for n in 0..n{let v=frames[n].to_global([ev.x[(6*n,i)],ev.x[(6*n+1,i)],ev.x[(6*n+2,i)]]);shapes.extend(v.map(|a|a as f32));}}
 Ok(BucklingResult{factors:ev.eigs,mode_shapes:shapes,equation_dofs:nd,iterations:ev.done,converged:ev.converged,residuals:ev.residuals})
}
pub(crate) struct StabilityModes{pub x:Mat<f64>,pub eigs:Vec<f64>,pub residuals:Vec<f64>,pub done:usize,pub converged:bool}
pub(crate) fn stability_modes(nd:usize,fixed:&[bool],kt:Vec<Triplet<usize,usize,f64>>,gt:Vec<Triplet<usize,usize,f64>>,m:usize,q:usize,max_iterations:usize,rel_tol:f64)->Result<StabilityModes,String>{
 let k=SparseColMat::<usize,f64>::try_new_from_triplets(nd,nd,&kt).map_err(|e|format!("Buckling K: {e:?}"))?;
 let full:Vec<_>=kt.iter().flat_map(|v|if v.row==v.col{vec![Triplet::new(v.row,v.col,v.val)]}else{vec![Triplet::new(v.row,v.col,v.val),Triplet::new(v.col,v.row,v.val)]}).collect();
 let kfull=SparseColMat::<usize,f64>::try_new_from_triplets(nd,nd,&full).map_err(|e|format!("Buckling K full: {e:?}"))?;
 let g=SparseColMat::<usize,f64>::try_new_from_triplets(nd,nd,&gt).map_err(|e|format!("Buckling G: {e:?}"))?;
 let llt=k.sp_cholesky(Side::Lower).map_err(|_|"Buckling elastic stiffness is singular.")?;
 let mut x=init_subspace(nd,q,&fixed);let mut eigs=vec![0.;m];let mut residuals=vec![f64::INFINITY;m];let mut done=0;let mut converged=false;
 for iter in 1..=max_iterations.max(2){
  done=iter;let gx=&g*&x;let y=llt.solve(&gx);let gy=&g*&y;
  let mut kr=y.transpose()*&gx;let mut gr=y.transpose()*&gy;
  for i in 0..q{for j in 0..=i{let a=0.5*(kr[(i,j)]+kr[(j,i)]);let b=0.5*(gr[(i,j)]+gr[(j,i)]);kr[(i,j)]=a;kr[(j,i)]=a;gr[(i,j)]=b;gr[(j,i)]=b;}}
  let l=kr.llt(Side::Lower).map_err(|_|"Buckling search subspace lost elastic rank.")?;let li=invert_lower_triangular(l.L());
  let a=&li*&gr*li.transpose();let ev=a.self_adjoint_eigen(Side::Lower).map_err(|e|format!("Buckling projected eigenproblem: {e:?}"))?;
  let values=ev.S().column_vector();let mut order:Vec<_>=(0..q).collect();order.sort_by(|&i,&j|values[j].total_cmp(&values[i]));
  let z=Mat::from_fn(q,q,|i,j|ev.U()[(i,order[j])]);x=&y*(li.transpose()*z);
  let kx=&kfull*&x;let gx=&g*&x;let mut change=0.0_f64;
  for i in 0..m{let v=values[order[i]];if !v.is_finite()||v<=1e-15{return Err("No positive compression buckling eigenpair in requested search.".into())}let lambda=1./v;change=change.max((lambda-eigs[i]).abs()/lambda);eigs[i]=lambda;
   let mut er=0.;let mut a=0.;let mut b=0.;for r in 0..nd{let p=kx[(r,i)];let q=lambda*gx[(r,i)];er+=(p-q).powi(2);a+=p*p;b+=q*q;}residuals[i]=er.sqrt()/(a.sqrt()+b.sqrt()).max(1e-30);
  }
  if iter>1&&change<rel_tol&&residuals.iter().all(|&v|v<1e-5){converged=true;break}
 }
 Ok(StabilityModes{x,eigs,residuals,done,converged})
}
#[cfg(test)]mod tests{
 use super::*;use crate::shell_general::GeneralShellLoad;use crate::types::MaterialProps;
 #[test]fn ring_held_cylinder_buckling(){
  let na=129;let nx=20;let r=1.;let t=0.01;let mut coords=Vec::new();let mut tri=Vec::new();
  for i in 0..=nx{for j in 0..na{let a=2.*std::f64::consts::PI*j as f64/na as f64;coords.extend([i as f64/nx as f64,r*a.sin(),r*a.cos()]);}}
  let idx=|i:usize,j:usize|(i*na+j%na)as u32;
  for i in 0..nx{for j in 0..na{let a=idx(i,j);let b=idx(i+1,j);let c=idx(i+1,j+1);let d=idx(i,j+1);tri.extend([a,b,c,a,c,d]);}}
  let ends=(0..na).chain(nx*na..(nx+1)*na).map(|a|a as u32).collect::<Vec<_>>();
  let cfg=BucklingConfig{shell:GeneralShellConfig{default_thickness_m:t,element_thicknesses_m:None,material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::SlidingPlane{node_indices:ends.clone(),normal:[0.,1.,0.]},BoundaryConstraint::SlidingPlane{node_indices:ends,normal:[0.,0.,1.]},BoundaryConstraint::SlidingPlane{node_indices:vec![0],normal:[1.,0.,0.]}],loads:vec![GeneralShellLoad::Pressure{surface_tris:tri.clone(),pressure_pa:0.5e6,along_normal:false,reference_coords:None}]},num_modes:2,max_iterations:50,rel_tol:1e-7,follower_pressure:false};
  let out=shell_buckling(&coords,&tri,&cfg).unwrap();eprintln!("B2: {:?}, residuals {:?}, converged {}",out.factors,out.residuals,out.converged);
  assert!((out.factors[0]*0.5/2.10334038-1.).abs()<0.12);assert!(out.residuals[0]<1e-3);
 }
}
