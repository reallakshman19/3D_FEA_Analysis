use crate::frames::{cross3,dot3,norm3};
use crate::shell::sub3;
use crate::thermal::{ThermalAudit,ThermalOutput};
use faer::{Col,Side};
use faer::sparse::{SparseColMat,Triplet};
use faer::linalg::solvers::Solve;
use serde::{Serialize,Deserialize};
use std::collections::BTreeMap;

#[derive(Serialize,Deserialize)]
#[serde(tag="kind",rename_all="snake_case")]
pub enum ShellThermalBoundary{
 FixedTemperature{node_indices:Vec<u32>,temperature:f64},
 HeatFlux{surface_tris:Vec<u32>,edge_segments:Vec<u32>,flux_w_m2:f64},
 Convection{surface_tris:Vec<u32>,edge_segments:Vec<u32>,h_w_m2k:f64,ambient_temp:f64},
}
#[derive(Serialize,Deserialize)]
pub struct ShellThermalConfig{pub conductivity_w_mk:f64,pub default_thickness_m:f64,pub element_thicknesses_m:Option<Vec<f64>>,pub boundaries:Vec<ShellThermalBoundary>}
fn pt(c:&[f64],i:usize)->[f64;3]{[c[3*i],c[3*i+1],c[3*i+2]]}
fn triangle(c:&[f64],v:[usize;3])->Result<(f64,[[f64;3];3]),String>{
 let a=pt(c,v[0]);let b=pt(c,v[1]);let d=pt(c,v[2]);let av=cross3(sub3(b,a),sub3(d,a));let aa=norm3(av);
 if aa<1e-18{return Err("Degenerate thermal shell triangle.".into())}let normal=av.map(|x|x/aa);
 Ok((aa/2.,[cross3(normal,sub3(d,b)).map(|v|v/aa),cross3(normal,sub3(a,d)).map(|v|v/aa),cross3(normal,sub3(b,a)).map(|v|v/aa)]))
}
pub fn solve_shell_thermal(c:&[f64],conn:&[u32],cfg:&ShellThermalConfig)->Result<ThermalOutput,String>{
 let n=c.len()/3;let k=cfg.conductivity_w_mk;
 if n==0||c.len()%3!=0||conn.is_empty()||conn.len()%3!=0||conn.iter().any(|&i|i as usize>=n)||!k.is_finite()||k<=0.||cfg.default_thickness_m<=0.{return Err("Invalid shell thermal mesh or conductivity.".into())}
 let mut fixed=vec![None;n];let mut rhs=vec![0.;n];let mut ke=Vec::new();let mut conv=Vec::new();let mut edge=BTreeMap::<(usize,usize),(f64,usize)>::new();let mut area=Vec::new();let mut grads=Vec::new();
 for (i,t) in conn.chunks_exact(3).enumerate(){let ids=[t[0]as usize,t[1]as usize,t[2]as usize];let (a,g)=triangle(c,ids)?;let h=cfg.element_thicknesses_m.as_ref().and_then(|v|v.get(i)).copied().unwrap_or(cfg.default_thickness_m);
  if !h.is_finite()||h<=0.{return Err("Invalid shell thermal thickness.".into())}
  area.push(a);grads.push(g);
  for u in 0..3{for v in 0..3{ke.push((ids[u],ids[v],k*h*a*dot3(g[u],g[v])));}let (a,b)=(ids[u],ids[(u+1)%3]);let st=edge.entry((a.min(b),a.max(b))).or_insert((0.,0));st.0+=h;st.1+=1;}
 }
 for b in &cfg.boundaries{
  match b{
   ShellThermalBoundary::FixedTemperature{node_indices,temperature}=>{if node_indices.is_empty()||!temperature.is_finite(){return Err("Invalid fixed shell temperature.".into())}
    for &i in node_indices{let q=fixed.get_mut(i as usize).ok_or("Invalid fixed thermal node.")?;if q.is_some_and(|t:f64|(t-temperature).abs()>1e-9){return Err("Conflicting fixed shell temperatures.".into())}*q=Some(*temperature);}
   }
   ShellThermalBoundary::HeatFlux{surface_tris,edge_segments,flux_w_m2}|ShellThermalBoundary::Convection{surface_tris,edge_segments,h_w_m2k:flux_w_m2,..}=>{
    let (h,temp)=match b{ShellThermalBoundary::Convection{h_w_m2k,ambient_temp,..}=>(*h_w_m2k,*ambient_temp),_=>(0.,0.)};
    if !flux_w_m2.is_finite()||h<0.||!temp.is_finite()||surface_tris.len()%3!=0||edge_segments.len()%2!=0||surface_tris.is_empty()&&edge_segments.is_empty(){return Err("Invalid shell heat transfer boundary.".into())}
    let mut integrate=|ids:&[usize],a:f64|{let count=ids.len()as f64;let source=if h>0.{h*temp}else{*flux_w_m2};for &i in ids{rhs[i]+=source*a/count;for &j in ids{if h>0.{conv.push((i,j,h*a*(if i==j{2.}else{1.})/(count*(count+1.))));}}}};
    for t in surface_tris.chunks_exact(3){let ids=[t[0]as usize,t[1]as usize,t[2]as usize];if ids.iter().any(|&i|i>=n){return Err("Invalid thermal face index.".into())}integrate(&ids,triangle(c,ids)?.0);}
    for t in edge_segments.chunks_exact(2){let a=t[0]as usize;let b=t[1]as usize;let (w,count)=edge.get(&(a.min(b),a.max(b))).ok_or("Thermal edge is not connected to shell.")?;if *count!=1{return Err("Edge heat transfer requires a physical boundary edge.".into())}integrate(&[a,b],w*norm3(sub3(pt(c,a),pt(c,b))));}
   }
  }
 }
 if fixed.iter().all(|v|v.is_none())&&conv.is_empty(){return Err("Shell thermal model needs fixed temperature or convection.".into())}
 let mut trips=Vec::new();let mut f=rhs.clone();
 for &(i,j,v) in ke.iter().chain(conv.iter()){if let Some(t)=fixed[j]{if fixed[i].is_none(){f[i]-=v*t;}}else if fixed[i].is_none()&&i>=j{trips.push(Triplet::new(i,j,v));}}
 for i in 0..n{if let Some(t)=fixed[i]{trips.push(Triplet::new(i,i,1.));f[i]=t;}}
 let matrix=SparseColMat::<usize,f64>::try_new_from_triplets(n,n,&trips).map_err(|e|format!("Shell thermal stiffness: {e:?}"))?;
 let solver=matrix.sp_cholesky(Side::Lower).map_err(|_|"Shell thermal stiffness is singular; check connectivity and temperature constraints.")?;
 let temp=solver.solve(&Col::from_fn(n,|i|f[i]));let temps:Vec<_>=(0..n).map(|i|temp[i]).collect();
 let mut q=vec![0.;n];let mut qc=vec![0.;n];for (i,j,v) in ke{q[i]+=v*temps[j];}for(i,j,v)in conv{qc[i]+=v*temps[j];}
 let mut hin=0.;let mut hout=0.;for i in 0..n{let reac=if fixed[i].is_some(){q[i]+qc[i]-rhs[i]}else{0.};let b=reac+rhs[i]-qc[i];if b>0.{hin+=b}else{hout-=b}}
 let mut flux=vec![[0.;3];n];let mut weights=vec![0.;n];
 for (e,t) in conn.chunks_exact(3).enumerate(){let q:[f64;3]=std::array::from_fn(|j|-k*(0..3).map(|i|grads[e][i][j]*temps[t[i]as usize]).sum::<f64>());for &i in t{let i=i as usize;weights[i]+=area[e];for j in 0..3{flux[i][j]+=area[e]*q[j];}}}
 let mut qv=Vec::new();let mut qm=Vec::new();for i in 0..n{if weights[i]<=0.{return Err("Disconnected unused shell thermal node.".into())}let v=flux[i].map(|a|a/weights[i]);qv.extend(v.map(|a|a as f32));qm.push(norm3(v)as f32);}
 let min=temps.iter().copied().fold(f64::INFINITY,f64::min);let max=temps.iter().copied().fold(f64::NEG_INFINITY,f64::max);let max_flux=qm.iter().copied().fold(0.,f32::max)as f64;
 Ok(ThermalOutput{node_count:n,nodal_temp_f32:temps.iter().map(|v|*v as f32).collect(),nodal_temp_f64:temps,nodal_flux_vec_f32:qv,nodal_flux_mag_f32:qm,min_temp:min,max_temp:max,max_flux_w_m2:max_flux,audit:ThermalAudit{total_heat_in_w:hin,total_heat_out_w:hout,energy_balance_rel_error:(hin-hout).abs()/(hin.max(hout)).max(1e-24)}})
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn planar_shell_linear_temperature_exact_heat(){
  let c=[0.,0.,0.,2.,0.,0.,2.,1.,0.,0.,1.,0.];let conn=[0,1,2,0,2,3];let cfg=ShellThermalConfig{conductivity_w_mk:50.,default_thickness_m:0.01,element_thicknesses_m:None,boundaries:vec![ShellThermalBoundary::FixedTemperature{node_indices:vec![0,3],temperature:100.},ShellThermalBoundary::FixedTemperature{node_indices:vec![1,2],temperature:0.}]};
  let r=solve_shell_thermal(&c,&conn,&cfg).unwrap();assert!((r.audit.total_heat_in_w-25.).abs()<1e-10);assert!((r.audit.total_heat_out_w-25.).abs()<1e-10);assert!((r.max_flux_w_m2-2500.).abs()<1e-4);
 }
 #[test]fn clamped_shell_nodal_temperature_field_stress(){
   use crate::shell_general::{GeneralShellConfig,GeneralShellLoad,solve_general_shell};use crate::types::{MaterialProps,BoundaryConstraint};
   let c=GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,1,2]}],loads:vec![GeneralShellLoad::ThermalNodal{alpha:12e-6,reference_c:20.,temperatures_c:vec![20.,50.,110.]}]};
   let r=solve_general_shell(&[0.,0.,0.,1.,0.,0.,0.,1.,0.],&[0,1,2],&c).unwrap();
   let want=-200e9*12e-6*40./0.7;assert!((r.layers_f32[0][0]as f64/want-1.).abs()<1e-6);assert!((r.layers_f32[2][1]as f64/want-1.).abs()<1e-6);
 }

}
