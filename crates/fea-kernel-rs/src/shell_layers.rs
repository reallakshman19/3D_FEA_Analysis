use crate::stress::{principal_stresses,von_mises_from_tensor};
/** Interleaved tensor[6], principal[3], von Mises, Tresca, yield ratio.
 * Layer tensors are averaged before invariants, never envelope-selected. */
pub fn push_layers(top:[f64;6],bottom:[f64;6],area:f64,sy:f64,out:&mut [Vec<f32>;3]){
 push_layers_with_mid(top,bottom,[0.;6],area,sy,out)
}
/// Area-weighted optional transverse-shear stress addition to the midsurface.
pub fn push_layers_with_mid(top:[f64;6],bottom:[f64;6],mid_shear:[f64;6],area:f64,sy:f64,out:&mut [Vec<f32>;3]){
 let t=if area>0.{top.map(|v|v/area)}else{[0.;6]};
 let b=if area>0.{bottom.map(|v|v/area)}else{[0.;6]};
 let mid=std::array::from_fn(|i|0.5*(t[i]+b[i])+if area>0.{mid_shear[i]/area}else{0.});
 for (dst,s) in out.iter_mut().zip([t,mid,b]){
  let p=principal_stresses(s);let vm=von_mises_from_tensor(s);let tr=p[0]-p[2];
  let sf=if vm>1e-3{(sy/vm).min(99.9)}else{99.9};
  dst.extend(s.map(|v|v as f32));dst.extend(p.map(|v|v as f32));dst.extend([vm as f32,tr as f32,sf as f32]);
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn bending_cancels_mid_tensor_but_not_envelope(){
  let mut o=[vec![],vec![],vec![]];push_layers([20.,0.,0.,0.,0.,0.],[-20.,0.,0.,0.,0.,0.],2.,100.,&mut o);
  assert_eq!(o[0][0],10.);assert_eq!(o[2][0],-10.);assert_eq!(o[1][0],0.);assert_eq!(o[1][9],0.);assert_eq!(o[0][9],10.);assert_eq!(o[2][9],10.);
 }
}
