use crate::shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad};
use crate::types::{MaterialProps,BoundaryConstraint};

#[test]
fn general_shell_three_independent_wrenches_superpose_displacements() {
    let (nx,ny)=(8usize,4usize);
    let mut coords=Vec::new(); let mut tris=Vec::new();
    let idx=|i:usize,j:usize| (j*(nx+1)+i) as u32;
    for j in 0..=ny { for i in 0..=nx { coords.extend([i as f64/nx as f64,j as f64*0.4/ny as f64,0.]); } }
    for j in 0..ny { for i in 0..nx { let (a,b,c,d)=(idx(i,j),idx(i+1,j),idx(i+1,j+1),idx(i,j+1));tris.extend([a,b,c,a,c,d]); } }
    let make=|j:usize,force:[f64;3],moment:[f64;3]| GeneralShellLoad::ForceAndMoment{surface_tris:vec![],edge_segments:vec![idx(nx,j),idx(nx,j+1)],force_n:force,moment_nm:moment};
    // Edge-line wrench only supports moments about axes orthogonal to the line; use
    // independent force combinations for all three separately resolved targets.
    let loads=vec![make(0,[0.,0.,-50.],[0.;3]),make(1,[30.,0.,20.],[0.;3]),make(3,[0.,25.,-10.],[0.;3])];
    let material=MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None};
    let run=|loads:Vec<GeneralShellLoad>|solve_general_shell(&coords,&tris,&GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:material.clone(),constraints:vec![BoundaryConstraint::Fixed{node_indices:(0..=ny).map(|j|idx(0,j)).collect()}],loads}).unwrap();
    let full=run(loads.clone());
    let parts=loads.into_iter().map(|l|run(vec![l])).collect::<Vec<_>>();
    let peak=full.nodal_disp_f32.iter().fold(0f64,|a,b|a.max((*b as f64).abs()));
    let err=full.nodal_disp_f32.iter().enumerate().map(|(i,d)|(*d as f64-parts.iter().map(|p|p.nodal_disp_f32[i] as f64).sum::<f64>()).abs()).fold(0f64,f64::max);
    assert!(err/peak<2e-6,"three independent load superposition error {}",err/peak);
    assert!(full.audit.force_balance_rel_error<1e-8);
    assert!(full.audit.moment_balance_rel_error<1e-8);
}
