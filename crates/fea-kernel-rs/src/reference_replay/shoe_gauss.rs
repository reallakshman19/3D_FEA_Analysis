// Reevaluate signed native DKT stresses at the source S8R in-plane Gauss
// locations using the existing coarse-corner and fine eight-triangle meshes.
// Native face tensors only: source input geometry, never source stresses.
use super::{At,Cell,chart,component,outer_index};
use super::super::super::{source_deck::{Deck,SourceElement,SourceMesh},source_refinement::evaluate};
use crate::shell_general::GeneralShellOutput;

const CORNERS:[[f64;2];4]=[[0.,0.],[1.,0.],[1.,1.],[0.,1.]];
const RING:[[f64;2];8]=[[0.,0.],[0.5,0.],[1.,0.],[1.,0.5],[1.,1.],[0.5,1.],[0.,1.],[0.,0.5]];

fn param_triangle(count:usize,i:usize)->Result<[[f64;2];3],String>{
    match (count,i){
        (2,0)=>Ok([CORNERS[0],CORNERS[1],CORNERS[2]]),
        (2,1)=>Ok([CORNERS[0],CORNERS[2],CORNERS[3]]),
        (8,k) if k<8=>Ok([RING[k],RING[(k+1)%8],[0.5,0.5]]),
        _=>Err("Shoe source Gauss recovery requires original corner/fan triangulation.".into()),
    }
}
fn barycentric([a,b,c]:[[f64;2];3],p:[f64;2])->Option<[f64;3]>{
    let (e,f,q)=([b[0]-a[0],b[1]-a[1]],[c[0]-a[0],c[1]-a[1]],[p[0]-a[0],p[1]-a[1]]);
    let det=e[0]*f[1]-e[1]*f[0];
    if det==0.{return None}
    let u=(q[0]*f[1]-q[1]*f[0])/det;
    let v=(e[0]*q[1]-e[1]*q[0])/det;
    let w=[1.-u-v,u,v];
    // Include both sides when the source Gauss point falls on a shared
    // center/corner diagonal. Which side is selected must not depend on
    // connectivity order or roundoff.
    w.iter().all(|x|*x>=-1e-12&&*x<=1.+1e-12).then_some(w)
}
// The DKT integration coordinates are permutations of (2/3, 1/6, 1/6).
// Bending stress varies affinely in barycentric coordinates, membrane
// stress is constant. This inverse interpolation exactly recovers both.
fn affine_stress(values:&[f32],bary:[f64;3])->[f32;6]{
    std::array::from_fn(|c|(0..3).map(|i|(2.*bary[i]-1./3.)*values[6*i+c] as f64).sum::<f64>() as f32)
}
struct NativeCell<'a> {
    deck:&'a Deck,
    elem:&'a SourceElement,
    mesh:&'a SourceMesh,
    result:&'a GeneralShellOutput,
    range:std::ops::Range<usize>,
}
impl<'a> NativeCell<'a>{
    fn new(deck:&'a Deck,mesh:&'a SourceMesh,result:&'a GeneralShellOutput,id:u32)->Result<Self,String>{
        let elem=deck.elements.iter().find(|e|e.id==id).ok_or("Source shoe Gauss element absent.")?;
        if elem.nodes.len()!=8{return Err("Source shoe Gauss element is not S8R.".into())}
        let range=mesh.source_tri_ranges.get(&id).ok_or("Source shoe Gauss triangle map absent.")?.clone();
        if range.end>mesh.tris.len()/3{return Err("Source shoe Gauss triangle map exceeds native mesh.".into())}
        // Both allowed meshes have explicit, verified node-order mappings;
        // an unrelated 8-triangle checkerboard is not interchangeable.
        for (k,i) in range.clone().enumerate(){
            let param=param_triangle(range.len(),k)?;
            for (j,uv) in param.iter().enumerate(){
                let source=evaluate(deck,elem,uv[0],uv[1])?;
                let native=mesh.point(mesh.tris[3*i+j]);
                if (0..3).any(|d|(source[d]-native[d]).abs()>1e-10){
                    return Err("Native source shoe triangle coordinates/order differ from declared parameter map.".into())
                }
            }
        }
        Ok(Self{deck,elem,mesh,result,range})
    }
    fn stress_at(&self,u:f64,v:f64,face:usize,axis:usize)->Result<([f64;3],f64),String>{
        let p=evaluate(self.deck,self.elem,u,v)?;
        let theta=p[1].atan2(p[2]);
        let values=&self.result.element_dkt_surface_tensors_f32;
        if values.iter().any(|a|a.len()!=self.mesh.tris.len()*6){return Err("Native DKT shoe quadrature size mismatch.".into())}
        let mut sum=0.;
        let mut n=0;
        for (k,i) in self.range.clone().enumerate(){
            let Some(bary)=barycentric(param_triangle(self.range.len(),k)?,[u,v]) else{continue};
            let [a,b,c]=std::array::from_fn(|j|self.mesh.point(self.mesh.tris[3*i+j]));
            let out=outer_index(a,b,c,p)?;
            let skin=if face==0{out}else{1-out};
            let tensor=affine_stress(&values[skin][18*i..18*i+18],bary);
            let sig=component(&tensor,theta,axis);
            if !sig.is_finite(){return Err("Nonfinite native signed shoe Gauss stress.".into())}
            sum+=sig;n+=1;
        }
        if n==0{return Err("Source shoe Gauss point has no native parametric triangle.".into())}
        Ok((p,sum/n as f64))
    }
}
// Exactly the source cases/shoe.mjs bilinear rule in the source cylindrical
// coordinate chart: four signs of Gauss coordinates, each ±1/sqrt(3).
fn param(cell:Cell,p:[f64;2])->[f64;2]{
    std::array::from_fn(|k|(2.*p[k]-cell.lo[k]-cell.hi[k])/(cell.hi[k]-cell.lo[k]))
}
pub(super) fn value_at(deck:&Deck,mesh:&SourceMesh,result:&GeneralShellOutput,at:&At,radius:f64,face:usize,axis:usize)->Result<f64,String>{
    let g1=0.5*(1.-1./3_f64.sqrt());
    let g2=1.-g1;
    let mut sum=0.;
    for &cell in &at.cells {
        let native=NativeCell::new(deck,mesh,result,cell.id)?;
        let target=param(cell,at.p);
        let mut quadrants=[false;4];
        for u in [g1,g2]{for v in [g1,g2]{
            let (p,stress)=native.stress_at(u,v,face,axis)?;
            let q=param(cell,chart(p,radius));
            if q.iter().any(|x|(!x.is_finite())||x.abs()<0.1){return Err("Ambiguous source shoe Gauss quadrant.".into())}
            let i=2*((q[0]>0.) as usize)+(q[1]>0.) as usize;
            if quadrants[i]{return Err("Duplicate source shoe Gauss quadrant.".into())}
            quadrants[i]=true;
            let w=(1.+q[0].signum()*target[0]*3_f64.sqrt())*(1.+q[1].signum()*target[1]*3_f64.sqrt())/4.;
            sum+=w*stress/at.cells.len() as f64;
        }}
    }
    if sum.is_finite(){Ok(sum)}else{Err("Nonfinite source shoe Gauss interpolation.".into())}
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn shoe_gauss_param_triangles_cover_exact_source_quadratures(){
        let g=0.5*(1.-1./3_f64.sqrt());
        for n in [2,8]{for u in [g,1.-g]{for v in [g,1.-g]{
            let hits:Vec<_>=(0..n).filter_map(|k|barycentric(param_triangle(n,k).unwrap(),[u,v]).map(|b|(k,b))).collect();
            assert_eq!(hits.len(),if n==8||(u-v).abs()<1e-12{2}else{1});
            for (k,b) in hits{
                let tri=param_triangle(n,k).unwrap();
                assert!((b.iter().sum::<f64>()-1.).abs()<1e-12);
                for (d,q) in [u,v].into_iter().enumerate(){
                    assert!((q-(0..3).map(|e|b[e]*tri[e][d]).sum::<f64>()).abs()<1e-12);
                }
            }
        }}}
    }
    #[test]
    fn shoe_gauss_native_affine_signed_tensor_recovery(){
        let f=|b:[f64;3],c:usize|-4.+2.*b[0]-3.*b[1]+7.*b[2]+c as f64;
        let mut values=[0.;18];
        for i in 0..3 {
            let b=std::array::from_fn(|j|if i==j{2./3.}else{1./6.});
            for c in 0..6{values[6*i+c]=f(b,c) as f32;}
        }
        for b in [[1.,0.,0.],[0.3,0.2,0.5],[0.,0.8,0.2]] {
            for (c,z) in affine_stress(&values,b).iter().enumerate(){assert!((*z as f64-f(b,c)).abs()<1e-6)}
        }
    }
}
