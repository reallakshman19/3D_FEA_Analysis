// Public source shoe weld toe measurements from cases/shoe.mjs at
// LAFEA 9969499ef30a2cdacb72538f14665091cde3c36f. Source geometry and
// station definitions only; no reference stress values enter this module.
use super::super::source_deck::{cross,sub,Deck,SourceMesh};
use crate::shell_general::GeneralShellOutput;
use std::collections::BTreeSet;
#[path="shoe_gauss.rs"]
mod shoe_gauss;

#[derive(Clone,Copy)]
struct Spot {
    wall: &'static str,
    x: f64,
    s: f64,
    dir: [f64;2],
    component: usize, // axial=0, hoop=1
}
// Source x and arc offset in meters relative to pipe midpoint.
const SPOTS: [Spot;4] = [
    Spot {wall:"PAD",x:0.150,s:-0.06829,dir:[0.,-1.],component:1}, // gusset end
    Spot {wall:"PAD",x:0.,s:-0.011,dir:[0.,-1.],component:1},      // web side
    Spot {wall:"PIPE",x:0.206,s:0.,dir:[1.,0.],component:0},       // pad end
    Spot {wall:"PIPE",x:0.,s:-0.15091,dir:[0.,-1.],component:1},   // pad side
];
pub(in crate::reference_replay) const READS: [(&str,usize,usize,usize);8] = [
    ("W:gussetEnd:out",0,0,0),
    ("W:webSide:in",0,1,1),
    ("W:padEnd:out",0,2,0),
    ("WL:padEnd:out",1,2,0),
    ("WC:gussetEnd:out",2,0,0),
    ("WC:gussetEnd:in",2,0,1),
    ("WC:webSide:out",2,1,0),
    ("WC:padSide:out",2,3,0),
]; // (row id, load index, spot index, physical face: out=0/in=1)

#[derive(Clone,Copy,Debug)]
pub(in crate::reference_replay) struct Cell {pub id: u32,pub lo: [f64;2],pub hi: [f64;2]}
impl Cell {
    fn covers(&self,p:[f64;2])->bool {
        // Source tolerance is 1e-9 mm; deck coordinates are rounded text.
        (0..2).all(|k|p[k]>=self.lo[k]-1e-12 && p[k]<=self.hi[k]+1e-12)
    }
}
#[derive(Debug)]
pub(in crate::reference_replay) struct At {pub p:[f64;2],pub cells:Vec<Cell>}
pub(in crate::reference_replay) struct ShoeGauges {pub radius:f64,pub stations:Vec<[At;2]>}

pub(in crate::reference_replay) fn chart(p:[f64;3],r:f64)->[f64;2] {[p[0],r*p[1].atan2(p[2])]}
fn targets(spot:Spot,xc:f64,wall:f64)->[[f64;2];2] {
    [0.4,1.].map(|f|[xc+spot.x+spot.dir[0]*f*wall,spot.s+spot.dir[1]*f*wall])
}
fn end_geometry(deck:&Deck)->Result<(f64,f64),String>{
    let mean=|name:&str|->Result<[f64;2],String>{
        let ids=deck.node_sets.get(name).filter(|ids|!ids.is_empty()).ok_or("Source shoe pipe end missing.")?;
        let mut a=[0.;2];
        for id in ids{
            let p=deck.nodes.get(id).ok_or("Source shoe end node missing.")?;
            a[0]+=p[0]/ids.len() as f64;
            a[1]+=p[1].hypot(p[2])/ids.len() as f64;
        }
        Ok(a)
    };
    let a=mean("END0")?; let b=mean("ENDL")?;
    if !(b[0]>a[0] && a[1]>0. && (a[1]-b[1]).abs()<1e-9){
        return Err("Invalid source shoe pipe end geometry.".into())
    }
    Ok(((a[0]+b[0])/2.,(a[1]+b[1])/2.))
}

