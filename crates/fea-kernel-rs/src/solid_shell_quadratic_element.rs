//! Standard isoparametric C3D20R and C3D15 volume-element interpolation.
//! Initial coordinates only. No shell stress calibration or reference values.
use std::ops::{Add,Sub,Mul};

#[derive(Clone,Copy,Debug,PartialEq)]
pub enum QuadraticSolidElement {
    /// C3D20R: standard corner, lower/upper edge, vertical edge order.
    Hex20Reduced([usize;20]),
    /// C3D15: bottom/top triangle corners, bottom/top edges, vertical edges.
    Wedge15([usize;15]),
}
impl QuadraticSolidElement {
    pub fn nodes(&self)->&[usize]{
        match self{Self::Hex20Reduced(n)=>n,Self::Wedge15(n)=>n}
    }
    pub fn quadrature(&self)->Vec<([f64;3],f64)>{
        let g=1./3_f64.sqrt();
        match self{
            Self::Hex20Reduced(_)=>{
                // Thickness first; then (r,s) pairs in positive orientation.
                let mut q=Vec::new();
                for z in [-g,g]{
                    for (r,s) in [(-g,-g),(g,-g),(g,g),(-g,g)]{q.push(([r,s,z],1.));}
                }
                q
            },
            Self::Wedge15(_)=>{
                // Three in-plane triangular points x three through thickness.
                let h=(3_f64/5.).sqrt();
                let mut q=Vec::new();
                for(z,w)in[(-h,5./9.),(0.,8./9.),(h,5./9.)]{
                    for(r,s)in[(1./6.,1./6.),(2./3.,1./6.),(1./6.,2./3.)]{
                        q.push(([r,s,z],w/6.));
                    }
                }
                q
            },
        }
    }
}
// Forward first-derivative arithmetic avoids duplicated hand derivative tables.
#[derive(Clone,Copy)]
struct Jet{v:f64,d:[f64;3]}
impl Jet{
    fn k(v:f64)->Self{Self{v,d:[0.;3]}}
    fn var(v:f64,i:usize)->Self{Self{v,d:std::array::from_fn(|j|if i==j{1.}else{0.})}}
}
impl Add for Jet{type Output=Self;fn add(self,b:Self)->Self{Self{v:self.v+b.v,d:std::array::from_fn(|i|self.d[i]+b.d[i])}}}
impl Sub for Jet{type Output=Self;fn sub(self,b:Self)->Self{Self{v:self.v-b.v,d:std::array::from_fn(|i|self.d[i]-b.d[i])}}}
impl Mul for Jet{type Output=Self;fn mul(self,b:Self)->Self{Self{v:self.v*b.v,d:std::array::from_fn(|i|self.d[i]*b.v+b.d[i]*self.v)}}}
impl Mul<f64> for Jet{type Output=Self;fn mul(self,b:f64)->Self{Self{v:self.v*b,d:self.d.map(|x|x*b)}}}
fn shapes(element:&QuadraticSolidElement,p:[f64;3])->Vec<Jet>{
    let[r,s,t]=std::array::from_fn(|i|Jet::var(p[i],i));
    let one=Jet::k(1.);let two=Jet::k(2.);
    match element{
        QuadraticSolidElement::Hex20Reduced(_)=>{
            let corners=[[-1.,-1.,-1.],[1.,-1.,-1.],[1.,1.,-1.],[-1.,1.,-1.],
                         [-1.,-1.,1.],[1.,-1.,1.],[1.,1.,1.],[-1.,1.,1.]];
            let mut n=Vec::with_capacity(20);
            for [a,b,c] in corners{
                n.push((one+r*a)*(one+s*b)*(one+t*c)*(r*a+s*b+t*c-two)*0.125);
            }
            for z in [-1.,1.]{
                n.extend([
                    (one-r*r)*(one-s)*(one+t*z)*0.25,
                    (one+r)*(one-s*s)*(one+t*z)*0.25,
                    (one-r*r)*(one+s)*(one+t*z)*0.25,
                    (one-r)*(one-s*s)*(one+t*z)*0.25,
                ]);
            }
            for [a,b,_] in corners[..4].iter().copied(){
                n.push((one+r*a)*(one+s*b)*(one-t*t)*0.25);
            }
            n
        },
        QuadraticSolidElement::Wedge15(_)=>{
            let l=[one-r-s,r,s];
            let mut n=Vec::with_capacity(15);
            for z in [-1.,1.]{for a in l{
                n.push(a*(one+t*z)*(a*2.-two+t*z)*0.5);
            }}
            for z in [-1.,1.]{for(i,j)in[(0,1),(1,2),(2,0)]{
                n.push(l[i]*l[j]*(one+t*z)*2.);
            }}
            for a in l{n.push(a*(one-t*t));}
            n
        },
    }
}

