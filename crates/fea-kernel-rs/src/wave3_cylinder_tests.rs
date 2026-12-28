use crate::shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad};
use crate::types::{MaterialProps,BoundaryConstraint,HarmonicCylinderPressure};

/// Independent source quantities: exact WRC_EMP 9969499, CalculiX cylinder.mjs.
/// Geometry is a regular verification mesh, separate from the actual CAD UI mesh.
#[test]
fn harmonic_cylinder_source_convergence() {
 let material=MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None};
 for (n,radius,known,ccx) in [(2u32,0.5,0.8523646768844543,0.8523504654443741),(4,1.,3.3065565346542494,3.3000143211650776),(8,1.,7.526030983982928,7.54324964839061)] {
  let mut errors=Vec::new();
  for (nt,nx) in [(33usize,8usize),(65,16),(129,32)]{
   let mut c=Vec::new();let mut tris=Vec::new();let mut rims=Vec::new();
   let id=|i:usize,j:usize|((i%nt)*(nx+1)+j) as u32;
   for i in 0..nt{let theta=2.*std::f64::consts::PI*i as f64/nt as f64;for j in 0..=nx{c.extend([j as f64/nx as f64,radius*theta.sin(),radius*theta.cos()]);if j==0||j==nx{rims.push(id(i,j));}}}
   for i in 0..nt{for j in 0..nx{let (a,b,d,e)=(id(i,j),id(i+1,j),id(i,j+1),id(i+1,j+1));if (i+j)%2==0{tris.extend([a,e,b,a,d,e]);}else{tris.extend([a,d,b,b,d,e]);}}}
   let p=HarmonicCylinderPressure{surface_tris:tris.clone(),nodes_per_tri:3,origin:[0.;3],axis:[1.,0.,0.],radial_reference:[0.,0.,1.],length_m:1.,waves:n,amplitude_pa:1e6,area_factor:1.};
   let o=solve_general_shell(&c,&tris,&GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:material.clone(),constraints:vec![BoundaryConstraint::SlidingPlane{node_indices:rims.clone(),normal:[0.,1.,0.]},BoundaryConstraint::SlidingPlane{node_indices:rims,normal:[0.,0.,1.]},BoundaryConstraint::SlidingPlane{node_indices:vec![0],normal:[1.,0.,0.]}],loads:vec![GeneralShellLoad::HarmonicCylinder(p)]}).unwrap();
   let (mut a,mut b)=(0.,0.);for (i,p) in c.chunks_exact(3).enumerate(){let sh=(n as f64*p[1].atan2(p[2])).cos()*(std::f64::consts::PI*p[0]).sin();a+=sh*(o.nodal_disp_f32[3*i+1] as f64*p[1]+o.nodal_disp_f32[3*i+2] as f64*p[2])/radius;b+=sh*sh;}
   let v=1000.*a/b;let err=(v-known).abs()/known;errors.push(err);
   println!("n={n}, mesh={nt}x{nx}, amplitude={v:.9} mm, analytical error={:.5}%, ccx error={:.5}%, equilibrium {:.3e}/{:.3e}",err*100.,(v-ccx).abs()/ccx*100.,o.audit.force_balance_rel_error,o.audit.moment_balance_rel_error);
   assert!(v.is_finite()&&v>0.);
   assert!(o.audit.force_balance_rel_error<1e-6&&o.audit.moment_balance_rel_error<1e-6);
   if nt==129{assert!(err<0.03&&(v-ccx).abs()/ccx<0.03,"fine source mismatch n={n}: {v}");}
  }
  assert!(errors[2]<errors[0],"refinement failed n={n}: {errors:?}");
 }
}
