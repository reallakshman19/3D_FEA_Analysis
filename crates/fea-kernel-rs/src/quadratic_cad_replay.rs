//! Native replay of the exact browser-exported INP. No reference output enters assembly.
use crate::solid_shell_quadratic::{QuadraticSolidElement,QuadraticSolidModel,solve_quadratic_solid};
use std::{collections::{BTreeMap,BTreeSet},fs,path::Path};
#[test]
#[ignore="requires actual browser-authored quadratic INP"]
fn quadratic_cad_replay(){
 let p=std::env::var("G3D_QUADRATIC_INP").expect("actual browser deck required");
 let text=fs::read_to_string(&p).unwrap();
 let mut xyz=Vec::<[f64;3]>::new();let mut els=Vec::new();let mut conn=Vec::new();let mut fixed=BTreeSet::new();let mut tied:BTreeMap<usize,Vec<(usize,f64)>>=BTreeMap::new();let mut equation_terms=0;let mut equation=Vec::<(usize,f64)>::new();let mut loads=Vec::<(usize,usize,f64)>::new();
 let(mut mode,mut typ,mut e,mut nu)=("",0,0.,0.);
 for l in text.lines(){
  if l.starts_with("**")||l.trim().is_empty(){continue}
  if l.starts_with('*'){assert!(conn.is_empty(),"incomplete cell");mode=l.split(',').next().unwrap();if mode=="*ELEMENT"{typ=if l.contains("TYPE=C3D20R"){20}else if l.contains("TYPE=C3D15"){15}else{panic!("unsupported cell")};}
   continue
  }
  let f:Vec<_>=l.split(',').filter(|v|!v.trim().is_empty()).map(str::trim).collect();
  let n=|i:usize|f[i].parse::<usize>().unwrap();let v=|i:usize|f[i].parse::<f64>().unwrap();
  match mode{
   "*NODE"=>{assert_eq!(n(0),xyz.len()+1);xyz.push([v(1),v(2),v(3)]);}
   "*ELEMENT"=>{let a=if conn.is_empty(){1}else{0};conn.extend(f[a..].iter().map(|x|x.parse::<usize>().unwrap()-1));
    if conn.len()==typ{els.push(if typ==20{QuadraticSolidElement::Hex20Reduced(conn.clone().try_into().unwrap())}else{QuadraticSolidElement::Wedge15(conn.clone().try_into().unwrap())});conn.clear();}
   }
   "*ELASTIC"=>{e=v(0);nu=v(1);}
   "*BOUNDARY"=>{assert!(n(1)>=1&&n(2)<=3&&n(1)<=n(2)&&v(3)==0.);for k in n(1)..=n(2){fixed.insert(3*(n(0)-1)+k-1);}}
   "*EQUATION"=>{
    if f.len()==1{assert_eq!(equation_terms,0);assert!(equation.is_empty());equation_terms=n(0);assert!((2..=7).contains(&equation_terms));}
    else{
     assert!(equation_terms>0&&f.len()%3==0);
     for j in (0..f.len()).step_by(3){assert!(n(j)>=1&&(1..=3).contains(&n(j+1))&&v(j+2).is_finite());equation.push((3*(n(j)-1)+n(j+1)-1,v(j+2)));}
     assert!(equation.len()<=equation_terms);
     if equation.len()==equation_terms{
      let (slave,coeff)=equation[0];assert_eq!(coeff,1.);let mut seen=BTreeSet::from([slave]);
      let masters=equation[1..].iter().map(|&(m,v)|{assert!(seen.insert(m)&&v!=0.);(m,-v)}).collect();
      assert!(tied.insert(slave,masters).is_none());equation.clear();equation_terms=0;
     }
    }
   }

   "*CLOAD"=>loads.push((n(0)-1,n(1)-1,v(2))),
   _=>{}
  }
 }
 assert!(!xyz.is_empty()&&!els.is_empty()&&!fixed.is_empty()&&!loads.is_empty());
 assert!(xyz.len()<=60002&&equation_terms==0&&equation.is_empty());
 let mut rows=vec![vec![];xyz.len()*3];let mut nd=0;
 for i in 0..xyz.len()*3{if !fixed.contains(&i)&&!tied.contains_key(&i){rows[i].push((nd,1.));nd+=1;}}
 for (&slave,masters) in &tied{assert!(slave<rows.len()&&!fixed.contains(&slave));let mut row=Vec::new();for &(master,weight) in masters{assert!(master<rows.len()&&slave!=master&&!fixed.contains(&master)&&!tied.contains_key(&master));assert_eq!(rows[master].len(),1);row.push((rows[master][0].0,weight));}rows[slave]=row;}

 let mut f=vec![0.;nd];for &(i,k,x) in &loads{let ix=rows[3*i+k][0].0;f[ix]+=x;}
 let m=QuadraticSolidModel{coordinates:xyz,elements:els,constraint_rows:rows,reduced_dofs:nd,youngs_modulus_pa:e,poissons_ratio:nu};
 let sol=solve_quadratic_solid(&m,&f).unwrap();
 let out=Path::new(&p).with_extension("native.csv");
 let mut data=String::from("node,x,y,z,ux,uy,uz,fx,fy,fz\n");
 for(i,((p,u),rf))in m.coordinates.iter().zip(&sol.physical_displacements).zip(&sol.physical_internal_forces).enumerate(){data.push_str(&format!("{},{},{},{},{},{},{},{},{},{}\n",i+1,p[0],p[1],p[2],u[0],u[1],u[2],rf[0],rf[1],rf[2]));}
 fs::write(out,data).unwrap();
 let mut gauss=String::from("element,r,s,t,x,y,z,sxx,syy,szz,sxy,syz,szx\n");
 for(i,cell) in sol.gauss_samples.iter().enumerate(){for q in cell{let [r,s,t]=q.natural;let [x,y,z]=q.position;let [sxx,syy,szz,sxy,syz,szx]=q.tensor;gauss.push_str(&format!("{},{r},{s},{t},{x},{y},{z},{sxx},{syy},{szz},{sxy},{syz},{szx}\n",i+1));}}
 fs::write(Path::new(&p).with_extension("gauss.csv"),gauss).unwrap();
 fs::write(Path::new(&p).with_extension("native-metadata.txt"),format!("volume_m3={}\nmin_sampled_jacobian={}\nmax_sampled_jacobian={}\nresidual={}\nenergy_j={}\n",sol.quadrature_volume_m3,sol.min_quadrature_jacobian,sol.max_quadrature_jacobian,sol.reduced_residual_rel,sol.strain_energy_j)).unwrap();
 assert!(sol.reduced_residual_rel<1e-7);
 println!("elements={} nodes={} min_quadrature_jacobian={} max_quadrature_jacobian={} residual={} energy={}",m.elements.len(),m.coordinates.len(),sol.min_quadrature_jacobian,sol.max_quadrature_jacobian,sol.reduced_residual_rel,sol.strain_energy_j);
}
