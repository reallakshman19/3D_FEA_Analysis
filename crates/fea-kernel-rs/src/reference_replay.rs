// Source-matched native-core replay, separate from the CAD/WASM route.
// No expected answer is passed to any solver.
use crate::shell_general::{solve_general_shell,GeneralShellConfig,GeneralShellLoad};
use crate::types::{MaterialProps,BoundaryConstraint,HarmonicCylinderPressure};
use crate::radial_thermal::{solve_radial_thermal,RadialThermalConfig};
use crate::shell_buckling::{shell_buckling,BucklingConfig};
use std::{f64::consts::PI,path::PathBuf};
mod source_deck;
mod source_refinement;
mod source_gauss;
mod source_expanded;
mod source_solid_replay;
mod flexibility_replay;
mod source_stress;
mod shoe_replay;
mod shoe_expanded;
const PIN:&str="9969499ef30a2cdacb72538f14665091cde3c36f";

fn mesh(nt:usize,nx:usize,r:f64)->(Vec<f64>,Vec<u32>,Vec<BoundaryConstraint>){
 let(mut c,mut tris,mut rims)=(Vec::new(),Vec::new(),Vec::new());
 let id=|i:usize,j:usize|((i%nt)*(nx+1)+j) as u32;
 for i in 0..nt{let a=2.*PI*i as f64/nt as f64;
  for j in 0..=nx{c.extend([j as f64/nx as f64,r*a.sin(),r*a.cos()]);if j==0||j==nx{rims.push(id(i,j));}}
 }
 for i in 0..nt{for j in 0..nx{let(a,b,d,e)=(id(i,j),id(i+1,j),id(i,j+1),id(i+1,j+1));
  if(i+j)%2==0{tris.extend([a,e,b,a,d,e]);}else{tris.extend([a,d,b,b,d,e]);}
 }}
 (c,tris,vec![BoundaryConstraint::SlidingPlane{node_indices:rims.clone(),normal:[0.,1.,0.]},
 BoundaryConstraint::SlidingPlane{node_indices:rims,normal:[0.,0.,1.]},
 BoundaryConstraint::SlidingPlane{node_indices:vec![0],normal:[1.,0.,0.]}])
}
fn config(constraints:Vec<BoundaryConstraint>,load:GeneralShellLoad)->GeneralShellConfig{
 GeneralShellConfig{default_thickness_m:0.01,element_thicknesses_m:None,
 material:MaterialProps{youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},
 constraints,loads:vec![load]}
}
fn change(a:f64,b:f64)->Option<f64>{if b!=0.&&a.is_finite()&&b.is_finite(){Some(100.*(a-b).abs()/b.abs())}else{None}}
// Write the small test receipt without adding a native or WASM dependency.
fn quote(s:&str)->String{
 let mut out=String::from("\"");
 for ch in s.chars(){match ch{
  '"'=>out.push_str("\\\""),'\\'=>out.push_str("\\\\"),
  c if (c as u32)<32=>out.push_str(&format!("\\u{:04x}",c as u32)),
  c=>out.push(c),
 }}
 out.push('"');out
}
fn number(n:f64)->String{if n.is_finite(){n.to_string()}else{"null".into()}}
fn row(c:&str,r:&str,unit:&str,method:&str,result:Result<(f64,Option<f64>,String),String>)->String{
 let header=format!("\"caseId\":{},\"rowId\":{},\"unit\":{},\"basisKey\":{},\"method\":{}",quote(c),quote(r),quote(unit),quote(&format!("{PIN}:{c}:{r}")),quote(method));
 let body=match result{
  Ok((n,d,q)) if n.is_finite()=>format!("\"value\":{},\"meshChangePct\":{},\"qualityNote\":{}",number(n),d.map(number).unwrap_or_else(||"null".into()),quote(&q)),
  Ok(_)=>"\"value\":null,\"reason\":\"nonfinite native result\"".into(),
  Err(e)=>format!("\"value\":null,\"reason\":{}",quote(&e)),
 };
 format!("{{{header},{body}}}")
}
fn cylinder(n:u32,r:f64)->Result<(f64,Option<f64>,String),String>{
 let mut values=Vec::new();let mut note=String::new();
 // n=8 had 4.91% last mesh change at the prior 129x32 checkpoint.
 // Add a finer level, not an adjusted solver coefficient or reference.
 let mut levels=vec![(33,8),(65,16),(129,32)];if n==8{levels.push((193,48));}
 for(nt,nx)in levels.iter().copied(){
  let(c,t,bc)=mesh(nt,nx,r);
  let load=GeneralShellLoad::HarmonicCylinder(HarmonicCylinderPressure{surface_tris:t.clone(),nodes_per_tri:3,origin:[0.;3],axis:[1.,0.,0.],radial_reference:[0.,0.,1.],length_m:1.,waves:n,amplitude_pa:1e6,area_factor:1.});
  let o=solve_general_shell(&c,&t,&config(bc,load))?;
  let(mut a,mut b)=(0.,0.);for(i,p)in c.chunks_exact(3).enumerate(){let s=(n as f64*p[1].atan2(p[2])).cos()*(PI*p[0]).sin();a+=s*(o.nodal_disp_f32[3*i+1]as f64*p[1]+o.nodal_disp_f32[3*i+2]as f64*p[2])/r;b+=s*s;}
  values.push(1000.*a/b);
  note=format!("{}x{} fine mesh, {} levels; fundamental signed projection; force/moment relative residual {:.3e}/{:.3e}",nt,nx,levels.len(),o.audit.force_balance_rel_error,o.audit.moment_balance_rel_error);
 }
 let last=values.len()-1;Ok((values[last],change(values[last-1],values[last]),note))
}
fn thermal(a:f64,b:f64)->Result<([f64;2],[Option<f64>;2],String),String>{
 let mut v=Vec::new();for layers in [16,32,64]{
 let o=solve_radial_thermal(&RadialThermalConfig{inner_m:a,outer_m:b,length_m:0.05,k_w_mk:1000.,inside_c:100.,outside_c:0.,layers})?;
 v.push([o.mid_c,o.heat_in_w]);
 }
 Ok((v[2],[change(v[1][0],v[2][0]),change(v[1][1],v[2][1])],"16/32/64 radial elements; source numeric k=1 W/(mm K) converted to 1000 W/(m K); full-ring heat flow".into()))
}
fn buckling()->Result<([f64;2],[Option<f64>;2],String),String>{
 let mut v=Vec::new();let mut note=String::new();
 for(nt,nx)in[(65,10),(97,16),(129,20)]{
  let(c,t,bc)=mesh(nt,nx,1.);
  let load=GeneralShellLoad::Pressure{surface_tris:t.clone(),pressure_pa:0.5e6,along_normal:false,reference_coords:None};
  let o=shell_buckling(&c,&t,&BucklingConfig{shell:config(bc,load),num_modes:2,max_iterations:50,rel_tol:1e-7,follower_pressure:false})?;
  let mut best=0.;let mut lobes=0;
  for m in 1..=nt/2{let(mut re,mut im)=(0.,0.);for i in 0..nt{
   let j=i*(nx+1)+nx/2;let p=&c[3*j..3*j+3];let u=o.mode_shapes[3*j+1]as f64*p[1]+o.mode_shapes[3*j+2]as f64*p[2];let a=2.*PI*(m*i)as f64/nt as f64;
   re+=u*a.cos();im+=u*a.sin();}
   let amp=re*re+im*im;if amp>best{best=amp;lobes=m;}
  }
  if best<=0.||!best.is_finite(){return Err("No finite circumferential buckling mode amplitude.".into())}
  v.push([o.factors[0]*0.5,lobes as f64]);
  note=format!("65×10/97×16/129×20; fixed direction open ends; first eigenmode residual {:.3e}, converged {}; linear elastic eigenvalue, not allowable pressure",o.residuals[0],o.converged);
 }
 Ok((v[2],[change(v[1][0],v[2][0]),change(v[1][1],v[2][1])],note))
}
#[test]
#[ignore="explicit candidate reference replay, writes a receipt"]
fn reference_candidate_replay(){
 let path=std::env::var("G3D_REFERENCE_CANDIDATE_OUT").expect("receipt output path");
 let sha=std::env::var("G3D_CANDIDATE_SHA").expect("candidate commit SHA");
 let mut measurements=Vec::new();
 for(n,r)in[(2,0.5),(4,1.),(8,1.)]{measurements.push(row("cylinder",&format!("n{n}"),"mm","native shell harmonic",cylinder(n,r)));}
 for(a,b,tag)in[(0.5,0.52,"500"),(0.1,0.2,"100")]{
  let result=thermal(a,b);
  for(i,id,unit)in[(0,format!("T{tag}"),"°C"),(1,format!("Q{tag}"),"W")]{
   measurements.push(row("skirt-t1",&id,unit,"native radial thermal FE",result.clone().map(|(v,d,n)|(v[i],d[i],n))));
  }
 }
 let result=buckling();for(i,id,unit)in[(0,"pressure","MPa"),(1,"lobes","")]{
  measurements.push(row("buckling-b2",id,unit,"native shell stability eigenpair",result.clone().map(|(v,d,n)|(v[i],d[i],n))));
 }
 let source=std::env::var_os("G3D_REFERENCE_SOURCE_DIR");
 let route=if source.is_some(){"Native-core structured fixtures; source-matched Tri3 and independent expanded quadratic-solid geometry replay (not CAD/UI)"}else{"Native-core structured fixtures only; original verified source-deck artifact unavailable (not CAD/UI)"};
 let write_receipt=|measurements:&[String]|{
  let receipt=format!("{{\"schema\":\"g3d-reference-candidate/1\",\"candidateSha\":{},\"sourceCommit\":{},\"route\":{},\"measurements\":[{}]}}\n",quote(&sha),quote(PIN),quote(route),measurements.join(","));
  std::fs::write(&path,receipt).unwrap();
 };
 write_receipt(&measurements);
 if let Some(root)=source{
  let source_cases=PathBuf::from(root).join("cases");
  let expanded_ex=source_cases.join("trunnion-example/model-geometry.frd").is_file();
  measurements.extend(flexibility_replay::flexibility_rows(&source_cases,expanded_ex));
  write_receipt(&measurements);
  source_stress::append_stress_measurements(&source_cases,&mut measurements,expanded_ex);
  write_receipt(&measurements);
  if expanded_ex{
   measurements.extend(source_solid_replay::ex_rows(&source_cases));
   write_receipt(&measurements);
  }
  if source_cases.join("shoe/model-geometry.frd").is_file(){
   measurements.extend(shoe_expanded::shoe_rows(&source_cases));
  }else{
   measurements.extend(shoe_replay::shoe_rows(&source_cases));
  }
  write_receipt(&measurements);
 }
}
