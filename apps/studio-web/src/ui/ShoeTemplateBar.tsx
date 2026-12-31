import { PartTemplateBar } from "./PartTemplateBar";
import type { PvComponentSpec } from "./pvPipingTypes";
import { shoeError } from "./pvShoeBuilder";
import { SHOE_STARTERS } from "./shoeStarters";
import {
  applyShoeTemplate,
  parseShoeTemplate,
  shoeTemplateStore,
  TEMPLATE_SCHEMA,
  toShoeTemplate,
  type ShoeTemplate,
} from "./shoeTemplates";

const copyShoeTemplate = (t: ShoeTemplate, nextName: string): ShoeTemplate =>
  parseShoeTemplate({ ...structuredClone(t), name: nextName, savedAt: new Date().toISOString() });

/** Load, save and manage shoe templates. Loading fills the whole shoe form. */
export function ShoeTemplateBar({ spec, onLoad }: { spec: PvComponentSpec; onLoad: (s: PvComponentSpec) => void }) {
  return (
    <PartTemplateBar
      spec={spec}
      onLoad={onLoad}
      store={shoeTemplateStore}
      starters={SHOE_STARTERS}
      schema={TEMPLATE_SCHEMA}
      fileSuffix=".shoe-templates.json"
      word="shoe"
      selectLabel="Shoe template"
      fileLabel="Shoe template file"
      saveLabel="Save this shoe as"
      placeholder={'For example: 12" SS shoe, L=400'}
      startersLabel="Starters (check the assumed sizes)"
      error={shoeError(spec)}
      toTemplate={toShoeTemplate}
      applyTemplate={applyShoeTemplate}
      copyTemplate={copyShoeTemplate}
    />
  );
}
