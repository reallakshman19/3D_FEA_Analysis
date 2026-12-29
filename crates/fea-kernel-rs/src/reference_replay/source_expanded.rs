//! Bounded import of authenticated FRD geometry (no displacement/stress data).
//! The original input deck supplies material, boundary sets, rigid reference,
//! and load actions. Expanded-node constraints are generated independently.
use super::source_deck::{Deck,sub,scale,cross};
use crate::solid_shell_quadratic::{QuadraticSolidElement,QuadraticSolidModel};
use std::{collections::{BTreeMap,BTreeSet},fs::File,io::{BufRead,BufReader},path::Path};

struct ExpandedElement { id:u32, nodes:Vec<usize> }
struct Geometry { coords:Vec<[f64;3]>, elements:Vec<ExpandedElement> }

fn uint(s:&str)->Result<u32,String>{s.trim().parse().map_err(|_|format!("Invalid FRD geometry ID {s}"))}
fn parse_float(s:&str)->Result<f64,String>{
    let v:f64=s.trim().parse().map_err(|_|format!("Invalid FRD coordinate {s}"))?;
    if v.is_finite(){Ok(v*0.001)}else{Err("Nonfinite expanded coordinate".into())}
}
fn geometry(path:&Path)->Result<Geometry,String>{
    let input=BufReader::new(File::open(path).map_err(|e|e.to_string())?);
    let mut coords=Vec::new();let mut map=BTreeMap::new();let mut elements=Vec::new();
    let(mut state,mut node_count,mut elem_count)=(0,0,0);
    let mut pending:Option<(u32,usize,Vec<usize>)>=None;
    fn flush(p:&mut Option<(u32,usize,Vec<usize>)>,dst:&mut Vec<ExpandedElement>)->Result<(),String>{
        if let Some((id,arity,nodes))=p.take(){
            if nodes.len()!=arity{return Err("Expanded FRD connectivity length mismatch".into())}
            dst.push(ExpandedElement{id,nodes});
        }Ok(())
    }
    for result in input.lines(){
        let l=result.map_err(|e|e.to_string())?;
        if state==0&&l.starts_with("    2C"){
            node_count=l.split_whitespace().nth(1).ok_or("Missing expanded node count")?.parse::<usize>().map_err(|_|"Invalid expanded node count")?;
            state=1;continue
        }
        if state==2&&l.starts_with("    3C"){
            elem_count=l.split_whitespace().nth(1).ok_or("Missing expanded element count")?.parse::<usize>().map_err(|_|"Invalid expanded element count")?;
            state=3;continue
        }
        if state==1&&l.starts_with(" -1"){
            let id=uint(l.get(3..13).ok_or("Invalid expanded node record")?)?;
            let p=[parse_float(l.get(13..25).ok_or("Missing X")?)?,parse_float(l.get(25..37).ok_or("Missing Y")?)?,parse_float(l.get(37..49).ok_or("Missing Z")?)?];
            if map.insert(id,coords.len()).is_some(){return Err("Duplicate expanded node".into())}
            coords.push(p);continue
        }
        if state==1&&l.starts_with(" -3"){state=2;continue}
        if state==3&&l.starts_with(" -1"){
            flush(&mut pending,&mut elements)?;
            let mut f=l.split_whitespace().skip(1);
            let id=uint(f.next().ok_or("Missing element ID")?)?;
            let arity=match f.next(){Some("4")=>20,Some("5")=>15,_=>return Err("Unsupported FRD expanded element type".into())};
            pending=Some((id,arity,Vec::new()));continue
        }
        if state==3&&l.starts_with(" -2"){
            let p=pending.as_mut().ok_or("Expanded connectivity before element")?;
            for f in l.split_whitespace().skip(1){
                p.2.push(*map.get(&uint(f)?).ok_or("Expanded connectivity missing node")?);
            }
            continue
        }
        if state==3&&l.starts_with(" -3"){
            flush(&mut pending,&mut elements)?;state=4;break
        }
        return Err("Unexpected record in geometry-only file; results are not accepted".into())
    }
    if state!=4||coords.len()!=node_count||elements.len()!=elem_count{return Err("Incomplete geometry-only FRD".into())}
    Ok(Geometry{coords,elements})
}

