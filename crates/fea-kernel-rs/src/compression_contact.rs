//! Unilateral frictionless Winkler springs integrated with positive tributary
//! areas. Active-set Newton; explicit non-convergence, no tensile foundation.
use crate::frames::{dot3,normalize3};
use crate::types::BoundaryConstraint;
use serde::Serialize;
#[derive(Debug,Clone,Serialize)]
pub struct ContactAudit{pub iterations:usize,pub active_nodes:usize,pub total_nodes:usize,pub max_penetration_m:f64,pub total_compression_n:f64,pub max_tensile_n:f64}
#[derive(Clone)]
pub struct Spring{pub node:usize,pub k:f64,pub normal:[f64;3],pub gap:f64}
pub fn springs(constraints:&[BoundaryConstraint],node_count:usize)->Result<Vec<Spring>,String>{
 let mut all=Vec::new();
 for c in constraints{if let BoundaryConstraint::CompressionFoundation{node_indices,stiffness_n_m,normal,gap_m}=c{
  let n=normalize3(*normal)?;
  if node_indices.is_empty()||node_indices.len()!=stiffness_n_m.len()||!gap_m.is_finite()||*gap_m<0.{return Err("Invalid compression-only foundation".into());}
  for (&id,&k) in node_indices.iter().zip(stiffness_n_m){if id as usize>=node_count||!k.is_finite()||k<=0.{return Err("Invalid compression spring node or stiffness".into())}all.push(Spring{node:id as usize,k,normal:n,gap:*gap_m});}
 }}
 Ok(all)
}
pub fn resolve_contact<T>(all:&[Spring],constraints:&[BoundaryConstraint],mut run:impl FnMut(Vec<BoundaryConstraint>)->Result<T,String>,disp:impl Fn(&T)->&[f32])->Result<(T,ContactAudit),String>{
 let base:Vec<_>=constraints.iter().filter(|c|!matches!(c,BoundaryConstraint::CompressionFoundation{..})).cloned().collect();
 let mut active=vec![true;all.len()];let mut history=Vec::new();
 for iteration in 1..=40{
  let mut cons=base.clone();
  for (p,a) in all.iter().zip(&active){if *a{cons.push(BoundaryConstraint::DirectionalSpring{node_index:p.node as u32,stiffness_n_m:p.k,normal:p.normal,gap_m:p.gap});}}
  let solution=run(cons)?;let u=disp(&solution);let mut next=Vec::with_capacity(all.len());let mut compression=0.;let mut maxpen=0_f64;let mut tension=0_f64;
  for (p,a) in all.iter().zip(&active){let at=p.node*3;let pen=dot3([u[at] as f64,u[at+1] as f64,u[at+2] as f64],p.normal)-p.gap;let tol=1e-10_f64.max(1e-6/p.k);let set=if pen.abs()<=tol{*a}else{pen>0.};next.push(set);if *a{compression+=p.k*pen.max(0.);tension=tension.max((-p.k*pen).max(0.));maxpen=maxpen.max(pen);}}
  if next==active{return Ok((solution,ContactAudit{iterations:iteration,active_nodes:active.iter().filter(|v|**v).count(),total_nodes:all.len(),max_penetration_m:maxpen,total_compression_n:compression,max_tensile_n:tension}));}
  if history.contains(&next){return Err("Compression-only contact active set cycled; refine support or reduce load increment.".into())}
  history.push(active);active=next;
 }
 Err("Compression-only active set did not converge within 40 iterations.".into())
}
pub fn directional_springs(c:&[BoundaryConstraint])->Vec<Spring>{
 c.iter().filter_map(|x|if let BoundaryConstraint::DirectionalSpring{node_index,stiffness_n_m,normal,gap_m}=x{Some(Spring{node:*node_index as usize,k:*stiffness_n_m,normal:*normal,gap:*gap_m})}else{None}).collect()
}

