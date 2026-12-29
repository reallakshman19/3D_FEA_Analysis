//! Native replay of the exact browser-exported INP. No reference output enters assembly.
use crate::solid_shell_quadratic::solve_quadratic_solid;
use crate::quadratic_cad_input::parse_quadratic_cad_deck;
use std::{fs,path::Path};
#[test]
#[ignore="requires actual browser-authored quadratic INP"]
fn quadratic_cad_replay(){
 let p=std::env::var("G3D_QUADRATIC_INP").expect("actual browser deck required");
 let text=fs::read_to_string(&p).unwrap();
 let input=parse_quadratic_cad_deck(&text).unwrap();let m=input.model;let f=input.load;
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
