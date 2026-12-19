import type { ProxifiedModule } from 'magicast';

export type WriteStatus = 'created' | 'added' | 'exists' | 'updated' | 'manual';

export interface CodemodResult {
  status: WriteStatus;
  /** New file content to write. Absent when status is 'manual' (nothing is written). */
  content?: string;
  /** Snippet to show the user when status is 'manual'. */
  snippet?: string;
}

/** The local name under which `mod` imports `name` from `from`, or undefined when it does not. */
export function importedAs(mod: ProxifiedModule, name: string, from: string): string | undefined {
  return mod.imports.$items.find((i) => i.imported === name && i.from === from)?.local;
}

/** `importedAs`, adding the import when it is missing. Undefined when another import holds the name. */
export function ensureImport(mod: ProxifiedModule, name: string, from: string): string | undefined {
  const local = importedAs(mod, name, from);
  if (local || mod.imports[name]) return local;
  mod.imports.$append({ imported: name, local: name, from });
  return name;
}