#[cfg(test)]
mod tests{
 use crate::shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad};
 use crate::types::{BoundaryConstraint,MaterialProps};
 #[test]fn shell_foundation_compression_then_lifts_off(){
  let c=[0.,0.,0.,0.,0.1,0.,0.2,0.,0.,0.2,0.1,0.,0.4,0.,0.,0.4,0.1,0.];
  let tris=[0,2,3,0,3,1,2,4,5,2,5,3];
  let run=|f:f64|solve_general_shell(&c,&tris,&GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,1,4,5]},BoundaryConstraint::CompressionFoundation{node_indices:vec![2,3],stiffness_n_m:vec![1e6;2],normal:[0.,0.,1.],gap_m:0.}],loads:vec![GeneralShellLoad::TotalFaceForce{surface_tris:vec![],edge_segments:vec![2,3],force_n:[0.,0.,f]}]}).unwrap();
  let a=run(100.);let b=run(-100.);assert_eq!(a.contact.as_ref().unwrap().active_nodes,2);assert!(a.contact.as_ref().unwrap().total_compression_n>0.);assert!(a.contact.as_ref().unwrap().max_tensile_n<1e-6);
  assert_eq!(b.contact.as_ref().unwrap().active_nodes,0);assert_eq!(b.contact.as_ref().unwrap().total_compression_n,0.);assert!(a.max_displacement_m<b.max_displacement_m);assert!(a.audit.force_balance_rel_error<1e-8);assert!(b.audit.force_balance_rel_error<1e-8);
 }
}

#[cfg(test)]
#[test]fn solid_foundation_lifts_off_without_tension(){
 use crate::solver::solve_linear_static;
 use crate::types::{SolveConfig,ElementType,MaterialProps,SurfaceOrBodyLoad};
 let coords=[0.,0.,0.,1.,0.,0.,0.,1.,0.,0.,0.,1.];let elem=[0,1,2,3];
 let run=|f:f64|solve_linear_static(&coords,&elem,&SolveConfig{element_type:ElementType::Tet4,material:MaterialProps{youngs_modulus_pa:1e7,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,1,2]},BoundaryConstraint::CompressionFoundation{node_indices:vec![3],stiffness_n_m:vec![1e6],normal:[0.,0.,1.],gap_m:0.}],loads:vec![SurfaceOrBodyLoad::TotalFaceForce{surface_tris:vec![0,1,3],nodes_per_tri:3,force_n:[0.,0.,f]}],thermal_field:None,num_threads:None}).unwrap();
 let a=run(1000.);let b=run(-1000.);assert_eq!(a.contact.as_ref().unwrap().active_nodes,1);assert_eq!(b.contact.as_ref().unwrap().active_nodes,0);assert!(a.max_displacement_m<b.max_displacement_m);assert!(a.audit.force_balance_rel_error<1e-8);assert!(b.audit.force_balance_rel_error<1e-8);
}


#[cfg(test)]
#[test]
fn prescribed_flat_footprint_mesh_phase_force_moment_witness() {

    // Supplementary prescribed displacement through the real active-set routine;
    // not an elasticity solution or a replacement for the actual pipe benchmark.
    let k_area = 1e9_f64;
    let width = 0.012_f64;
    for phase in [0.0_f64, 0.0005] {
        let mut x = vec![-0.01_f64];
        let mut v = -0.01 + 0.001 + phase;
        while v < 0.01 - 1e-12 { x.push(v); v += 0.001; }
        x.push(0.01);
        let mut a = vec![0.0; x.len()];
        for i in 0..x.len()-1 {
            let ar = width * (x[i+1] - x[i]); a[i] += ar/2.; a[i+1] += ar/2.;
        }
        let springs: Vec<_> = a.iter().enumerate().map(|(node,area)| Spring { node, k: k_area * area, normal:[0.,0.,1.], gap:0. }).collect();
        let displacement: Vec<f32> = x.iter().flat_map(|x| [0.,0.,(0.0002*x/0.01) as f32]).collect();
        let (_, audit) = resolve_contact(&springs, &[], |_| Ok(displacement.clone()), |u| u).unwrap();
        let moment: f64 = x.iter().zip(&springs).map(|(x,s)| x*s.k*(0.0002*x/0.01).max(0.)).sum();
        assert!((audit.total_compression_n/12.0-1.).abs() < 0.01);
        assert!((moment/0.080-1.).abs() < 0.01);
        assert!((moment/audit.total_compression_n/(1./150.)-1.).abs() < 0.015);
        assert!(audit.max_tensile_n < 1e-8);
        let lift: Vec<f32> = x.iter().flat_map(|_| [0.,0.,-0.0002]).collect();
        let (_, off) = resolve_contact(&springs, &[], |_| Ok(lift.clone()), |u| u).unwrap();
        assert_eq!(off.active_nodes,0); assert_eq!(off.total_compression_n,0.);
    }
}