pub(super) struct Sample {
    pub position:[f64;3],
    pub det:f64,
    /// Global strain-displacement, column-major: one six-component column
    /// per physical displacement DOF. Engineering shear xy,yz,zx.
    pub b:Vec<[f64;6]>,
}
fn inverse(j:[[f64;3];3])->Result<([[f64;3];3],f64),String>{
    let c=[
        [j[1][1]*j[2][2]-j[1][2]*j[2][1],j[0][2]*j[2][1]-j[0][1]*j[2][2],j[0][1]*j[1][2]-j[0][2]*j[1][1]],
        [j[1][2]*j[2][0]-j[1][0]*j[2][2],j[0][0]*j[2][2]-j[0][2]*j[2][0],j[0][2]*j[1][0]-j[0][0]*j[1][2]],
        [j[1][0]*j[2][1]-j[1][1]*j[2][0],j[0][1]*j[2][0]-j[0][0]*j[2][1],j[0][0]*j[1][1]-j[0][1]*j[1][0]],
    ];
    let det=(0..3).map(|k|j[0][k]*c[k][0]).sum::<f64>();
    if !det.is_finite()||det<=0.{return Err(format!("Nonpositive quadratic solid Jacobian {det:e}"))}
    Ok((c.map(|a|a.map(|v|v/det)),det))
}
pub(super) fn evaluate(element:&QuadraticSolidElement,coords:&[[f64;3]],natural:[f64;3])->Result<Sample,String>{
    let n=shapes(element,natural);
    let mut x=[0.;3];let mut j=[[0.;3];3];
    for(&id,a)in element.nodes().iter().zip(&n){
        let p=coords.get(id).ok_or("Quadratic solid node out of bounds")?;
        for k in 0..3{x[k]+=p[k]*a.v;for m in 0..3{j[k][m]+=p[k]*a.d[m];}}
    }
    let(inv,det)=inverse(j)?;
    let mut b=Vec::with_capacity(3*n.len());
    for a in n{
        let[x,y,z]:[f64;3]=std::array::from_fn(|i|(0..3).map(|k|a.d[k]*inv[k][i]).sum());
        b.extend([[x,0.,0.,y,0.,z],[0.,y,0.,x,z,0.],[0.,0.,z,0.,y,x]]);
    }
    if b.iter().flatten().any(|x|!x.is_finite())||x.iter().any(|x|!x.is_finite()){return Err("Nonfinite quadratic solid interpolation".into())}
    Ok(Sample{position:x,det,b})
}

