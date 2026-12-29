//! Exact energy-preserving rigid ring kinematic transformation K'=TᵀKT, f'=Tᵀf.
//! No penalty stiffness, fictitious material, or constrained rigid master nodes.
use crate::frames::{cross3,norm3};
use crate::types::BoundaryConstraint;
use faer::sparse::Triplet;
type Entry=(usize,f64);
pub struct RingReduction{rows:Vec<Vec<Entry>>,pub size:usize}
impl RingReduction{
 pub fn build(coords:&[f64],stride:usize,fixed:&[bool],constraints:&[BoundaryConstraint])->Result<Option<Self>,String>{
  let groups:Vec<&Vec<u32>>=constraints.iter().filter_map(|c|if let BoundaryConstraint::RigidRing{node_indices}=c{Some(node_indices)}else{None}).collect();
  if groups.is_empty(){return Ok(None)}
  let n=coords.len()/3;let mut group_of=vec![None;n];
  let mut centres=Vec::new();
  for (i,group) in groups.iter().enumerate(){
   if group.len() < (if stride==6{2}else{3}){return Err("Rigid coupling requires distinct shell line nodes or at least three non-collinear solid nodes".into())}
   let mut c=[0.;3];
   for &node in group.iter(){let k=node as usize;if k>=n||group_of[k].is_some()||fixed[k*stride..(k+1)*stride].iter().any(|x|*x){return Err("Rigid ring node is duplicated, out of range or restrained".into())}group_of[k]=Some(i);for j in 0..3{c[j]+=coords[k*3+j]/group.len() as f64;}}
   let p=|id:u32|[coords[3*id as usize]-c[0],coords[3*id as usize+1]-c[1],coords[3*id as usize+2]-c[2]];
   let radius=group.iter().map(|id|norm3(p(*id))).fold(0.,f64::max);
   // A shell cap line has explicit rotational DOFs, so a rotation about the line
   // remains an independent energy-bearing coordinate. A translational-only
   // solid collinear ring cannot represent that rotation and remains refused.
   if radius<1e-9||(stride!=6&&!group.iter().any(|id|norm3(cross3(p(group[0]),p(*id)))>radius*radius*1e-6)){return Err("Degenerate rigid ring".into())}
   centres.push((c,radius));
  }
  let mut rows=vec![Vec::new();n*stride];let mut size=0;
  for k in 0..n{if group_of[k].is_none(){for j in 0..stride{rows[k*stride+j].push((size,1.));size+=1;}}}
  let bases:Vec<_>=(0..groups.len()).map(|_|{let b=size;size+=6;b}).collect();
  for k in 0..n{if let Some(i)=group_of[k]{
   let (c,radius)=centres[i];let b=bases[i];
   let r=[(coords[k*3]-c[0])/radius,(coords[k*3+1]-c[1])/radius,(coords[k*3+2]-c[2])/radius];
   let coeff=[[0.,r[2],-r[1]],[-r[2],0.,r[0]],[r[1],-r[0],0.]];
   for j in 0..3{rows[k*stride+j].push((b+j,1.));for q in 0..3{if coeff[j][q]!=0.{rows[k*stride+j].push((b+3+q,coeff[j][q]));}}}
   if stride==6{for j in 0..3{rows[k*stride+3+j].push((b+3+j,1./radius));}}
  }}
  Ok(Some(Self{rows,size}))
 }
 pub fn reduce(&self,k:&[Triplet<usize,usize,f64>],rhs:&[f64])->(Vec<Triplet<usize,usize,f64>>,Vec<f64>){
  let mut out=Vec::with_capacity(k.len());let mut f=vec![0.;self.size];
  for (i,v) in rhs.iter().enumerate(){for &(a,x) in &self.rows[i]{f[a]+=x*v;}}
  for t in k{
   for &(a,x) in &self.rows[t.row]{for &(b,y) in &self.rows[t.col]{
    if t.row==t.col {if a>=b{out.push(Triplet::new(a,b,t.val*x*y));}}
    else{out.push(Triplet::new(a.max(b),a.min(b),t.val*x*y*if a==b{2.}else{1.}));}
   }}
  }
  (out,f)
 }
 pub fn expand(&self,u:&[f64])->Vec<f64>{self.rows.iter().map(|row|row.iter().map(|(i,a)|a*u[*i]).sum()).collect()}
}

#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn shell_line_has_independent_twist_but_solid_line_does_not(){
  let coords=[-1.,0.,0.,0.,0.,0.,1.,0.,0.];
  let c=[BoundaryConstraint::RigidRing{node_indices:vec![0,1,2]}];
  let r=RingReduction::build(&coords,6,&[false;18],&c).unwrap().unwrap();
  assert_eq!(r.size,6);
  let u=r.expand(&[0.,0.,0.,1.,0.,0.]);
  for k in 0..3{assert_eq!(&u[k*6..k*6+3],&[0.,0.,0.]);assert_eq!(u[k*6+3],1.);}
  assert!(RingReduction::build(&coords,3,&[false;9],&c).is_err());
 }
 #[test]fn projected_quadratic_energy_matches_full_matrix(){
  let coords=[0.,1.,0.,0.,0.,1.,0.,-1.,0.,1.,0.,0.];
  let r=RingReduction::build(&coords,3,&[false;12],&[BoundaryConstraint::RigidRing{node_indices:vec![0,1,2]}]).unwrap().unwrap();
  let mut k=Vec::new();for i in 0..12{for j in 0..=i{k.push(Triplet::new(i,j,if i==j{20.}else{0.1*(i+j+1) as f64}));}}
  let x=vec![0.01;r.size];let u=r.expand(&x);let (kr,f)=r.reduce(&k,&[2.;12]);
  let energy=|m:&[Triplet<usize,usize,f64>],v:&[f64]|m.iter().map(|t|t.val*v[t.row]*v[t.col]*if t.row==t.col{1.}else{2.}).sum::<f64>();
  assert!((energy(&kr,&x)-energy(&k,&u)).abs()<1e-12);
  assert!((f.iter().zip(x).map(|(a,b)|a*b).sum::<f64>()-u.iter().sum::<f64>()*2.).abs()<1e-12);
 }
}
