//! Strict parser for internally generated NX04 physical decks only.
//! Native and WASM use this identical input and constraint transformation.
use crate::solid_shell_quadratic::{QuadraticSolidElement,QuadraticSolidModel};
use std::collections::{BTreeMap,BTreeSet};
pub struct QuadraticCadInput {
 pub model:QuadraticSolidModel,pub load:Vec<f64>,pub element_ids:Vec<usize>,pub fixed_dofs:Vec<usize>,
 pub nodal_loads:Vec<[f64;3]>,
}
pub fn parse_quadratic_cad_deck(text:&str)->Result<QuadraticCadInput,String>{
 if text.len()>24*1024*1024{return Err("Quadratic deck exceeds bounded input size".into())}
 let mut xyz=Vec::<[f64;3]>::new();let mut els=Vec::new();let mut ids=Vec::new();let mut conn=Vec::new();let mut fixed=BTreeSet::new();
 let mut tied:BTreeMap<usize,Vec<(usize,f64)>>=BTreeMap::new();let mut terms=0;let mut equation=Vec::<(usize,f64)>::new();let mut loads=Vec::<(usize,usize,f64)>::new();
 let(mut mode,mut typ)=("",0);let mut ei=0;
 let(mut elset,mut matname)=(String::new(),String::new());let mut cell_sets=Vec::new();
 let mut materials=BTreeMap::<String,(f64,f64)>::new();let mut sections=BTreeMap::<String,String>::new();
 for (line,l) in text.lines().enumerate(){
  let l=l.trim();if l.starts_with("**")||l.is_empty(){continue}
  let err=|s:&str|format!("Quadratic deck line {}: {s}",line+1);
  if l.starts_with('*'){
   if !conn.is_empty()||terms!=0{return Err(err("incomplete cell or equation"))}
   mode=l.split(',').next().unwrap_or("");
   let field=|key:&str|->Result<String,String>{l.split(',').skip(1).find_map(|part|part.trim().strip_prefix(key)).filter(|v|!v.is_empty()).map(str::to_owned).ok_or_else(||err("required named card field"))};
   if mode=="*MATERIAL"{matname=field("NAME=")?;}
   if mode=="*SOLID SECTION"{let set=field("ELSET=")?;let mat=field("MATERIAL=")?;if sections.insert(set,mat).is_some(){return Err(err("duplicate solid section"))}}
   if mode=="*ELEMENT"{elset=field("ELSET=")?;typ=if l.contains("TYPE=C3D20R"){20}else if l.contains("TYPE=C3D15"){15}else{return Err(err("unsupported cell"))};}
   if !["*HEADING","*NODE","*ELEMENT","*ELASTIC","*MATERIAL","*SOLID SECTION","*BOUNDARY","*EQUATION","*STEP","*STATIC","*CLOAD","*NODE PRINT","*NODE FILE","*EL FILE","*END STEP","*NSET"].contains(&mode){return Err(err("unsupported keyword"));}
   continue
  }
  let f:Vec<_>=l.split(',').filter(|v|!v.trim().is_empty()).map(str::trim).collect();
  let n=|i:usize|f.get(i).and_then(|v|v.parse::<usize>().ok()).ok_or_else(||err("invalid integer"));
  let v=|i:usize|f.get(i).and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).ok_or_else(||err("invalid finite number"));
  let zero=|i:usize|n(i)?.checked_sub(1).ok_or_else(||err("expected positive id"));
  let dof=|i:usize,j:usize|->Result<usize,String>{let k=zero(j)?;if k>=3{return Err(err("DOF outside 1..3"))}zero(i)?.checked_mul(3).and_then(|x|x.checked_add(k)).ok_or_else(||err("DOF overflow"))};
  match mode{
   "*NODE"=>{if f.len()!=4||n(0)?!=xyz.len()+1||xyz.len()>=60002{return Err(err("invalid sequential node or node budget"))}xyz.push([v(1)?,v(2)?,v(3)?]);}
   "*ELEMENT"=>{let a=if conn.is_empty(){ei=n(0)?;1}else{0};for j in a..f.len(){conn.push(zero(j)?);}
    if conn.len()>typ{return Err(err("too many cell nodes"))}if conn.len()==typ{if ei==0||conn.iter().copied().collect::<BTreeSet<_>>().len()!=typ{return Err(err("invalid cell connectivity"))}
      els.push(if typ==20{QuadraticSolidElement::Hex20Reduced(conn.as_slice().try_into().map_err(|_|err("bad hex"))?)}else{QuadraticSolidElement::Wedge15(conn.as_slice().try_into().map_err(|_|err("bad wedge"))?)});ids.push(ei);cell_sets.push(elset.clone());conn.clear();}
   }
   "*ELASTIC"=>{if matname.is_empty()||f.len()!=2||materials.insert(matname.clone(),(v(0)?,v(1)?)).is_some(){return Err(err("unique named isotropic material required"))}}
   "*BOUNDARY"=>{if f.len()!=4||n(1)?<1||n(2)?>3||n(1)?>n(2)?||v(3)?!=0.{return Err(err("only zero translational boundary supported"))}let first=dof(0,1)?;for k in 0..=n(2)?-n(1)?{fixed.insert(first+k);}}
   "*EQUATION"=>{
    if f.len()==1{if terms!=0||!equation.is_empty(){return Err(err("unfinished equation"))}terms=n(0)?;if !(2..=9).contains(&terms){return Err(err("equation size outside 2..9"))}}
    else{
     if terms==0||f.len()%3!=0{return Err(err("invalid equation terms"))}for j in (0..f.len()).step_by(3){equation.push((dof(j,j+1)?,v(j+2)?));}
     if equation.len()>terms{return Err(err("equation overflow"))}
     if equation.len()==terms{let(slave,coeff)=equation[0];if coeff!=1.{return Err(err("slave coefficient must be one"))}let mut seen=BTreeSet::from([slave]);let mut masters=vec![];
      for &(m,w) in &equation[1..]{if !seen.insert(m)||w==0.{return Err(err("duplicate or zero equation term"))}masters.push((m,-w));}
      if tied.insert(slave,masters).is_some(){return Err(err("duplicate slave"))}equation.clear();terms=0;
     }
    }
   }
   "*CLOAD"=>{if f.len()!=3{return Err(err("bad CLOAD"))}let k=dof(0,1)?;loads.push((k/3,k%3,v(2)?));}
   "*HEADING"|"*NSET"|"*NODE PRINT"|"*NODE FILE"|"*EL FILE"=>{},
   _=>return Err(err("unexpected data card")),
  }
 }
 let nn=xyz.len();if nn==0||els.is_empty()||fixed.is_empty()||loads.is_empty()||materials.is_empty()||terms!=0||!conn.is_empty()||!equation.is_empty(){return Err("Incomplete quadratic CAD deck".into())}
 if ids.iter().copied().collect::<BTreeSet<_>>().len()!=ids.len()||ids.iter().any(|i|*i>ids.len())||fixed.iter().any(|i|*i>=nn*3)||els.iter().flat_map(|x|x.nodes()).any(|i|*i>=nn){return Err("Invalid card ids or geometry".into())}
 let mut rows=vec![vec![];nn*3];let mut nd=0;
 for i in 0..nn*3{if !fixed.contains(&i)&&!tied.contains_key(&i){rows[i].push((nd,1.));nd+=1;}}
 for(&slave,masters)in &tied{
  if slave>=rows.len()||fixed.contains(&slave){return Err("Fixed or out-of-range slave".into())}let mut row=vec![];
  for &(master,weight)in masters{if master>=rows.len()||fixed.contains(&master)||tied.contains_key(&master)||rows[master].len()!=1{return Err("Invalid or cyclic master".into())}row.push((rows[master][0].0,weight));}rows[slave]=row;
 }
 let mut f=vec![0.;nd];let mut nodal_loads=vec![[0.;3];nn];
 for &(i,k,x)in &loads{if i>=nn||k>=3||rows[3*i+k].len()!=1||rows[3*i+k][0].1!=1.||tied.contains_key(&(3*i+k)){return Err("CLOAD must target active independent DOF".into())}f[rows[3*i+k][0].0]+=x;nodal_loads[i][k]+=x;if !f[rows[3*i+k][0].0].is_finite(){return Err("Nonfinite aggregate load".into())}}
 let cell_materials:Vec<_>=cell_sets.iter().map(|set|sections.get(set).and_then(|m|materials.get(m)).copied().ok_or_else(||format!("Missing material assignment for cell set {set}"))).collect::<Result<_,_>>()?;
 let(e,nu)=cell_materials[0];
 let cell_materials=if cell_materials.iter().all(|x|*x==(e,nu)){vec![]}else{cell_materials};
 let model=QuadraticSolidModel{coordinates:xyz,elements:els,constraint_rows:rows,reduced_dofs:nd,youngs_modulus_pa:e,poissons_ratio:nu,cell_materials};
 Ok(QuadraticCadInput{model,load:f,element_ids:ids,fixed_dofs:fixed.into_iter().collect(),nodal_loads})
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn malformed_decks_refuse_without_panic(){for d in ["","*NODE\n0,1,2,3","*BOUNDARY\n0,1,3,0","*ELEMENT, TYPE=C3D27\n","*NODE\n1,NaN,0,0","*EQUATION\n2\n1,1,1\n*STEP","*CLOAD\n1,4,2","*DLOAD\n1,P,10"]{assert!(parse_quadratic_cad_deck(d).is_err(),"{d}");}}
}
