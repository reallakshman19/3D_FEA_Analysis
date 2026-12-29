//! Reaction ownership from the already-recovered global force and moment.
//! Shared nodes form one bucket; never distribute by support count.
use crate::types::BoundaryConstraint;
use serde::Serialize;
use std::collections::BTreeMap;
#[derive(Debug, Clone, Serialize)]
pub struct SupportReactionRow {
    pub constraint_indices: Vec<usize>,
    pub node_count: usize,
    pub force_n: [f64; 3],
    pub moment_origin_nm: [f64; 3],
}
#[derive(Debug, Clone, Serialize)]
pub struct SupportReactionAudit {
    pub status: &'static str,
    pub reason: &'static str,
    pub origin_m: [f64; 3],
    pub rows: Vec<SupportReactionRow>,
}
pub(crate) struct SupportReactionAccumulator {
    memberships: Vec<Vec<usize>>,
    rows: BTreeMap<Vec<usize>, SupportReactionRow>,
    supported: bool,
}
impl SupportReactionAccumulator {
    pub fn new(n: usize, constraints: &[BoundaryConstraint]) -> Self {
        let mut memberships = vec![Vec::new(); n];
        let mut supported = true;
        for (i, c) in constraints.iter().enumerate() {
            let nodes = match c {
                BoundaryConstraint::Fixed { node_indices }
                | BoundaryConstraint::SlidingPlane { node_indices, .. }
                | BoundaryConstraint::PrescribedDisplacement { node_indices, .. }
                | BoundaryConstraint::CylindricalSupport { node_indices, .. }
                | BoundaryConstraint::ShellRotationFixed { node_indices, .. } => node_indices,
                BoundaryConstraint::RigidRing { .. } => continue, // internal coupling, not ground support
                _ => {supported = false; continue;} // contact/foundation attribution not qualified
            };
            for &id in nodes {
                if let Some(v) = memberships.get_mut(id as usize) {
                    if v.last() != Some(&i) {v.push(i);}
                } else { supported=false; }
            }
        }
        Self { memberships, rows: BTreeMap::new(), supported }
    }
    pub fn record(&mut self, n: usize, force: [f64; 3], moment: [f64; 3]) {
        if !self.supported {return;}
        let ids = &self.memberships[n];
        if ids.is_empty() && force.iter().chain(moment.iter()).all(|&v| v == 0.) {return;}
        let row = self.rows.entry(ids.clone()).or_insert_with(|| SupportReactionRow {
            constraint_indices: ids.clone(), node_count: 0, force_n:[0.;3],moment_origin_nm:[0.;3]
        });
        row.node_count += 1;
        for k in 0..3 {row.force_n[k]+=force[k];row.moment_origin_nm[k]+=moment[k];}
    }
    pub fn finish(self) -> SupportReactionAudit {
        let status = if !self.supported {"not_evaluated"} else if self.rows.contains_key(&Vec::new()) {"unassigned"} else if self.rows.keys().any(|x|x.len()>1) {"shared_nodes"} else {"attributed"};
        let reason = match status {
            "not_evaluated" => "Elastic, spring or contact reaction ownership is not qualified.",
            "unassigned" => "A recovered reaction has no matching support; inspect ownership.",
            "shared_nodes" => "Shared node reactions are reported together without double counting.",
            _ => "Projected reactions recovered by distinct resolved constraint nodes."
        };
        SupportReactionAudit{status,reason,origin_m:[0.;3],rows:self.rows.into_values().collect()}
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partitions_shared_and_unique_nodes_without_double_counting() {
        let mut a=SupportReactionAccumulator::new(3,&[
            BoundaryConstraint::Fixed{node_indices:vec![0,1]},
            BoundaryConstraint::SlidingPlane{node_indices:vec![1,2],normal:[0.,1.,0.]}
        ]);
        for i in 0..3 {a.record(i,[i as f64+1.,0.,0.],[0.,0.,(i+1) as f64*2.]);}
        let r=a.finish();assert_eq!(r.status,"shared_nodes");assert_eq!(r.rows.len(),3);
        assert_eq!(r.rows.iter().map(|r|r.force_n[0]).sum::<f64>(),6.);
        assert_eq!(r.rows.iter().map(|r|r.moment_origin_nm[2]).sum::<f64>(),12.);
        assert_eq!(r.rows.iter().find(|r|r.constraint_indices==vec![0,1]).unwrap().force_n[0],2.);
    }
    #[test]
    fn spring_attribution_remains_not_evaluated() {
        let mut a=SupportReactionAccumulator::new(1,&[BoundaryConstraint::DirectionalSpring{node_index:0,stiffness_n_m:10.,normal:[0.,1.,0.],gap_m:0.}]);
        a.record(0,[0.,5.,0.],[0.;3]);let r=a.finish();assert_eq!(r.status,"not_evaluated");assert!(r.rows.is_empty());
    }
    #[test]
    fn solved_fixed_face_reaction_matches_unmodified_equilibrium() {
        use crate::types::{ElementType,MaterialProps,SolveConfig,SurfaceOrBodyLoad};
        let coord=[0.,0.,0.,1.,0.,0.,0.,1.,0.,0.,0.,1.];
        let c=SolveConfig{element_type:ElementType::Tet4,material:MaterialProps{
            youngs_modulus_pa:200e9,poissons_ratio:0.3,density_kg_m3:7850.,yield_strength_pa:250e6,strength_knockdown:None},
            constraints:vec![BoundaryConstraint::Fixed{node_indices:vec![0,1,2]}],
            loads:vec![SurfaceOrBodyLoad::Pressure{surface_tris:vec![1,2,3],nodes_per_tri:3,pressure_pa:12.}],
            thermal_field:None,num_threads:None};
        let r=crate::solver::solve_linear_static(&coord,&[0,1,2,3],&c).unwrap();
        let a=r.audit.support_reactions.as_ref().unwrap();assert_eq!(a.status,"attributed");assert_eq!(a.rows.len(),1);
        for k in 0..3 {
            assert!((a.rows[0].force_n[k]-6.).abs()<1e-8);
            assert!((a.rows[0].force_n[k]-r.audit.total_reaction_force_n[k]).abs()<1e-10);
            assert!((a.rows[0].moment_origin_nm[k]-r.audit.total_reaction_moment_nm[k]).abs()<1e-10);
        }
    }

}
