import { parseShoe, type Generic3dDocument } from "@g3d/core-contracts";
import { readPvSpecFromNode } from "./pvPipingBuilder";

/** Says which part of a saved file has unreadable sizes, or null when every part can be read. */
export function damagedPartMessage(doc: Generic3dDocument): string | null {
  for (const node of Object.values(doc.nodes)) {
    if (typeof node.metadata?.pvKind !== "string") continue;
    try {
      readPvSpecFromNode(node);
      if (node.metadata.pvKind === "pipe_shoe") parseShoe(node.metadata.pvShoe);
    } catch (e) {
      // The text of a JSON or type error means nothing to the reader of the message.
      const reason = e instanceof SyntaxError || e instanceof TypeError ? "" : ` (${(e as Error).message})`;
      return `The saved sizes of "${node.name}" are damaged${reason}. The file was not opened. Open an earlier copy of it, or make this part again.`;
    }
  }
  return null;
}
