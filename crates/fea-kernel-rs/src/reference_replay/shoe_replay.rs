// Public source S8R type-E shoe replay; candidate CST/DKT on the imported
// source-equivalent shell geometry. This is not the CAD/Tet10 shoe route or
// a nonlinear contact model. Do not use source answers in the solve.
use super::{change,row};
use super::source_deck::{Deck,SourceMesh,add,sub,cross};
use crate::shell_general::solve_general_shell;
use std::path::Path;

const LOADS:[(&str,usize,f64);3]=[("W:move",3,-1000.),("WL:move",1,1000.),("WC:move",2,1000.)];
const METHOD:&str="native shell source-deck S8R-to-CST/DKT equivalent mesh, rigid base reference displacement";

fn norm(v:[f64;3])->f64 {v.iter().map(|x|x*x).sum::<f64>().sqrt()}

// Exact small-rotation kinematics at the source reference point, which
// is not itself a physical shell node in the source deck.
fn reference_motion(translation:[f64;3],rotation:[f64;3],center:[f64;3],reference:[f64;3])->[f64;3]{
 add(translation,cross(rotation,sub(reference,center)))
}
fn setup(root:&Path)->Result<Deck,String>{
 let deck=Deck::load(&root.join("shoe/model.inp"))?;
 if deck.rigid.len()!=1||deck.rigid[0].set!="BASE"||deck.fixed_sets.len()!=2||
  !["END0","ENDL"].iter().all(|x|deck.fixed_sets.iter().any(|n|n.as_str()==*x))||
  deck.steps.len()!=LOADS.len(){return Err("Source shoe rigid base, end clamps or load steps differ from the pinned case.".into())}
 let reference=deck.rigid[0].reference;
 for (i,(_,dof,value)) in LOADS.iter().enumerate(){
  let loads=&deck.steps[i];
  if loads.len()!=1||loads[0].node!=reference||loads[0].dof!=*dof||loads[0].value!=*value{
   return Err("Source shoe single reference force differs from its declared load case.".into())
  }
 }
 if !["PIPE","PAD","PLATE"].iter().all(|g|deck.thicknesses.get(*g).is_some_and(|t|t.is_finite()&&*t>0.)){
  return Err("Source shoe requires explicit pipe, pad and plate shell thicknesses.".into())
 }
 Ok(deck)
}
fn solve(deck:&Deck,mesh:&SourceMesh,step:usize)->Result<(f64,String),String>{
 let (_,dof,value)=LOADS[step];
 let ref_pos=*deck.nodes.get(&deck.rigid[0].reference).ok_or("Source shoe reference point is missing.")?;
 let center=mesh.centroid(deck,"BASE")?;
 let out=solve_general_shell(&mesh.coords,&mesh.tris,&deck.config(mesh,step)?)?;
 // Independently verify that the actual assembled actions correspond to
 // the source REF, including its offset from the loaded physical base.
 let mut force=[0.;3];force[dof-1]=value;
 let moment=cross(ref_pos,force);
 let force_error=norm(sub(out.audit.total_applied_force_n,force));
 let moment_error=norm(sub(out.audit.total_applied_moment_nm,moment));
 if !force_error.is_finite()||!moment_error.is_finite()||force_error>1e-6*norm(force)||moment_error>1e-6*norm(moment).max(1.){
  return Err(format!("Source shoe force/moment binding mismatch: {:.6e} N, {:.6e} N m.",force_error,moment_error))
 }
 let (u,rotation,rms)=mesh.rigid_fit(deck,"BASE",&out.nodal_disp_f32)?;
 let displacement=reference_motion(u,rotation,center,ref_pos)[dof-1]*value.signum()*1e6;
 if !displacement.is_finite()||!rms.is_finite(){return Err("Nonfinite source shoe reference motion.".into())}
 Ok((displacement,format!("{} nodes, {} triangles, signed movement along source load; force/moment binding error {:.3e} N/{:.3e} N m; equilibrium residual {:.3e}/{:.3e}; rigid translation fit RMS {:.3e} m",mesh.coords.len()/3,mesh.tris.len()/3,force_error,moment_error,out.audit.force_balance_rel_error,out.audit.moment_balance_rel_error,rms)))
}
pub(super) fn shoe_rows(root:&Path)->Vec<String>{
 let mesh_pair=setup(root).and_then(|d|{
  let coarse=d.mesh(false)?;
  let fine=d.mesh(true)?;
  Ok((d,coarse,fine))
 });
 LOADS.iter().enumerate().map(|(i,(id,_,_))|{
  let result=match &mesh_pair{
   Ok((deck,coarse,fine))=>solve(deck,coarse,i).and_then(|(a,n0)|{
    match solve(deck,fine,i){
     Ok((b,n1))=>Ok((b,change(a,b),format!(
      "Source equivalent triangulations (not CAD); coarse {:.8e} µm ({n0}); fine {:.8e} µm ({n1}); two levels, not 3-level convergence. Source includes shell-thickened pad and ideal rigid base; no contact/weld stress qualification.",a,b))),
     Err(e)=>Ok((a,None,format!("Only coarse source-equivalent solve available ({n0}); fine solve failed: {e}; no mesh convergence or CAD/contact authority.")))
    }
   }),
   Err(e)=>Err(e.clone())
  };
  row("shoe",id,"µm",METHOD,result)
 }).collect()
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn shoe_reference_kinematics_keeps_signed_off_plane_force_motion(){
  // A translated rigid base with two nonzero rotations and a separate
  // reference point; rotational shift must use the reference coordinate.
  let p=reference_motion([1.,2.,3.],[2.,-3.,4.],[0.1,0.2,0.3],[0.1,0.2,0.4]);
  assert!((p[0]-0.7).abs()<1e-13);
  assert!((p[1]-1.8).abs()<1e-13);
  assert!((p[2]-3.).abs()<1e-13);
  let p=reference_motion([1.,2.,3.],[2.,-3.,4.],[0.1,0.2,0.3],[0.1,0.2,0.3]);
  assert_eq!(p,[1.,2.,3.]);
 }
}
