//! Independent native 3D quadratic-solid replay of source type-E shoe.
//! All 11 measurements use one candidate stiffness factorization, three
//! source input load vectors, and native output. No source answer enters.
use super::{row,source_deck::Deck,
    source_expanded::{self,ExpandedModel},
    source_solid_replay::{surfaces,components,SurfaceSample},
    shoe_replay::{self,LOADS,shoe_gauge::{ShoeGauges,At,Cell,READS,chart,hotspot}}};
use crate::solid_shell_quadratic::{solve_quadratic_solid_cases,QuadraticSolidOutput};
use std::{collections::BTreeMap,path::Path};

const METHOD:&str="native expanded quadratic solid-shell on source input expansion with physical mean clamp, rigid reference and dilation";
type Value=Result<(f64,Option<f64>,String),String>;

fn surface_map(deck:&Deck,m:&ExpandedModel,o:&QuadraticSolidOutput)->Result<BTreeMap<u32,Vec<SurfaceSample>>,String>{
    let ids=deck.el_sets.get("READ").ok_or("Missing source shoe READ cells.")?;
    if o.gauss_samples.len()!=m.source_ids.len(){return Err("Expanded shoe output topology length mismatch.".into())}
    let mut map=BTreeMap::new();
    for (i,id) in m.source_ids.iter().copied().enumerate(){
        if !ids.contains(&id){continue;}
        if map.insert(id,surfaces(&o.gauss_samples[i])?).is_some(){return Err("Duplicate expanded source shoe READ cell.".into())}
    }
    if map.len()!=ids.len(){return Err("Missing expanded source shoe READ cell.".into())}
    Ok(map)
}
fn param(c:Cell,p:[f64;2])->[f64;2]{
    std::array::from_fn(|k|(2.*p[k]-c.lo[k]-c.hi[k])/(c.hi[k]-c.lo[k]))
}
// Source cases/shoe.mjs: four in-plane Gauss stress pairs through thickness,
// signed extrapolation to each actual face (surfaces()), bilinear in source
// cylindrical chart, and equal average over source cells sharing the gauge.
fn at_value(map:&BTreeMap<u32,Vec<SurfaceSample>>,at:&At,r:f64,face:usize,axis:usize)->Result<f64,String>{
    if at.cells.is_empty()||face>1||axis>1{return Err("Invalid expanded shoe gauge.".into())}
    let mut sum=0.;
    for &cell in &at.cells{
        let samples=map.get(&cell.id).ok_or("Missing expanded shoe surface samples.")?;
        if samples.len()!=4{return Err("Source shoe needs four native in-plane stress pairs.".into())}
        let mut quadrants=[false;4];
        let target=param(cell,at.p);
        for q in samples{
            let p=param(cell,chart(q.position,r));
            if p.iter().any(|x|!x.is_finite()||x.abs()<0.1){return Err("Ambiguous expanded shoe Gauss chart quadrant.".into())}
            let i=2*((p[0]>0.)as usize)+(p[1]>0.)as usize;
            if quadrants[i]{return Err("Duplicate expanded shoe Gauss chart quadrant.".into())}
            quadrants[i]=true;
            let wt=(1.+p[0].signum()*target[0]*3_f64.sqrt())*(1.+p[1].signum()*target[1]*3_f64.sqrt())/4.;
            let theta=q.position[1].atan2(q.position[2]);
            let tensor=if face==0{q.out}else{q.inner};
            // source_solid_replay components are [hoop,axial]; shoe axis
            // indices are [axial,hoop]. No envelope/absolute stress.
            let sig=components(tensor,theta)[1-axis];
            if !sig.is_finite(){return Err("Nonfinite signed expanded shoe stress.".into())}
            sum+=wt*sig/at.cells.len() as f64;
        }
    }
    if sum.is_finite(){Ok(sum)}else{Err("Nonfinite expanded shoe hot-spot interpolation.".into())}
}
fn solve(root:&Path)->Result<Vec<Value>,String>{
    let deck=shoe_replay::setup(root)?;
    let gauges=ShoeGauges::bind(&deck)?;
    let m=source_expanded::prepare(&deck,&root.join("shoe/model-geometry.frd"),"BASE")?;
    // Independent source .12d topology and solver structure receipt:
    // 489 knots and 138,007 independent physical equations, including
    // 320 collinear knot directors with no drilling rotation.
    if m.knots!=489||m.model.reduced_dofs!=138007{
        return Err(format!("Expanded shoe source constraint count differs: {} knots/{} equations",m.knots,m.model.reduced_dofs))
    }
    let rhs=(0..LOADS.len()).map(|i|source_expanded::load(&deck,&m,"BASE",i)).collect::<Result<Vec<_>,_>>()?;
    let outputs=solve_quadratic_solid_cases(&m.model,&rhs)?;
    if outputs.len()!=LOADS.len(){return Err("Expanded shoe output load count mismatch.".into())}
    let mut notes=Vec::new();
    let mut maps=Vec::new();
    let mut values=Vec::new();
    for (i,(_,dof,force)) in LOADS.iter().enumerate(){
        let o=&outputs[i];
        let u=o.reduced_displacements.get(m.reference_dof+*dof-1).copied().ok_or("Missing physical source shoe reference displacement.")?;
        let movement=u*force.signum()*1e6;
        let work=0.5*rhs[i].iter().zip(&o.reduced_displacements).map(|(f,d)|f*d).sum::<f64>();
        let work_rel=(o.strain_energy_j-work).abs()/work.abs().max(f64::MIN_POSITIVE);
        if !(movement.is_finite()&&work.is_finite()&&work_rel.is_finite()&&work>0.){
            return Err("Invalid expanded shoe displacement/energy.".into())
        }
        let note=format!("Independent 3D quadratic solid on authenticated expanded input ({} nodes/{} elements, {} knots, {} equations); rigid base physical reference translation; one factorization/three independent loads; reduced equilibrium residual {:.3e}, work/energy relative difference {:.3e}, minimum positive J {:.3e} m³; one source mesh, no mesh convergence claimed.",m.model.coordinates.len(),m.model.elements.len(),m.knots,m.model.reduced_dofs,o.reduced_residual_rel,work_rel,o.min_quadrature_jacobian);
        values.push(Ok((movement,None,note.clone())));
        notes.push(note);
        maps.push(surface_map(&deck,&m,o));
    }
    for &(_,load,spot,face) in &READS{
        let rec=||->Value{
            let map=maps[load].as_ref().map_err(|e|e.clone())?;
            let [near,far]=&gauges.stations[spot];
            let axis=ShoeGauges::axis(spot);
            let a=at_value(map,near,gauges.radius,face,axis)?;
            let b=at_value(map,far,gauges.radius,face,axis)?;
            Ok((hotspot(a,b),None,format!("{}; signed physical radial surfaces from two native Gauss layers; exact bilinear 0.4T/1.0T source READ gauges and source hot-spot extrapolation.",notes[load])))
        };
        values.push(rec());
    }
    Ok(values)
}

