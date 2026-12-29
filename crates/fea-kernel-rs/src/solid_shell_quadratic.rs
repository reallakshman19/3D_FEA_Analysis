//! Native sparse linear elastic solver for expanded quadratic solid shells.
//! Geometry, physical node constraint equations, and generalized actions are
//! explicit inputs. No archived displacement/stress participates in the solve.
#[path="solid_shell_quadratic_element.rs"]
mod element;
pub use element::QuadraticSolidElement;
use faer::{Col,Side};
use faer::linalg::solvers::Solve;
use faer::sparse::{SparseColMat,Triplet};
use std::collections::BTreeSet;

pub struct QuadraticSolidModel {
    pub coordinates:Vec<[f64;3]>,
    pub elements:Vec<QuadraticSolidElement>,
    /// u_phys=T q; one sparse row per X/Y/Z displacement. Empty row means
    /// zero prescribed displacement. Generalized translations/rotations/
    /// thickness stretch remain independently supplied by the caller.
    pub constraint_rows:Vec<Vec<(usize,f64)>>,
    pub reduced_dofs:usize,
    pub youngs_modulus_pa:f64,
    pub poissons_ratio:f64,
    /// Optional per-cell (E, nu); empty retains original homogeneous route.
    pub cell_materials:Vec<(f64,f64)>,
}
#[derive(Debug)]
pub struct QuadratureStress {
    pub natural:[f64;3],
    pub position:[f64;3],
    /// Signed Cauchy tensor, native order xx,yy,zz,xy,yz,zx in Pa.
    pub tensor:[f64;6],
}
#[derive(Debug)]
pub struct QuadraticSolidOutput {
    pub reduced_displacements:Vec<f64>,
    pub physical_displacements:Vec<[f64;3]>,
    pub gauss_samples:Vec<Vec<QuadratureStress>>,
    pub physical_internal_forces:Vec<[f64;3]>,
    pub reduced_residual_rel:f64,
    pub strain_energy_j:f64,
    pub quadrature_volume_m3:f64,
    pub min_quadrature_jacobian:f64,
    pub max_quadrature_jacobian:f64,
    pub nnz_lower:usize,
}

