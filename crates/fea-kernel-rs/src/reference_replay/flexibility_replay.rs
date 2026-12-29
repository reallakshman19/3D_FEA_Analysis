// Test-only candidate native replay on the actual pinned CalculiX input geometry.
// The source quadratic shell formulations remain distinct from GeneralShell Tri3.
use super::{row,change};
use super::source_deck::{Deck,add,sub,scale};
use crate::shell_general::solve_general_shell;
use std::{path::Path,f64::consts::PI};

type Numeric=Result<(f64,Option<f64>,String),String>;
fn mean_set(d:&Deck,name:&str)->Result<[f64;3],String>{
 let ids=d.node_sets.get(name).ok_or("source set absent")?;
 if ids.is_empty(){return Err("empty source set".into())}
 let mut c=[0.;3];for i in ids{c=add(c,*d.nodes.get(i).ok_or("source set node absent")?);}
 Ok(scale(c,1./ids.len() as f64))
}
struct Geometry{run_mid:f64,branch_mid:f64,run_wall:f64,branch_wall:f64,len:f64,arm:f64}
impl Geometry{
 fn read(d:&Deck)->Result<Self,String>{
  let a=mean_set(d,"END0")?;let b=mean_set(d,"ENDL")?;let c=mean_set(d,"CAP")?;
  let radius=|name:&str,center:[f64;3],axis:usize|->Result<f64,String>{
   let ids=d.node_sets.get(name).ok_or("source set missing")?;
   let mut r=0.;for i in ids{let q=sub(*d.nodes.get(i).ok_or("source node missing")?,center);r+=(q[(axis+1)%3].powi(2)+q[(axis+2)%3].powi(2)).sqrt();}
   Ok(r/ids.len() as f64)
  };
  let run_mid=radius("END0",a,0)?;
  let branch_mid=radius("CAP",c,2)?;
  let run_wall=*d.thicknesses.get("PIPE").ok_or("source PIPE thickness missing")?;
  let branch_wall=*d.thicknesses.get("TUBE").ok_or("source TUBE thickness missing")?;
  let arm=c[2]-a[2]-run_mid-run_wall/2.;
  let len=b[0]-a[0];
  if ![run_mid,branch_mid,run_wall,branch_wall,len,arm].iter().all(|x|x.is_finite()&&*x>0.){return Err("invalid physical source dimensions".into())}
  Ok(Self{run_mid,branch_mid,run_wall,branch_wall,len,arm})
 }
 fn k(&self,branch:bool,mode:usize,rotation:f64,m:f64,e:f64,nu:f64)->f64{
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
 for fine in [false,true]{
  let m=d.mesh(fine)?;let cfg=d.config(&m,mode)?;
  let o=solve_general_shell(&m.coords,&m.tris,&cfg)?;
  let(_,w,res)=m.rigid_fit(d,"CAP",&o.nodal_disp_f32)?;
  let k=g.k(branch,mode,w[axis],moment,d.material.youngs_modulus_pa,d.material.poissons_ratio);
  values.push(k);
  notes.push(format!("{} nodes/{} Tri3, K={:.7e}, cap rotation={:.6e} rad, rigid fit RMS={:.3e} m, balance force/moment={:.3e}/{:.3e}",m.coords.len()/3,m.tris.len()/3,k,w[axis],res,o.audit.force_balance_rel_error,o.audit.moment_balance_rel_error));
 }
 let note=format!("S8R/S6 source corners → source midsides plus S8R serendipity center, linear Tri3 facets (different FE basis). L={:.7} m H={:.7} m, EPRI source beam subtraction, {}. {}{}",g.len,g.arm,if branch{"one clamp + free rigid ENDL"}else{"both run ends clamped"},notes.join("; "),if d.thicknesses.contains_key("PAD"){"; source PAD uses its centered shell thickness, not physical eccentric pad."}else{""});
 Ok((values[1],change(values[0],values[1]),note))
}
pub(super) fn flexibility_rows(source_dir:&Path)->Vec<String>{
 let mut rows=Vec::new();
 for(case,id,dir)in [("branch","8","branch-8"),("branch","13","branch-13"),("branch","17","branch-17"),("trunnion","E1","trunnion-E1"),("trunnion","E3","trunnion-E3"),("trunnion","E4","trunnion-E4"),("trunnion","EX","trunnion-example")]{
  let deck=Deck::load(&source_dir.join(dir).join("model.inp"));
  let g=deck.as_ref().map_err(|e|e.clone()).and_then(Geometry::read);
  for(mode,key)in ["inPlane","outOfPlane","torsion"].into_iter().enumerate(){
   let value=match (&deck,&g){(Ok(d),Ok(g))=>replay(d,g,case=="branch",mode),(Err(e),_)|(_,Err(e))=>Err(e.clone())};
   rows.push(row(case,&format!("{id}:{key}"),"","native GeneralShell on pinned quadratic-shell source geometry, two conformal Tri3 facet levels",value));
  }
 }
 rows
}
