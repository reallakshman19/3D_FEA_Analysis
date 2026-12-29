//! Explicit quadratic CAD route. Legacy Tet/Shell WASM entry points unchanged.
use crate::quadratic_cad_input::parse_quadratic_cad_deck;
use crate::solid_shell_quadratic::solve_quadratic_solid;
use js_sys::{Float64Array,Uint32Array};
use wasm_bindgen::prelude::*;
use serde::Serialize;
use faer::Par;
#[derive(Serialize)]
struct Summary{nodes:usize,elements:usize,equations:usize,nnz:usize,threads:usize,volume_m3:f64,min_sampled_jacobian:f64,max_sampled_jacobian:f64,residual:f64,energy_j:f64}
#[wasm_bindgen]
pub struct QuadraticCadHandle{summary:Summary,u:Vec<f64>,internal:Vec<f64>,applied:Vec<f64>,fixed:Vec<u32>,gauss:Vec<f64>,offsets:Vec<u32>,ids:Vec<u32>}
#[wasm_bindgen]
impl QuadraticCadHandle{
 pub fn summary(&self)->Result<JsValue,JsValue>{serde_wasm_bindgen::to_value(&self.summary).map_err(|e|JsValue::from_str(&e.to_string()))}
 pub fn take_displacements(&mut self)->Float64Array{Float64Array::from(std::mem::take(&mut self.u).as_slice())}
 pub fn take_internal_forces(&mut self)->Float64Array{Float64Array::from(std::mem::take(&mut self.internal).as_slice())}
 pub fn take_applied_forces(&mut self)->Float64Array{Float64Array::from(std::mem::take(&mut self.applied).as_slice())}
 pub fn take_fixed_dofs(&mut self)->Uint32Array{Uint32Array::from(std::mem::take(&mut self.fixed).as_slice())}
 pub fn take_gauss(&mut self)->Float64Array{Float64Array::from(std::mem::take(&mut self.gauss).as_slice())}
 pub fn take_gauss_offsets(&mut self)->Uint32Array{Uint32Array::from(std::mem::take(&mut self.offsets).as_slice())}
 pub fn take_element_ids(&mut self)->Uint32Array{Uint32Array::from(std::mem::take(&mut self.ids).as_slice())}
}
#[wasm_bindgen]
pub fn run_quadratic_cad_wasm(deck:&str,threads:usize)->Result<QuadraticCadHandle,JsValue>{
 let err=|e:String|JsValue::from_str(&e);
 if !(1..=8).contains(&threads){return Err(err("Thread count outside 1..8".into()))}
 #[cfg(not(feature="wasm-threads"))]if threads!=1{return Err(err("Single-thread WASM cannot claim multi-thread execution".into()))}
 #[cfg(feature="wasm-threads")]
 if threads>1&&rayon::current_num_threads()!=threads{return Err(err("Rayon pool does not match requested thread count".into()))}
 let parsed=parse_quadratic_cad_deck(deck).map_err(err)?;let m=&parsed.model;
 if m.coordinates.len()>30002||m.elements.len()>8000||m.reduced_dofs>90000{return Err(err("Quadratic browser memory preflight: 30,002 nodes / 8,000 cells / 90,000 equations maximum".into()))}
 faer::set_global_parallelism(if threads==1{Par::Seq}else{Par::rayon(threads)});
 let sol=solve_quadratic_solid(m,&parsed.load).map_err(err)?;
 if sol.reduced_residual_rel>1e-7{return Err(err("Quadratic equilibrium residual exceeds 1e-7".into()))}
 let summary=Summary{nodes:m.coordinates.len(),elements:m.elements.len(),equations:m.reduced_dofs,nnz:sol.nnz_lower,threads,volume_m3:sol.quadrature_volume_m3,min_sampled_jacobian:sol.min_quadrature_jacobian,max_sampled_jacobian:sol.max_quadrature_jacobian,residual:sol.reduced_residual_rel,energy_j:sol.strain_energy_j};
 let mut gauss=Vec::new();let mut offsets=vec![0];
 for cell in sol.gauss_samples{for q in cell{gauss.extend(q.natural);gauss.extend(q.position);gauss.extend(q.tensor);}offsets.push((gauss.len()/12) as u32);}
 Ok(QuadraticCadHandle{summary,u:sol.physical_displacements.into_iter().flatten().collect(),internal:sol.physical_internal_forces.into_iter().flatten().collect(),applied:parsed.nodal_loads.into_iter().flatten().collect(),fixed:parsed.fixed_dofs.into_iter().map(|x|x as u32).collect(),gauss,offsets,ids:parsed.element_ids.into_iter().map(|x|x as u32).collect()})
}
