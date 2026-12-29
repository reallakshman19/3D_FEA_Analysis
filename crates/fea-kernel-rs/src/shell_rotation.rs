use crate::frames::{normalize3,NodeFrame};
use crate::types::BoundaryConstraint;
/// Rotations have an independent coordinate frame: ordinary shell DOFs remain
/// global. Only explicitly constrained rotation nodes acquire a rotated basis.
pub fn frames(node_count:usize,constraints:&[BoundaryConstraint])->Result<Vec<NodeFrame>,String>{
 let mut out=vec![NodeFrame::default();node_count];
 for c in constraints{
  match c{
   BoundaryConstraint::Fixed{node_indices}=>for &i in node_indices{if let Some(m)=out.get_mut(i as usize){m.fix_all_zero();}},
   BoundaryConstraint::ShellRotationFixed{node_indices,direction}=>{
    let unit=normalize3(*direction)?;
    for &i in node_indices{
     let f=out.get_mut(i as usize).ok_or("Shell slope restraint node out of bounds.")?;
     f.add_directional_constraint(unit,0.0);
    }
   }
   _=>{}
  }
 }
 Ok(out)
}
#[cfg(test)]
mod tests{
 use super::*;
 use crate::frames::{build_node_frames,dot3,rotate_block_3x3};
 #[test]
 fn meridional_frame_is_independent_of_translation_and_preserves_radial_growth(){
  let angles=[0.,std::f64::consts::FRAC_PI_2,std::f64::consts::FRAC_PI_4];
  let mut coords=vec![];let mut c=vec![];
  for (i,a) in angles.iter().enumerate(){
   let r=[a.cos(),0.,a.sin()];let t=[a.sin(),0.,-a.cos()];coords.extend(r);
   c.push(BoundaryConstraint::PrescribedDisplacement{node_indices:vec![i as u32],direction:[0.,1.,0.],value_m:0.});
   c.push(BoundaryConstraint::PrescribedDisplacement{node_indices:vec![i as u32],direction:t,value_m:0.});
   c.push(BoundaryConstraint::PrescribedDisplacement{node_indices:vec![i as u32],direction:r,value_m:0.0012});
   c.push(BoundaryConstraint::ShellRotationFixed{node_indices:vec![i as u32],direction:t});
  }
  coords.extend([0.,0.,1.,0.,0.,2.]);c.push(BoundaryConstraint::Fixed{node_indices:vec![3]});
  let trans=build_node_frames(&coords,&c).unwrap();let rot=frames(5,&c).unwrap();
  for (i,a) in angles.iter().enumerate(){
   let r=[a.cos(),0.,a.sin()];let t=[a.sin(),0.,-a.cos()];
   assert_eq!(rot[i].fixed_local,[true,false,false]);
   assert!((dot3(t,rot[i].q[0])-1.).abs()<1e-12);
   assert!((dot3(r,trans[i].to_global(trans[i].prescribed_local))-0.0012).abs()<1e-12);
   let free=rot[i].to_global([0.,2.,3.]);assert!(dot3(free,t).abs()<1e-12);
   let v=[7.,4.,-2.];let local=rot[i].to_local(v);let recovered=rot[i].to_global(local);
   assert!(recovered.iter().zip(v).all(|(a,b)|(a-b).abs()<1e-12));
   let block=[[2.,3.,4.],[5.,7.,11.],[13.,17.,19.]];
   let transformed=rotate_block_3x3(&block,&trans[i],&rot[i]);
   assert!((transformed[2][0]-dot3(trans[i].q[2],std::array::from_fn(|j|dot3(block[j],t)))).abs()<1e-12);
  }
  assert_eq!(rot[3].fixed_local,[true;3]);assert!(!rot[3].is_rotated);
  assert_eq!(rot[4].fixed_local,[false;3]);assert!(!rot[4].is_rotated);
 }
}