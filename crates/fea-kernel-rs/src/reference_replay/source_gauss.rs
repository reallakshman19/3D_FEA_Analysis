//! Exact source S8R in-plane Gauss-coordinate sampling of native shell stresses.
//! The source .inp supplies coordinates only: no reference stress is read.
use super::{source_deck::{Deck,SourceMesh,sub,cross},source_refinement::evaluate};
use crate::shell_general::GeneralShellOutput;

pub(super) struct Sample {
    pub position:[f64;3], pub out:[f32;6], pub inner:[f32;6],
}
// Parametric cell / oriented Tri3 numbering of the source_refinement grid.
fn local_triangle(n:usize,u:f64,v:f64)->Result<(usize,[f64;3]),String>{
    if n<2||n%2!=0||!(0.0..1.0).contains(&u)||!(0.0..1.0).contains(&v){return Err("Out-of-domain source Gauss point".into())}
    let (x,y)=(u*n as f64,v*n as f64);
    let (i,j)=(x.floor() as usize,y.floor() as usize);
    let (s,t)=(x-i as f64,y-j as f64);
    let (k,bary)=if (i+j)%2==0 {
        if s>=t{(0,[1.-s,s-t,t])}else{(1,[1.-t,s,t-s])}
    }else if s+t<=1.{
        (0,[1.-s-t,s,t])
    }else{
        (1,[1.-t,s+t-1.,1.-s])
    };
    Ok((2*(j*n+i)+k,bary))
}
// The DKT curvature varies affinely in barycentric coordinates (MindlinEdge is constant). The 3 quadrature
// coordinates are permutations of (2/3,1/6,1/6); affine inverse weights
// recover the stress at any point on the triangle exactly, no smoothing.
fn interp(values:&[f32],bary:[f64;3])->[f32;6]{
    std::array::from_fn(|c|(0..3).map(|i|(2.*bary[i]-1./3.)*values[6*i+c] as f64).sum::<f64>() as f32)
}
pub(super) fn samples(deck:&Deck,mesh:&SourceMesh,result:&GeneralShellOutput,n:usize,thickness:f64)->Result<Vec<Sample>,String>{
    let ids=deck.el_sets.get("READ").ok_or("Source READ missing")?;
    let values=&result.element_dkt_surface_tensors_f32;
    if values.iter().any(|a|a.len()!=mesh.tris.len()*6){return Err("Native DKT quadrature tensor length mismatch".into())}
    let g1=0.5*(1.-1./3_f64.sqrt());let g2=1.-g1;
    let mut samples=Vec::new();
    for e in deck.elements.iter().filter(|e|ids.contains(&e.id)){
        let t=*deck.thicknesses.get(&e.group).ok_or("Missing source READ thickness")?;
        if (t-thickness).abs()>1e-9{continue}
        if e.nodes.len()!=8{return Err("EX READ expected quadratic quadrilaterals".into())}
        let range=mesh.source_tri_ranges.get(&e.id).ok_or("Missing source READ refinement map")?;
        if range.len()!=2*n*n{return Err("EX READ subdivision mismatch".into())}
        for u in [g1,g2]{for v in [g1,g2]{
            let position=evaluate(deck,e,u,v)?;
            let (local,bary)=local_triangle(n,u,v)?;
            let tri=range.start+local;
            let [a,b,c]=std::array::from_fn(|k|mesh.point(mesh.tris[3*tri+k]));
            let normal=cross(sub(b,a),sub(c,a));
            let sign=normal[1]*position[1]+normal[2]*position[2];
            if sign==0.{return Err("Ambiguous EX physical surface normal".into())}
            let outer=if sign<0.{1}else{0};
            let out=interp(&values[outer][18*tri..18*tri+18],bary);
            let inner=interp(&values[1-outer][18*tri..18*tri+18],bary);
            if out.iter().chain(&inner).any(|x|!x.is_finite()){return Err("Nonfinite native Gauss stress".into())}
            samples.push(Sample{position,out,inner});
        }}
    }
    if samples.is_empty(){return Err("Empty native source-coordinate Gauss recovery".into())}
    Ok(samples)
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn dkt_affine_stress_exact_for_both_diagonals(){
        let stress=|b:[f64;3],c:usize|2.3*b[0]+0.7*b[1]-1.8*b[2]+4.*c as f64;
        let mut values=[0.;18];
        for i in 0..3{
            let b=std::array::from_fn(|k|if i==k{2./3.}else{1./6.});
            for c in 0..6{values[6*i+c]=stress(b,c) as f32;}
        }
        for b in [[0.1,0.2,0.7],[0.4,0.3,0.3],[1.,0.,0.],[0.,0.,1.]]{
            for(c,x)in interp(&values,b).iter().enumerate(){assert!((*x as f64-stress(b,c)).abs()<3e-6)}
        }
        let g=0.5*(1.-1./3_f64.sqrt());
        for n in [2,4,6] {for u in [g,1.-g]{for v in [g,1.-g]{
            let (local,bary)=local_triangle(n,u,v).unwrap();
            assert!(local<2*n*n&&bary.iter().all(|w|*w>=0.));
            assert!((bary.iter().sum::<f64>()-1.).abs()<1e-12);
        }}}
    }
}