impl ShoeGauges {
    pub(in crate::reference_replay) fn axis(spot:usize)->usize {SPOTS[spot].component}
    pub(in crate::reference_replay) fn bind(deck:&Deck)->Result<Self,String>{
        let (xc,radius)=end_geometry(deck)?;
        let read=deck.el_sets.get("READ").ok_or("Source shoe READ elements missing.")?;
        let ids:BTreeSet<u32>=read.iter().copied().collect();
        if ids.len()!=read.len(){return Err("Duplicate source shoe READ elements.".into())}
        let mut bound=BTreeSet::new();
        let mut stations=Vec::new();
        for spot in SPOTS{
            let wall=*deck.thicknesses.get(spot.wall).ok_or("Source shoe gauge wall absent.")?;
            if !(wall.is_finite()&&wall>0.){return Err("Invalid source shoe gauge wall.".into())}
            let mut points=Vec::new();
            for p in targets(spot,xc,wall){
                let mut cells=Vec::new();
                for elem in &deck.elements {
                    if !ids.contains(&elem.id) || elem.group!=spot.wall {continue;}
                    if elem.nodes.len()!=8{return Err("Source shoe READ is not S8R.".into())}
                    let mut cell=Cell{id:elem.id,lo:[f64::INFINITY;2],hi:[f64::NEG_INFINITY;2]};
                    for id in &elem.nodes[..4]{
                        let c=chart(*deck.nodes.get(id).ok_or("Source shoe READ corner missing.")?,radius);
                        for k in 0..2{cell.lo[k]=cell.lo[k].min(c[k]);cell.hi[k]=cell.hi[k].max(c[k]);}
                    }
                    if !(cell.hi[0]>cell.lo[0]&&cell.hi[1]>cell.lo[1]){return Err("Degenerate source shoe READ chart cell.".into())}
                    if cell.covers(p) {bound.insert(cell.id);cells.push(cell);}
                }
                if cells.is_empty(){return Err(format!("Source shoe gauge at {p:?} is not on its declared READ wall {}.",spot.wall))}
                points.push(At{p,cells});
            }
            let pair:[At;2]=points.try_into().map_err(|_|"Source shoe gauge count mismatch.")?;
            stations.push(pair);
        }
        if bound!=ids{return Err("Source shoe gauges do not cover exactly the source READ element set.".into())}
        Ok(Self{radius,stations})
    }
    pub(super) fn gauss_values(&self,deck:&Deck,mesh:&SourceMesh,out:&GeneralShellOutput,step:usize)->Vec<(usize,Result<f64,String>)>{
        READS.iter().enumerate().filter(|(_,r)|r.1==step).map(|(i,&(_,_,spot,face))|{
            let measure=||{
                let a=shoe_gauss::value_at(deck,mesh,out,&self.stations[spot][0],self.radius,face,SPOTS[spot].component)?;
                let b=shoe_gauss::value_at(deck,mesh,out,&self.stations[spot][1],self.radius,face,SPOTS[spot].component)?;
                Ok(hotspot(a,b))
            };
            (i,measure())
        }).collect()
    }
    pub(super) fn values(&self,mesh:&SourceMesh,out:&GeneralShellOutput,step:usize)->Vec<(usize,Result<f64,String>)>{
        READS.iter().enumerate().filter(|(_,r)|r.1==step).map(|(i,&(_,_,spot,face))|{
            let measure=||{
                let a=value_at(mesh,out,&self.stations[spot][0],self.radius,face,SPOTS[spot].component)?;
                let b=value_at(mesh,out,&self.stations[spot][1],self.radius,face,SPOTS[spot].component)?;
                Ok(hotspot(a,b))
            };
            (i,measure())
        }).collect()
    }
}
pub(in crate::reference_replay) fn hotspot(near:f64,far:f64)->f64{1.67*near-0.67*far}

