// Consistent pressure over the actual retained wetted triangle. Transfer each
// equivalent nodal resultant to the shell midsurface, including r x F.
pub(crate) fn integrate_shell_pressure(
    midsurface: &[f64], reference: Option<&[f64]>, surface_tris: &[u32],
    pressure_pa: f64, along_normal: bool, rhs: &mut [f64],
) -> Result<(), String> {
    use crate::frames::cross3;
    use crate::shell::sub3;
    let wetted = reference.unwrap_or(midsurface);
    if wetted.len()!=midsurface.len() || midsurface.len()%3!=0 || rhs.len()!=2*midsurface.len() ||
        surface_tris.len()%3!=0 || !pressure_pa.is_finite() {
        return Err("Invalid shell pressure reference geometry.".into());
    }
    let point=|p:&[f64],n:usize| [p[n*3],p[n*3+1],p[n*3+2]];
    let sign=if along_normal {1.0}else{-1.0};
    for tri in surface_tris.chunks_exact(3){
        let ids=[tri[0] as usize,tri[1] as usize,tri[2] as usize];
        if ids.iter().any(|n|*n>=midsurface.len()/3){return Err("Invalid shell pressure triangle index.".into());}
        let [a,b,c]=ids.map(|n|point(wetted,n));
        let av=cross3(sub3(b,a),sub3(c,a));
        let f=av.map(|x|x*sign*pressure_pa/6.0);
        for n in ids{
            let offset=sub3(point(wetted,n),point(midsurface,n));
            let moment=cross3(offset,f);
            for k in 0..3{rhs[n*6+k]+=f[k];rhs[n*6+3+k]+=moment[k];}
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wetted_pressure_reference_preserves_force_and_moment(){
        // Source triangle area 0.5 in z=0, translated one metre in +x
        // relative to the analysis shell. P=12 Pa => +6 N, M_y=-6 N.m
        // about the shell node set, plus its own centroid lever.
        let mid=[0.,0.,0.,1.,0.,0.,0.,1.,0.];
        let src=[1.,0.,0.,2.,0.,0.,1.,1.,0.];
        let mut rhs=[0.;18];
        integrate_shell_pressure(&mid,Some(&src),&[0,1,2],12.,true,&mut rhs).unwrap();
        assert_eq!(rhs[2]+rhs[8]+rhs[14],6.);
        assert_eq!(rhs[4]+rhs[10]+rhs[16],-6.);
        assert!(integrate_shell_pressure(&mid,Some(&src[..6]),&[0,1,2],12.,true,&mut rhs).is_err());
    }
}
