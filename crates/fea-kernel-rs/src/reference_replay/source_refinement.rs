//! Conforming isoparametric subdivision of the original quadratic shell geometry.
//! A distinct Tri3 element basis; no oracle entries or altered source thickness.
use super::source_deck::{Deck,SourceMesh,SourceElement,add,scale,sub,cross};
use std::collections::{BTreeMap,BTreeSet};

fn weights(arity:usize,u:f64,v:f64)->Result<Vec<f64>,String>{
    match arity{
        8=>{
            let (r,s)=(2.*u-1.,2.*v-1.);
            let mut w=Vec::with_capacity(8);
            for (a,b) in [(-1.,-1.),(1.,-1.),(1.,1.),(-1.,1.)]{
                w.push(0.25*(1.+a*r)*(1.+b*s)*(a*r+b*s-1.));
            }
            w.extend([0.5*(1.-r*r)*(1.-s),0.5*(1.+r)*(1.-s*s),
                      0.5*(1.-r*r)*(1.+s),0.5*(1.-r)*(1.-s*s)]);
            Ok(w)
        },
        6=>{
            let(a,b,c)=(1.-u-v,u,v);
            Ok(vec![a*(2.*a-1.),b*(2.*b-1.),c*(2.*c-1.),4.*a*b,4.*b*c,4.*c*a])
        },
        _=>Err("Unsupported source quadratic shell".into())
    }
}
pub(super) fn evaluate(d:&Deck,e:&SourceElement,u:f64,v:f64)->Result<[f64;3],String>{
    let w=weights(e.nodes.len(),u,v)?;
    let mut p=[0.;3];
    for (&id,weight) in e.nodes.iter().zip(w){
        p=add(p,scale(*d.nodes.get(&id).ok_or("Missing source node")?,weight));
    }
    if p.iter().any(|x|!x.is_finite()){return Err("Nonfinite source shape map".into())}
    Ok(p)
}
// Return local edge number and forward parametric index on the oriented boundary.
fn edge_at(arity:usize,i:usize,j:usize,n:usize)->Option<(usize,usize)>{
    if j==0{return Some((0,i))}
    if arity==8{
        if i==n{return Some((1,j))}
        if j==n{return Some((2,n-i))}
        if i==0{return Some((3,n-j))}
    }else{
        if i+j==n{return Some((1,j))}
        if i==0{return Some((2,n-j))}
    }
    None
}
fn add_node(m:&mut SourceMesh,p:[f64;3])->Result<u32,String>{
    let id=u32::try_from(m.coords.len()/3).map_err(|_|"Source refinement index overflow")?;
    m.coords.extend(p);Ok(id)
}