struct Elasticity{lambda:f64,g:f64}
impl Elasticity{
    fn from_model(m:&QuadraticSolidModel)->Result<Self,String>{
        Self::from_pair(m.youngs_modulus_pa,m.poissons_ratio)
    }
    fn from_pair(e:f64,v:f64)->Result<Self,String>{
        if !e.is_finite()||e<=0.||!v.is_finite()||v<=-1.||v>=0.5{return Err("Invalid stable isotropic 3D material".into())}
        Ok(Self{g:e/(2.*(1.+v)),lambda:e*v/((1.+v)*(1.-2.*v))})
    }
    fn stress(&self,e:[f64;6])->[f64;6]{
        let tr=e[0]+e[1]+e[2];
        std::array::from_fn(|i|if i<3{self.lambda*tr+2.*self.g*e[i]}else{self.g*e[i]})
    }
}
fn dot(a:[f64;6],b:[f64;6])->f64{(0..6).map(|i|a[i]*b[i]).sum()}
fn validate(m:&QuadraticSolidModel,loads:&[Vec<f64>])->Result<(),String>{
    if m.coordinates.is_empty()||m.elements.is_empty()||m.reduced_dofs==0||
       m.coordinates.iter().flatten().any(|v|!v.is_finite())||
       m.constraint_rows.len()!=m.coordinates.len()*3||
       m.elements.iter().flat_map(|e|e.nodes()).any(|i|*i>=m.coordinates.len())||
       loads.is_empty()||loads.iter().any(|l|l.len()!=m.reduced_dofs||l.iter().any(|v|!v.is_finite())){
        return Err("Invalid expanded solid coordinate, topology, constraint, or load dimensions".into());
    }
    let mut used=vec![false;m.reduced_dofs];
    for row in &m.constraint_rows{for &(i,a) in row{
        if i>=m.reduced_dofs||!a.is_finite(){return Err("Invalid kinematic transformation coefficient".into())}
        if a!=0.{used[i]=true;}
    }}
    if used.iter().any(|v|!*v){return Err("Unused generalized equation in solid-shell transformation".into())}
    Ok(())
}
/// Assemble transformed strain columns directly: (BT)^T D (BT).
/// Equivalent to T^T K T, avoiding dense global full stiffness.
fn element_triplets(m:&QuadraticSolidModel,e:&QuadraticSolidElement,c:&Elasticity)->Result<Vec<Triplet<usize,usize,f64>>,String>{
    let rows:Vec<_>=e.nodes().iter().flat_map(|&i|&m.constraint_rows[3*i..3*i+3]).collect();
    let equations:BTreeSet<_>=rows.iter().flat_map(|r|r.iter().filter(|(_,v)|*v!=0.).map(|(i,_)|*i)).collect();
    let indices:Vec<_>=equations.into_iter().collect();let n=indices.len();
    let mut local=vec![0.;n*n];
    // Fixed-only elements are still checked for Jacobian at every point.
    for(p,w) in e.quadrature(){
        let q=element::evaluate(e,&m.coordinates,p)?;
        let mut b=vec![[0.;6];n];
        for (column,row) in q.b.iter().zip(&rows){
            for &(i,factor) in row.iter(){
                if factor==0.{continue}
                let idx=indices.binary_search(&i).map_err(|_|"Missing local generalized index")?;
                for k in 0..6{b[idx][k]+=factor*column[k];}
            }
        }
        let d:Vec<_>=b.iter().map(|x|c.stress(*x)).collect();
        let dv=q.det*w;
        for i in 0..n{for j in 0..=i{local[i*n+j]+=dot(b[i],d[j])*dv;}}
    }
    let mut out=Vec::with_capacity(n*(n+1)/2);
    for i in 0..n{for j in 0..=i{
        let v=local[i*n+j];
        if !v.is_finite(){return Err("Nonfinite transformed element stiffness".into())}
        if v!=0.{out.push(Triplet::new(indices[i],indices[j],v));}
    }}
    Ok(out)
}
fn recover(m:&QuadraticSolidModel,materials:&[Elasticity],f:&[f64],u:Vec<f64>,nnz:usize)->Result<QuadraticSolidOutput,String>{
    let phys:Vec<f64>=m.constraint_rows.iter().map(|row|row.iter().map(|&(i,a)|a*u[i]).sum()).collect();
    let physical_displacements:Vec<[f64;3]>=phys.chunks_exact(3).map(|p|[p[0],p[1],p[2]]).collect();
    let mut forces=vec![0.;phys.len()];
    let mut gauss_samples=Vec::with_capacity(m.elements.len());
    let(mut min_det,mut max_det)=(f64::INFINITY,0.0_f64);
    let mut strain_energy_j=0.;let mut quadrature_volume_m3=0.;
    for (i,e) in m.elements.iter().enumerate(){
        let c=&materials[i];
        let ue:Vec<f64>=e.nodes().iter().flat_map(|&i|phys[3*i..3*i+3].iter().copied()).collect();
        let mut internal=vec![0.;ue.len()];let mut gp=Vec::new();
        for(natural,w)in e.quadrature(){
            let q=element::evaluate(e,&m.coordinates,natural)?;
            min_det=min_det.min(q.det);max_det=max_det.max(q.det);
            let eps:[f64;6]=std::array::from_fn(|i|q.b.iter().zip(&ue).map(|(a,b)|a[i]*b).sum());
            let tensor=c.stress(eps);let dv=w*q.det;
            if tensor.iter().any(|v|!v.is_finite()){return Err("Nonfinite recovered solid-shell stress".into())}
            strain_energy_j+=0.5*dot(tensor,eps)*dv;quadrature_volume_m3+=dv;
            for(i,col)in q.b.iter().enumerate(){internal[i]+=dot(*col,tensor)*dv;}
            gp.push(QuadratureStress{natural,position:q.position,tensor});
        }
        for(i,&id)in e.nodes().iter().enumerate(){for k in 0..3{forces[3*id+k]+=internal[3*i+k];}}
        gauss_samples.push(gp);
    }
    let mut reduced=vec![0.;m.reduced_dofs];
    for (&value,row) in forces.iter().zip(&m.constraint_rows){for &(i,a) in row{reduced[i]+=a*value;}}
    let norm=|x:&[f64]|x.iter().map(|v|v*v).sum::<f64>().sqrt();
    for(i,x)in reduced.iter_mut().enumerate(){*x-=f[i];}
    let reduced_residual_rel=norm(&reduced)/norm(f).max(f64::MIN_POSITIVE);
    if !reduced_residual_rel.is_finite()||!strain_energy_j.is_finite()||!quadrature_volume_m3.is_finite()||quadrature_volume_m3<=0.{return Err("Nonfinite solid-shell equilibrium or strain energy".into())}
    Ok(QuadraticSolidOutput{reduced_displacements:u,physical_displacements,gauss_samples,
        physical_internal_forces:forces.chunks_exact(3).map(|p|[p[0],p[1],p[2]]).collect(),
        reduced_residual_rel,strain_energy_j,quadrature_volume_m3,min_quadrature_jacobian:min_det,max_quadrature_jacobian:max_det,nnz_lower:nnz})
}
/// Factor once for all independent source load cases. No source output reuse.
pub fn solve_quadratic_solid_cases(m:&QuadraticSolidModel,loads:&[Vec<f64>])->Result<Vec<QuadraticSolidOutput>,String>{
    validate(m,loads)?;
    if !m.cell_materials.is_empty()&&m.cell_materials.len()!=m.elements.len(){return Err("Cell material count mismatch".into())}
    let materials:Vec<_>=(0..m.elements.len()).map(|i|if let Some(&(e,v))=m.cell_materials.get(i){Elasticity::from_pair(e,v)}else{Elasticity::from_model(m)}).collect::<Result<_,_>>()?;
    let mut triplets=Vec::new();
    for (i,e) in m.elements.iter().enumerate(){triplets.extend(element_triplets(m,e,&materials[i])?);}
    let k=SparseColMat::<usize,f64>::try_new_from_triplets(m.reduced_dofs,m.reduced_dofs,&triplets)
        .map_err(|e|format!("Expanded solid sparse matrix: {e:?}"))?;
    let nnz=k.compute_nnz();drop(triplets);
    let llt=k.sp_cholesky(Side::Lower)
        .map_err(|e|{
            let detail=format!("{e:?}");
            if detail.contains("OutOfMemory"){format!("[MEMORY_BUDGET_EXCEEDED] Quadratic sparse factorization exhausted the linear memory budget; choose a coarser mesh or the explicit ST route. {detail}")}
            else{format!("Expanded solid sparse Cholesky (check physical mechanism/constraint rank): {detail}")}
        })?;
    let mut u=Vec::with_capacity(loads.len());
    for f in loads{
        let b=Col::<f64>::from_fn(m.reduced_dofs,|i|f[i]);
        let q=llt.solve(&b);
        let x:Vec<f64>=(0..m.reduced_dofs).map(|i|q[i]).collect();
        if x.iter().any(|v|!v.is_finite()){return Err("Nonfinite expanded solid displacement".into())}
        u.push(x);
    }
    drop(llt);drop(k);
    loads.iter().zip(u).map(|(f,q)|recover(m,&materials,f,q,nnz)).collect()
}
pub fn solve_quadratic_solid(m:&QuadraticSolidModel,reduced_load:&[f64])->Result<QuadraticSolidOutput,String>{
    solve_quadratic_solid_cases(m,&[reduced_load.to_vec()])?.pop().ok_or_else(||"Missing expanded solid result".into())
}

