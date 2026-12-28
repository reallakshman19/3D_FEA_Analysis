import * as THREE from "three";
import {validateMeshZone,type MeshRefinementZone} from "@g3d/core-contracts";
/** Non-intercepting wireframe layer: CAD/FE raycasting ignores it. World-space
 * dimensioned bounds plus translucent grading halo for user visual checks. */
export class MeshZoneLayer{
 readonly root=new THREE.Group();
 update(zones:readonly MeshRefinementZone[]){
  this.clear();
  const make=(z:MeshRefinementZone,halo:boolean)=>{
   const ext=halo?z.transitionM:0;
   const g=z.shape==="sphere"?new THREE.SphereGeometry(z.radiusM+ext,16,10):new THREE.BoxGeometry(...z.halfSizeM.map(v=>2*(v+ext)) as [number,number,number]);
   const edges=z.shape==="sphere"?new THREE.WireframeGeometry(g):new THREE.EdgesGeometry(g);g.dispose();
   const m=new THREE.LineBasicMaterial({color:halo?0x67e8f9:0x22d3ee,transparent:true,opacity:halo?0.22:0.9,depthTest:false,depthWrite:false});
   const l=new THREE.LineSegments(edges,m);l.position.set(...z.centerM);l.renderOrder=8;this.root.add(l);
  };
  for(const z of zones){if(!z.enabled)continue;try{validateMeshZone(z);}catch{continue;}make(z,false);if(z.transitionM>0)make(z,true);}
 }
 clear(){for(const c of [...this.root.children]){const l=c as THREE.LineSegments;l.geometry.dispose();(l.material as THREE.Material).dispose();this.root.remove(c);}}
}
