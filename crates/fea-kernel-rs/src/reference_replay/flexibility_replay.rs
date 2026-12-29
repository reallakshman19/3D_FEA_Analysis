// Test-only candidate native replay on the actual pinned CalculiX input geometry.
// The source quadratic shell formulations remain distinct from GeneralShell Tri3.
use super::{row,change};
use super::source_deck::Deck;
use crate::shell_general::{solve_general_shell,solve_general_shell_with_formulation,ShellFormulation};
use std::{path::Path,f64::consts::PI};

type Numeric=Result<(f64,Option<f64>,String),String>;
// Fit the physical circle, not the average of a non-uniform node set.
// A denser mesh near the attachment can move the arithmetic mean of rim
// nodes away from the true pipe axis by tens of millimetres.
fn ring_geometry(points:&[[f64;3]],axis:usize)->Result<([f64;3],f64),String>{
 if points.len()<3||axis>=3||points.iter().flatten().any(|x|!x.is_finite()){return Err("invalid source ring".into())}
 let(i,j)=((axis+1)%3,(axis+2)%3);let p=points[0];
 let xy=|q:&[f64;3]|[q[i]-p[i],q[j]-p[j]];
 let norm=|q:[f64;2]|q[0]*q[0]+q[1]*q[1];
 let u=points.iter().map(xy).max_by(|a,b|norm(*a).total_cmp(&norm(*b))).unwrap();
 let area=|v:[f64;2]|u[0]*v[1]-u[1]*v[0];
 let v=points.iter().map(xy).max_by(|a,b|area(*a).abs().total_cmp(&area(*b).abs())).unwrap();
 let det=2.*area(v);
 if det.abs()<=1e-12*norm(u).max(1e-30){return Err("source ring is collinear".into())}
 let mut c=p;c[i]+=(norm(u)*v[1]-norm(v)*u[1])/det;c[j]+=(u[0]*norm(v)-v[0]*norm(u))/det;
 c[axis]=points.iter().map(|q|q[axis]).sum::<f64>()/points.len() as f64;
 let radius=(p[i]-c[i]).hypot(p[j]-c[j]);let tol=1e-7*radius;
 if !radius.is_finite()||radius<=0.||points.iter().any(|q|((q[i]-c[i]).hypot(q[j]-c[j])-radius).abs()>tol||(q[axis]-c[axis]).abs()>tol){return Err("source ring is not a planar physical circle".into())}
 Ok((c,radius))
}
fn ring(d:&Deck,name:&str,axis:usize)->Result<([f64;3],f64),String>{
 let ids=d.node_sets.get(name).ok_or("source ring set absent")?;
 let points=ids.iter().map(|q|d.nodes.get(q).copied().ok_or("source ring node absent")).collect::<Result<Vec<_>,_>>()?;
 ring_geometry(&points,axis)
}
pub(super) struct Geometry{run_mid:f64,branch_mid:f64,run_wall:f64,branch_wall:f64,len:f64,arm:f64}
impl Geometry{
 pub(super) fn read(d:&Deck)->Result<Self,String>{
  let(a,run_mid)=ring(d,"END0",0)?;let(b,end_mid)=ring(d,"ENDL",0)?;let(c,branch_mid)=ring(d,"CAP",2)?;
  let tol=run_mid*1e-7;
  if (end_mid-run_mid).abs()>tol||(b[1]-a[1]).abs()>tol||(b[2]-a[2]).abs()>tol{return Err("source host rings do not share a cylinder axis".into())}
  let run_wall=*d.thicknesses.get("PIPE").ok_or("source PIPE thickness missing")?;
  let branch_wall=*d.thicknesses.get("TUBE").ok_or("source TUBE thickness missing")?;
  let arm=c[2]-a[2]-run_mid-run_wall/2.;
  let len=b[0]-a[0];
  if ![run_mid,branch_mid,run_wall,branch_wall,len,arm].iter().all(|x|x.is_finite()&&*x>0.){return Err("invalid physical source dimensions".into())}
  Ok(Self{run_mid,branch_mid,run_wall,branch_wall,len,arm})
 }
 pub(super) fn k(&self,branch:bool,mode:usize,rotation:f64,m:f64,e:f64,nu:f64)->f64{
  let do_=2.*self.run_mid+self.run_wall;let d=2.*self.branch_mid+self.branch_wall;
  let inertia=|diam:f64,t:f64|PI/64.*(diam.powi(4)-(diam-2.*t).powi(4));
  let exact_ib=inertia(d,self.branch_wall);
  // Pinned source branchIndices uses exact annulus properties and the
  // prescribed EPRI 1.3 torsion factor, even for branch nu=.28.
  // Pinned trunnionFlexibility uses thin-wall beam inertias and actual G.
  let(beam,rot)=if branch{
   let ip=inertia(do_,self.run_wall);let ib=exact_ib;
   let run=m*self.len/(2.*e*ip);let arm=m*self.arm/(e*ib);
   (match mode{0=>arm+run,1=>arm+1.3*run,_=>1.3*arm+run},rotation.abs())
  }else{
   let ip=PI*self.run_mid.powi(3)*self.run_wall;
   let ib=PI*self.branch_mid.powi(3)*self.branch_wall;
   let g=e/(2.*(1.+nu));
   let bending=m*self.arm/(e*ib);
   let run=m*self.len/(16.*e*ip);
   (match mode{0=>bending+run,1=>bending+m*self.len/(8.*g*ip),_=>m*self.arm/(2.*g*ib)+run},rotation)
  };
  (rot-beam)*e*exact_ib/(m*d)
 }
}
fn replay(d:&Deck,g:&Geometry,branch:bool,mode:usize)->Numeric{
 let axis=[1,0,2][mode];
 let loads=d.steps.get(mode).ok_or("source mode absent")?;
 let cap=d.rigid.iter().find(|r|r.set=="CAP").ok_or("source cap rigid body absent")?;
 if loads.len()!=1||loads[0].node!=cap.rotation||loads[0].dof!=axis+1{return Err("native moment does not correspond to pinned source mode".into())}
 let moment=loads[0].value*0.001;
 if moment<=0.{return Err("unexpected signed unit moment".into())}
 if branch{
  if d.fixed_sets!=["END0"]||!d.rigid.iter().any(|r|r.set=="ENDL"){return Err("branch source must be one clamp and free rigid ENDL".into())}
 }else if d.fixed_sets!=["END0","ENDL"]{return Err("trunnion source must be clamped at both ends".into())}
 let(mut values,mut notes)=(Vec::new(),Vec::new());
 for level in if d.thicknesses.contains_key("PAD"){vec![1,2,4]}else{vec![1,2]}{
  let m=if level<=2{d.mesh(level==2)?}else{d.mesh_refined(level)?};let cfg=d.config(&m,mode)?;
  let o=if d.thicknesses.contains_key("PAD"){solve_general_shell_with_formulation(&m.coords,&m.tris,&cfg,ShellFormulation::MindlinEdge{shear_correction:5./6.})?}else{solve_general_shell(&m.coords,&m.tris,&cfg)?};
  let(_,w,res)=m.rigid_fit(d,"CAP",&o.nodal_disp_f32)?;
  let k=g.k(branch,mode,w[axis],moment,d.material.youngs_modulus_pa,d.material.poissons_ratio);
  values.push(k);
  notes.push(format!("{} nodes/{} Tri3, K={:.7e}, cap rotation={:.6e} rad, rigid fit RMS={:.3e} m, balance force/moment={:.3e}/{:.3e}",m.coords.len()/3,m.tris.len()/3,k,w[axis],res,o.audit.force_balance_rel_error,o.audit.moment_balance_rel_error));
 }
 let note=format!("S8R/S6 source corners → source midsides plus S8R serendipity center → EX isoparametric quarter edge subdivision, conformal linear Tri3 facets (different FE basis). Fitted physical host Rm={:.7} m, L={:.7} m H={:.7} m, EPRI source beam subtraction, {}. {}{}",g.run_mid,g.len,g.arm,if branch{"one clamp + free rigid ENDL"}else{"both run ends clamped"},notes.join("; "),if d.thicknesses.contains_key("PAD"){"; source PAD uses its centered shell thickness, not physical eccentric pad; explicit MindlinEdge transverse-shear formulation (rectangular-section 5/6), no native default change."}else{""});
 let n=values.len();
 Ok((values[n-1],change(values[n-2],values[n-1]),note))
}
pub(super) fn flexibility_rows(source_dir:&Path,expanded_ex:bool)->Vec<String>{
 let mut rows=Vec::new();
 for(case,id,dir)in [("branch","8","branch-8"),("branch","13","branch-13"),("branch","17","branch-17"),("trunnion","E1","trunnion-E1"),("trunnion","E3","trunnion-E3"),("trunnion","E4","trunnion-E4"),("trunnion","EX","trunnion-example")]{
  if expanded_ex&&id=="EX"{continue}
  let deck=Deck::load(&source_dir.join(dir).join("model.inp"));
  // The source harness supplies 14.5 in branch arm, 14 in EPRI
  // trunnion arm and 300 mm EX arm; cross-check actual fitted geometry.
  let expected_arm=if case=="branch"{0.3683}else if id=="EX"{0.300}else{0.3556};
  let expected_len=if id=="EX"{1.460}else{0.9906};
  let g=deck.as_ref().map_err(|e|e.clone()).and_then(Geometry::read).and_then(|g|{
   if (g.arm-expected_arm).abs()>1e-6||(g.len-expected_len).abs()>1e-6{return Err("Fitted physical source axis and arm do not match the pinned source input.".into())}
   Ok(g)
  });
  for(mode,key)in ["inPlane","outOfPlane","torsion"].into_iter().enumerate(){
   let value=match (&deck,&g){(Ok(d),Ok(g))=>replay(d,g,case=="branch",mode),(Err(e),_)|(_,Err(e))=>Err(e.clone())};
   rows.push(row(case,&format!("{id}:{key}"),"","native GeneralShell on pinned quadratic-shell source geometry, two conformal Tri3 facet levels; third for padded EX",value));
  }
 }
 rows
}