#[cfg(test)]
mod tests{
    use super::*;
    fn affine_model(element:QuadraticSolidElement)->QuadraticSolidModel{
        let coordinates=element::reference_nodes(&element);
        let rows=coordinates.iter().flat_map(|p|[vec![(0,p[0])],vec![],vec![]]).collect();
        QuadraticSolidModel{coordinates,elements:vec![element],constraint_rows:rows,reduced_dofs:1,youngs_modulus_pa:100e6,poissons_ratio:0.25,cell_materials:vec![]}
    }
    // Critical: exact TᵀKT transformation, signed output, simple analytical
    // homogeneous uniaxial strain energy for both element formulations.
    #[test]fn transformed_patch_and_equilibrium(){
        for element in [QuadraticSolidElement::Hex20Reduced(std::array::from_fn(|i|i)),
                        QuadraticSolidElement::Wedge15(std::array::from_fn(|i|i))]{
            let m=affine_model(element);
            let c=Elasticity::from_model(&m).unwrap();
            let v=if element.nodes().len()==20{8.}else{1.};
            let force=1000.;let exact=force/((c.lambda+2.*c.g)*v);
            let o=solve_quadratic_solid(&m,&[force]).unwrap();
            assert!((o.reduced_displacements[0]/exact-1.).abs()<1e-12);
            assert!(o.reduced_residual_rel<1e-12);
            assert!((o.strain_energy_j/(0.5*force*exact)-1.).abs()<1e-12);
            for q in &o.gauss_samples[0]{
                assert!((q.tensor[0]/(force/v)-1.).abs()<1e-12);
                assert!(q.tensor[3..].iter().all(|x|x.abs()<1e-8));
            }
        }
    }
    #[test]fn factor_once_signed_linearity(){
        let m=affine_model(QuadraticSolidElement::Hex20Reduced(std::array::from_fn(|i|i)));
        let v=solve_quadratic_solid_cases(&m,&[vec![1000.],vec![-2000.]]).unwrap();
        assert!((v[1].reduced_displacements[0]/v[0].reduced_displacements[0]+2.).abs()<1e-12);
        assert!((v[1].strain_energy_j/v[0].strain_energy_j-4.).abs()<1e-12);
    }
    #[test]fn heterogeneous_material_by_element(){
        let mut m=affine_model(QuadraticSolidElement::Hex20Reduced(std::array::from_fn(|i|i)));
        let p=m.coordinates.clone();m.coordinates.extend(p.iter().map(|v|[v[0]+4.,v[1],v[2]]));
        let rows=m.constraint_rows.clone();m.constraint_rows.extend(rows);
        m.elements.push(QuadraticSolidElement::Hex20Reduced(std::array::from_fn(|i|i+20)));
        m.cell_materials=vec![(100e6,0.),(200e6,0.)];
        let o=solve_quadratic_solid(&m,&[2400.]).unwrap();
        let expected=2400./(8.*300e6);
        assert!((o.reduced_displacements[0]/expected-1.).abs()<1e-12);
        for (i,e) in o.gauss_samples.iter().enumerate(){for q in e{
            assert!((q.tensor[0]/(m.cell_materials[i].0*expected)-1.).abs()<1e-12);
        }}
        m.cell_materials.pop();assert!(solve_quadratic_solid(&m,&[2400.]).is_err());
    }
    #[test]fn bad_constraints_or_material_refused(){
        let mut m=affine_model(QuadraticSolidElement::Wedge15(std::array::from_fn(|i|i)));
        assert!(solve_quadratic_solid(&m,&[1.,2.]).is_err());
        m.constraint_rows[0]=vec![(3,1.)];
        assert!(solve_quadratic_solid(&m,&[1.]).is_err());
        m.constraint_rows[0]=vec![(0,1.)];m.poissons_ratio=0.5;
        assert!(solve_quadratic_solid(&m,&[1.]).is_err());
    }
}
