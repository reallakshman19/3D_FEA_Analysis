//! Native expanded quadratic-solid replay. Original geometry/loads are the
//! only inputs. All reported stresses and rigid motion are independently solved.
use super::{row,source_deck::Deck,source_expanded::{self,ExpandedModel},source_stress::{GaugePoint,mean_profile,at,mean_node,set,wall},flexibility_replay::Geometry};
use crate::solid_shell_quadratic::{solve_quadratic_solid_cases,QuadraticSolidOutput,QuadratureStress};
use std::path::Path;

pub(super) struct SurfaceSample{
    pub position:[f64;3],pub out:[f64;6],pub inner:[f64;6],
}
fn radius(p:[f64;3])->f64{p[1].hypot(p[2])}
/// Four S8R Gauss coordinates, two independently solved physical through-wall
/// quadrature tensors apiece. Extrapolate ±1/sqrt(3) to the actual faces.
pub(super) fn surfaces(g:&[QuadratureStress])->Result<Vec<SurfaceSample>,String>{
    if g.len()!=8{return Err("Source READ requires 8 native Hex20 integration points".into())}
    let mut rows=Vec::new();
    for a in g.iter().filter(|p|p.natural[2]<0.){
        let b=g.iter().find(|p|p.natural[2]>0.&&(p.natural[0]-a.natural[0]).abs()<1e-12&&(p.natural[1]-a.natural[1]).abs()<1e-12).ok_or("Missing opposing native Gauss sample")?;
        let position=std::array::from_fn(|k|0.5*(a.position[k]+b.position[k]));
        let (outer,inner)=if radius(a.position)>radius(b.position){(a,b)}else{(b,a)};
        if radius(outer.position)<=radius(inner.position){return Err("Ambiguous physical source carrier surface".into())}
        let m:[f64;6]=std::array::from_fn(|k|0.5*(outer.tensor[k]+inner.tensor[k]));
        let bend:[f64;6]=std::array::from_fn(|k|0.5*3_f64.sqrt()*(outer.tensor[k]-inner.tensor[k]));
        rows.push(SurfaceSample{position,out:std::array::from_fn(|k|m[k]+bend[k]),inner:std::array::from_fn(|k|m[k]-bend[k])});
    }
    if rows.len()!=4{return Err("Missing 4 native physical surface pairs".into())}Ok(rows)
}
pub(super) fn components(s:[f64;6],theta:f64)->[f64;2]{
    let(c,h)=(theta.cos(),theta.sin());
    [1e-6*(c*c*s[1]+h*h*s[2]-2.*c*h*s[4]),1e-6*s[0]]
}
fn stress(deck:&Deck,m:&ExpandedModel,o:&QuadraticSolidOutput,axis:char,component:usize)->Result<[f64;2],String>{
    let xc=(mean_node(deck,"END0")?[0]+mean_node(deck,"ENDL")?[0])/2.;
    let pipe=set(deck,"END0")?;let r=pipe.iter().map(|id|radius(deck.nodes[id])).sum::<f64>()/pipe.len()as f64;
    let cap=set(deck,"CAP")?;let rt=cap.iter().map(|id|{let p=deck.nodes[id];(p[0]-xc).hypot(p[1])}).sum::<f64>()/cap.len()as f64;
    let(t,tp,tw)=(wall(deck,"PIPE")?,wall(deck,"PAD")?,wall(deck,"TUBE")?);
    if !(r>rt&&tp>t&&tw>0.){return Err("Invalid source EX carrier geometry".into())}
    let toe=tw/2.;let merge=0.02*t.min(tw);
    let start=if axis=='A'{rt}else{r*(rt/r).asin()};
    let read=deck.el_sets.get("READ").ok_or("Source READ missing")?;
    let group:std::collections::BTreeMap<_,_>=deck.elements.iter().map(|e|(e.id,e.group.as_str())).collect();
    let mut points=Vec::new();
    for(i,id)in m.source_ids.iter().enumerate(){
        if !read.contains(id)||group[id]!="PAD"{continue}
        for p in surfaces(&o.gauss_samples[i])?{
            let theta=p.position[1].atan2(p.position[2]);let(s,x)=(r*theta,p.position[0]-xc);
            let(u,v)=match axis{'A'=>(-x,s),'C'=>(-s,x),'D'=>(s,x),_=>return Err("Invalid source axis".into())};
            if u<=3.*v.abs(){continue}
            points.push(GaugePoint{d:s.hypot(x)-start,out:components(p.out,theta),inner:components(p.inner,theta)});
        }
    }
    let rows:Vec<_>=mean_profile(points,merge).into_iter().filter(|p|p.d>toe-0.02*tp&&p.d<toe+1.6*tp).collect();
    let val=|skin|->Result<f64,String>{Ok(1.67*at(&rows,toe+0.4*tp,skin,component)?-0.67*at(&rows,toe+tp,skin,component)?)};
    Ok([val(0)?,val(1)?])
}
const KEYS:[&str;9]=["EX:inPlane","EX:outOfPlane","EX:torsion","EX:FA:Cu","EX:FA:Cl","EX:ML:Au","EX:ML:Al","EX:MC:Du","EX:MC:Dl"];
type Value=Result<(f64,Option<f64>,String),String>;
fn solve(root:&Path)->Result<Vec<Value>,String>{
    let p=root.join("trunnion-example");let deck=Deck::load(&p.join("model.inp"))?;
    let m=source_expanded::prepare(&deck,&p.join("model-geometry.frd"),"CAP")?;
    if m.knots!=192||m.model.reduced_dofs!=46030{return Err(format!("EX expanded constraint count differs: {} knots/{} equations",m.knots,m.model.reduced_dofs))}
    let rhs=(0..4).map(|i|source_expanded::load(&deck,&m,"CAP",i)).collect::<Result<Vec<_>,_>>()?;
    let outputs=solve_quadratic_solid_cases(&m.model,&rhs)?;
    let geom=Geometry::read(&deck)?;let mut values=Vec::new();
    let note=|i:usize|{
        let o=&outputs[i];
        format!("Independent full 3D quadratic solid on authenticated expanded input ({} nodes/{} quadratic elements, {} knots, {} equations); source input mean clamp, rigid reference and dilation; residual {:.3e}, minimum positive J {:.3e} m³. One source mesh, no mesh convergence claimed.",m.model.coordinates.len(),m.model.elements.len(),m.knots,m.model.reduced_dofs,o.reduced_residual_rel,o.min_quadrature_jacobian)
    };
    for(mode,axis)in [1,0,2].into_iter().enumerate(){
        let rotation=outputs[mode].reduced_displacements[m.reference_dof+3+axis]/m.reference_arm;
        let load=deck.steps[mode][0].value*0.001;
        let k=geom.k(false,mode,rotation,load,deck.material.youngs_modulus_pa,deck.material.poissons_ratio);
        values.push(Ok((k,None,note(mode))));
    }
    for(step,axis,component)in [(3,'C',0),(0,'A',1),(1,'D',0)]{
        match stress(&deck,&m,&outputs[step],axis,component){
            Ok(pair)=>for v in pair{values.push(Ok((v,None,note(step))));},
            Err(e)=>{values.push(Err(e.clone()));values.push(Err(e));}
        }
    }
    Ok(values)
}
pub(super) fn ex_rows(root:&Path)->Vec<String>{
    let values=solve(root).unwrap_or_else(|e|vec![Err(e);KEYS.len()]);
    KEYS.iter().zip(values).enumerate().map(|(i,(id,v))|row("trunnion",id,if i<3{""}else{"MPa"},"native expanded quadratic solid-shell with source geometry and physical constraints",v)).collect()
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn signed_through_wall_recovery(){
        let mut q=Vec::new();
        let g=1./3_f64.sqrt();
        for z in [-g,g]{for r in [-g,g]{for s in [-g,g]{
            q.push(QuadratureStress{natural:[r,s,z],position:[r,0.,1.+z*0.1],tensor:[1.+2.*z,-2.+3.*z,0.,0.,0.,0.]});
        }}}
        let v=surfaces(&q).unwrap();assert_eq!(v.len(),4);
        for p in v{assert!((p.out[0]-3.).abs()<1e-12&&(p.inner[0]+1.).abs()<1e-12&&(p.out[1]-1.).abs()<1e-12&&(p.inner[1]+5.).abs()<1e-12);}
    }
}
