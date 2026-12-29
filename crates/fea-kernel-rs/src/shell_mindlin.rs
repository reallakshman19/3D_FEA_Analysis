//! First-order Reissner-Mindlin plate triangle with edge-projected shear.
//! The signed rotation convention matches GeneralShell's local DKT basis.
//! No numerical fit, artificial thickness-dependent stiffness, or implicit switch.
pub(crate) const IPS:[[f64;3];3]=[
    [2./3.,1./6.,1./6.],[1./6.,2./3.,1./6.],[1./6.,1./6.,2./3.],
];
pub(crate) type BendB=[[f64;9];3];
pub(crate) type ShearB=[[f64;9];2];

/// Local bending unknowns per vertex: w, theta_x, theta_y.
pub(crate) fn bending_b(grad:[[f64;2];3])->BendB{
    let mut b=[[0.;9];3];
    for i in 0..3{
        b[0][3*i+2]=grad[i][0];
        b[1][3*i+1]=-grad[i][1];
        b[2][3*i+2]=grad[i][1];
        b[2][3*i+1]=-grad[i][0];
    }
    b
}
/// Edge-integrated transverse engineering shear, projected onto the lowest
/// Nedelec (Whitney 1-form) space with exact directed-edge tangential moments.
/// For a quadratic Kirchhoff w and its linear rotations the gaps vanish;
/// a constant physical transverse shear is represented exactly.
pub(crate) fn shear_b(x:[[f64;2];3],grad:[[f64;2];3],l:[f64;3])->ShearB{
    let mut b=[[0.;9];2];
    for (i,j) in [(0,1),(1,2),(2,0)]{
        let(dx,dy)=(x[j][0]-x[i][0],x[j][1]-x[i][1]);
        for k in 0..2{
            let n=l[i]*grad[j][k]-l[j]*grad[i][k];
            b[k][3*i]-=n;b[k][3*j]+=n;
            b[k][3*i+1]-=0.5*dy*n;b[k][3*j+1]-=0.5*dy*n;
            b[k][3*i+2]+=0.5*dx*n;b[k][3*j+2]+=0.5*dx*n;
        }
    }
    b
}
pub(crate) fn apply<const N:usize>(b:&[[f64;9];N],u:[f64;9])->[f64;N]{
    std::array::from_fn(|k|(0..9).map(|i|b[k][i]*u[i]).sum())
}
/// 3-point exact integration for the affine Whitney shear field.
pub(crate) fn shear_stiffness(x:[[f64;2];3],grad:[[f64;2];3],scale:f64)->([[f64;9];9],[[[f64;9];2];3]){
    let bs=IPS.map(|l|shear_b(x,grad,l));
    let mut k=[[0.;9];9];
    for b in &bs{for i in 0..9{for j in 0..9{
        k[i][j]+=scale/3.*(b[0][i]*b[0][j]+b[1][i]*b[1][j]);
    }}}
    (k,bs)
}
/// Mean resultant Q = kappa*G*t*mean(gamma) in N/m. For an isotropic
/// homogeneous rectangular section, through-wall parabolic recovery is
/// tau(z)=3Q/(2t)*(1−4z²/t²), zero on both physical faces.
pub(crate) fn mean_resultants(b:&[[[f64;9];2];3],u:[f64;9],scale:f64)->[f64;2]{
    let mut q=[0.;2];
    for ip in b{let g=apply(ip,u);for k in 0..2{q[k]+=scale*g[k]/3.;}}
    q
}
pub(crate) fn shear_mid_tensor(q:[f64;2],t:f64,ex:[f64;3],ey:[f64;3],ez:[f64;3])->[f64;6]{
    let a:[f64;3]=std::array::from_fn(|i|1.5*(q[0]*ex[i]+q[1]*ey[i])/t);
    [2.*a[0]*ez[0],2.*a[1]*ez[1],2.*a[2]*ez[2],
     a[0]*ez[1]+a[1]*ez[0],a[1]*ez[2]+a[2]*ez[1],a[2]*ez[0]+a[0]*ez[2]]
}