pub(super) fn shoe_rows(root:&Path)->Vec<String>{
    let n=LOADS.len()+READS.len();
    let values=solve(root).unwrap_or_else(|e|vec![Err(e);n]);
    let ids=LOADS.iter().map(|r|(r.0,"µm")).chain(READS.iter().map(|r|(r.0,"MPa")));
    ids.zip(values).map(|((id,unit),v)|row("shoe",id,unit,METHOD,v)).collect()
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn expanded_shoe_bilinear_signed_physical_faces_and_shared_cells(){
        // Four points per cell at exact quadrature chart coordinates; two
        // different containing cells share the requested edge. Axial and
        // signed hoop use different manufactured bilinear scalar fields.
        let r=0.2;
        let f=|x:f64,s:f64|-2.+3.*x-4.*s+7.*x*s;
        let make=|c:Cell|{
            let g=1./3_f64.sqrt();
            let mut v=Vec::new();
            for a in [-g,g]{for b in [-g,g]{
                let x=0.5*((1.-a)*c.lo[0]+(1.+a)*c.hi[0]);
                let s=0.5*((1.-b)*c.lo[1]+(1.+b)*c.hi[1]);
                let t=s/r;let (h,k)=t.sin_cos();let value=1e6*f(x,s);
                v.push(SurfaceSample{position:[x,r*h,r*k],
                    out:[value,2.*value*k*k,2.*value*h*h,0.,-2.*value*h*k,0.],
                    inner:[-value,-3.*value*k*k,-3.*value*h*h,0.,3.*value*h*k,0.]});
            }}
            v
        };
        let a=Cell{id:1,lo:[0.,-0.02],hi:[0.1,0.02]};
        let b=Cell{id:2,lo:[0.1,-0.02],hi:[0.2,0.02]};
        let mut m=BTreeMap::from([(a.id,make(a)),(b.id,make(b))]);
        let point=At{p:[0.1,0.008],cells:vec![a,b]};
        let expected=f(point.p[0],point.p[1]);
        for (face,axis,multiple) in [(0,0,1.),(0,1,2.),(1,0,-1.),(1,1,-3.)]{
            assert!((at_value(&m,&point,r,face,axis).unwrap()-multiple*expected).abs()<1e-12);
        }
        m.get_mut(&1).unwrap().pop();
        assert!(at_value(&m,&point,r,0,0).is_err());
    }
}
