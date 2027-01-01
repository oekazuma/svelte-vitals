import {
  collectComponentFacts as collect,
  collectKitModuleFacts as collectKit,
  collectSourceFiles as collectFiles,
  dropMentionedInvalidations as dropMentioned,
  type ComponentFacts,
  type KitAlias,
  type KitModuleFacts
} from '@svelte-vitals/core/internal';
import { createNodeRuntime, dropConstantListEachBlocks as drop } from 'svelte-vitals';

const nodeRuntime = createNodeRuntime();

/**
 * Scan every `.svelte` component under `src/` for Correctness/Security/Architecture/
 * Bundle-Performance/Accessibility facts (build mode only). Implementation lives in
 * `@svelte-vitals/core` (plans/003) and is shared with the CLI package.
 */
export function collectComponentFacts(root: string): Promise<ComponentFacts[]> {
  return collect(nodeRuntime, root);
}

/** `facts` without the `{#each}` blocks over an imported constant list (correctness/each-key, correctness/each-index-key). */
export function dropConstantListEachBlocks(
  root: string,
  facts: ComponentFacts[],
  aliases?: readonly KitAlias[]
): Promise<ComponentFacts[]> {
  return drop({ rt: nodeRuntime, cwd: root, cache: new Map(), aliases }, facts);
}

/** Scan SvelteKit route/hooks files for SSR shared-state facts (security/handler-state-write, security/server-module-state, security/shared-state-import; build mode only). */
export function collectKitModuleFacts(root: string, aliases?: readonly KitAlias[]): Promise<KitModuleFacts[]> {
  return collectKit(nodeRuntime, root, aliases);
}

/** Every file under `src/` for directory-shaped Architecture rules (build mode only). */
export function collectSourceFiles(root: string): Promise<string[]> {
  return collectFiles(nodeRuntime, root);
}

/** `components` without the `invalidate()` keys a module outside the route files names (correctness/unmatched-invalidate; build mode only). */
export function dropMentionedInvalidations(
  root: string,
  components: ComponentFacts[],
  kitModules: readonly KitModuleFacts[],
  sourceFiles: readonly string[]
): Promise<ComponentFacts[]> {
  return dropMentioned(nodeRuntime, root, components, kitModules, sourceFiles);
}
