// Source-specific test-only recovery from actual pinned S8R/S6 deck topology,
// converted to the native Tri3/CST-DKT formulation. No stored expectation enters
// a solve. Reference gauges are distinct from production nozzle toe gauges.
// Source: LAFEA 9969499ef30a2cdacb72538f14665091cde3c36f
// tools/calculix/cases/{nozzle,tee}.mjs, lib/read.mjs; src/app/lafea/nozzle-shell.js.
use super::{change,row,source_deck::{Deck,SourceMesh}};
use crate::shell_general::{solve_general_shell,solve_general_shell_with_formulation,ShellFormulation,GeneralShellOutput};
use std::path::Path;

#[derive(Clone)]
pub(super) struct GaugePoint{pub d:f64,pub out:[f64;2],pub inner:[f64;2]}
fn sub(a:[f64;3],b:[f64;3])->[f64;3]{std::array::from_fn(|k|a[k]-b[k])}
fn cross(a:[f64;3],b:[f64;3])->[f64;3]{[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}
fn point(mesh:&SourceMesh,id:u32)->[f64;3]{std::array::from_fn(|k|mesh.coords[id as usize*3+k])}
fn components(s:&[f32],theta:f64)->[f64;2]{
 let(c,h)=(theta.cos(),theta.sin());
 // Native order xx, yy, zz, xy, yz, zx; source hoop in YZ plane.
 [1e-6*(c*c*s[1] as f64+h*h*s[2] as f64-2.*c*h*s[4] as f64),1e-6*s[0] as f64]
}
pub(super) fn mean_profile(mut points:Vec<GaugePoint>,merge:f64)->Vec<GaugePoint>{
 points.sort_by(|a,b|a.d.total_cmp(&b.d));let mut rows=Vec::new();let mut i=0;
 while i<points.len(){
  let mut j=i+1;while j<points.len()&&points[j].d-points[i].d<=merge{j+=1;}
  let n=(j-i)as f64;let mut p=GaugePoint{d:0.,out:[0.;2],inner:[0.;2]};
  for q in &points[i..j]{p.d+=q.d/n;for k in 0..2{p.out[k]+=q.out[k]/n;p.inner[k]+=q.inner[k]/n;}}
  rows.push(p);i=j;
 }
 rows
}
pub(super) fn at(rows:&[GaugePoint],d:f64,skin:usize,component:usize)->Result<f64,String>{
 if rows.len()<2{return Err(format!("Fewer than two signed native centroid samples for source gauge {d} m."));}
 if d<rows[0].d||d>rows.last().unwrap().d{return Err(format!("Source gauge {d} m outside native centroid support [{}, {}] m.",rows[0].d,rows.last().unwrap().d));}
 for p in rows.windows(2){let(a,b)=(&p[0],&p[1]);if a.d<=d&&d<=b.d&&b.d>a.d{
  let value=|x:&GaugePoint|if skin==0{x.out[component]}else{x.inner[component]};
  return Ok(value(a)+(value(b)-value(a))*(d-a.d)/(b.d-a.d));
 }}
 Err("No two enclosing native samples for source gauge.".into())
}
/** Source READ element strips, source chart distance, native signed centroid
 * stresses. Outer and inner identified by physical shell normal, not winding
 * assumptions. Candidate uses its own stress recovery, not CalculiX stresses. */
fn profile(deck:&Deck,mesh:&SourceMesh,result:&GeneralShellOutput,r:f64,xc:f64,axis:char,start:f64,thickness:f64,merge:f64,region:Option<(f64,f64)>)->Result<Vec<GaugePoint>,String>{
 let ids=deck.el_sets.get("READ").ok_or("Source READ element set absent.")?;
 let ts=&result.element_surface_tensors_f32;
 if ts.iter().any(|a|a.len()!=mesh.tris.len()*2){return Err("Native raw element stress tensor length mismatch.".into());}
 let mut points=Vec::new();
 for id in ids{
  let range=mesh.source_tri_ranges.get(id).ok_or("Source element to native triangles map absent.")?;
  for i in range.clone(){
   if (mesh.thicknesses[i]-thickness).abs()>1e-9{continue;}
   let[a,b,c]=std::array::from_fn(|k|point(mesh,mesh.tris[3*i+k]));
   let p:[f64;3]=std::array::from_fn(|k|(a[k]+b[k]+c[k])/3.);
   let theta=p[1].atan2(p[2]);let(s,x)=(r*theta,p[0]-xc);
   let(u,v)=match axis{'A'=>(-x,s),'B'=>(x,s),'C'=>(-s,x),'D'=>(s,x),_=>return Err("Invalid source axis.".into())};
   if u<=3.*v.abs(){continue;}
   let d=s.hypot(x)-start;
   let n=cross(sub(b,a),sub(c,a));let sign=n[1]*p[1]+n[2]*p[2];
   if sign==0.{continue;}
   let out=if sign<0.{1}else{0};let inner=1-out;
   let o=components(&ts[out][6*i..6*i+6],theta);let b=components(&ts[inner][6*i..6*i+6],theta);
   if o.iter().chain(b.iter()).all(|z|z.is_finite()){points.push(GaugePoint{d,out:o,inner:b});}
  }
 }
 let rows=mean_profile(points,merge);
 Ok(rows.into_iter().filter(|p|region.map(|(a,b)|p.d>a&&p.d<b).unwrap_or(true)).collect())
}
pub(super) fn set<'a>(deck:&'a Deck,name:&str)->Result<&'a [u32],String>{deck.node_sets.get(name).map(Vec::as_slice).filter(|s|!s.is_empty()).ok_or_else(||format!("Source node set {name} absent."))}
pub(super) fn mean_node(deck:&Deck,name:&str)->Result<[f64;3],String>{
 let ids=set(deck,name)?;let mut p=[0.;3];
 for id in ids{let n=deck.nodes.get(id).ok_or("Source node missing.")?;for k in 0..3{p[k]+=n[k]/ids.len() as f64;}}
 Ok(p)
}
pub(super) fn wall(deck:&Deck,key:&str)->Result<f64,String>{deck.thicknesses.get(key).copied().ok_or_else(||format!("Source wall {key} absent."))}
fn nozzle_geometry(deck:&Deck)->Result<(f64,f64,f64,f64,f64),String>{
 let edge=set(deck,"EDGE")?;let xc=(mean_node(deck,"END0")?[0]+mean_node(deck,"ENDL")?[0])/2.;
 let mut r=0.;for id in edge{let p=deck.nodes.get(id).ok_or("Missing source edge node.")?;r+=p[1].hypot(p[2])/edge.len() as f64;}
 let mut r0=0.;for id in edge{let p=&deck.nodes[id];r0+=(r*p[1].atan2(p[2])).hypot(p[0]-xc)/edge.len() as f64;}
 let t=wall(deck,"PIPE")?;
 // At the exact axis of the source app's default polar square: patchFactor
 // 2.5, rings 10, grading 1.7; ROUND_FE_OPTIONS overrides only plugFactor 10.
 let ring=|k:f64|1.5*r0*(k/10.).powf(1.7);
 let d1=ring(1.)/2.;let d2=(ring(1.)+ring(2.))/2.;
 if !(r0>0.&&t>0.&&r>r0&&d1>0.&&d2>d1&&(wall(deck,"PLUG")?/t-10.).abs()<1e-8){return Err("Source nozzle geometry/10T plug did not match.".into());}
 Ok((r,xc,r0,d1,d2))
}
fn nozzle_solution(deck:&Deck,fine:bool,step:usize)->Result<[Result<f64,String>;5],String>{
 let(r,xc,r0,d1,d2)=nozzle_geometry(deck)?;
 let mesh=deck.mesh(fine)?;let cfg=deck.config(&mesh,step)?;
 let result=solve_general_shell(&mesh.coords,&mesh.tris,&cfg)?;
 let edge=set(deck,"EDGE")?;let(mut numerator,mut denominator)=(0.,0.);
 // Reproduce the source EDGE estimator on actual supplied nodes, without
 // changing lever arms by introducing synthetic samples from refinement.
 for id in edge{if let Some(&i)=mesh.node_map.get(id){
  let p=deck.nodes.get(id).ok_or("Native EDGE position absent.")?;
  let w=result.nodal_disp_f32[3*i as usize+2] as f64;
  let arm=match step{0=>1.,1=>p[1],2=>p[0]-xc,_=>return Err("Invalid source nozzle load step".into())};
  numerator+=w*arm;denominator+=arm*arm;
 }}
 // SI w/arm gives radians for Mc/Ml; w in metres for P. Report mrad/mm.
 let movement=if denominator>0.{Ok(1000.*numerator/denominator)}else{Err("Native EDGE displacements or lever arms absent.".into())};
 let axis=if step==2{'A'}else{'C'};
 let rows=profile(deck,&mesh,&result,r,xc,axis,r0,wall(deck,"PIPE")?,0.005*wall(deck,"PIPE")?,None)?;
 let extrapolate=|skin,component|->Result<f64,String>{
  let(a,b)=(at(&rows,d1,skin,component)?,at(&rows,d2,skin,component)?);
  Ok(a-(b-a)*d1/(d2-d1))
 };
 Ok([movement,extrapolate(0,0),extrapolate(0,1),extrapolate(1,0),extrapolate(1,1)])
}
fn nozzle_force(deck:&Deck,fine:bool)->Result<[Result<f64,String>;5],String>{nozzle_solution(deck,fine,0)}
fn nozzle_mc(deck:&Deck,fine:bool)->Result<[Result<f64,String>;5],String>{nozzle_solution(deck,fine,1)}
fn nozzle_ml(deck:&Deck,fine:bool)->Result<[Result<f64,String>;5],String>{nozzle_solution(deck,fine,2)}
fn trunnion_stress(deck:&Deck,fine:bool)->Result<[Result<f64,String>;6],String>{
 let xc=(mean_node(deck,"END0")?[0]+mean_node(deck,"ENDL")?[0])/2.;
 let pipe=set(deck,"END0")?;let mut r=0.;
 for id in pipe{let p=deck.nodes.get(id).ok_or("Missing pipe end node.")?;r+=p[1].hypot(p[2])/pipe.len() as f64;}
 let cap=set(deck,"CAP")?;let mut rt=0.;
 for id in cap{let p=deck.nodes.get(id).ok_or("Missing cap node.")?;rt+=(p[0]-xc).hypot(p[1])/cap.len() as f64;}
 let(t,tp,tw)=(wall(deck,"PIPE")?,wall(deck,"PAD")?,wall(deck,"TUBE")?);
 if !(r>rt&&tp>t&&tw>0.){return Err("Source EX carrier geometry did not match.".into());}
 let toe=tw/2.;let merge=0.02*t.min(tw);
 let n=if fine{4}else{2};
 let mesh=deck.mesh_refined(n)?;
 let mut values=Vec::new();
 // Actual source .inp steps ML, MC, MT, FA; governing axes A, D, C.
 for (step,axis,component) in [(3,'C',0),(0,'A',1),(1,'D',0)]{
  let pair=(||->Result<[f64;2],String>{
   let result=solve_general_shell_with_formulation(&mesh.coords,&mesh.tris,&deck.config(&mesh,step)?,ShellFormulation::MindlinEdge{shear_correction:5./6.})?;
   let start=if axis=='A'{rt}else{r*(rt/r).asin()};
   let mut points=Vec::new();
   for sample in super::source_gauss::samples(deck,&mesh,&result,n,tp)?{
    let p=sample.position;
    let theta=p[1].atan2(p[2]);let(s,x)=(r*theta,p[0]-xc);
    let(u,v)=match axis{'A'=>(-x,s),'C'=>(-s,x),'D'=>(s,x),_=>return Err("Invalid source axis.".into())};
    if u<=3.*v.abs(){continue}
    points.push(GaugePoint{d:s.hypot(x)-start,out:components(&sample.out,theta),inner:components(&sample.inner,theta)});
   }
   let rows:Vec<_>=mean_profile(points,merge).into_iter().filter(|p|p.d>toe-0.02*tp&&p.d<toe+1.6*tp).collect();
   let extrapolate=|skin|->Result<f64,String>{Ok(1.67*at(&rows,toe+0.4*tp,skin,component)?-0.67*at(&rows,toe+tp,skin,component)?)};
   Ok([extrapolate(0)?,extrapolate(1)?])
  })();
  match pair{Ok([outer,inner])=>values.extend([Ok(outer),Ok(inner)]),Err(e)=>values.extend([Err(e.clone()),Err(e)])}
 }
 values.try_into().map_err(|_|"Unexpected EX row count.".into())
}
fn solve_pair<const N:usize>(root:&Path,case:&str,calc:fn(&Deck,bool)->Result<[Result<f64,String>;N],String>)->(Result<[Result<f64,String>;N],String>,Result<[Result<f64,String>;N],String>){
 let deck=Deck::load(&root.join(case).join("model.inp"));
 match deck{Ok(d)=>(calc(&d,false),calc(&d,true)),Err(e)=>(Err(e.clone()),Err(e))}
}
fn recovered<const N:usize>(c:&Result<[Result<f64,String>;N],String>,f:&Result<[Result<f64,String>;N],String>,i:usize,note:&str)->Result<(f64,Option<f64>,String),String>{
 let v=f.as_ref().map_err(|e|e.clone())?[i].clone()?;
 let d=c.as_ref().ok().and_then(|a|a[i].as_ref().ok()).and_then(|a|change(*a,v));
 Ok((v,d,note.to_string()))
}
pub(super) fn append_stress_measurements(root:&Path,measurements:&mut Vec<String>,expanded_ex:bool){
 let(c,f)=solve_pair(root,"nozzle",nozzle_force);
 let note="Actual pinned gamma48 10T plug; exact source EDGE push / first-two app polar-ring mean distances; READ strip native signed Tri3 centroid profiles; corner-only vs all-node subdivision. Candidate and source shell formulations differ.";
 for(i,id)in["P:move","P:Cu:circumferential","P:Cu:longitudinal","P:Cl:circumferential","P:Cl:longitudinal"].iter().enumerate(){
  measurements.push(row("nozzle",id,if i==0{"mm"}else{"MPa"},"native source plug P",recovered(&c,&f,i,note)));
 }
 // The load directions and magnitudes are read from pinned CLOAD steps:
 // +Mc about global X and -Ml about global Y applied through actual rotations.
 for(load,axis,calc)in[("Mc","C",nozzle_mc as fn(&Deck,bool)->Result<[Result<f64,String>;5],String>),("Ml","A",nozzle_ml)]{
  let(c,f)=solve_pair(root,"nozzle",calc);
  let note="Actual pinned gamma48 10T plug and independent centre CLOAD rotational DOF; signed source EDGE tilt (mrad); same first-two polar-ring distances and signed READ centroid recovery as P. Corner-only vs all-node subdivision; formulations differ.";
  measurements.push(row("nozzle",&format!("{load}:move"),"mrad","native source plug point moment",recovered(&c,&f,0,note)));
  for (i,(skin,component)) in [("u","circumferential"),("u","longitudinal"),("l","circumferential"),("l","longitudinal")].iter().enumerate(){
   measurements.push(row("nozzle",&format!("{load}:{axis}{skin}:{component}"),"MPa","native source plug point moment",recovered(&c,&f,i+1,note)));
  }
 }
 if expanded_ex{return}
 let(c,f)=solve_pair(root,"trunnion-example",trunnion_stress);
 let note="Actual pinned trunnion EX corroded pipe + pad, exact WELD toe and 0.4/1.0(T+pad) source gauge distances; READ strip exact S8R in-plane Gauss coordinates using native quadrature surface recovery from the same explicitly selected MindlinEdge thick shell. Source midsides vs isoparametric quarter-edge subdivision, source and candidate formulations differ.";
 for(i,id)in["EX:FA:Cu","EX:FA:Cl","EX:ML:Au","EX:ML:Al","EX:MC:Du","EX:MC:Dl"].iter().enumerate(){
  measurements.push(row("trunnion",id,"MPa","native EX WELD source gauge",recovered(&c,&f,i,note)));
 }
}
