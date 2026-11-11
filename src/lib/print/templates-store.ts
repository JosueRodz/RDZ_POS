import { pos } from "@/lib/tauri";
import {
  cloneTemplates,
  DEFAULT_TEMPLATES,
  parseTemplates,
  serializeTemplates,
  TEMPLATES_KEY,
  type TemplateKind,
  type Templates,
} from "./templates";

export async function loadTemplates(): Promise<Templates> {
  try {
    return parseTemplates(await pos.kvGet(TEMPLATES_KEY));
  } catch {
    return cloneTemplates(DEFAULT_TEMPLATES);
  }
}

export async function saveTemplates(templates: Templates): Promise<void> {
  await pos.kvSet(TEMPLATES_KEY, serializeTemplates(templates));
}

/** Replace one kind with its built-in default and persist. */
export async function resetTemplate(kind: TemplateKind): Promise<Templates> {
  const current = await loadTemplates();
  const next = cloneTemplates(current);
  next[kind] = cloneTemplates(DEFAULT_TEMPLATES)[kind];
  await saveTemplates(next);
  return next;
}
