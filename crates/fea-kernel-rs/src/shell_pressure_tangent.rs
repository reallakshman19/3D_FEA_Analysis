use crate::frames::{cross3,rotate_block_3x3,NodeFrame};
use crate::shell_general::GeneralShellLoad;
use faer::sparse::Triplet;

// G adds the symmetric derivative of the external force. With outward oriented
// triangle, f_i=-p/6 [(x1-x0) cross (x2-x0)] is the consistent inward force.
// The conservative symmetric linearization is used in K v = lambda G v.
fn triangle_tangent(x:[[f64;3];3], signed_pressure:f64)->[[f64;9];9]{
    let b=std::array::from_fn(|k|x[1][k]-x[0][k]);
    let c=std::array::from_fn(|k|x[2][k]-x[0][k]);
    let mut raw=[[0.;9];9];
    for j in 0..3{for k in 0..3{
        let mut e=[0.;3];e[k]=1.;
        let ec=cross3(e,c);let be=cross3(b,e);
        let v=match j{0=>std::array::from_fn(|a|-ec[a]-be[a]),1=>ec,_=>be};
        for i in 0..3{for a in 0..3{raw[3*i+a][3*j+k]=signed_pressure*v[a]/6.;}}
    }}
    std::array::from_fn(|i|std::array::from_fn(|j|0.5*(raw[i][j]+raw[j][i])))
}
pub(super) fn add_follower_pressure(coords:&[f64],loads:&[GeneralShellLoad],frames:&[NodeFrame],fixed:&[bool],gt:&mut Vec<Triplet<usize,usize,f64>>)->Result<(),String>{
    let mut count=0;
    for load in loads{
        if let GeneralShellLoad::Pressure{surface_tris,pressure_pa,along_normal,reference_coords}=load{
            if reference_coords.is_some(){return Err("Follower tangent requires midsurface pressure, not offset wetted pressure.".into())}
            if !pressure_pa.is_finite()||*pressure_pa<=0.||surface_tris.is_empty()||surface_tris.len()%3!=0{return Err("Invalid follower pressure surface.".into())}
            let sign=if *along_normal{1.}else{-1.};
            for tri in surface_tris.chunks_exact(3){
                let ids=[tri[0]as usize,tri[1]as usize,tri[2]as usize];
                if ids.iter().any(|&i|i>=frames.len()){return Err("Follower pressure triangle node out of range.".into())}
                let x=ids.map(|i|std::array::from_fn(|k|coords[3*i+k]));
                let tangent=triangle_tangent(x,sign*pressure_pa);
                for a in 0..3{for b in 0..3{
                    let block=std::array::from_fn(|i|std::array::from_fn(|j|tangent[3*a+i][3*b+j]));
                    let g=rotate_block_3x3(&block,&frames[ids[a]],&frames[ids[b]]);
                    for i in 0..3{for j in 0..3{
                        let row=6*ids[a]+i;let col=6*ids[b]+j;
                        if !fixed[row]&&!fixed[col]&&g[i][j].abs()>1e-24{gt.push(Triplet::new(row,col,g[i][j]));}
                    }}
                }}
                count+=1;
            }
        }
    }
    if count==0{return Err("Follower buckling needs at least one explicit pressure surface.".into())}
    Ok(())
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn symmetric_consistent_tangent_is_actual_pressure_force_derivative(){
    let x=[[0.,0.,0.],[1.3,0.2,0.1],[0.2,0.8,0.4]];
    let p=-123456.;
    let force=|a:[[f64;3];3]|{
      let b=std::array::from_fn(|k|a[1][k]-a[0][k]);let c=std::array::from_fn(|k|a[2][k]-a[0][k]);
      let f=cross3(b,c);std::array::from_fn::<_,9,_>(|k|p*f[k%3]/6.)
    };
    let mut fd=[[0.;9];9];let h=1e-5;
    for k in 0..9{let mut a=x;let mut b=x;a[k/3][k%3]+=h;b[k/3][k%3]-=h;let f=force(a);let g=force(b);for i in 0..9{fd[i][k]=(f[i]-g[i])/(2.*h);}}
    let t=triangle_tangent(x,p);
    for i in 0..9{for j in 0..9{
      assert!((t[i][j]-(fd[i][j]+fd[j][i])/2.).abs()<1e-6);
      assert_eq!(t[i][j],t[j][i]);
    }}
    // Symmetry alone loses the rigid-translation nullity on one open face;
    // closed rings with held in-plane boundary motion restore conservative work.
    assert!(triangle_tangent(x,0.).iter().flatten().all(|&a|a==0.));
 }
}