fn outer_index(a:[f64;3],b:[f64;3],c:[f64;3],p:[f64;3])->Result<usize,String>{
    let n=cross(sub(b,a),sub(c,a));
    let sign=n[1]*p[1]+n[2]*p[2];
    if sign>0.{Ok(0)}else if sign<0.{Ok(1)}else{Err("Ambiguous source shoe radial shell orientation.".into())}
}
fn component(t:&[f32],theta:f64,axis:usize)->f64 {
    // Native xx, yy, zz, xy, yz, zx. Hoop vector (0, cos θ, −sin θ).
    let (s,c)=theta.sin_cos();
    1e-6*if axis==0{t[0] as f64}else{c*c*t[1] as f64+s*s*t[2] as f64-2.*c*s*t[4] as f64}
}
#[derive(Clone,Copy)]
struct Sample {p:[f64;2],v:f64}
fn samples(mesh:&SourceMesh,out:&GeneralShellOutput,cell:Cell,r:f64,face:usize,axis:usize)->Result<Vec<Sample>,String>{
    let tensors=&out.element_surface_tensors_f32;
    if tensors.iter().any(|a|a.len()!=mesh.tris.len()*2){return Err("Native shoe signed surface tensor size mismatch.".into())}
    let range=mesh.source_tri_ranges.get(&cell.id).ok_or("Native source shoe READ triangle map absent.")?;
    let mut result=Vec::new();
    for i in range.clone(){
        let [a,b,c]=[mesh.point(mesh.tris[3*i]),mesh.point(mesh.tris[3*i+1]),mesh.point(mesh.tris[3*i+2])];
        let p=std::array::from_fn(|k|(a[k]+b[k]+c[k])/3.);
        let outer=outer_index(a,b,c,p)?;
        let skin=if face==0{outer}else{1-outer};
        let val=component(&tensors[skin][6*i..6*i+6],p[1].atan2(p[2]),axis);
        if !val.is_finite(){return Err("Nonfinite native shoe signed stress.".into())}
        result.push(Sample{p:chart(p,r),v:val});
    }
    Ok(result)
}