#[derive(Default)]struct Director {
    pairs:BTreeSet<(usize,usize)>,nodes:BTreeSet<usize>,
}
impl Director{
    fn pair(&mut self,a:usize,b:usize){self.pairs.insert((a.min(b),a.max(b)));self.nodes.extend([a,b]);}
    fn on_faces(&self,n:usize)->bool{self.pairs.iter().any(|(a,b)|n==*a||n==*b)}
}
fn norm(a:[f64;3])->f64{a.iter().map(|x|x*x).sum::<f64>().sqrt()}
fn row_block(rows:&mut [Vec<(usize,f64)>],index:usize,translation:usize,rot:usize,offset:[f64;3],arm:f64){
    let r=scale(offset,1./arm);
    for k in 0..3{
        let mut out=vec![(translation+k,1.)];
        for j in 0..3{let a=std::array::from_fn(|i|if i==j{1.}else{0.});let c=cross(a,r)[k];if c!=0.{out.push((rot+j,c));}}
        rows[3*index+k]=out;
    }
}
fn stretch(rows:&mut [Vec<(usize,f64)>],d:&Director,g:&Geometry,dof:usize)->Result<(),String>{
    if d.pairs.len()!=1{return Err("Stretch requires one physical director".into())}
    let &(a,b)=d.pairs.iter().next().unwrap();
    let v=sub(g.coords[a],g.coords[b]);let l=norm(v);
    if !(l>0.&&l.is_finite()){return Err("Zero solid-shell director".into())}
    for k in 0..3{
        let c=v[k]/l;if c!=0.{rows[3*a+k].push((dof,c));rows[3*b+k].push((dof,-c));}
    }
    Ok(())
}
/// A geometrically collinear set of expansion directors has no independent
/// rotation about that line. Use two tangent rotation axes (not a penalty).
/// FRD text rounding may perturb parallel axes slightly; 1 mrad is a
/// geometry-only collinearity tolerance, independent of benchmark responses.
fn local_rotations(rows:&mut [Vec<(usize,f64)>],d:&Director,g:&Geometry,p:[f64;3],dof:usize)->Result<usize,String>{
    let &(a,b)=d.pairs.iter().next().ok_or("Missing knot pair")?;
    let delta=sub(g.coords[a],g.coords[b]);let l=norm(delta);
    if l<=0.||!l.is_finite(){return Err("Invalid knot director".into())}
    let dir=scale(delta,1./l);
    let parallel=d.pairs.iter().all(|&(a,b)|{
        let v=sub(g.coords[a],g.coords[b]);let n=norm(v);n>0.&&norm(cross(dir,scale(v,1./n)))<1e-3
    });
    let axes:Vec<[f64;3]>=if parallel{
        let j=(0..3).min_by(|a,b|dir[*a].abs().total_cmp(&dir[*b].abs())).unwrap();
        let e=std::array::from_fn(|i|if i==j{1.}else{0.});
        let t=cross(dir,e);let t=scale(t,1./norm(t));vec![t,cross(dir,t)]
    }else{vec![[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]]};
    let arm=d.nodes.iter().map(|n|norm(sub(g.coords[*n],p))).fold(0.,f64::max);
    if arm<=0.||!arm.is_finite(){return Err("Invalid knot rotation arm".into())}
    for &n in &d.nodes{
        let r=scale(sub(g.coords[n],p),1./arm);
        for(j,axis)in axes.iter().enumerate(){
            let u=cross(*axis,r);for k in 0..3{if u[k]!=0.{rows[3*n+k].push((dof+j,u[k]));}}
        }
    }
    Ok(axes.len())
}
fn dilation(rows:&mut [Vec<(usize,f64)>],d:&Director,g:&Geometry,p:[f64;3],dof:usize)->Result<f64,String>{
    let arm=d.nodes.iter().map(|n|norm(sub(g.coords[*n],p))).fold(0.,f64::max);
    if !(arm>0.&&arm.is_finite()){return Err("Invalid knot director geometry".into())}
    for &n in &d.nodes{let v=scale(sub(g.coords[n],p),1./arm);for k in 0..3{if v[k]!=0.{rows[3*n+k].push((dof,v[k]));}}}
    Ok(arm)
}
pub(super) struct ExpandedModel{
    pub model:QuadraticSolidModel,pub source_ids:Vec<u32>,
    pub reference_dof:usize,pub reference_arm:f64,pub knots:usize,
}
/// The input shell's shared original node ID determines director coupling.
/// Different expansion pairs at one original node use one seven-DOF knot: six rigid motion DOFs plus independently solved uniform dilation.
pub(super) fn prepare(deck:&Deck,path:&Path,rigid_set:&str)->Result<ExpandedModel,String>{
    let g=geometry(path)?;
    let original: BTreeMap<_,_>=deck.elements.iter().map(|e|(e.id,e)).collect();
    let mut directors:BTreeMap<u32,Director>=BTreeMap::new();
    let mut elements=Vec::new();let mut ids=Vec::new();
    let mut seen=BTreeSet::new();
    for e in &g.elements{
        if !seen.insert(e.id){return Err("Repeated expanded element".into())}
        let src=original.get(&e.id).ok_or("Expanded element missing source shell")?;
        let m=src.nodes.len()/2;
        if ![3,4].contains(&m)||e.nodes.len()!=5*m{return Err("Source/expanded element arity mismatch".into())}
        let n=&e.nodes;
        for i in 0..2*m{
            let(a,b)=if i<m{(n[i],n[m+i])}else{(n[2*m+(i-m)],n[4*m+(i-m)])};
            let d=directors.entry(src.nodes[i]).or_default();d.pair(a,b);
            if i<m{d.nodes.insert(n[3*m+i]);}
        }
        // FRD connectivity: bottom corners, top corners, bottom edge
        // mids, vertical edge mids, top edge mids. Reorder to standard
        // bottom/top corner and edge mids, then vertical edge mids.
        let ordered=n[..3*m].iter().chain(&n[4*m..5*m]).chain(&n[3*m..4*m]).copied().collect::<Vec<_>>();
        elements.push(if m==4{QuadraticSolidElement::Hex20Reduced(ordered.try_into().map_err(|_|"Hex20 arity")?)}else{QuadraticSolidElement::Wedge15(ordered.try_into().map_err(|_|"Wedge15 arity")?)});
        ids.push(e.id);
    }
    if seen.len()!=original.len(){return Err("Not all source shell elements expanded".into())}
    let mut owner=vec![None;g.coords.len()];
    for(&id,d)in &directors{for &n in &d.nodes{
        if owner[n].replace(id).is_some(){return Err("Expanded node shared by different source nodes".into())}
    }}
    if owner.iter().any(Option::is_none){return Err("Expanded node without a source director".into())}
    let fixed=deck.fixed_sets.iter().map(|name|deck.node_sets.get(name).ok_or("Missing fixed set")).collect::<Result<Vec<_>,_>>()?.into_iter().flatten().copied().collect::<BTreeSet<_>>();
    let rigid=deck.rigid.iter().find(|x|x.set==rigid_set).ok_or("Missing source rigid reference")?;
    let set=deck.node_sets.get(rigid_set).ok_or("Missing rigid shell nodes")?;
    let cap: BTreeSet<_>=set.iter().copied().collect();
    if !fixed.is_disjoint(&cap){return Err("Source fixed and rigid reference overlap".into())}
    let center=*deck.nodes.get(&rigid.reference).ok_or("Missing source reference coordinate")?;
    let arm=(cap.iter().map(|i|deck.nodes.get(i).map(|p|norm(sub(*p,center)).powi(2)).ok_or("Missing source cap node")).collect::<Result<Vec<_>,_>>()?.iter().sum::<f64>()/cap.len()as f64).sqrt();
    if !(arm>0.&&arm.is_finite()){return Err("Invalid rigid reference normalization".into())}
    let mut rows=vec![Vec::new();3*g.coords.len()];
    let mut next=6usize;
    let mut knots=0;
    for(&id,d)in &directors{
        let p=*deck.nodes.get(&id).ok_or("Missing input shell node")?;
        let knot=d.pairs.len()>1;
        if knot{knots+=1;}
        if fixed.contains(&id){
            // Source SPC constrains original mean displacement and slope;
            // expanded vertical midside is tied to the original here.
            if knot{dilation(&mut rows,d,&g,p,next)?;}else{stretch(&mut rows,d,&g,next)?;}
            next+=1;
        }else if cap.contains(&id){
            // Source RIGID BODY binds the original midsurface translation,
            // not every solid director rotation. Different directors keep
            // local rotation/stretch DOFs. Vertical mids at smooth nodes
            // remain independent, unlike prescribed displacement SPCs.
            if knot{
                for &n in &d.nodes{row_block(&mut rows,n,0,3,sub(p,center),arm);}
                next+=local_rotations(&mut rows,d,&g,p,next)?;
                dilation(&mut rows,d,&g,p,next)?;next+=1;
            }else{
                let &(a,b)=d.pairs.iter().next().ok_or("Missing smooth reference pair")?;
                for n in [a,b]{row_block(&mut rows,n,0,3,sub(p,center),arm);}
                for k in 0..3{rows[3*a+k].push((next+k,1.));rows[3*b+k].push((next+k,-1.));}
                next+=3;
                for &n in d.nodes.iter().filter(|&&n|!d.on_faces(n)){for k in 0..3{rows[3*n+k].push((next,1.));next+=1;}}
            }
        }else if knot{
            for &n in &d.nodes{for k in 0..3{rows[3*n+k].push((next+k,1.));}}
            next+=3;
            next+=local_rotations(&mut rows,d,&g,p,next)?;
            dilation(&mut rows,d,&g,p,next)?;next+=1;
        }else{
            for &n in &d.nodes{for k in 0..3{rows[3*n+k].push((next,1.));next+=1;}}
        }
    }
    Ok(ExpandedModel{model:QuadraticSolidModel{coordinates:g.coords,elements,constraint_rows:rows,reduced_dofs:next,youngs_modulus_pa:deck.material.youngs_modulus_pa,poissons_ratio:deck.material.poissons_ratio,cell_materials:vec![]},source_ids:ids,reference_dof:0,reference_arm:arm,knots})
}
pub(super) fn load(deck:&Deck,m:&ExpandedModel,rigid_set:&str,step:usize)->Result<Vec<f64>,String>{
    let rigid=deck.rigid.iter().find(|x|x.set==rigid_set).ok_or("Missing source rigid body")?;
    let mut rhs=vec![0.;m.model.reduced_dofs];
    for l in deck.steps.get(step).ok_or("Missing source load step")?{
        if !(1..=3).contains(&l.dof){return Err("Unsupported expanded source load component".into())}
        let i=m.reference_dof+l.dof-1;
        if l.node==rigid.reference{rhs[i]+=l.value;}
        else if l.node==rigid.rotation{rhs[i+3]+=l.value*0.001/m.reference_arm;}
        else{return Err("Load does not correspond to source rigid reference".into())}
    }
    Ok(rhs)
}
