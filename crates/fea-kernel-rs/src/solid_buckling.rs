use crate::elements::{compute_element_geometric,compute_element_stiffness,ElasticConstants};
use crate::frames::{build_node_frames,rotate_block_3x3};
use crate::shell_buckling::{stability_modes,BucklingResult};
use crate::solver::solve_linear_static;
use crate::types::{BoundaryConstraint,ElementType,SolveConfig};
use faer::sparse::Triplet;
use serde::{Serialize,Deserialize};

#[derive(Serialize,Deserialize)]
pub struct SolidBucklingConfig{pub solid:SolveConfig,pub num_modes:usize,pub max_iterations:usize,pub rel_tol:f64}
pub fn solid_buckling(coords:&[f64],conn:&[u32],cfg:&SolidBucklingConfig)->Result<BucklingResult,String>{
 let c=&cfg.solid;let n=coords.len()/3;let nd=n*3;let stride=match c.element_type{ElementType::Tet4=>4,ElementType::Tet10=>10};
 if nd>150000{return Err("Solid stability equation count exceeds the 150,000-DOF bounded eigensolve budget; use a lighter explicitly converged mesh or shell. No stability result fabricated.".into())}
 if n==0||coords.len()%3!=0||conn.is_empty()||conn.len()%stride!=0||conn.iter().any(|&v|v as usize>=n){return Err("Invalid solid stability mesh.".into())}
 if c.loads.is_empty()||c.thermal_field.is_some()||c.constraints.iter().any(|x|!matches!(x,BoundaryConstraint::Fixed{..}|BoundaryConstraint::SlidingPlane{..}|BoundaryConstraint::CylindricalSupport{..})){return Err("Solid stability currently requires mechanical reference loads and homogeneous fixed or directional constraints.".into())}
 let pre=solve_linear_static(coords,conn,c)?;let ec=ElasticConstants::from_material(&c.material)?;let frames=build_node_frames(coords,&c.constraints)?;
 let fixed:Vec<_>=frames.iter().flat_map(|f|f.fixed_local).collect();let free=fixed.iter().filter(|x|!**x).count();if free==0{return Err("No free solid stability equations.".into())}
 let m=cfg.num_modes.clamp(1,free);let q=(m*3).max(m+12).min(free);let mut kt=Vec::new();let mut gt=Vec::new();let dim=3*stride;
 for ids in conn.chunks_exact(stride){
  let e=compute_element_stiffness(coords,ids,c.element_type,&ec,None,c.material.density_kg_m3)?;
  let g=compute_element_geometric(coords,ids,c.element_type,&ec,&pre.nodal_disp_f32)?;
  for a in 0..stride{let na=ids[a]as usize;let fa=&frames[na];for b in 0..stride{let nb=ids[b]as usize;let fb=&frames[nb];
   let k=std::array::from_fn(|i|std::array::from_fn(|j|e.ke[(3*a+i)*dim+3*b+j]));
   let kr=rotate_block_3x3(&k,fa,fb);let v=g[a*stride+b];let gr=rotate_block_3x3(&[[v,0.,0.],[0.,v,0.],[0.,0.,v]],fa,fb);
   for i in 0..3{let row=na*3+i;if fixed[row]{continue}for j in 0..3{let col=nb*3+j;if fixed[col]{continue}if row>=col&&kr[i][j].abs()>1e-24{kt.push(Triplet::new(row,col,kr[i][j]))}if gr[i][j].abs()>1e-24{gt.push(Triplet::new(row,col,gr[i][j]))}}}
  }}
 }
 for i in 0..nd{if fixed[i]{kt.push(Triplet::new(i,i,1.));}}
 let ev=stability_modes(nd,&fixed,kt,gt,m,q,cfg.max_iterations,cfg.rel_tol)?;
 let mut shapes=Vec::new();for i in 0..m{for a in 0..n{let v=frames[a].to_global([ev.x[(3*a,i)],ev.x[(3*a+1,i)],ev.x[(3*a+2,i)]]);shapes.extend(v.map(|g|g as f32));}}
 Ok(BucklingResult{factors:ev.eigs,mode_shapes:shapes,equation_dofs:nd,iterations:ev.done,converged:ev.converged,residuals:ev.residuals})
}
#[cfg(test)]mod tests{
 use super::*;use crate::types::MaterialProps;
 #[test]fn solid_tet4_initial_stress_patch(){
  let mat=MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None};
  let ec=ElasticConstants::from_material(&mat).unwrap();let x=[0.,0.,0.,1.,0.,0.,0.,1.,0.,0.,0.,1.];let u=[0.,0.,0.,-0.001,0.,0.,0.,0.,0.,0.,0.,0.];
  let g=compute_element_geometric(&x,&[0,1,2,3],ElementType::Tet4,&ec,&u).unwrap();
  assert!((g[5]/(ec.c11*0.001/6.)-1.).abs()<1e-6);
  for a in 0..4{assert!(g[a*4..a*4+4].iter().sum::<f64>().abs()<1e-6);}
 }
 #[test]fn tet10_cantilever_column_euler_load(){
  use crate::types::SurfaceOrBodyLoad;
  use std::collections::BTreeMap;
  let l=1.;let w=0.05;let nx=20;let ny=2;let nz=2;let mut xyz=Vec::new();
  let id=|i,j,k|((i*(ny+1)+j)*(nz+1)+k)as u32;
  for i in 0..=nx{for j in 0..=ny{for k in 0..=nz{xyz.extend([l*i as f64/nx as f64,w*j as f64/ny as f64,w*k as f64/nz as f64]);}}}
  let mut tets=Vec::new();
  for i in 0..nx{for j in 0..ny{for k in 0..nz{
   let v=[id(i,j,k),id(i+1,j,k),id(i+1,j+1,k),id(i,j+1,k),id(i,j,k+1),id(i+1,j,k+1),id(i+1,j+1,k+1),id(i,j+1,k+1)];
   for pattern in [[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]]{tets.push(pattern.map(|a|v[a]));}
  }}}
  let mut edges=BTreeMap::new();let mut conn=Vec::new();let mut surf=Vec::new();let mut fixed=Vec::new();
  for tet in tets{
   conn.extend(tet);
   let mut local=Vec::new();
   for (a,b) in [(0,1),(1,2),(2,0),(0,3),(2,3),(1,3)]{
    let (u,v)=(tet[a],tet[b]);let key=if u<v{(u,v)}else{(v,u)};
    let midpoint=*edges.entry(key).or_insert_with(||{let i=(xyz.len()/3)as u32;for k in 0..3{xyz.push((xyz[u as usize*3+k]+xyz[v as usize*3+k])/2.);}i});local.push(midpoint);
   }
   conn.extend(&local);
   for [a,b,c] in [[0,1,2],[0,1,3],[0,2,3],[1,2,3]]{if [a,b,c].iter().all(|&i|(xyz[tet[i]as usize*3]-l).abs()<1e-9){
    let mid=|i:usize,j:usize|{let u=tet[i];let v=tet[j];edges[&(u.min(v),u.max(v))]};
    surf.extend([tet[a],tet[b],tet[c],mid(a,b),mid(b,c),mid(c,a)]);
   }}
  }
  for i in 0..xyz.len()/3{if xyz[3*i].abs()<1e-9{fixed.push(i as u32);}}
  let mat=MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None};
  let c=SolidBucklingConfig{solid:SolveConfig{element_type:ElementType::Tet10,material:mat,constraints:vec![BoundaryConstraint::Fixed{node_indices:fixed}],loads:vec![SurfaceOrBodyLoad::TotalFaceForce{surface_tris:surf,nodes_per_tri:6,force_n:[-10000.,0.,0.]}],thermal_field:None,num_threads:Some(1)},num_modes:2,max_iterations:40,rel_tol:1e-7};
  let r=solid_buckling(&xyz,&conn,&c).unwrap();let euler=std::f64::consts::PI.powi(2)*200e9*w.powi(4)/(12.*4.*l*l);
  eprintln!("Tet10 column critical={} Euler={euler} residual={:?}",r.factors[0]*10000.,r.residuals);
  assert!((r.factors[0]*10000./euler-1.).abs()<0.10);assert!(r.residuals[0]<1e-4);
 }

}
