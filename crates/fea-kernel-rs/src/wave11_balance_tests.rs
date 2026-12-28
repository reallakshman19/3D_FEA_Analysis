use crate::{solver::solve_linear_static,shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad},types::{BoundaryConstraint,ElementType,MaterialProps,SolveConfig,SurfaceOrBodyLoad}};
fn material()->MaterialProps{MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None}}
#[test]
fn closed_pressure_zero_resultant_uses_real_applied_force_scale(){
    let xyz=[0.,0.,0.,1.,0.,0.,0.,1.,0.,0.,0.,1.];
    let r=solve_linear_static(&xyz,&[0,1,2,3],&SolveConfig{element_type:ElementType::Tet4,material:material(),constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0]},BoundaryConstraint::SlidingPlane{node_indices:vec![1],normal:[0.,1.,0.]},BoundaryConstraint::SlidingPlane{node_indices:vec![1,2],normal:[0.,0.,1.]}],loads:vec![SurfaceOrBodyLoad::Pressure{surface_tris:vec![0,2,1,0,1,3,1,2,3,2,0,3],nodes_per_tri:3,pressure_pa:1e6}],thermal_field:None,num_threads:Some(1)}).unwrap();
    assert!(r.audit.force_balance_scale_n>1e5);
    assert!(r.audit.force_balance_rel_error<1e-10&&r.audit.moment_balance_rel_error<1e-10);
    assert!(r.audit.total_applied_force_n.iter().all(|x|x.abs()<1e-8));
}
#[test]
fn opposing_exact_shell_point_loads_have_nonzero_scale(){
    let xyz=[0.,0.,0.,1.,0.,0.,1.,1.,0.,0.,1.,0.];
    let r=solve_general_shell(&xyz,&[0,1,2,0,2,3],&GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:material(),constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,3]}],loads:vec![GeneralShellLoad::PointForce{node_index:1,force_n:[0.,1000.,0.]},GeneralShellLoad::PointForce{node_index:2,force_n:[0.,-1000.,0.]}]}).unwrap();
    assert!(r.audit.force_balance_scale_n>=2000.);
    assert!(r.audit.force_balance_rel_error<1e-7);
}