#[cfg(test)]mod tests{
 use super::*;
 #[test]fn physical_center_is_independent_of_nonuniform_mesh_density(){
  let angles:[f64;10]=[0.,0.05,0.1,0.2,0.3,0.5,1.5,3.,4.2,5.6];
  let points:Vec<[f64;3]>=angles.iter().map(|&t|[4.,0.2+0.125*t.sin(),-0.4+0.125*t.cos()]).collect();
  let(c,r)=ring_geometry(&points,0).unwrap();
  assert!((r-0.125).abs()<1e-12&&(c[1]-0.2).abs()<1e-12&&(c[2]+0.4).abs()<1e-12);
  let mean=points.iter().map(|p|p[2]).sum::<f64>()/points.len()as f64;
  assert!((mean-c[2]).abs()>0.01);
  let mut repeated=points.clone();repeated.extend_from_slice(&points[..4]);let(c2,r2)=ring_geometry(&repeated,0).unwrap();
  assert!((c2[1]-c[1]).abs()<1e-12&&(c2[2]-c[2]).abs()<1e-12&&(r-r2).abs()<1e-12);
 }
 #[test]fn rejects_invalid_ring_geometry(){
  let p=[[0.,0.,0.],[0.,1.,0.],[0.,2.,0.]];
  assert!(ring_geometry(&p,0).is_err());
  let p=[[0.,0.,1.],[0.,1.,0.],[0.,0.,-1.],[0.1,-1.,0.]];
  assert!(ring_geometry(&p,0).is_err());
  let p=[[0.,0.,1.],[0.,1.,0.],[0.,0.,-1.],[0.,-2.,0.]];
  assert!(ring_geometry(&p,0).is_err());
 }
}