struct Refiner<'a>{
    d:&'a Deck,m:SourceMesh,n:usize,
    edges:BTreeMap<(u32,u32),(u32,BTreeMap<usize,u32>)>,
    memberships:BTreeMap<u32,BTreeSet<String>>,
}
impl Refiner<'_>{
    fn node(&mut self,e:&SourceElement,i:usize,j:usize)->Result<u32,String>{
        let n=self.n;
        let p=evaluate(self.d,e,i as f64/n as f64,j as f64/n as f64)?;
        let corners=e.nodes.len()/2;
        if let Some((edge,k))=edge_at(e.nodes.len(),i,j,n){
            let(a,b,mid)=(e.nodes[edge],e.nodes[(edge+1)%corners],e.nodes[edge+corners]);
            if k==0{return Ok(self.m.node_map[&a])}
            if k==n{return Ok(self.m.node_map[&b])}
            let key=(a.min(b),a.max(b));
            let index=if a<b{k}else{n-k};
            let data=self.edges.entry(key).or_insert_with(||(mid,BTreeMap::new()));
            if data.0!=mid{return Err(format!("Nonconforming source edge {key:?}: distinct midsides"))}
            if let Some(&id)=data.1.get(&index){
                let q=self.m.point(id);
                if sub(q,p).iter().any(|v|v.abs()>1e-11){return Err("Shared source edge geometry mismatch".into())}
                return Ok(id)
            }
            let id=if 2*k==n{self.m.node_map[&mid]}else{
                let id=add_node(&mut self.m,p)?;
                // Inherit a boundary set iff the entire source quadratic edge belongs
                // to it. This includes both fixed and rigid-interface boundary rings.
                if let (Some(sa),Some(sb),Some(sm))=(self.memberships.get(&a),self.memberships.get(&b),self.memberships.get(&mid)){
                    for name in sa.iter().filter(|name|sb.contains(*name)&&sm.contains(*name)){
                        self.m.refined_sets.entry(name.clone()).or_default().push(id);
                    }
                }
                id
            };
            data.1.insert(index,id);
            return Ok(id)
        }
        add_node(&mut self.m,p)
    }
    fn tri(&mut self,ab:[u32;3])->Result<(),String>{
        let [a,b,c]=ab.map(|id|self.m.point(id));
        let n=cross(sub(b,a),sub(c,a));
        if n.iter().map(|v|v*v).sum::<f64>()<=f64::MIN_POSITIVE{return Err("Degenerate refined source triangle".into())}
        self.m.tris.extend(ab);Ok(())
    }
    fn element(&mut self,e:&SourceElement)->Result<(),String>{
        let n=self.n;
        let start=self.m.tris.len()/3;
        let thickness=*self.d.thicknesses.get(&e.group).ok_or("Missing source element thickness")?;
        if !thickness.is_finite()||thickness<=0.{return Err("Invalid source thickness".into())}
        let mut grid=BTreeMap::new();
        for j in 0..=n{
            for i in 0..=if e.nodes.len()==8{n}else{n-j}{
                grid.insert((i,j),self.node(e,i,j)?);
            }
        }
        let id=|i,j|grid[&(i,j)];
        if e.nodes.len()==8{
            for j in 0..n{for i in 0..n{
                let(a,b,c,d)=(id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1));
                // Checkerboard diagonals avoid a global one-sided directional bias.
                if (i+j)%2==0{self.tri([a,b,c])?;self.tri([a,c,d])?;}
                else{self.tri([a,b,d])?;self.tri([b,c,d])?;}
            }}
        }else if e.nodes.len()==6{
            for j in 0..n{for i in 0..n-j{
                self.tri([id(i,j),id(i+1,j),id(i,j+1)])?;
                if i+j+1<n{self.tri([id(i+1,j),id(i+1,j+1),id(i,j+1)])?;}
            }}
        }else{return Err("Unsupported source quadratic shell".into())}
        let end=self.m.tris.len()/3;
        self.m.thicknesses.extend(std::iter::repeat(thickness).take(end-start));
        if self.m.source_tri_ranges.insert(e.id,start..end).is_some(){return Err("Duplicate source element".into())}
        Ok(())
    }
}
impl Deck{
    /// n subdivisions per edge, with n even so that every source midside
    /// location is represented exactly. n=4 gives 32/S8R and 16/S6 Tri3.
    pub fn mesh_refined(&self,n:usize)->Result<SourceMesh,String>{
        if n<2||n%2!=0{return Err("Refinement requires an even edge subdivision >=2".into())}
        let mut m=SourceMesh{
            coords:Vec::new(),tris:Vec::new(),thicknesses:Vec::new(),
            node_map:BTreeMap::new(),source_tri_ranges:BTreeMap::new(),refined_sets:BTreeMap::new(),
        };
        let used:BTreeSet<u32>=self.elements.iter().flat_map(|e|e.nodes.iter().copied()).collect();
        for id in used{
            let n=add_node(&mut m,*self.nodes.get(&id).ok_or("Source connectivity missing node")?)?;
            m.node_map.insert(id,n);
        }
        let mut memberships=BTreeMap::<u32,BTreeSet<String>>::new();
        for (name,ids) in &self.node_sets{
            for &id in ids{memberships.entry(id).or_default().insert(name.clone());}
        }
        let mut refiner=Refiner{d:self,m,n,edges:BTreeMap::new(),memberships};
        for e in &self.elements{refiner.element(e)?;}
        Ok(refiner.m)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn shape_partition_and_linear_precision(){
        for arity in [6,8]{
            let points=if arity==8{vec![[0.,0.],[1.,0.],[1.,1.],[0.,1.],[0.5,0.],[1.,0.5],[0.5,1.],[0.,0.5]]}
                       else{vec![[0.,0.],[1.,0.],[0.,1.],[0.5,0.],[0.5,0.5],[0.,0.5]]};
            for (i,q) in points.iter().enumerate(){
                let w=weights(arity,q[0],q[1]).unwrap();
                for(j,v)in w.iter().enumerate(){assert!((v-if i==j{1.}else{0.}).abs()<1e-12);}
            }
            for(u,v)in[(0.15,0.7),(0.5,0.5),(0.25,0.45)]{
                let w=weights(arity,u,v).unwrap();
                assert!((w.iter().sum::<f64>()-1.).abs()<1e-12);
                let xy:[f64;2]=std::array::from_fn(|k|w.iter().zip(&points).map(|(a,b)|a*b[k]).sum());
                assert!((xy[0]-u).abs()<1e-12&&(xy[1]-v).abs()<1e-12);
            }
        }
    }
    #[test]
    fn mixed_edges_share_identical_parameter_orientation(){
        for n in [4,6]{
            for k in 1..n{
                assert_eq!(edge_at(8,k,0,n),Some((0,k)));
                assert_eq!(edge_at(8,n,k,n),Some((1,k)));
                assert_eq!(edge_at(8,n-k,n,n),Some((2,k)));
                assert_eq!(edge_at(8,0,n-k,n),Some((3,k)));
                assert_eq!(edge_at(6,k,0,n),Some((0,k)));
                assert_eq!(edge_at(6,n-k,k,n),Some((1,k)));
                assert_eq!(edge_at(6,0,n-k,n),Some((2,k)));
            }
        }
    }
}
