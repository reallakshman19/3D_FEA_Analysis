import type {FeaStudySpec,Generic3dDocument,TopoEntityRef} from "./sceneModel";
import {canonicalEngineeringJson} from "./engineeringCanonical";
/** A revision witness, not a claim of automatic OCCT operation history or geometric equivalence.
 * Workplane edits conservatively invalidate bindings as well. */
export function faceBindingKey(doc: Generic3dDocument, nodeId: string): string {
  const seen=new Set<string>();
  const tree=(id:string):unknown=>{
    if(seen.has(id))return ["referenced",id];seen.add(id);
    const n=doc.nodes[id];if(!n)return ["missing",id];
    const base=[id,n.type,n.transform,n.metadata];
    if(n.type==="primitive")return [...base,n.op,n.modifiers];
    if(n.type==="boolean")return [...base,n.booleanOp,n.modifiers,n.operandIds.map(tree)];
    if(n.type==="imported_mesh")return [...base,n.assetHash,n.sourceFormat];
    return [...base,n.childIds.map(tree)];
  };
  // Exact canonical geometry data, rather than a lossy 32-bit fingerprint.
  return canonicalEngineeringJson([tree(nodeId),doc.workplanes,doc.parameters]);
}
export function assertCurrentFaceBindings(doc: Generic3dDocument, study: FeaStudySpec): void {
  const bindings: {id:string; targets:TopoEntityRef[]}[] = [
    ...study.constraints, ...study.loads.filter((x): x is Exclude<typeof x,{kind:"gravity"}> => x.kind!=="gravity"),
    ...(study.thermalSettings?.boundaries ?? [])
  ];
  for (const item of bindings) for (const t of item.targets) {
    if (!doc.nodes[t.nodeId]) throw Error(`Missing CAD body for ${item.id}; rebind the face.`);
    if (t.bindingGeometryKey && t.bindingGeometryKey !== faceBindingKey(doc,t.nodeId))
      throw Error(`STALE FACE: ${item.id}, face ${t.entityId}. Geometry changed; remove/rebind from the current CAD face list.`);
  }
}