// Fit the same bilinear polynomial space as the source's four in-plane
// stress points, from native triangle centroid stresses. Coordinates are
// centered on the actual read point and scaled by cell dimensions, so the
// intercept gives its stress without ill-conditioned dimensional powers.
fn bilinear_at(data:&[Sample],at:[f64;2],width:[f64;2])->Result<f64,String>{
    if data.len()<4||width.iter().any(|x|!x.is_finite()||*x<=0.){return Err("Insufficient native bilinear stress support.".into())}
    let mut n=[[0.;5];4];
    for q in data{
        let u=(q.p[0]-at[0])/width[0];
        let v=(q.p[1]-at[1])/width[1];
        let b=[1.,u,v,u*v];
        for i in 0..4{
            for j in 0..4 {n[i][j]+=b[i]*b[j];}
            n[i][4]+=b[i]*q.v;
        }
    }
    for k in 0..4{
        let p=(k..4).max_by(|&i,&j|n[i][k].abs().total_cmp(&n[j][k].abs())).unwrap();
        n.swap(k,p);
        if !n[k][k].is_finite()||n[k][k].abs()<1e-12{return Err("Rank-deficient native bilinear stress fit.".into())}
        let pivot=n[k][k];for j in k..5{n[k][j]/=pivot;}
        let row=n[k];
        for i in 0..4{
            if i==k{continue;}
            let f=n[i][k];for j in k..5{n[i][j]-=f*row[j];}
        }
    }
    if n[0][4].is_finite(){Ok(n[0][4])}else{Err("Nonfinite native shoe stress recovery.".into())}
}
fn value_at(mesh:&SourceMesh,out:&GeneralShellOutput,at:&At,r:f64,face:usize,axis:usize)->Result<f64,String>{
    let data=at.cells.iter().map(|&c|samples(mesh,out,c,r,face,axis)).collect::<Result<Vec<_>,_>>()?;
    if data.iter().all(|v|v.len()>=4){
        // Fine source-equivalent mesh: one independent bilinear recovery
        // per containing source cell, equally averaged per source method.
        let mut val=0.;
        for (cell,q) in at.cells.iter().zip(&data){
            val+=bilinear_at(q,at.p,std::array::from_fn(|k|cell.hi[k]-cell.lo[k]))?/at.cells.len() as f64;
        }
        Ok(val)
    }else{
        // Coarse S8R-corner mesh: only two centroids per source cell.
        // Pool the same-wall cells sharing the exact gauge point to make
        // the bilinear fit identifiable without borrowing plate/other wall
        // stresses. This is a coarse recovery, not a source Gauss replay.
        let width=std::array::from_fn(|k|{
            let lo=at.cells.iter().map(|c|c.lo[k]).fold(f64::INFINITY,f64::min);
            let hi=at.cells.iter().map(|c|c.hi[k]).fold(f64::NEG_INFINITY,f64::max);
            hi-lo
        });
        bilinear_at(&data.into_iter().flatten().collect::<Vec<_>>(),at.p,width)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn shoe_stations_use_wall_specific_length_and_source_direction(){
        let a=targets(SPOTS[0],0.475,0.01854);
        let b=targets(SPOTS[2],0.475,0.00927);
        assert!((a[0][0]-0.625).abs()<1e-13&&(a[0][1]+0.075706).abs()<1e-13);
        assert!((a[1][1]+0.08683).abs()<1e-13&&(b[0][0]-0.684708).abs()<1e-13);
        assert!((b[1][0]-0.69027).abs()<1e-13&&b[1][1]==0.);
    }
    #[test]
    fn shoe_bilinear_reproduces_signed_cross_term_at_cell_edge(){
        let f=|x:f64,s:f64| -3.+2.*x-4.*s+5.*x*s;
        let data:Vec<_>=[[-0.5,-0.5],[0.5,-0.5],[0.5,0.5],[-0.5,0.5],[0.,0.25],[-0.2,0.3]]
            .into_iter().map(|p|Sample{p,v:f(p[0],p[1])}).collect();
        assert!((bilinear_at(&data,[0.8,-0.4],[2.,2.]).unwrap()-f(0.8,-0.4)).abs()<1e-12);
        assert!(bilinear_at(&data[..3],[0.,0.],[2.,2.]).is_err());
        assert!(bilinear_at(&[Sample{p:[0.,0.],v:1.};4],[0.,0.],[2.,2.]).is_err());
    }
    #[test]
    fn shoe_radial_face_flips_with_winding_not_stress_sign(){
        let (a,b,c,p)=([0.,0.,1.],[1.,0.,1.],[0.,1.,1.],[0.3,0.3,1.]);
        assert_eq!(outer_index(a,b,c,p).unwrap(),0);
        assert_eq!(outer_index(a,c,b,p).unwrap(),1);
        assert!(outer_index(a,b,b,p).is_err());
    }
    #[test]
    fn shoe_tensor_rotation_uses_native_yz_shear_and_retains_sign(){
        let t=[-2e6,5e6,-7e6,0.,4e6,0.];
        assert_eq!(component(&t,0.,0),-2.);
        assert_eq!(component(&t,0.,1),5.);
        assert!((component(&t,std::f64::consts::FRAC_PI_4,1)+5.).abs()<1e-12);
    }
    #[test]
    fn shoe_hotspot_is_signed_not_equivalent_stress(){
        assert!((hotspot(-4.,-2.)+5.34).abs()<1e-12);
        assert!((hotspot(3.,1.)-4.34).abs()<1e-12);
    }
    #[test]
    fn shoe_read_boundary_includes_both_adjacent_cells_only(){
        let a=Cell{id:1,lo:[0.,0.],hi:[1.,1.]};
        let b=Cell{id:2,lo:[1.,0.],hi:[2.,1.]};
        assert!(a.covers([1.,0.4])&&b.covers([1.,0.4]));
        assert!(!a.covers([1.001,0.4])&&!b.covers([0.999,0.4]));
        assert!(!a.covers([0.5,1.01]));
    }
    #[test]
    fn shoe_public_read_ids_match_exact_source_if_deck_available(){
        let Ok(root)=std::env::var("G3D_REFERENCE_SOURCE_DIR") else{return};
        let deck=Deck::load(&std::path::Path::new(&root).join("cases/shoe/model.inp")).unwrap();
        let g=ShoeGauges::bind(&deck).unwrap();
        assert!((g.radius-0.13189).abs()<1e-10);
        let expected=[[[2024,2025],[1872,1873]],[[2698,2699],[2622,2623]],[[2948,3024],[2949,3025]],[[1178,1179],[1102,1103]]];
        for (i,station) in g.stations.iter().enumerate(){
            for (j,at) in station.iter().enumerate(){
                let ids=at.cells.iter().map(|c|c.id).collect::<BTreeSet<_>>();
                assert_eq!(ids,expected[i][j].into_iter().collect());
            }
        }
    }
}
