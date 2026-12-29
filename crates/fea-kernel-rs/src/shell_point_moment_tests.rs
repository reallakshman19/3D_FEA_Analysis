// Native physical and invariance falsifiers for the additive point_moment load.
use crate::shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad,GeneralShellOutput};
use crate::types::{BoundaryConstraint,MaterialProps};

const E:f64=200e9;
const T:f64=0.01;
const L:f64=1.0;
const W:f64=0.4;
const M:f64=100.0;

fn material()->MaterialProps{
 MaterialProps{youngs_modulus_pa:E,poissons_ratio:0.,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None}
}
fn moment(node_index:u32,moment_nm:[f64;3])->GeneralShellLoad{
 GeneralShellLoad::PointMoment{node_index,moment_nm}
}
fn config(constraints:Vec<BoundaryConstraint>,loads:Vec<GeneralShellLoad>)->GeneralShellConfig{
 GeneralShellConfig{default_thickness_m:T,element_thicknesses_m:None,material:material(),constraints,loads}
}
fn close(a:f64,b:f64,tol:f64){
 assert!((a-b).abs()<=tol,"actual {a:.9e}, expected {b:.9e}, absolute tolerance {tol:.9e}");
}
fn equilibrium(r:&GeneralShellOutput,applied:[f64;3]){
 for k in 0..3{
  close(r.audit.total_applied_force_n[k],0.,1e-10);
  close(r.audit.total_reaction_force_n[k],0.,1e-5);
  close(r.audit.total_applied_moment_nm[k],applied[k],1e-9);
  close(r.audit.total_reaction_moment_nm[k],-applied[k],1e-5);
 }
 assert!(r.audit.moment_balance_rel_error<1e-7,"moment balance {:?}",r.audit.total_reaction_moment_nm);
}
fn strip()->(Vec<f64>,Vec<u32>,Vec<u32>,Vec<u32>){
 let(nx,ny)=(8,4);
 let id=|i:usize,j:usize|(j*(nx+1)+i)as u32;
 let mut coords=Vec::new();
 let mut tris=Vec::new();
 for j in 0..=ny{for i in 0..=nx{coords.extend([L*i as f64/nx as f64,W*j as f64/ny as f64,0.]);}}
 for j in 0..ny{for i in 0..nx{let(a,b,c,d)=(id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1));tris.extend([a,b,c,a,c,d]);}}
 (coords,tris,(0..=ny).map(|j|id(0,j)).collect(),(0..=ny).map(|j|id(nx,j)).collect())
}
fn distributed_end_moments(end:&[u32],m:[f64;3])->Vec<GeneralShellLoad>{
 let n=end.len()-1;
 end.iter().enumerate().map(|(j,&id)|{
  let weight=if j==0||j==n{0.5/n as f64}else{1./n as f64};
  moment(id,m.map(|v|v*weight))
 }).collect()
}
#[test]
fn point_moment_recovers_constant_curvature_and_signed_bending_skins(){
 // nu=0 admits the exact Kirchhoff cylindrical bending patch:
 // ry=M*x/(E*I), w=-M*x²/(2*E*I), sigma_x=±M*t/(2*I).
 let(coords,tris,fixed,end)=strip();
 let cfg=config(vec![BoundaryConstraint::Fixed{node_indices:fixed}],distributed_end_moments(&end,[0.,M,0.]));
 let r=solve_general_shell(&coords,&tris,&cfg).unwrap();
 let i=W*T.powi(3)/12.;
 let w=-M*L*L/(2.*E*i);
 let sigma=M*T/(2.*i);
 for id in end{close(r.nodal_disp_f32[3*id as usize+2]as f64,w,1e-4*w.abs());}
 for s in r.element_surface_tensors_f32[0].chunks_exact(6){close(s[0]as f64,sigma,1e-3*sigma);}
 for s in r.element_surface_tensors_f32[1].chunks_exact(6){close(s[0]as f64,-sigma,1e-3*sigma);}
 equilibrium(&r,[0.,M,0.]);
}
#[test]
fn point_moment_rotates_as_world_vector(){
 let(coords,tris,fixed,end)=strip();
 let run=|p:&[f64],m:[f64;3]|solve_general_shell(p,&tris,&config(vec![BoundaryConstraint::Fixed{node_indices:fixed.clone()}],distributed_end_moments(&end,m))).unwrap();
 let a=run(&coords,[0.,M,0.]);
 // Cyclic proper rotation: (x,y,z) -> (z,x,y). Y-axis moment becomes Z.
 let xyz:Vec<_>=coords.chunks_exact(3).flat_map(|p|[p[2],p[0],p[1]]).collect();
 let b=run(&xyz,[0.,0.,M]);
 for(x,y)in a.nodal_disp_f32.chunks_exact(3).zip(b.nodal_disp_f32.chunks_exact(3)){
  for(k,v)in [x[2],x[0],x[1]].iter().enumerate(){close(y[k]as f64,*v as f64,1e-7);}
 }
 equilibrium(&b,[0.,0.,M]);
}
fn locked_translations()->Vec<BoundaryConstraint>{
 let mut c=vec![BoundaryConstraint::Fixed{node_indices:vec![0,1]}];
 for d in [[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]]{
  c.push(BoundaryConstraint::PrescribedDisplacement{node_indices:vec![2],direction:d,value_m:0.});
 }
 c
}
#[test]
fn point_moment_does_real_rotational_work_with_no_translational_dofs(){
 let xyz=[0.,0.,0.,1.,0.,0.,0.,1.,0.];
 let run=|m|solve_general_shell(&xyz,&[0,1,2],&config(locked_translations(),vec![moment(2,[0.,m,0.])])).unwrap();
 let a=run(M);let b=run(-M);
 assert!(a.nodal_disp_f32.iter().all(|v|v.abs()<1e-12));
 assert!(a.max_von_mises_pa>1000.,"point moment didn't induce bending when translation DOFs were fixed");
 for(s,t)in a.element_surface_tensors_f32[0].iter().zip(&b.element_surface_tensors_f32[0]){
  close(*s as f64,-*t as f64,1e-5*a.max_von_mises_pa);
 }
 equilibrium(&a,[0.,M,0.]);
 equilibrium(&b,[0.,-M,0.]);
}
#[test]
fn point_moment_aligned_with_oblique_fixed_rotation_appears_as_reaction(){
 let xyz=[0.,0.,0.,1.,0.,0.,0.,1.,0.];
 let mut c=locked_translations();
 let d=1./2f64.sqrt();
 let direction=[d,d,0.];
 c.push(BoundaryConstraint::ShellRotationFixed{node_indices:vec![2],direction});
 let m=direction.map(|v|v*M);
 let r=solve_general_shell(&xyz,&[0,1,2],&config(c,vec![moment(2,m)])).unwrap();
 assert!(r.nodal_disp_f32.iter().all(|v|v.abs()<1e-12));
 assert!(r.max_von_mises_pa<1e-5);
 equilibrium(&r,m);
}
#[test]
fn point_moment_rigid_ring_transfer_independent_of_application_node(){
 let(coords,tris,fixed,end)=strip();
 let c=vec![BoundaryConstraint::Fixed{node_indices:fixed},BoundaryConstraint::RigidRing{node_indices:end.clone()}];
 let run=|node|solve_general_shell(&coords,&tris,&config(c.clone(),vec![moment(node,[0.,M,0.])])).unwrap();
 let a=run(end[0]);let b=run(*end.last().unwrap());
 assert!(a.max_displacement_m>1e-5);
 for(u,v)in a.nodal_disp_f32.iter().zip(&b.nodal_disp_f32){close(*u as f64,*v as f64,1e-8);}
 equilibrium(&a,[0.,M,0.]);equilibrium(&b,[0.,M,0.]);
}
#[test]
fn point_moment_validates_index_and_nonfinite_components(){
 let xyz=[0.,0.,0.,1.,0.,0.,0.,1.,0.];
 for load in [moment(3,[0.,M,0.]),moment(2,[f64::NAN,0.,0.]),moment(2,[0.,f64::INFINITY,0.])]{
  let err=solve_general_shell(&xyz,&[0,1,2],&config(locked_translations(),vec![load])).unwrap_err();
  assert!(err.contains("Invalid shell point moment"),"{err}");
 }
}
#[test]
fn point_moments_superpose_without_generating_translational_force_resultants(){
 let(coords,tris,fixed,end)=strip();
 let c=vec![BoundaryConstraint::Fixed{node_indices:fixed}];
 let run=|loads|solve_general_shell(&coords,&tris,&config(c.clone(),loads)).unwrap();
 let l=moment(end[1],[M,0.,0.]);let r=moment(end[3],[0.,M,0.]);
 let a=run(vec![l.clone()]);let b=run(vec![r.clone()]);let ab=run(vec![l,r]);
 for((x,y),z)in a.nodal_disp_f32.iter().zip(&b.nodal_disp_f32).zip(&ab.nodal_disp_f32){
  close(*z as f64,*x as f64+*y as f64,1e-7);
 }
 equilibrium(&ab,[M,M,0.]);
}
