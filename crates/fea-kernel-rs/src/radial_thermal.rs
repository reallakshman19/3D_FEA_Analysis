use serde::{Deserialize,Serialize};
#[derive(Debug,Clone,Deserialize,Serialize)]
pub struct RadialThermalConfig{pub inner_m:f64,pub outer_m:f64,pub length_m:f64,pub k_w_mk:f64,pub inside_c:f64,pub outside_c:f64,pub layers:usize}
#[derive(Debug,Clone,Serialize)]
pub struct RadialThermalResult{pub radii_m:Vec<f64>,pub temps_c:Vec<f64>,pub mid_c:f64,pub heat_in_w:f64,pub heat_out_w:f64,pub flux_mid_w_m2:f64}
/** Axisymmetric radial Galerkin FE, 1D two-node elements. K_e=2π k L ∫r dr / h².
 * Exact element integral with linear physical radial interpolation, no fitted coefficients. */
pub fn solve_radial_thermal(c:&RadialThermalConfig)->Result<RadialThermalResult,String>{
 if ![c.inner_m,c.outer_m,c.length_m,c.k_w_mk,c.inside_c,c.outside_c].iter().all(|v|v.is_finite())||c.inner_m<=0.||c.outer_m<=c.inner_m||c.length_m<=0.||c.k_w_mk<=0.||c.layers<2||c.layers>512{return Err("Invalid radial thermal dimensions, material or layer count.".into())}
 let n=c.layers;let h=(c.outer_m-c.inner_m)/n as f64;
 let radii=(0..=n).map(|i|c.inner_m+i as f64*h).collect::<Vec<_>>();
 let conductance=(0..n).map(|i|2.*std::f64::consts::PI*c.k_w_mk*c.length_m*(radii[i]+radii[i+1])*0.5/h).collect::<Vec<_>>();
 // Eliminate the 1D series conductances. Each element has the same signed heat flow.
 let resistance=conductance.iter().map(|v|1./v).sum::<f64>();let q=(c.inside_c-c.outside_c)/resistance;
 let mut temps=vec![c.inside_c];for g in &conductance{temps.push(temps.last().unwrap()-q/g);}
 let mid=0.5*(c.inner_m+c.outer_m);let j=n/2;let f=(mid-radii[j])/h;let mid_c=temps[j]*(1.-f)+temps[j+1]*f;
 Ok(RadialThermalResult{radii_m:radii,temps_c:temps,mid_c,heat_in_w:q,heat_out_w:q,flux_mid_w_m2:q/(2.*std::f64::consts::PI*mid*c.length_m)})
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn exact_radial_reference_and_unit_conversion(){
  for (a,b) in [(0.5,0.52),(0.1,0.2)]{
   let c=RadialThermalConfig{inner_m:a,outer_m:b,length_m:0.05,k_w_mk:1.,inside_c:100.,outside_c:0.,layers:64};let r=solve_radial_thermal(&c).unwrap();
   let exact=2.*std::f64::consts::PI*c.length_m*100./(b/a).ln();let t=100.-100.*(((a+b)/2.)/a).ln()/(b/a).ln();
   assert!((r.heat_in_w/exact-1.).abs()<1e-4);assert!((r.mid_c-t).abs()<0.002);
   let r2=solve_radial_thermal(&RadialThermalConfig{k_w_mk:1000.,..c}).unwrap();assert!((r2.heat_in_w/r.heat_in_w-1000.).abs()<1e-9);
  }
 }
}
#[cfg(test)]mod coupled_tests{
 use crate::shell_general::{GeneralShellConfig,GeneralShellLoad,solve_general_shell};
 use crate::types::{MaterialProps,BoundaryConstraint};
 #[test]fn clamped_shell_uniform_thermal_stress(){
  let c=GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,1,2]}],loads:vec![GeneralShellLoad::ThermalExpansion{alpha:12e-6,mean_delta_c:50.,gradient_c_m:0.,top_delta_c:50.,bottom_delta_c:50.}]};
  let r=solve_general_shell(&[0.,0.,0.,1.,0.,0.,0.,1.,0.],&[0,1,2],&c).unwrap();
  let want=-200e9*12e-6*50./0.7;
  assert!((r.layers_f32[0][0]as f64/want-1.).abs()<1e-6);
  assert!((r.layers_f32[2][1]as f64/want-1.).abs()<1e-6);
 }
}
