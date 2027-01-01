import type { ComponentFacts } from '../../component.js';
import { componentRule } from '../component-rule.js';

const ROUTE_FILE_RE = /^(src\/routes(?:\/.*)?)\/\+(page|layout)(?:@[^/]*)?\.svelte$/;

/** Whether a layout above `file` puts its children in a `{#key}`, which creates the page again on navigation. */
function createdAgain(file: string, components: readonly ComponentFacts[]): boolean {
  return components.some((c) => {
    const [, dir, kind] = (c.keysChildren && c.file !== file && ROUTE_FILE_RE.exec(c.file)) || [];
    return kind === 'layout' && file.startsWith(`${dir}/`);
  });
}

/**
 * correctness/stale-page-params — SvelteKit keeps a page or layout component when only the parameters of its route
 * change, so its script does not run again. `info`, since whether the app links from one parameter to another cannot be
 * told from the page alone.
 */
export const correctnessStalePageParams = componentRule({
  id: 'correctness/stale-page-params',
  title: 'page.params read once',
  category: 'correctness',
  severity: 'info',
  label: 'Values from page.params',
  recommendation:
    'Wrap the value in $derived(…). In a legacy-mode component, read $page from $app/stores in a $: statement.',
  rationale:
    'SvelteKit keeps the page component when a visitor goes from /items/1 to /items/2, and its script does not run again. A value computed once from page.params still belongs to the first item, so the page shows, saves or deletes the wrong one.',
  fix: {
    description: 'Compute the value reactively, so that it follows the parameter.',
    snippet: 'const id = $derived(page.params.id);',
    lang: 'ts'
  },
  applies: (c, _o, ctx) =>
    (c.pageParamReads ?? []).length > 0 && ROUTE_FILE_RE.test(c.file) && !createdAgain(c.file, ctx.components ?? []),
  bad: (c) =>
    c.pageParamReads!.map(({ name, param, line }) => ({
      line,
      message: `"${name}" is computed from page.params${param ? `.${param}` : ''} once, so it keeps the first value when only the parameter changes; use $derived, or $: with $page from $app/stores in legacy mode`
    }))
});
