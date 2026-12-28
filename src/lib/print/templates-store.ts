import { pos } from "@/lib/tauri";
import {
  cloneTemplates,
  DEFAULT_TEMPLATES,
  parseTemplates,
  serializeTemplates,
  TEMPLATES_KEY,
  TEMPLATES_KEY_V2,
  type Templates,
} from "./templates";

export async function loadTemplates(): Promise<Templates> {
  try {
    // v2 first; v1 migrates once (styles take kind defaults) and persists.
    const v2 = await pos.kvGet(TEMPLATES_KEY_V2);
    if (v2) return parseTemplates(v2);
    const v1 = await pos.kvGet(TEMPLATES_KEY);
    if (v1) {
      const migrated = parseTemplates(v1);
      await pos.kvSet(TEMPLATES_KEY_V2, serializeTemplates(migrated));
      return migrated;
    }
    return cloneTemplates(DEFAULT_TEMPLATES);
  } catch {
    return cloneTemplates(DEFAULT_TEMPLATES);
  }
}

export async function saveTemplates(templates: Templates): Promise<void> {
  await pos.kvSet(TEMPLATES_KEY_V2, serializeTemplates(templates));
}

