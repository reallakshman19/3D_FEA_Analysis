import * as THREE from "three";
import type {Vec3} from "@g3d/core-contracts";
export interface WeldLine{points:readonly Vec3[];radiusM:number}
/** World-space weld lines drawn as thin beads. Display only: not CAD, never picked. */
export class WeldLineLayer{
 readonly root=new THREE.Group();
 private readonly material=new THREE.MeshBasicMaterial({color:0xef4444});
 update(lines:readonly WeldLine[]){
  this.clear();
  for(const l of lines){
   if(l.points.length<2||!(l.radiusM>0))continue;
   const p=l.points.map(v=>new THREE.Vector3(...v)),curve=p.length===2?new THREE.LineCurve3(p[0],p[1]):new THREE.CatmullRomCurve3(p);
   this.root.add(new THREE.Mesh(new THREE.TubeGeometry(curve,p.length===2?1:p.length*2,l.radiusM,8,false),this.material));
  }
 }
 clear(){for(const c of [...this.root.children]){(c as THREE.Mesh).geometry.dispose();this.root.remove(c);}}
}