#[cfg(test)]
mod tests{
    use super::*;
    const X:[[f64;2];3]=[[0.2,-0.1],[2.1,0.3],[0.5,1.6]];
    fn gradient(x:[[f64;2];3])->[[f64;2];3]{
        let det=(x[1][0]-x[0][0])*(x[2][1]-x[0][1])-(x[1][1]-x[0][1])*(x[2][0]-x[0][0]);
        std::array::from_fn(|i|[(x[(i+1)%3][1]-x[(i+2)%3][1])/det,(x[(i+2)%3][0]-x[(i+1)%3][0])/det])
    }
    fn nodal(x:[[f64;2];3],field:impl Fn(f64,f64)->[f64;3])->[f64;9]{
        std::array::from_fn(|i|field(x[i/3][0],x[i/3][1])[i%3])
    }
    fn near<const N:usize>(a:[f64;N],b:[f64;N]){
        for i in 0..N{assert!((a[i]-b[i]).abs()<2e-12,"{a:?} != {b:?}")}
    }
    // Critical 1: all three out-of-plane rigid modes exactly zero strain.
    #[test]fn rigid_patch(){
        let g=gradient(X);
        let u=nodal(X,|x,y|[0.4+0.2*x-0.7*y,-0.7,-0.2]);
        near(apply(&bending_b(g),u),[0.;3]);
        for l in IPS{near(apply(&shear_b(X,g,l),u),[0.;2]);}
    }
    // Critical 2: quadratic Kirchhoff bending has exact constant curvature,
    // with no locking shear term.
    #[test]fn constant_bending_no_shear_locking(){
        let g=gradient(X);
        let u=nodal(X,|x,y|[0.7*x*x+0.3*x*y-0.4*y*y,0.3*x-0.8*y,-1.4*x-0.3*y]);
        near(apply(&bending_b(g),u),[-1.4,0.8,-0.6]);
        for l in IPS{near(apply(&shear_b(X,g,l),u),[0.;2]);}
    }
    // Critical 3: constant shear and constitutive resultant, exact magnitude
    // and signed normal-tangent tensor.
    #[test]fn constant_shear_patch_and_recovery(){
        let g=gradient(X);
        let u=nodal(X,|x,y|[0.4*x-0.6*y,0.,0.]);
        let(_,b)=shear_stiffness(X,g,3.);
        for a in &b{near(apply(a,u),[0.4,-0.6]);}
        let q=mean_resultants(&b,u,12.);
        near(q,[4.8,-7.2]);near(shear_mid_tensor(q,0.3,[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]),[0.,0.,0.,0.,-36.,24.]);
    }
    // Critical 4: edge field covariance under vertex permutation.
    #[test]fn permutation_invariance(){
        let x=[X[1],X[0],X[2]];
        let a=nodal(X,|x,y|[0.6*x*y,0.1*x+0.4*y,0.5*x-0.2*y]);
        let b=nodal(x,|x,y|[0.6*x*y,0.1*x+0.4*y,0.5*x-0.2*y]);
        near(apply(&bending_b(gradient(X)),a),apply(&bending_b(gradient(x)),b));
        near(apply(&shear_b(X,gradient(X),[0.2,0.3,0.5]),a),apply(&shear_b(x,gradient(x),[0.3,0.2,0.5]),b));
    }
    // Critical 5: positive energy for transverse shear; exact symmetry.
    #[test]fn stiffness_symmetric_positive_for_shear(){
        let(k,_)=shear_stiffness(X,gradient(X),7.);
        for i in 0..9{for j in 0..9{assert!((k[i][j]-k[j][i]).abs()<1e-12)}}
        let u=nodal(X,|x,y|[0.9*x+0.6*y,0.,0.]);
        let energy:f64=(0..9).map(|i|(0..9).map(|j|u[i]*k[i][j]*u[j]).sum::<f64>()).sum();
        assert!((energy-7.*(0.9*0.9+0.6*0.6)).abs()<1e-12);
    }
    // System-level check: rectangular homogeneous cantilever, Poisson zero
    // makes cylindrical bending across width the analytical strip solution.
    fn cantilever(t:f64,nx:usize)->(f64,f64,f64){
        use super::super::{GeneralShellConfig,GeneralShellLoad,ShellFormulation,solve_general_shell_with_formulation};
        use crate::types::{BoundaryConstraint,MaterialProps};
        let(l,b,e,f,ny)=(0.6,0.18,200e9,1000.,4usize);
        let mut coords=Vec::new();let mut tris=Vec::new();
        let id=|i,j|(i*(ny+1)+j) as u32;
        for i in 0..=nx{for j in 0..=ny{
            coords.extend([l*i as f64/nx as f64,b*j as f64/ny as f64,0.]);
        }}
        for i in 0..nx{for j in 0..ny{
            let(a,b,c,d)=(id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1));
            if(i+j)%2==0{tris.extend([a,b,c,a,c,d]);}else{tris.extend([a,b,d,b,c,d]);}
        }}
        let fixed=(0..=ny).map(|j|id(0,j)).collect();
        let edges=(0..ny).flat_map(|j|[id(nx,j),id(nx,j+1)]).collect();
        let cfg=GeneralShellConfig{default_thickness_m:t,element_thicknesses_m:None,
            material:MaterialProps{youngs_modulus_pa:e,poissons_ratio:0.,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},
            constraints:vec![BoundaryConstraint::Fixed{node_indices:fixed}],
            loads:vec![GeneralShellLoad::TotalFaceForce{surface_tris:vec![],edge_segments:edges,force_n:[0.,0.,f]}]};
        let out=solve_general_shell_with_formulation(&coords,&tris,&cfg,ShellFormulation::MindlinEdge{shear_correction:5./6.}).unwrap();
        let movement=(0..=ny).map(|j|out.nodal_disp_f32[3*id(nx,j)as usize+2] as f64).sum::<f64>()/(ny+1)as f64;
        let k=5./6.;let i=b*t.powi(3)/12.;let g=e/2.;
        let expected=f*l.powi(3)/(3.*e*i)+f*l/(k*g*b*t);
        let q_expected=f/b;
        let res=out.element_shear_resultant_vectors_f32.unwrap();
        assert_eq!(res.len(),tris.len());
        // Integrated equilibrium; uniform beam shear away from clamp/end.
        let qmid: f64=(0..2*ny).map(|j|res[3*(nx/2*2*ny+j)] as f64).sum::<f64>()/(2*ny)as f64;
        assert!(out.audit.force_balance_rel_error<1e-6&&out.audit.moment_balance_rel_error<1e-6);
        (movement,expected,qmid/q_expected)
    }
    #[test]fn thick_cantilever_shear_compliance(){
        let(a,b,q)=cantilever(0.18,32);
        assert!((a/b-1.).abs()<0.08,"thick tip {a:e}, analytic {b:e}");
        assert!((q.abs()-1.).abs()<0.15,"signed shear equilibrium ratio {q}");
    }
    #[test]fn thin_cantilever_no_gross_locking(){
        let(a,b,q)=cantilever(0.018,40);
        assert!((a/b-1.).abs()<0.12,"thin tip {a:e}, analytic {b:e}");
        assert!((q.abs()-1.).abs()<0.15,"signed shear equilibrium ratio {q}");
    }
    // General 1: physical shear stiffness scales linearly with G*t*kappa.
    #[test]fn shear_scale_linear(){
        let(k,_)=shear_stiffness(X,gradient(X),4.);
        let(j,_)=shear_stiffness(X,gradient(X),12.);
        for (a,b) in k.iter().flatten().zip(j.iter().flatten()){assert!((3.*a-b).abs()<1e-11)}
    }
    // General 2: global recovered tangent-normal tensor reverses with normal.
    #[test]fn signed_shear_tensor_normal(){
        let a=shear_mid_tensor([2.,3.],0.2,[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]);
        let b=shear_mid_tensor([2.,3.],0.2,[1.,0.,0.],[0.,1.,0.],[0.,0.,-1.]);
        near(a,b.map(|v|-v));
    }
}
