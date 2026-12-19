import { parseModule, type ASTNode, type ProxifiedModule } from 'magicast';

export type WriteStatus = 'created' | 'added' | 'exists' | 'updated' | 'manual';

export interface CodemodResult {
  status: WriteStatus;
  /** New file content to write. Absent when status is 'manual' (nothing is written). */
  content?: string;
  /** Snippet to show the user when status is 'manual'. */
  snippet?: string;
}

/** The local names under which `mod` imports the value `name` from `from`. A type-only import gives nothing to call. */
export function importedAs(mod: ProxifiedModule, name: string, from: string): string[] {
  return mod.imports.$items
    .filter((i) => i.imported === name && i.from === from && !isTypeOnly(i.$declaration) && !isTypeOnly(i.$ast))
    .map((i) => i.local);
}

function isTypeOnly(node: ASTNode): boolean {
  return 'importKind' in node && node.importKind === 'type';
}

function statements(mod: ProxifiedModule) {
  return mod.$ast.type === 'Program' ? mod.$ast.body : [];
}

/** The first of `importedAs`, adding the import when there is none. Undefined when another import holds the name. */
export function ensureImport(mod: ProxifiedModule, name: string, from: string): string | undefined {
  const [local] = importedAs(mod, name, from);
  if (local || mod.imports[name]) return local;
  const body = statements(mod);
  const typeOnly = body.findIndex((n) => n.type === 'ImportDeclaration' && n.source.value === from && isTypeOnly(n));
  // `$append` would add the name to that declaration, as a type.
  if (typeOnly === -1) mod.imports.$append({ imported: name, local: name, from });
  else body.splice(typeOnly + 1, 0, ...statements(parseModule(`import { ${name} } from '${from}';`)));
  return name;
}