#[cfg(test)]
pub(super) fn reference_nodes(e:&QuadraticSolidElement)->Vec<[f64;3]>{
    match e{
        QuadraticSolidElement::Hex20Reduced(_)=>vec![
            [-1.,-1.,-1.],[1.,-1.,-1.],[1.,1.,-1.],[-1.,1.,-1.],
            [-1.,-1.,1.],[1.,-1.,1.],[1.,1.,1.],[-1.,1.,1.],
            [0.,-1.,-1.],[1.,0.,-1.],[0.,1.,-1.],[-1.,0.,-1.],
            [0.,-1.,1.],[1.,0.,1.],[0.,1.,1.],[-1.,0.,1.],
            [-1.,-1.,0.],[1.,-1.,0.],[1.,1.,0.],[-1.,1.,0.],
        ],
        QuadraticSolidElement::Wedge15(_)=>vec![
            [0.,0.,-1.],[1.,0.,-1.],[0.,1.,-1.],[0.,0.,1.],[1.,0.,1.],[0.,1.,1.],
            [0.5,0.,-1.],[0.5,0.5,-1.],[0.,0.5,-1.],
            [0.5,0.,1.],[0.5,0.5,1.],[0.,0.5,1.],
            [0.,0.,0.],[1.,0.,0.],[0.,1.,0.],
        ],
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn types()->[QuadraticSolidElement;2]{
        [QuadraticSolidElement::Hex20Reduced(std::array::from_fn(|i|i)),
         QuadraticSolidElement::Wedge15(std::array::from_fn(|i|i))]
    }
    #[test]fn exact_nodal_kronecker_and_partition(){
        for e in types(){for(i,p)in reference_nodes(&e).into_iter().enumerate(){
            for(j,a)in shapes(&e,p).iter().enumerate(){assert!((a.v-if i==j{1.}else{0.}).abs()<1e-12);}
        }
        for(p,_)in e.quadrature(){
            let n=shapes(&e,p);
            assert!((n.iter().map(|x|x.v).sum::<f64>()-1.).abs()<1e-12);
            for k in 0..3{assert!(n.iter().map(|x|x.d[k]).sum::<f64>().abs()<1e-12);}
        }}
    }
    #[test]fn affine_gradients_and_volume(){
        for e in types(){
            let coords:Vec<_>=reference_nodes(&e).into_iter().map(|p|[3.+2.*p[0]+0.2*p[1],-2.+1.1*p[1],0.3+0.5*p[2]]).collect();
            let mut volume=0.;
            for(p,w)in e.quadrature(){
                let s=evaluate(&e,&coords,p).unwrap();
                assert!((s.det-1.1).abs()<1e-12);
                volume+=s.det*w;
                let u:Vec<_>=coords.iter().flat_map(|p|[0.1*p[0]+0.2*p[1],0.3*p[1]-0.4*p[2],0.5*p[2]+0.6*p[0]]).collect();
                let eps:[f64;6]=std::array::from_fn(|k|s.b.iter().zip(&u).map(|(a,b)|a[k]*b).sum());
                for(a,b)in eps.iter().zip([0.1,0.3,0.5,0.2,-0.4,0.6]){assert!((a-b).abs()<1e-12)}
            }
            let refvol=if e.nodes().len()==20{8.}else{1.};
            assert!((volume-1.1*refvol).abs()<1e-12);
        }
    }
    // Non-affine quadratic geometry: position and physical affine field
    // remain exact under its varying Jacobian (not a straight-edge proxy).
    #[test]fn curved_geometry_and_physical_affine_field(){
        let map=|p:[f64;3]|[p[0]+0.1*p[0]*p[1],p[1]+0.07*p[1]*p[2],p[2]+0.05*p[2]*p[0]];
        for e in types(){
            let coords:Vec<_>=reference_nodes(&e).into_iter().map(map).collect();
            let u:Vec<_>=coords.iter().flat_map(|p|[0.2*p[0]-0.1*p[2],-0.3*p[1],0.4*p[2]+0.5*p[0]]).collect();
            for(q,_)in e.quadrature(){
                let s=evaluate(&e,&coords,q).unwrap();
                for(a,b)in s.position.iter().zip(map(q)){assert!((a-b).abs()<1e-12)}
                let eps:[f64;6]=std::array::from_fn(|i|s.b.iter().zip(&u).map(|(a,b)|a[i]*b).sum());
                for(a,b)in eps.iter().zip([0.2,-0.3,0.4,0.,0.,0.4]){assert!((a-b).abs()<1e-12)}
            }
        }
    }
    #[test]fn rigid_rotation_zero_strain_and_inverted_refused(){
        for e in types(){
            let p=reference_nodes(&e);
            let u:Vec<_>=p.iter().flat_map(|p|[0.8*p[2]-0.7*p[1],0.7*p[0]-0.3*p[2],0.3*p[1]-0.8*p[0]]).collect();
            for(q,_)in e.quadrature(){
                let s=evaluate(&e,&p,q).unwrap();
                for k in 0..6{assert!(s.b.iter().zip(&u).map(|(a,b)|a[k]*b).sum::<f64>().abs()<1e-12);}
            }
            let bad:Vec<_>=p.into_iter().map(|p|[-p[0],p[1],p[2]]).collect();
            assert!(evaluate(&e,&bad,e.quadrature()[0].0).is_err());
        }
    }
}
