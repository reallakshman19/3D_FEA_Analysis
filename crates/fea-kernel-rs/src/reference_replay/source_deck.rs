// Test-only import of the pinned CalculiX source decks; source quantities in mm/N/MPa.
// Convert to SI and two conforming faceted Tri3 discretizations, never reference results.
use crate::shell_general::{GeneralShellConfig,GeneralShellLoad};
use crate::types::{BoundaryConstraint,MaterialProps};
use std::{collections::{BTreeMap,BTreeSet},ops::Range,path::Path};

#[derive(Debug)] pub(super) struct SourceElement {pub id:u32,pub group:String,pub nodes:Vec<u32>}
#[derive(Debug)] pub(super) struct RigidBody {pub set:String,pub reference:u32,pub rotation:u32}
#[derive(Debug)] pub(super) struct SourceLoad {pub node:u32,pub dof:usize,pub value:f64}
pub(super) struct Deck {
 pub nodes:BTreeMap<u32,[f64;3]>,pub elements:Vec<SourceElement>,
 pub node_sets:BTreeMap<String,Vec<u32>>,pub el_sets:BTreeMap<String,Vec<u32>>,
 pub thicknesses:BTreeMap<String,f64>,pub material:MaterialProps,pub fixed_sets:Vec<String>,
 pub rigid:Vec<RigidBody>,pub steps:Vec<Vec<SourceLoad>>,
}
pub(super) struct SourceMesh {
 pub coords:Vec<f64>,pub tris:Vec<u32>,pub thicknesses:Vec<f64>,
 pub node_map:BTreeMap<u32,u32>,pub source_tri_ranges:BTreeMap<u32,Range<usize>>,
 pub refined_sets:BTreeMap<String,Vec<u32>>,
}
fn parse_id(s:&str)->Result<u32,String>{s.parse().map_err(|_|format!("invalid source id {s}"))}
fn parse_value(s:&str)->Result<f64,String>{
 let n:f64=s.parse().map_err(|_|format!("invalid source value {s}"))?;
 if n.is_finite(){Ok(n)}else{Err("nonfinite source input".into())}
}
fn attr<'a>(line:&'a str,key:&str)->Option<&'a str>{
 line.split(',').skip(1).filter_map(|s|s.trim().split_once('=')).find(|(k,_)|k.trim()==key).map(|(_,v)|v.trim())
}
pub(super) fn add(a:[f64;3],b:[f64;3])->[f64;3]{std::array::from_fn(|i|a[i]+b[i])}
pub(super) fn sub(a:[f64;3],b:[f64;3])->[f64;3]{std::array::from_fn(|i|a[i]-b[i])}
pub(super) fn scale(a:[f64;3],s:f64)->[f64;3]{a.map(|x|x*s)}
pub(super) fn cross(a:[f64;3],b:[f64;3])->[f64;3]{[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}
fn dot(a:[f64;3],b:[f64;3])->f64{(0..3).map(|i|a[i]*b[i]).sum()}
fn norm(a:[f64;3])->f64{dot(a,a).sqrt()}
impl Deck{
 pub fn load(path:&Path)->Result<Self,String>{
  let source=std::fs::read_to_string(path).map_err(|e|e.to_string())?;
  Self::parse(&source)
 }
 fn parse(source:&str)->Result<Self,String>{
  let mut d=Self{nodes:BTreeMap::new(),elements:Vec::new(),node_sets:BTreeMap::new(),el_sets:BTreeMap::new(),thicknesses:BTreeMap::new(),
   // Density/yield were not supplied; no gravity or strength rows are replayed.
   material:MaterialProps{youngs_modulus_pa:0.,poissons_ratio:0.,density_kg_m3:0.,yield_strength_pa:f64::INFINITY,strength_knockdown:None},
   fixed_sets:Vec::new(),rigid:Vec::new(),steps:Vec::new()};
  let(mut card,mut group,mut n)=("", "",0);
  for line in source.lines().map(str::trim).filter(|s|!s.is_empty()&&!s.starts_with("**")){
   if line.starts_with('*'){
    card=line.split(',').next().unwrap();
    match card{
     "*ELEMENT"=>{group=attr(line,"ELSET").ok_or("element set missing")?;n=match attr(line,"TYPE"){Some("S8R")=>8,Some("S6")=>6,_=>return Err("unsupported source shell type".into())};},
     "*NSET"=>group=attr(line,"NSET").ok_or("node set missing")?,
     "*ELSET"|"*SHELL SECTION"=>group=attr(line,"ELSET").ok_or("element set missing")?,
     "*RIGID BODY"=>d.rigid.push(RigidBody{set:attr(line,"NSET").ok_or("rigid set missing")?.into(),reference:parse_id(attr(line,"REF NODE").ok_or("rigid reference missing")?)?,rotation:parse_id(attr(line,"ROT NODE").ok_or("rigid rotation missing")?)?}),
     "*STEP"=>d.steps.push(Vec::new()),
     "*CLOAD"=>{if attr(line,"OP")!=Some("NEW"){return Err("unsupported source load accumulation".into());}},
     "*HEADING"|"*NODE"|"*MATERIAL"|"*ELASTIC"|"*BOUNDARY"|"*STATIC"|"*NODE PRINT"|"*EL PRINT"|"*END STEP"=>{},
     _=>return Err(format!("unsupported source card {card}")),
    }
    continue
   }
   let v:Vec<&str>=line.split(',').map(str::trim).filter(|s|!s.is_empty()).collect();
   match card{
    "*NODE"=>{if v.len()!=4{return Err("invalid node record".into())}let p=[parse_value(v[1])?*0.001,parse_value(v[2])?*0.001,parse_value(v[3])?*0.001];if d.nodes.insert(parse_id(v[0])?,p).is_some(){return Err("duplicate source node".into())}},
    "*ELEMENT"=>{if v.len()!=n+1{return Err("invalid shell element arity".into())}d.elements.push(SourceElement{id:parse_id(v[0])?,group:group.into(),nodes:v[1..].iter().map(|x|parse_id(x)).collect::<Result<_,_>>()?});},
    "*NSET"=>{let ids=d.node_sets.entry(group.into()).or_default();for s in v{ids.push(parse_id(s)?);}},
    "*ELSET"=>{let ids=d.el_sets.entry(group.into()).or_default();for s in v{ids.push(parse_id(s)?);}},
    "*SHELL SECTION"=>{if v.len()!=1{return Err("unsupported shell section data".into())}d.thicknesses.insert(group.into(),parse_value(v[0])?*0.001);},
    "*ELASTIC"=>{if v.len()!=2{return Err("unsupported elasticity data".into())}d.material.youngs_modulus_pa=parse_value(v[0])?*1e6;d.material.poissons_ratio=parse_value(v[1])?;},
    "*BOUNDARY"=>{if v.len()!=4||v[1]!="1"||v[2]!="6"||parse_value(v[3])?!=0.{return Err("unsupported source restraint".into())}d.fixed_sets.push(v[0].into());},
    "*CLOAD"=>{if v.len()!=3{return Err("invalid CLOAD".into())}d.steps.last_mut().ok_or("CLOAD outside step")?.push(SourceLoad{node:parse_id(v[0])?,dof:parse_id(v[1])? as usize,value:parse_value(v[2])?});},
    _=>{},
   }
  }
  if d.elements.is_empty()||d.fixed_sets.is_empty()||d.steps.is_empty()||d.material.youngs_modulus_pa<=0.{return Err("incomplete source deck".into())}
  Ok(d)
 }
 pub fn mesh(&self,fine:bool)->Result<SourceMesh,String>{
  let mut m=SourceMesh{coords:Vec::new(),tris:Vec::new(),thicknesses:Vec::new(),node_map:BTreeMap::new(),source_tri_ranges:BTreeMap::new(),refined_sets:BTreeMap::new()};
  let used:BTreeSet<u32>=self.elements.iter().flat_map(|e|e.nodes.iter().take(if fine{e.nodes.len()}else{e.nodes.len()/2}).copied()).collect();
  for id in used{m.node_map.insert(id,(m.coords.len()/3) as u32);m.coords.extend(*self.nodes.get(&id).ok_or("source connectivity missing node")?);}
  for e in &self.elements{
   let start=m.tris.len()/3;
   let t=*self.thicknesses.get(&e.group).ok_or("source element thickness missing")?;
   if t<=0.{return Err("nonpositive source thickness".into())}
   let count=e.nodes.len();let n=count/2;
   let ids=e.nodes.iter().take(if fine{count}else{n}).map(|id|m.node_map[id]).collect::<Vec<_>>();
   if fine&&count==8{
    // S8R serendipity shape functions at (0,0); no invented geometry.
    let mut p=[0.;3];for (i,id) in e.nodes.iter().enumerate(){p=add(p,scale(self.nodes[id],if i<4{-0.25}else{0.5}));}
    let center=(m.coords.len()/3) as u32;m.coords.extend(p);
    let loop_ids=[ids[0],ids[4],ids[1],ids[5],ids[2],ids[6],ids[3],ids[7]];
    for i in 0..8{m.tris.extend([loop_ids[i],loop_ids[(i+1)%8],center]);}
   }else if fine&&count==6{
    let a=&ids;m.tris.extend([a[0],a[3],a[5],a[3],a[1],a[4],a[5],a[4],a[2],a[3],a[4],a[5]]);
   }else if n==4{m.tris.extend([ids[0],ids[1],ids[2],ids[0],ids[2],ids[3]]);}
   else if n==3{m.tris.extend(ids);}else{return Err("unsupported triangle conversion".into())}
   let end=m.tris.len()/3;
   m.thicknesses.extend(std::iter::repeat(t).take(end-start));
   if m.source_tri_ranges.insert(e.id,start..end).is_some(){return Err("duplicate source element".into())}
  }
  Ok(m)
 }
 pub fn config(&self,m:&SourceMesh,step:usize)->Result<GeneralShellConfig,String>{
  let mut constraints=Vec::new();for name in &self.fixed_sets{constraints.push(BoundaryConstraint::Fixed{node_indices:m.set_nodes(self,name)?});}
  for r in &self.rigid{constraints.push(BoundaryConstraint::RigidRing{node_indices:m.set_nodes(self,&r.set)?});}
  let mut loads=Vec::new();
  for l in self.steps.get(step).ok_or("source step missing")?{
   if !(1..=6).contains(&l.dof){return Err("source CLOAD dof invalid".into())}
   if let Some(r)=self.rigid.iter().find(|r|r.reference==l.node||r.rotation==l.node){
    if l.dof>3{return Err("unsupported rigid reference CLOAD dof".into())}
    let seg=m.ring_edges(self,&r.set)?;
    let c=m.edge_centroid(&seg)?;
    let mut f=[0.;3];let mut mom=[0.;3];
    if l.node==r.rotation{mom[l.dof-1]=l.value*0.001;}
    else{f[l.dof-1]=l.value;mom=cross(sub(*self.nodes.get(&r.reference).ok_or("missing rigid reference")?,c),f);}
    loads.push(GeneralShellLoad::ForceAndMoment{surface_tris:Vec::new(),edge_segments:seg,force_n:f,moment_nm:mom});
   }else if l.dof<=3{
    let mut f=[0.;3];f[l.dof-1]=l.value;
    loads.push(GeneralShellLoad::PointForce{node_index:*m.node_map.get(&l.node).ok_or("load node missing on triangulation")?,force_n:f});
   }else{
    let mut moment_nm=[0.;3];moment_nm[l.dof-4]=l.value*0.001;
    loads.push(GeneralShellLoad::PointMoment{node_index:*m.node_map.get(&l.node).ok_or("moment node missing on triangulation")?,moment_nm});
   }
  }
  Ok(GeneralShellConfig{default_thickness_m:*m.thicknesses.first().ok_or("empty mesh")?,element_thicknesses_m:Some(m.thicknesses.clone()),material:self.material.clone(),constraints,loads})
 }
}
impl SourceMesh{
 pub fn point(&self,i:u32)->[f64;3]{let o=i as usize*3;[self.coords[o],self.coords[o+1],self.coords[o+2]]}
 pub fn set_nodes(&self,d:&Deck,name:&str)->Result<Vec<u32>,String>{
  let mut nodes:BTreeSet<u32>=d.node_sets.get(name).ok_or("missing source set")?.iter().filter_map(|x|self.node_map.get(x).copied()).collect();
  if let Some(extra)=self.refined_sets.get(name){nodes.extend(extra.iter().copied());}
  if nodes.len()<3{return Err(format!("source set {name} too small for native mesh"))}Ok(nodes.into_iter().collect())
 }
 pub fn ring_edges(&self,d:&Deck,name:&str)->Result<Vec<u32>,String>{
  let nodes:BTreeSet<u32>=self.set_nodes(d,name)?.into_iter().collect();let mut count=BTreeMap::<(u32,u32),usize>::new();
  for t in self.tris.chunks_exact(3){for (a,b) in [(t[0],t[1]),(t[1],t[2]),(t[2],t[0])]{if nodes.contains(&a)&&nodes.contains(&b){*count.entry((a.min(b),a.max(b))).or_default()+=1;}}}
  let mut deg=BTreeMap::<u32,usize>::new();let mut edges=Vec::new();
  for ((a,b),n) in count{if n==1{edges.extend([a,b]);*deg.entry(a).or_default()+=1;*deg.entry(b).or_default()+=1;}}
  if deg.len()!=nodes.len()||edges.is_empty(){return Err(format!("source {name} is not a fully covered conformal boundary edge graph"))}Ok(edges)
 }
 fn edge_centroid(&self,edges:&[u32])->Result<[f64;3],String>{
  let(mut c,mut l)=([0.;3],0.);for e in edges.chunks_exact(2){let a=self.point(e[0]);let b=self.point(e[1]);let len=norm(sub(a,b));c=add(c,scale(add(a,b),0.5*len));l+=len;}
  if l<=0.{return Err("empty ring length".into())}Ok(scale(c,1./l))
 }
 pub fn centroid(&self,d:&Deck,name:&str)->Result<[f64;3],String>{
  let ids=self.set_nodes(d,name)?;Ok(scale(ids.iter().fold([0.;3],|a,i|add(a,self.point(*i))),1./ids.len() as f64))
 }
 pub fn rigid_fit(&self,d:&Deck,name:&str,u:&[f32])->Result<([f64;3],[f64;3],f64),String>{
  let ids=self.set_nodes(d,name)?;if u.len()!=self.coords.len(){return Err("native displacement length mismatch".into())}
  let c=self.centroid(d,name)?;
  let disp=|i:u32|{let j=i as usize*3;[u[j] as f64,u[j+1] as f64,u[j+2] as f64]};
  let v=scale(ids.iter().fold([0.;3],|a,i|add(a,disp(*i))),1./ids.len() as f64);
  let(mut a,mut b)=([[0.;3];3],[0.;3]);
  for i in &ids{let r=sub(self.point(*i),c);b=add(b,cross(r,sub(disp(*i),v)));let d2=dot(r,r);for j in 0..3{for k in 0..3{a[j][k]+=(if j==k{d2}else{0.})-r[j]*r[k];}}}
  let w=crate::surface::solve_sym3_pinv(a,b);
  let error=(ids.iter().map(|i|dot(sub(sub(disp(*i),v),cross(w,sub(self.point(*i),c))),sub(sub(disp(*i),v),cross(w,sub(self.point(*i),c))))).sum::<f64>()/ids.len() as f64).sqrt();
  Ok((v,w,error))
 }
}
